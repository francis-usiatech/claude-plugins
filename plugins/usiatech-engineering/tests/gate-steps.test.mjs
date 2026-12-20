// The gate's step runner on its own (code review 2026-11-09): paths a whole gate run can't reach on cue, such as an
// interrupt that lands between two steps, or a process tree stopped only in part.
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { openSync, closeSync, readFileSync } from 'node:fs'
import { runSelected, resultOf } from '../skills/verify/gate-steps.mjs'
import { tempDir, writeFiles, cleanupTempDirs } from './helpers.mjs'

const step = (name) => ({ name, run: 'node -e "process.exit(0)"', timeoutMs: 1000, expectNoDiff: [] })

describe('gate steps: an interrupt between steps (ESP-58)', () => {
  it('should start no further step once the interrupt has landed, and fail the run', async () => {
    const interrupt = new AbortController()
    interrupt.abort()
    // No log: a step that started would need one, so starting any step would throw here.
    const { failed, lines } = await runSelected(process.cwd(), [step('first'), { ...step('cond'), skipped: 'no changed file under src/' }, step('last')], null, interrupt.signal)
    assert.equal(failed, true)
    assert.deepEqual(lines, ['NOT RUN  first', 'SKIPPED  cond (no changed file under src/)', 'NOT RUN  last'])
  })
})

// Appends `<name> start` and `<name> end` to events.log, waiting `ms` between them, then exits with `code`.
const MARK = `import { appendFileSync } from 'node:fs'
const [name, ms, code] = process.argv.slice(2)
appendFileSync('events.log', name + ' start\\n')
setTimeout(() => { appendFileSync('events.log', name + ' end\\n'); process.exit(Number(code)) }, Number(ms))
`

const marked = (name, { ms = 300, code = 0, ...rest } = {}) => ({ name, run: `node mark.mjs ${name} ${ms} ${code}`, timeoutMs: 20000, expectNoDiff: [], parallel: true, ...rest })

const runMarked = async (steps, { limit, earlier } = {}) => {
  const root = tempDir('usiatech-parallel-')
  writeFiles(root, { 'mark.mjs': MARK })
  const log = { dir: root, fd: openSync(path.join(root, 'gate.log'), 'w'), steps: 0 }
  try {
    const run = await runSelected(root, steps, log, undefined, earlier, limit)
    const events = readFileSync(path.join(root, 'events.log'), 'utf8').split('\n').filter(Boolean)
    // The most steps running at one moment.
    let running = 0
    let most = 0
    for (const e of events) most = Math.max(most, running += e.endsWith(' start') ? 1 : -1)
    return { ...run, events, most, lines: run.lines.map((l) => l.replace(/, \d+ s\)$/, ')')) }
  } finally {
    closeSync(log.fd)
  }
}

describe('gate steps: parallel batches (ESP-178)', () => {
  after(cleanupTempDirs)

  it('should run marked steps together and list them in config order, though the second finishes first', async () => {
    const r = await runMarked([marked('a', { ms: 2000 }), marked('b', { ms: 500 })], { limit: 4 })
    assert.equal(r.failed, false)
    assert.equal(r.most, 2)
    assert.ok(r.events.indexOf('b end') < r.events.indexOf('a end'), r.events.join())
    assert.deepEqual(r.lines, ['PASS  a (exit 0)', 'PASS  b (exit 0)'])
  })

  it('should run one marked step at a time with a limit of 1', async () => {
    const r = await runMarked([marked('a'), marked('b')], { limit: 1 })
    assert.equal(r.most, 1)
  })

  it('should never run more marked steps than the limit', async () => {
    const r = await runMarked([marked('a', { ms: 1500 }), marked('b', { ms: 1500 }), marked('c')], { limit: 2 })
    assert.equal(r.most, 2)
    assert.equal(r.events.length, 6)
  })

  it('should keep an unmarked step apart from the batches around it', async () => {
    const r = await runMarked([marked('a'), marked('b'), marked('c', { parallel: false }), marked('d')], { limit: 4 })
    const at = (e) => r.events.indexOf(e)
    assert.ok(at('c start') > at('a end') && at('c start') > at('b end'), r.events.join())
    assert.ok(at('d start') > at('c end'), r.events.join())
  })

  it('should start a slow marked step only after the batch before it ends', async () => {
    const r = await runMarked([marked('a'), marked('b'), marked('s', { slow: true })], { limit: 4 })
    assert.ok(r.events.indexOf('s start') > r.events.indexOf('a end') && r.events.indexOf('s start') > r.events.indexOf('b end'), r.events.join())
  })

  it('should not let a skipped or passed-earlier step end a batch', async () => {
    const steps = [marked('a', { ms: 1500 }), { ...marked('s', { parallel: false }), skipped: 'no changed file' }, marked('e', { parallel: false }), marked('b', { ms: 1500 })]
    const r = await runMarked(steps, { limit: 4, earlier: { [`e\u0000${steps[2].run}`]: '2026-01-01T00:00:00Z' } })
    assert.equal(r.most, 2)
    assert.deepEqual(r.lines, ['PASS  a (exit 0)', 'SKIPPED  s (no changed file)', 'PASSED EARLIER  e (2026-01-01T00:00:00Z)', 'PASS  b (exit 0)'])
  })

  it('should finish the batch after a failure, keep every pass, and start nothing after it', async () => {
    const r = await runMarked([marked('a', { code: 3 }), marked('b', { ms: 800 }), marked('c'), marked('d', { parallel: false })], { limit: 2 })
    assert.equal(r.failed, true)
    assert.deepEqual(r.lines, ['FAIL  a (exit 3)', '--- last 40 lines of "a"', '---', 'PASS  b (exit 0)', 'PASS  c (exit 0)', 'NOT RUN  d'])
    assert.deepEqual(Object.keys(r.passed).map((k) => k.split('\u0000')[0]).sort(), ['b', 'c'])
  })

  for (const parallel of [true, false]) {
    it(`should not record a ${parallel ? 'batched' : 'sequential'} step as passed when its same-named twin failed`, async () => {
      // The same name and command, so the same record key: the first run passes and the second fails.
      const twin = { name: 't', run: 'node flip.mjs', timeoutMs: 20000, expectNoDiff: [], parallel }
      const flip = "import { existsSync, writeFileSync } from 'node:fs'\nif (existsSync('flag')) process.exit(3)\nwriteFileSync('flag', '')\n"
      const root = tempDir('usiatech-twin-')
      writeFiles(root, { 'flip.mjs': flip })
      const log = { dir: root, fd: openSync(path.join(root, 'gate.log'), 'w'), steps: 0 }
      try {
        const run = await runSelected(root, [twin, twin], log, undefined, {}, 1)
        assert.equal(run.failed, true)
        assert.deepEqual(run.passed, {})
      } finally {
        closeSync(log.fd)
      }
    })
  }

  it('should run batched steps even with a limit of 0, never skipping them', async () => {
    const r = await runMarked([marked('a'), marked('b')], { limit: 0 })
    assert.deepEqual(r.lines, ['PASS  a (exit 0)', 'PASS  b (exit 0)'])
  })

  it('should fail only the marked step that times out', async () => {
    const r = await runMarked([marked('a', { ms: 20000, timeoutMs: 1500 }), marked('b')], { limit: 4 })
    assert.equal(r.lines[0], 'FAIL  a (timed out after 1500 ms)')
    assert.equal(r.lines.at(-1), 'PASS  b (exit 0)')
  })
})

describe('gate steps: a process tree stopped only in part (ESP-58)', () => {
  it('should say a timed-out step may have left part of its tree running, on one line', () => {
    const r = { outcome: 'timeout', leftRunning: 'process 4242: ERROR: Access is denied.\r\n  (child 4243)' }
    assert.equal(resultOf(r, 1000), 'timed out after 1000 ms, part of the process tree may still be running (process 4242: ERROR: Access is denied. (child 4243))')
  })

  it('should say the same for an interrupted step', () => {
    assert.equal(resultOf({ outcome: 'aborted', leftRunning: 'process 7: denied' }, 1000), 'interrupted, part of the process tree may still be running (process 7: denied)')
  })

  it('should add nothing when the tree was stopped', () => {
    assert.equal(resultOf({ outcome: 'timeout' }, 1000), 'timed out after 1000 ms')
    assert.equal(resultOf({ outcome: 'aborted' }, 1000), 'interrupted')
  })
})

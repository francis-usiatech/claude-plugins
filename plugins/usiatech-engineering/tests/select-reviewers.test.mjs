// scripts/select-reviewers.mjs (ESP-175; spec R5, AC6): which reviewers release spawns for a diff, in temp repos.
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { PLUGIN_ROOT, cleanupTempDirs, git, makeRepo, runNode, writeFiles } from './helpers.mjs'

after(cleanupTempDirs)

const SCRIPT = path.join(PLUGIN_ROOT, 'scripts', 'select-reviewers.mjs')
const SILENT = 'silent-failure-reviewer'
const DEFAULTS = ['governance-reviewer', 'convention-reviewer', SILENT, 'security-reviewer']
const ALWAYS = ['convention-reviewer', 'security-reviewer', 'tenancy-auditor']
const CONFIG = JSON.stringify({ reviewers: [...DEFAULTS, 'tenancy-auditor'] })
const PLAIN = 'export const total = (a, b) => a + b\n'
const GUARDED = 'export const read = (f) => {\n  try {\n    return f()\n  } catch {\n    return null\n  }\n}\n'

const select = async ({ base = {}, head = {}, dirty = {}, config = CONFIG } = {}) => {
  const cwd = makeRepo({ baseFiles: { '.claude/engineering.json': config, 'a.mjs': PLAIN, ...base }, headFiles: head })
  writeFiles(cwd, dirty)
  const r = await runNode(SCRIPT, { cwd })
  assert.equal(r.code, 0, r.stderr)
  return JSON.parse(r.stdout)
}
const picked = (out) => [...out.stage1, ...out.stage2]
const assertCore = (out) => {
  assert.deepEqual(out.stage1, ['governance-reviewer'])
  for (const a of ALWAYS) assert.ok(out.stage2.includes(a), a)
}
// Checks the always-run reviewers, then says whether silent-failure-reviewer was kept or reported as skipped, so each
// test asserts in its own body (the fake-pass check doesn't follow helpers).
const silent = (out) => {
  assertCore(out)
  if (picked(out).includes(SILENT)) return 'kept'
  assert.deepEqual(out.skipped.map((s) => s.agent), [SILENT])
  return 'skipped'
}

describe('select-reviewers: silent-failure-reviewer (AC6)', () => {
  it('should keep it when error handling is added', async () => assert.equal(silent(await select({ head: { 'b.mjs': GUARDED } })), 'kept'))
  it('should keep it when error handling is removed', async () => assert.equal(silent(await select({ base: { 'b.mjs': GUARDED }, head: { 'b.mjs': null } })), 'kept'))
  it('should drop it when error handling is absent', async () => assert.equal(silent(await select({ head: { 'a.mjs': `${PLAIN}export const n = 2\n`, 'docs/note.md': 'try this\n' } })), 'skipped'))
  it('should keep it when the diff is unreadable', async () => {
    const out = await select({ config: JSON.stringify({ reviewers: [...DEFAULTS, 'tenancy-auditor'], git: { baseBranch: 'nowhere' } }) })
    assert.equal(silent(out), 'kept')
    assert.ok(picked(out).includes('workflow-reviewer') && picked(out).includes('supply-chain-reviewer'))
  })
  it('should keep it for an edit inside an existing catch block', async () => {
    assert.equal(silent(await select({ base: { 'b.mjs': GUARDED }, head: { 'b.mjs': GUARDED.replace('return null', 'return 0') } })), 'kept')
  })
  const long = `export const f = () => {\n  try {\n    go()\n  } catch (e) {\n${'    n += 1\n'.repeat(30)}    log(e)\n  }\n}\n`
  it('should keep it for a line removed deep inside a long catch block', async () => {
    assert.equal(silent(await select({ base: { 'b.mjs': long }, head: { 'b.mjs': long.replace('    log(e)\n', '') } })), 'kept')
  })
  it('should read uncommitted and untracked changes, non-ASCII names included', async () => {
    assert.equal(silent(await select({ dirty: { 'a.mjs': `${PLAIN}await save()\n` } })), 'kept')
    assert.equal(silent(await select({ dirty: { 'café.mjs': GUARDED } })), 'kept')
  })
  for (const line of ["const a = x || 'unknown'", 'const a = x ?? DEFAULT', 'const a = x || DEFAULT_NAME', 'items.forEach(async (i) => save(i))', 'void save()', 'if (r.status !== 0) stop()', 'if (!res.ok) stop()', "const a = x || ''", 'const a = x ?? []', 'run().then(done)', 'process.exitCode = 0', "s.on('error', log)"]) {
    it(`should keep it for: ${line}`, async () => assert.equal(silent(await select({ head: { 'b.mjs': `${line}\n` } })), 'kept'))
  }
  for (const [file, content] of [['run.sh', 'make || true\n'], ['ci.yml', 'continue-on-error: true\n'], ['x.py', 'raise ValueError()\n']]) {
    it(`should keep it for error handling in ${file}`, async () => assert.equal(silent(await select({ head: { [file]: content } })), 'kept'))
  }
  for (const file of ['logo.bin', 'skills/x/SKILL.md', 'main.go']) {
    it(`should keep it when it can't tell: ${file}`, async () => assert.equal(silent(await select({ head: { [file]: 'a\0b\n' } })), 'kept'))
  }
})

describe('select-reviewers: conditional reviewers and config', () => {
  it('should add workflow-reviewer and supply-chain-reviewer only for their files', async () => {
    const wf = picked(await select({ head: { '.github/workflows/ci.yml': 'on: push\n' } }))
    assert.ok(wf.includes('workflow-reviewer') && !wf.includes('supply-chain-reviewer'))
    const lock = picked(await select({ head: { 'pnpm-lock.yaml': 'lockfileVersion: 9\n' } }))
    assert.ok(lock.includes('supply-chain-reviewer') && !lock.includes('workflow-reviewer'))
    const neither = picked(await select({ head: { 'b.mjs': PLAIN } }))
    assert.ok(!neither.includes('workflow-reviewer') && !neither.includes('supply-chain-reviewer'))
  })
  it('should never add a default reviewer the repo list leaves out', async () => {
    const out = await select({ config: JSON.stringify({ reviewers: ['security-reviewer'] }), head: { 'b.mjs': GUARDED } })
    assert.deepEqual([out.stage1, out.stage2], [[], ['security-reviewer']])
  })
  for (const [name, config] of [['not JSON', '{'], ['a reviewers value that is no list', '{"reviewers":"x"}']]) {
    it(`should fall back and report when the base-branch config is ${name}`, async () => {
      const out = await select({ config, head: { 'b.mjs': PLAIN }, dirty: { '.claude/engineering.json': '{"reviewers":["tenancy-auditor"]}' } })
      assert.equal(silent(out), 'kept')
      assert.match(out.warnings.join(' '), /engineering\.json/)
    })
  }
})

describe('select-reviewers: the branch under review can\'t remove reviewers', () => {
  const NONE = JSON.stringify({ reviewers: [] })
  const run = async (cwd) => JSON.parse((await runNode(SCRIPT, { cwd })).stdout)
  const branch = (files) => makeRepo({ baseFiles: { '.claude/engineering.json': CONFIG, 'a.mjs': PLAIN }, headFiles: files })

  for (const base of ['feature/x', 'HEAD', '@', 'nowhere']) {
    it(`should keep every reviewer when the branch names "${base}" as its base`, async () => {
      const cwd = branch({ '.claude/engineering.json': JSON.stringify({ reviewers: [], git: { baseBranch: base } }), 'b.mjs': GUARDED })
      assert.equal(silent(await run(cwd)), 'kept')
    })
  }
  it('should read the list from origin when there is no local base branch', async () => {
    const cwd = branch({ '.claude/engineering.json': NONE, 'b.mjs': GUARDED })
    git(cwd, 'branch', '-q', '-D', 'develop')
    assert.equal(silent(await run(cwd)), 'kept')
  })
  it('should keep the defaults when the base branch has no config', async () => {
    const cwd = makeRepo({ headFiles: { '.claude/engineering.json': '{"reviewers":["tenancy-auditor"]}' } })
    assert.equal(silent(await run(cwd)), 'kept')
  })
  it('should keep every reviewer when nothing has changed', async () => assert.equal(silent(await run(branch({}))), 'kept'))
  it('should keep every reviewer when the branch names another pushed branch as its base', async () => {
    const cwd = branch({ '.claude/engineering.json': JSON.stringify({ reviewers: [], git: { baseBranch: 'other' } }) })
    git(cwd, 'push', '-q', 'origin', 'HEAD:refs/heads/other')
    git(cwd, 'branch', 'other')
    writeFiles(cwd, { 'b.mjs': PLAIN })
    assert.equal(silent(await run(cwd)), 'kept')
  })
  it('should keep every reviewer and say so when the working copy base is not a branch name', async () => {
    const cwd = branch({ '.claude/engineering.json': JSON.stringify({ git: { baseBranch: 5 } }), 'b.mjs': PLAIN })
    const out = await run(cwd)
    assert.equal(silent(out), 'kept')
    assert.match(out.warnings.join(' '), /base branch/)
  })
  it('should keep the repo-added reviewer in a repo that has no develop', async () => {
    const cwd = makeRepo({ base: 'main', baseFiles: { '.claude/engineering.json': CONFIG }, headFiles: { '.claude/engineering.json': JSON.stringify({ reviewers: [], git: { baseBranch: 'nowhere' } }) } })
    assert.equal(silent(await run(cwd)), 'kept')
  })
})

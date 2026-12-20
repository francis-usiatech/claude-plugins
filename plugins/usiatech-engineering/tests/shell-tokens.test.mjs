// The shell readers behind the guard (ESP-181): a recorded corpus of the commands the guard tests send, with what each
// reader and the guard answered for them before the readers shared a tokenizer. A decision that changes on purpose
// updates the corpus with `UPDATE_SHELL_CORPUS=1 node --test tests/shell-tokens.test.mjs`, and the diff is reviewed.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { evaluate, readOnlyCommand } from '../hooks/scripts/governance-policy.mjs'
import { withoutDataText, simpleCommands } from '../hooks/scripts/guard-command.mjs'
import { tokenAt } from '../hooks/scripts/shell-tokens.mjs'

const CORPUS = fileURLToPath(new URL('./fixtures/shell-corpus.json', import.meta.url))
// Longer texts are stored compressed (the commands) or as a hash (the results), to keep the fixture readable.
const LONG = 400
const ROOT = '/usiatech-corpus-root'

const pack = (cmd) => (cmd.length > LONG ? { gz: gzipSync(cmd).toString('base64') } : cmd)
const unpack = (c) => (typeof c === 'string' ? c : gunzipSync(Buffer.from(c.gz, 'base64')).toString('utf8'))
const short = (value) => {
  const text = JSON.stringify(value)
  return text.length > LONG ? `sha256:${createHash('sha256').update(text).digest('hex')}` : value
}

const MATRIX = {
  default: {},
  protectedBranch: { branch: 'main' },
  trustedDeletes: { cfg: { governance: { trustedDeletePaths: ['dist', 'apps/web/.next', '**/dist'] } } },
  bypass: { cfg: { governance: { bypass: true } } },
  movedCwd: { cwd: `${ROOT}/.claude/hooks` },
}

// "allow", "ask" or "deny", with "!" for a fixed ask, which governance.bypass can't let through.
const decide = async (command, tool, { cfg = {}, branch = 'feat/x', cwd = ROOT }) => {
  const git = { currentBranch: () => branch, isTracked: () => false, linkedWorktree: () => null }
  const r = await evaluate({ tool_name: tool, tool_input: { command }, cwd }, { root: ROOT, cfg, git, pathApi: path.posix, caseInsensitive: false })
  return `${r?.decision ?? 'allow'}${r?.fixed ? '!' : ''}`
}

const answers = async (cmd, tool) => {
  const bash = tool === 'Bash'
  const blanked = withoutDataText(cmd, tool)
  const moved = withoutDataText(cmd, tool, true)
  const decisions = {}
  for (const [name, opts] of Object.entries(MATRIX)) decisions[name] = await decide(cmd, tool, opts)
  return {
    blanked: blanked === cmd ? null : short(blanked),
    moved: moved === blanked ? null : short(moved),
    split: short(simpleCommands(cmd, bash)),
    readOnly: readOnlyCommand(cmd, tool),
    decisions: Object.values(decisions).join(' '),
  }
}

const read = () => JSON.parse(readFileSync(CORPUS, 'utf8'))

describe('shell readers: the recorded corpus (ESP-181, AC14)', () => {
  it('should answer every recorded command as before, for Bash and PowerShell', async () => {
    const corpus = read()
    assert.ok(corpus.length > 600, `only ${corpus.length} commands`)
    const changed = []
    for (const entry of corpus) {
      const cmd = unpack(entry.cmd)
      for (const tool of ['Bash', 'PowerShell']) {
        const now = await answers(cmd, tool)
        if (process.env.UPDATE_SHELL_CORPUS) entry[tool] = now
        else if (JSON.stringify(now) !== JSON.stringify(entry[tool])) changed.push({ cmd: cmd.slice(0, 200), tool, was: entry[tool], now })
      }
    }
    if (process.env.UPDATE_SHELL_CORPUS) writeFileSync(CORPUS, `[\n${corpus.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`)
    assert.deepEqual(changed, [])
  })
})

// Every token from the start of a command, as [type, text] pairs.
const tokens = (cmd, bash = true) => {
  const out = []
  for (let i = 0; i < cmd.length;) {
    const token = tokenAt(cmd, i, bash)
    assert.ok(token.end > i && token.end <= cmd.length, `token at ${i} ends at ${token.end}`)
    out.push([token.type, cmd.slice(i, token.end)])
    i = token.end
  }
  return out
}

describe('shell tokenizer (ESP-181)', () => {
  it('should read quotes, escapes and heredoc operators as one token each', () => {
    assert.deepEqual(tokens(`a 'b;c' "d\\"e" \\; <<<x <<E`), [
      ['char', 'a'], ['char', ' '], ['single', "'b;c'"], ['char', ' '], ['double', '"d\\"e"'], ['char', ' '], ['escape', '\\;'], ['char', ' '],
      ['herestring', '<<<'], ['char', 'x'], ['char', ' '], ['heredoc', '<<'], ['char', 'E'],
    ])
  })

  it('should treat a backslash as an ordinary character outside Bash', () => {
    assert.deepEqual(tokens(`\\"a\\"`, false), [['char', '\\'], ['double', '"a\\"']])
  })

  it('should mark an unterminated quote as open and take the rest of the command', () => {
    for (const cmd of [`'ab`, `"ab`, `"ab\\"`, `"ab\\`]) {
      const token = tokenAt(cmd, 0, true)
      assert.equal(token.closed, false, cmd)
      assert.equal(token.end, cmd.length, cmd)
    }
  })

  it('should give back every recorded command when its tokens are joined', () => {
    for (const entry of read()) {
      const cmd = unpack(entry.cmd)
      for (const bash of [true, false]) assert.equal(tokens(cmd, bash).map(([, text]) => text).join(''), cmd)
    }
  })

  it('should read 16 KB of quotes, escapes or heredoc operators, with both readers, within 1 s', () => {
    for (const unit of ["'", '"', "''", '""', '\\', '\\"', '<<', '<<<', '<<E\n', '"$(cat <<E\n']) {
      const cmd = unit.repeat(Math.ceil(16384 / unit.length)).slice(0, 16384)
      const started = performance.now()
      for (const tool of ['Bash', 'PowerShell']) {
        tokens(cmd, tool === 'Bash')
        withoutDataText(`grep ${cmd}`.slice(0, 16384), tool)
        simpleCommands(cmd, tool === 'Bash')
      }
      assert.ok(performance.now() - started < 1000, `${JSON.stringify(unit)} took ${Math.round(performance.now() - started)} ms`)
    }
  })
})

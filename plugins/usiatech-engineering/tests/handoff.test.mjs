// The handoff hook (ESP-177): a note above the context threshold, an unattended mode the user asks for, and the note
// put back after compaction.
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFileSync, symlinkSync, utimesSync } from 'node:fs'
import { makeRepo, tempDir, cleanupTempDirs, writeFiles, runNode, PLUGIN_ROOT } from './helpers.mjs'

after(cleanupTempDirs)

const SCRIPT = path.join(PLUGIN_ROOT, 'hooks', 'scripts', 'handoff.mjs')
const NOTE = '.claude/plans/active.state.md'

const usage = (tokens) => JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: tokens } } })
const BOUNDARY = JSON.stringify({ type: 'system', subtype: 'compact_boundary' })

// A project with a threshold of 1000 tokens, its own temp folder for hook state, and a transcript.
const setup = ({ records = [usage(5000)], note, threshold = 1000 } = {}) => {
  const root = makeRepo({ headFiles: { '.claude/engineering.json': JSON.stringify({ session: { contextAdvisoryTokens: threshold } }) } })
  if (note) writeFiles(root, { [NOTE]: note })
  const tmp = tempDir('usiatech-handoff-')
  writeFiles(tmp, { 'transcript.jsonl': `${records.join('\n')}\n` })
  const transcript = path.join(tmp, 'transcript.jsonl')
  const env = { TMPDIR: tmp, TMP: tmp, TEMP: tmp, CLAUDE_PROJECT_DIR: root }
  const hook = async (event, extra = {}) => {
    const input = JSON.stringify({ hook_event_name: event, session_id: 's-1', transcript_path: transcript, cwd: root, ...extra })
    const r = await runNode(SCRIPT, { cwd: root, env, input })
    assert.equal(r.code, 0, r.stderr)
    return r.stdout.trim() ? JSON.parse(r.stdout) : null
  }
  const context = async (event, extra) => (await hook(event, extra))?.hookSpecificOutput?.additionalContext ?? null
  return { root, tmp, transcript, records, hook, context }
}

const skillCall = (skill) => ({ tool_calls: [{ tool_name: 'Skill', tool_input: { skill } }] })
const TYPED = { prompt: '/unattended' }

// Turns unattended mode on as the user does, then writes the run's note.
const unattendedRun = async (note) => {
  const s = setup({ records: [usage(10)] })
  await s.hook('UserPromptSubmit', TYPED)
  if (note) writeFiles(s.root, { [NOTE]: note })
  return s
}

describe('handoff hook: above the threshold (ESP-177, AC1, AC2)', () => {
  it('should ask once for a note with the three headings and suggest a new session', async () => {
    const s = setup()
    const first = await s.context('PostToolBatch')
    assert.match(first, /active\.state\.md/)
    for (const heading of ['## Progress', '## Next step', '## Plan forward']) assert.ok(first.includes(heading), heading)
    assert.match(first, /new session/)
  })

  it('should remind once when the note was not written, then stay quiet', async () => {
    const s = setup()
    await s.context('PostToolBatch')
    assert.match(await s.context('UserPromptSubmit', { prompt: 'go on' }), /not been written/)
    assert.equal(await s.context('PostToolBatch'), null)
  })

  it('should not remind when the note was written after it asked', async () => {
    const s = setup()
    await s.context('PostToolBatch')
    writeFiles(s.root, { [NOTE]: 'written' })
    const later = new Date(Date.now() + 5000)
    utimesSync(path.join(s.root, NOTE), later, later)
    assert.equal(await s.context('PostToolBatch'), null)
  })

  it('should print nothing at or below the threshold, or for a subagent', async () => {
    assert.equal(await setup({ records: [usage(1000)] }).hook('PostToolBatch'), null)
    assert.equal(await setup().hook('PostToolBatch', { agent_id: 'a-1' }), null)
  })

  it('should not count a subagent call recorded in the transcript', async () => {
    const sidechain = JSON.stringify({ type: 'assistant', isSidechain: true, message: { usage: { input_tokens: 5000 } } })
    assert.equal(await setup({ records: [usage(10), sidechain] }).hook('PostToolBatch'), null)
  })

  it('should not count usage recorded before a compact boundary', async () => {
    assert.equal(await setup({ records: [usage(5000), BOUNDARY] }).hook('PostToolBatch'), null)
    assert.match(await setup({ records: [usage(5000), BOUNDARY, usage(2000)] }).context('PostToolBatch'), /new session/)
  })
})

describe('handoff hook: unattended runs (ESP-177, AC3)', () => {
  const assertUnattended = (context) => {
    assert.match(context, /unattended run/)
    assert.match(context, /ask the user nothing/)
    assert.match(context, /approves nothing/)
    assert.doesNotMatch(context, /suggest to the user/)
  }
  const assertAttended = (context) => {
    assert.match(context, /suggest to the user/)
    assert.doesNotMatch(context, /unattended run/)
  }

  it('should tell Claude to run the skill when the user asks in words', async () => {
    const context = await setup({ records: [usage(10)] }).context('UserPromptSubmit', { prompt: 'run this overnight' })
    assert.match(context, /invoke the usiatech-engineering:unattended skill/)
  })

  it('should forget the words once the next message does not use them', async () => {
    const s = setup({ records: [usage(10)] })
    await s.hook('UserPromptSubmit', { prompt: 'why did the nightly build fail?' })
    await s.hook('UserPromptSubmit', { prompt: 'fix it' })
    const out = await s.hook('PostToolBatch', skillCall('usiatech-engineering:unattended'))
    assert.match(out.systemMessage, /NOT on/)
    assert.equal(await s.hook('SessionStart', { source: 'compact' }), null)
  })

  it('should end the run at the next message of the user, and say so', async () => {
    const s = await unattendedRun('## Next step\nT3')
    const out = await s.hook('UserPromptSubmit', { prompt: 'what is the status?' })
    assert.match(out.systemMessage, /ended/)
    assert.equal(await s.hook('SessionStart', { source: 'compact' }), null)
  })

  it('should end the run on a message that names the mode to stop it', async () => {
    const s = await unattendedRun('## Next step\nT3')
    assert.match((await s.hook('UserPromptSubmit', { prompt: 'stop the unattended run, I am back' })).systemMessage, /ended/)
    assert.equal(await s.hook('SessionStart', { source: 'compact' }), null)
  })

  it('should end the run on a message that is pasted markup', async () => {
    const s = await unattendedRun('## Next step\nT3')
    assert.match((await s.hook('UserPromptSubmit', { prompt: '<div>what is this?</div>' })).systemMessage, /ended/)
  })

  it('should tell the user when the mode turns on', async () => {
    assert.match((await setup({ records: [usage(10)] }).hook('UserPromptSubmit', TYPED)).systemMessage, /is on/)
  })

  it('should not end the run on text Claude Code adds itself', async () => {
    const s = await unattendedRun('## Next step\nT3')
    assert.equal(await s.hook('UserPromptSubmit', { prompt: '<task-notification>done</task-notification>' }), null)
    assert.match(await s.context('SessionStart', { source: 'compact' }), /T3/)
  })

  it('should register the hook for the three events it reads', () => {
    const { hooks } = JSON.parse(readFileSync(path.join(PLUGIN_ROOT, 'hooks', 'hooks.json'), 'utf8'))
    for (const event of ['PostToolBatch', 'UserPromptSubmit', 'SessionStart']) assert.ok(JSON.stringify(hooks[event]).includes('hooks/scripts/handoff.mjs'), event)
  })

  it('should ask the user nothing after the typed command', async () => {
    const context = await setup().context('UserPromptSubmit', { prompt: '/usiatech-engineering:unattended' })
    assert.ok(context)
    assertUnattended(context)
  })

  it('should ask the user nothing after the user asks in words and the skill runs', async () => {
    const s = setup({ records: [usage(10)] })
    await s.hook('UserPromptSubmit', { prompt: 'run this overnight' })
    writeFiles(s.tmp, { 'transcript.jsonl': `${usage(5000)}\n` })
    const context = await s.context('PostToolBatch', skillCall('usiatech-engineering:unattended'))
    assert.ok(context)
    assertUnattended(context)
  })

  it('should not let a skill call turn the mode on when the user never asked', async () => {
    const s = setup()
    const context = await s.context('PostToolBatch', skillCall('usiatech-engineering:unattended'))
    assert.ok(context)
    assertAttended(context)
  })

  it('should not take another skill, or a mention of the command, as the request', async () => {
    const s = setup({ records: [usage(10)] })
    await s.hook('UserPromptSubmit', { prompt: 'what does /unattended do?' })
    writeFiles(s.tmp, { 'transcript.jsonl': `${usage(5000)}\n` })
    const context = await s.context('PostToolBatch', skillCall('usiatech-engineering:verify'))
    assert.ok(context)
    assertAttended(context)
  })

  it('should put the note back after a compaction, only in an unattended run', async () => {
    const unattended = await unattendedRun('## Next step\ncarry on with T3')
    const context = await unattended.context('SessionStart', { source: 'compact' })
    assert.match(context, /carry on with T3/)
    assert.match(context, /approves nothing/)
    assert.equal(await unattended.hook('SessionStart', { source: 'startup' }), null)

    const attended = setup({ note: 'secret plan' })
    assert.equal(await attended.hook('SessionStart', { source: 'compact' }), null)
  })

  it('should not restore a note written before this run began', async () => {
    const s = await unattendedRun('left over from another task')
    const old = new Date(Date.now() - 3600000)
    utimesSync(path.join(s.root, NOTE), old, old)
    const context = await s.context('SessionStart', { source: 'compact' })
    assert.doesNotMatch(context, /another task/)
    assert.match(context, /not been written in this run/)
  })

  it('should not follow a note that is a link', async (t) => {
    if (process.platform === 'win32') return t.skip('a file link needs a privilege on Windows')
    const s = await unattendedRun()
    writeFiles(s.tmp, { 'secret.txt': 'secret value' })
    writeFiles(s.root, { '.claude/plans/keep': '' })
    symlinkSync(path.join(s.tmp, 'secret.txt'), path.join(s.root, NOTE))
    assert.doesNotMatch(await s.context('SessionStart', { source: 'compact' }), /secret value/)
  })

  it('should keep the restored note under the hook output limit', async () => {
    const s = await unattendedRun('x'.repeat(50000))
    const context = await s.context('SessionStart', { source: 'compact' })
    assert.ok(context.length < 10000, `${context.length}`)
    assert.match(context, /cut short/)
  })

  it('should ask again for the note in the cycle after a compaction', async () => {
    const s = setup()
    await s.context('PostToolBatch')
    await s.hook('SessionStart', { source: 'compact' })
    const again = await s.context('PostToolBatch')
    assert.match(again, /## Progress/)
    assert.doesNotMatch(again, /not been written/)
  })
})

describe('handoff hook: it never blocks', () => {
  it('should exit 0 and say why when it cannot read the transcript', async () => {
    const s = setup()
    const out = await s.hook('PostToolBatch', { transcript_path: s.tmp })
    assert.match(out.systemMessage, /handoff/)
  })

  it('should show a bad threshold setting once instead of silently using the default', async () => {
    const s = setup({ threshold: '150k' })
    assert.match((await s.hook('PostToolBatch'))?.systemMessage ?? '', /contextAdvisoryTokens/)
    assert.equal(await s.hook('PostToolBatch'), null)
  })

  it('should print nothing for input without a session id', async () => {
    assert.equal(await setup().hook('PostToolBatch', { session_id: undefined }), null)
  })
})

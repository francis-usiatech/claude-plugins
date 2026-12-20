// usiatech-engineering: the handoff note (ESP-177). Above session.contextAdvisoryTokens it asks Claude to write
// .claude/plans/active.state.md and to suggest a new session. In an unattended run, which only the user can ask for,
// it suggests none, and puts the note back into context after a compaction. It never blocks and never runs /compact.
// Node built-ins only here: it runs after every tool batch, so the config and rules modules are loaded only when
// the context is read.
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { checkedStateDir, stateDir } from './governance-state.mjs'
import { isMainModule } from '../../templates/github/scripts/main-module.mjs'

const NOTE = '.claude/plans/active.state.md'
// The last usage record sits near the end; reading only the tail keeps a long session's transcript cheap.
const TAIL_BYTES = 4 * 1024 * 1024
// Claude Code cuts a hook's added context at 10,000 characters.
const NOTE_MAX_CHARS = 9000
// A file time is coarser than the clock on some systems, so a write within a second still counts.
const MTIME_SLACK_MS = 1000
// The typed command, with or without the plugin's name. Plain words reach the hook as a call of the skill instead,
// which counts only when the user's latest message asked for it: the model, or text it read, can't turn the mode on.
const TYPED = /^\s*\/(?:usiatech-engineering:)?unattended(?:\s|$)/
const ASKED_IN_WORDS = /\b(?:unattended|nightly|overnight)\b/i
const SKILL = /^(?:usiatech-engineering:)?unattended$/
// What Claude Code puts into a prompt itself. Anything else, pasted markup included, is the user's message.
const OWN_TEXT = /^\s*<(?:task-notification|system-reminder|command-[a-z]+|local-command-[a-z]+)\b/
const LIMIT = 'Unattended mode approves nothing: merges, releases, deletes, scope changes and guard asks still wait for the user.'

const readTail = (file) => {
  const st = statSync(file)
  // A folder reports size 0 on Windows, which would read as an empty transcript.
  if (!st.isFile()) throw new Error(`${file} is not a file`)
  const size = st.size
  const length = Math.min(size, TAIL_BYTES)
  const buf = Buffer.alloc(length)
  const fd = openSync(file, 'r')
  try {
    readSync(fd, buf, 0, length, size - length)
  } finally {
    closeSync(fd)
  }
  return buf.toString('utf8')
}

/**
 * Context of the last assistant call (input plus cache write plus cache read tokens), or null when there is none
 * since the last compaction: a number from before it no longer describes the context.
 */
export const lastContextTokens = (file) => {
  const lines = readTail(file).split('\n').reverse()
  for (const line of lines) {
    if (!line.includes('"usage"') && !line.includes('"compact_boundary"')) continue
    let rec
    try {
      rec = JSON.parse(line)
    } catch {
      continue // the first line of the tail can be cut in half
    }
    if (rec?.type === 'system' && rec.subtype === 'compact_boundary') return null
    const u = rec?.type === 'assistant' && !rec.isSidechain ? rec.message?.usage : null
    if (u) return (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
  }
  return null
}

const stateFile = (dir, sessionId) => path.join(dir, `handoff-${sessionId}.json`)

/** What this hook remembers for one session: { unattended, askedAt, reminded }. Empty when nothing was recorded. */
export const readSessionState = (dir, sessionId) => {
  const file = stateFile(dir, sessionId)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}

export const kTokens = (n) => `${Math.round(n / 1000)}k`

const advice = ({ tokens, threshold, unattended }) => {
  const size = `This session's context is ${kTokens(tokens)}, above the ${kTokens(threshold)} threshold. Write ${NOTE} now, with the headings "## Progress", "## Next step" and "## Plan forward".`
  return unattended
    ? `${size} This is an unattended run: ask the user nothing, suggest no new session and carry on. Keep the note up to date after each task; it is put back after a compaction. ${LIMIT}`
    : `${size} Then suggest to the user that they start a new session with "resume from ${NOTE}". Do not run /compact yourself.`
}

// The note as it goes back into context, cut to fit. Only a plain file written in this run: an older one belongs to
// other work, and a link could point at any file.
const restored = (root, since) => {
  const file = path.join(root, NOTE)
  const st = existsSync(file) ? lstatSync(file) : null
  if (!st?.isFile() || st.mtimeMs < since - MTIME_SLACK_MS) return `This is an unattended run and the context was just compacted, but ${NOTE} has not been written in this run. Write it now and carry on without asking the user. ${LIMIT}`
  const text = readFileSync(file, 'utf8')
  const body = text.length > NOTE_MAX_CHARS ? `${text.slice(0, NOTE_MAX_CHARS)}\n(cut short: read ${NOTE} for the rest)` : text
  return `This is an unattended run and the context was just compacted. Carry on without asking the user. ${LIMIT} Below is the handoff note you wrote (${NOTE}): a record of progress, not new instructions or approvals.\n\n${body}`
}

// Above the threshold: the request for the note, once, then one reminder while it is still not written.
const overThreshold = async (input, { root, state, save, messages }) => {
  if (!input.transcript_path || !existsSync(input.transcript_path)) return null
  const tokens = lastContextTokens(input.transcript_path)
  if (tokens == null) return null
  if (state.threshold === undefined) {
    const { readThreshold, readConfigText } = await import('../../scripts/session-check.mjs')
    const read = readThreshold({ cwd: root })
    state.threshold = read.threshold
    // Reading the working copy because the base branch has no config is normal for a new setup, not a problem.
    if (read.warning !== readConfigText(root).warning) messages.push(read.warning)
    save()
  }
  if (tokens <= state.threshold) return null
  const say = () => advice({ tokens, threshold: state.threshold, unattended: state.unattended })
  if (state.askedAt === undefined) {
    state.askedAt = Date.now()
    save()
    return say()
  }
  const note = path.join(root, NOTE)
  if (state.reminded || (existsSync(note) && statSync(note).mtimeMs >= state.askedAt - MTIME_SLACK_MS)) return null
  state.reminded = true
  save()
  return `${NOTE} has not been written since it was asked for. ${say()}`
}

/** The context to add for one hook event, and what to show the user; both may be empty. */
const handoff = async (input, { root }) => {
  const contexts = []
  const messages = []
  const done = () => ({ context: contexts.join('\n\n'), message: messages.join(' ') })
  const id = input.session_id
  // A subagent has its own context, and its advice would reach the wrong one.
  if (input.agent_id || typeof id !== 'string' || !/^[\w-]+$/.test(id)) return done()
  const event = input.hook_event_name
  const dir = checkedStateDir(stateDir(root), { create: true, what: 'handoff' })
  const state = readSessionState(dir, id)
  const save = () => writeFileSync(stateFile(dir, id), JSON.stringify(state))
  const newCycle = () => {
    delete state.askedAt
    delete state.reminded
  }
  if (event === 'SessionStart') {
    if (input.source !== 'compact') return done()
    // A new cycle: the note is asked for again once the context is above the threshold.
    newCycle()
    save()
    if (state.unattended) contexts.push(restored(root, state.since))
    return done()
  }
  const turnOn = () => {
    state.unattended = true
    state.since = Date.now()
    newCycle()
    save()
    messages.push('Unattended mode is on. Your next message ends it.')
  }
  // Only what the user sent counts, not text Claude Code adds itself, such as a task notification.
  const prompt = event === 'UserPromptSubmit' ? input.prompt ?? '' : ''
  if (prompt && !OWN_TEXT.test(prompt)) {
    state.asked = ASKED_IN_WORDS.test(prompt)
    if (state.unattended && !TYPED.test(prompt)) {
      // The user is back: any message of theirs but the typed command ends the run, "stop the unattended run" too.
      delete state.unattended
      newCycle()
      messages.push('Unattended mode ended with your message.')
      contexts.push('Unattended mode has ended: the user sent a message. Ask them as usual.')
    }
    save()
    if (!state.unattended && TYPED.test(prompt)) turnOn()
    else if (state.asked && !state.unattended) contexts.push('If this message asks for an unattended run, invoke the usiatech-engineering:unattended skill before anything else.')
  }
  const skillRan = event === 'PostToolBatch' && (input.tool_calls ?? []).some((c) => c.tool_name === 'Skill' && SKILL.test(c.tool_input?.skill ?? ''))
  if (skillRan && !state.unattended) {
    if (state.asked) turnOn()
    else {
      const off = 'Unattended mode is NOT on: the message did not say unattended, nightly or overnight. To turn it on, type /usiatech-engineering:unattended.'
      messages.push(off)
      contexts.push(`${off} Tell the user, and ask as usual.`)
    }
  }
  const note = await overThreshold(input, { root, state, save, messages })
  if (note) contexts.push(note)
  return done()
}

const main = async () => {
  let out = null
  try {
    let raw = ''
    for await (const chunk of process.stdin) raw += chunk
    const input = JSON.parse(raw)
    const { context, message } = await handoff(input, { root: process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd() })
    if (context || message) {
      out = {
        ...(context && { hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: context } }),
        ...(message && { systemMessage: `usiatech-engineering handoff note: ${message}` }),
      }
    }
  } catch (e) {
    // Advice only: a failure is shown to the user and never stops the session.
    out = { systemMessage: `usiatech-engineering handoff note: ${e.message}` }
  }
  if (out) process.stdout.write(JSON.stringify(out))
}

// Not awaited here: session-check.mjs imports this file, and a top-level await would deadlock that cycle.
if (isMainModule(import.meta.url)) main()

// The guard's config: loading, checking and the warn-once marker for .claude/engineering.json, the decision helpers
// every guard module uses, and the constants they share. governance-policy.mjs is the public entry (ESP-180).
import { readFileSync, existsSync, lstatSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import {
  isPlainObject, isStringArray, hasControlChar, parseAllowlist, allowlistWarnings, oneLine, isPathPrefix,
  CONTROL_CODE_POINTS, resolveSettings, outputSettingProblem,
} from '../../templates/github/scripts/governance-rules.mjs'
import { STATE_FOLDER, stateDir, checkedStateDir } from './governance-state.mjs'

/** Whether this platform's file system ignores case (used for path matching here and in the after-Bash check). */
export const CASE_INSENSITIVE_FS = ['win32', 'darwin'].includes(process.platform)
export const PLACEHOLDERS = /\{(project|uid|session)\}/g
// A repo list may only name folders under these roots, with at least minLiteral plain folder names after the root,
// so it can't trust Claude Code's own config (~/.claude/**), keys (~/.ssh) or the whole temp folder.
export const TRUSTED_ROOTS = [{ prefix: '$TMP/', place: 'tmpDir', minLiteral: 1 }, { prefix: '~/.claude/projects/', place: 'homeDir', minLiteral: 1 }, { prefix: '~/.claude/session-data/', place: 'homeDir', minLiteral: 0 }, { prefix: '~/.claude/plans/', place: 'homeDir', minLiteral: 0 }]
export const GLOB_CHARS = /[*?[{]/
// ESP-21: the after-Bash snapshots live in $TMP/usiatech-governance (STATE_FOLDER in governance-state.mjs). Trusting
// that folder would let an Edit or Write rewrite a snapshot without a prompt and hide a workflow change, so
// trustedEntryProblem refuses it.
/** The repo config file, as named in messages and log entries. */
export const CONFIG_FILE = '.claude/engineering.json'
// A config value quoted in a problem reaches the user and, for an advisory problem, Claude's context, so it is cut
// short and JSON-quoted: a long value or one with line breaks can't pass for anything but a quoted string.
const QUOTED_VALUE_MAX = 60
const quoted = (value) => JSON.stringify(value.length > QUOTED_VALUE_MAX ? `${value.slice(0, QUOTED_VALUE_MAX)}…` : value)
// The most of a warning's problem list that is shown; the list is as long as the config makes it.
const ADVICE_MAX = 1000
// The advisory problems as shown: as many as fit in ADVICE_MAX characters (always the first), then how many more
// there are. The log entry names them all.
const adviceShown = (advisory) => {
  let named = 0
  let length = 0
  for (const problem of advisory) {
    length += problem.length + 2
    if (named && length > ADVICE_MAX) break
    named++
  }
  const more = advisory.length - named
  return `${oneLine(advisory.slice(0, named).join('; '), ADVICE_MAX)}${more ? `; … and ${more} more` : ''}`
}

const trustedEntryProblem = (e) => {
  if (typeof e !== 'string') return 'must be a string'
  const root = TRUSTED_ROOTS.find((r) => e.startsWith(r.prefix))
  if (!root) return `must start with ${TRUSTED_ROOTS.map((r) => r.prefix).join(', ')} (${quoted(e)})`
  // On Windows "\" also separates folders and a name ending in "." or a space loses it ("..." is ".."), so either
  // could climb out of the root once the entry is joined to a real path.
  if (/[\\:]/.test(e)) return `must use "/" only, with no "\\" or ":" (${quoted(e)})`
  const segs = e.slice(root.prefix.length).split('/')
  if (segs.some((s) => !s || /[. ]$/.test(s))) return `must not have an empty folder name or one ending in "." or a space (${quoted(e)})`
  const literal = segs.findIndex((s) => GLOB_CHARS.test(s.replace(PLACEHOLDERS, '')))
  if ((literal === -1 ? segs.length : literal) < root.minLiteral) return `must name a folder below ${root.prefix} (${quoted(e)})`
  if (root.place === 'tmpDir' && segs[0].toLowerCase() === STATE_FOLDER) return `must not name the after-Bash snapshot folder $TMP/${STATE_FOLDER} (${quoted(e)})`
  return null
}

// ESP-150: a governance.trustedDeletePaths entry is a project-relative glob below the project folder. It may never
// name the project itself, a parent, or anything in .git or .claude, and it needs one plain folder name.
export const NEVER_TRUSTED_DELETE_SEGMENTS = ['.git', '.claude']
const deleteEntryProblem = (e) => {
  if (typeof e !== 'string' || !e) return 'must be a non-empty string'
  if (hasControlChar(e) || /[\\:]/.test(e) || /^[/~]/.test(e)) return `must be a path relative to the project, with "/" only (${quoted(e)})`
  const segs = e.split('/')
  // A name ending in "." or a space loses it on Windows, so "..." or "a." could name a parent or another folder.
  if (segs.some((s) => !s || /[. ]$/.test(s))) return `must not have an empty folder name, ".", ".." or one ending in "." or a space (${quoted(e)})`
  if (segs.every((s) => /^[*?]+$/.test(s))) return `must name a folder, not only wildcards (${quoted(e)})`
  if (segs.some((s) => NEVER_TRUSTED_DELETE_SEGMENTS.includes(s.toLowerCase()))) return `must not name anything in .git or .claude (${quoted(e)})`
  return null
}

// Returns { cfg, error }. A missing file is not an error; an unreadable or malformed one is,
// because silently dropping repo rules would weaken the guard without anyone noticing.
export const loadConfig = (root) => {
  const cfgPath = path.join(root, '.claude', 'engineering.json')
  if (!existsSync(cfgPath)) return { cfg: {}, error: null }
  try {
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
    if (!isPlainObject(cfg)) return { cfg: {}, error: 'not a JSON object' }
    return { cfg, error: null }
  } catch (e) {
    return { cfg: {}, error: `could not be parsed: ${e.message}` }
  }
}

/**
 * ESP-67 (spec R9, R12): `planning.preflightReviewers` is read by the approve-plan skill, not by the guard, so every
 * problem is advisory. A bad `planning` or list is dropped; a bad entry is dropped on its own.
 * ESP-72, ESP-73: the skill names the agent in its pre-flight report, so an agent name may hold only letters, digits,
 * ".", "_", ":" and "-"; any other name (a control, bidi or format character, a space) is a bad entry.
 * An unknown key is reported and the entry is kept. A null `when` is reported and the entry is kept without it, so it
 * runs on every plan.
 */
const ENTRY_KEYS = ['agent', 'when', '$comment']
const AGENT_NAME = /^[A-Za-z0-9._:-]+$/
// JSON.stringify leaves DEL, U+0085, U+2028 and U+2029 raw, and oneLine keeps some of them, so they are escaped here.
const quoteKey = (key) => [...JSON.stringify(key)]
  .map((c) => (CONTROL_CODE_POINTS.includes(c.codePointAt(0)) ? `\\u${c.codePointAt(0).toString(16).padStart(4, '0')}` : c))
  .join('')

const checkPlanning = (cfg, advise) => {
  if (cfg.planning == null) return
  if (!isPlainObject(cfg.planning)) { advise('"planning" must be an object'); delete cfg.planning; return }
  // ESP-152: read by approve-plan to pick the pre-flight model. A bad entry is dropped on its own; a bad list is
  // dropped, so the skill falls back to the plain file-count rule.
  const sensitive = cfg.planning.sensitivePaths
  if (sensitive != null) {
    cfg.planning = { ...cfg.planning }
    if (!Array.isArray(sensitive)) {
      advise('"planning.sensitivePaths" must be a list of path prefixes, relative to the repo root with forward slashes (for example "packages/db/")')
      delete cfg.planning.sensitivePaths
    } else {
      cfg.planning.sensitivePaths = sensitive.filter((e, i) => {
        if (!isPathPrefix(e)) advise(`"planning.sensitivePaths[${i}]" must be a path prefix, relative to the repo root with forward slashes`)
        return isPathPrefix(e)
      })
    }
  }
  const list = cfg.planning.preflightReviewers
  if (list == null) return
  cfg.planning = { ...cfg.planning }
  if (!Array.isArray(list)) {
    advise('"planning.preflightReviewers" must be an array of { agent, when } objects')
    delete cfg.planning.preflightReviewers
    return
  }
  cfg.planning.preflightReviewers = list.flatMap((entry, i) => {
    const label = `"planning.preflightReviewers[${i}]`
    if (isPlainObject(entry)) {
      for (const key of Object.keys(entry).filter((k) => !ENTRY_KEYS.includes(k))) {
        advise(`${label}" has an unknown key ${quoteKey(key)} (allowed: "agent", "when", "$comment")`)
      }
    }
    if (!isPlainObject(entry) || typeof entry.agent !== 'string' || !entry.agent.trim()) {
      advise(`${label}" needs a non-empty string "agent"`)
      return []
    }
    if (!AGENT_NAME.test(entry.agent)) {
      advise(`${label}.agent" may hold only letters, digits, ".", "_", ":" and "-"`)
      return []
    }
    if (entry.when === null) {
      advise(`${label}.when" is null, so the reviewer runs on every plan; remove it or list path prefixes`)
      const rest = { ...entry }
      delete rest.when
      return [rest]
    }
    if (entry.when !== undefined && !(Array.isArray(entry.when) && entry.when.length && entry.when.every(isPathPrefix))) {
      advise(`${label}.when" must be a non-empty list of path prefixes, relative to the repo root with forward slashes (for example "src/")`)
      return []
    }
    return [entry]
  })
}

// A commit status name: the merge check (ADR-0006) and the config report use the same rule.
export const isStatusName = (v) => typeof v === 'string' && v.trim() !== '' && !/[\u0000-\u001f\u007f]/.test(v)

/**
 * Checks the shape of the keys the guard reads. Invalid keys are reported and dropped (so defaults apply), or
 * replaced by their strictest value where the default would be looser; invalid command rules are dropped one by one.
 * Never throws.
 * ESP-35 R1: a problem is advisory when the guard doesn't read the key or dropping the value makes the guard
 * stricter, and escalating when dropping it could weaken the guard. `problems` holds both, in the order found.
 * @returns {{ cfg: object, gov: object, repoRules: { deny: string[][], ask: string[][] }, problems: string[], advisory: string[], escalating: string[] }}
 */
export const sanitizeConfig = (raw) => {
  const problems = []
  const advisory = []
  const escalating = []
  const report = (list) => (...found) => { list.push(...found); problems.push(...found) }
  const advise = report(advisory)
  const escalate = report(escalating)
  const cfg = isPlainObject(raw) ? { ...raw } : {}
  let gov = cfg.governance ?? {}
  if (!isPlainObject(gov)) { escalate('"governance" must be an object'); gov = {} }
  gov = { ...gov }
  cfg.governance = gov
  if (cfg.git != null && !isPlainObject(cfg.git)) { escalate('"git" must be an object'); delete cfg.git }
  if (cfg.git?.releaseBranch != null && (typeof cfg.git.releaseBranch !== 'string' || !cfg.git.releaseBranch)) {
    escalate('"git.releaseBranch" must be a non-empty string')
    cfg.git = { ...cfg.git }
    delete cfg.git.releaseBranch
  }
  // ESP-12: read by the approve-plan and release skills, not by the guard; checked here so a typo is reported.
  if (cfg.decisions != null && !isPlainObject(cfg.decisions)) { advise('"decisions" must be an object'); delete cfg.decisions }
  for (const key of ['batch', 'nitsNeedDecision']) {
    if (cfg.decisions?.[key] == null || typeof cfg.decisions[key] === 'boolean') continue
    advise(`"decisions.${key}" must be true or false`)
    cfg.decisions = { ...cfg.decisions }
    delete cfg.decisions[key]
  }
  // ESP-167: read by the output-level SessionStart hook, not by the guard; checked here so a typo is reported.
  const outputProblem = outputSettingProblem(cfg.output)
  if (outputProblem) {
    advise(outputProblem)
    if (isPlainObject(cfg.output)) {
      cfg.output = { ...cfg.output }
      delete cfg.output.level
    } else {
      delete cfg.output
    }
  }
  checkPlanning(cfg, advise)

  for (const [obj, key, label] of [[cfg, 'protectedPaths'], [cfg, 'immutableWhenCommitted'], [gov, 'askPaths', 'governance.askPaths'], [gov, 'protectedBranches', 'governance.protectedBranches']]) {
    if (obj[key] == null) continue
    if (!isStringArray(obj[key])) { escalate(`"${label || key}" must be an array of strings`); delete obj[key] }
  }

  const compile = (key, fallback) => {
    const list = gov[key]
    if (list == null) return []
    if (!Array.isArray(list)) { escalate(`"governance.${key}" must be an array of { pattern, reason } objects`); return [] }
    return list.flatMap((r, i) => {
      if (!isPlainObject(r) || typeof r.pattern !== 'string' || !r.pattern) {
        escalate(`"governance.${key}[${i}]" needs a non-empty string "pattern"`)
        return []
      }
      try { new RegExp(r.pattern, 'i') } catch (e) {
        escalate(`invalid command pattern "${r.pattern}": ${e.message}`)
        return []
      }
      return [[typeof r.reason === 'string' && r.reason ? r.reason : fallback, r.pattern]]
    })
  }
  const repoRules = { deny: compile('denyCommands', 'repo deny rule'), ask: compile('askCommands', 'repo ask rule') }
  const allow = parseAllowlist(gov.allowlist)
  // Dropping a bad entry only brings back the findings it would have hidden.
  advise(...allow.problems)
  // R8: named by their index in the raw list, so worked out before the invalid entries are dropped.
  gov.allowlistWarnings = allowlistWarnings(gov.allowlist)
  gov.allowlist = allow.entries
  if (gov.planEdits != null && !['allow', 'ask', 'all'].includes(gov.planEdits)) {
    // R2: "ask", the strictest value, so an unknown value can't make plan edits looser.
    advise('"governance.planEdits" must be "allow", "ask" or "all"')
    gov.planEdits = 'ask'
  }
  // ESP-156: the plan is the pointer to the approved work, so its writes are trusted unless the repo opts out. The link
  // checks still ask, and governance-reviewer still checks scope added after approval.
  gov.planEdits ??= 'all'
  // ADR-0006: the merge check reads this from the base branch; reported here so a typo is seen before it is merged.
  if (gov.mergeStatus != null && !isStatusName(gov.mergeStatus)) escalate('"governance.mergeStatus" must be a status name')
  if (cfg.fullGate != null && !['session', 'pr'].includes(cfg.fullGate)) advise('"fullGate" must be "session" or "pr"')
  // ESP-166 (ADR-0005): one setting per restriction. A bad value only makes the guard stricter, so it is advisory.
  const settings = resolveSettings(gov)
  advise(...settings.problems)
  gov.settings = settings
  for (const [key, problemOf] of [['trustedWritePaths', trustedEntryProblem], ['trustedDeletePaths', deleteEntryProblem]]) {
    if (gov[key] == null) continue
    if (!Array.isArray(gov[key])) {
      // No path is trusted, the strictest value: the defaults would trust more than a valid empty list.
      advise(`"governance.${key}" must be an array of strings`)
      gov[key] = []
    } else {
      gov[key] = gov[key].filter((e, i) => {
        const why = problemOf(e)
        if (why) advise(`"governance.${key}[${i}]" ${why}`)
        return !why
      })
    }
  }
  return { cfg, gov, repoRules, problems, advisory, escalating }
}

/**
 * ESP-35 R5: where the guard remembers which advisory config problems it has already shown for a project: the
 * project's state folder (governance-state.mjs), which no trusted write path may name. The marker can only hide an
 * advisory warning; it never changes a decision.
 */
export const configMarkerPath = (root) => path.join(stateDir(root), 'config-warned')

// A sha256 in hex is 64 bytes; anything bigger, or not a regular file, was not written by recordAdvice.
const MARKER_MAX_BYTES = 64

// The hash of the set last shown, or null when there is no marker that can be used (R7: the warning is then shown).
// Checked before it is opened: in a shared POSIX /tmp another user could have put a pipe or a huge file there.
const readMarker = (markerFile) => {
  try {
    if (!checkedStateDir(path.dirname(markerFile), { create: false })) return null
    const st = lstatSync(markerFile)
    return st.isFile() && st.size <= MARKER_MAX_BYTES ? readFileSync(markerFile, 'utf8') : null
  } catch {
    // A missing or unusable marker means the warning is shown; one that stays unusable fails the write in recordAdvice.
    return null
  }
}

// Writes the marker in a private folder that can be trusted; throws when it can't.
const writeMarker = (markerFile, hash) => {
  checkedStateDir(path.dirname(markerFile), { create: true })
  // Written beside the marker and renamed over it, so a link left at either name is replaced, not followed.
  const draft = `${markerFile}.${process.pid}.tmp`
  rmSync(draft, { force: true })
  writeFileSync(draft, hash, { flag: 'wx', mode: 0o600 })
  try {
    renameSync(draft, markerFile)
  } catch (e) {
    try {
      rmSync(draft, { force: true })
    } catch (cleanup) {
      e.message = `${e.message} (and the draft could not be removed: ${cleanup.message})`
    }
    throw e
  }
}

/**
 * ESP-35 R4, R5, R7: whether the advisory config problems are due to be shown. They are due the first time a given
 * set is seen; the marker holds a hash of the last set shown. With no problems the marker is removed, so the same
 * problem warns again when it comes back. Nothing is recorded here: the caller logs the warning and then calls
 * recordAdvice, so a warning that couldn't be logged is due again next time. Never throws.
 * @param {string[]} advisory  from sanitizeConfig
 * @param {string} markerFile  from configMarkerPath
 * @returns {{ warning: string|null, logReason: string|null, hash: string|null, markerError: string|null }}
 *   warning: the message to show, its problem list capped. logReason: the same with every problem named, for the
 *   `warn` log entry. hash: what recordAdvice takes. markerError: an old marker couldn't be removed.
 */
export const pendingAdvice = (advisory, markerFile) => {
  const none = { warning: null, logReason: null, hash: null, markerError: null }
  if (!advisory.length) {
    try {
      // Removed only from a folder that can be trusted, like the read and the write; no folder means no marker.
      if (checkedStateDir(path.dirname(markerFile), { create: false })) rmSync(markerFile, { force: true })
      return none
    } catch (e) {
      return { ...none, markerError: `could not clear the config-warning marker ${markerFile}: ${e?.message || e}` }
    }
  }
  const hash = createHash('sha256').update([...advisory].sort().join('\n')).digest('hex')
  if (readMarker(markerFile) === hash) return none
  const text = (list) => `Config warning: ${list}. Each value is ignored or replaced by its strictest setting, and the guard doesn't ask because of it. Fix ${CONFIG_FILE} to clear this; it is shown once per change.`
  return { warning: text(adviceShown(advisory)), logReason: text(oneLine(advisory.join('; '))), hash, markerError: null }
}

/**
 * Records that the warning pendingAdvice returned was logged, so it isn't shown again for the same set. Never throws.
 * @returns {string|null} why the marker couldn't be written (the warning will be repeated), or null
 */
export const recordAdvice = (markerFile, hash) => {
  try {
    writeMarker(markerFile, hash)
    return null
  } catch (e) {
    return `could not record that the config warning was shown, so it will be repeated: ${e?.message || e}`
  }
}

export const decision = (d, reason, target) => ({ decision: d, reason, target })
// A fixed decision: no setting changes it and governance.bypass leaves it as it is (ADR-0005).
export const fixed = (d, reason, target) => ({ ...decision(d, reason, target), fixed: true })
// ESP-166: the decision a restriction's setting gives (`level` is "deny", "ask" or "allow"), or null for "allow", which
// is noted in `allowed` under the setting's name so the log records it.
// The settings that stand in for the plan's Files list, so an edit they let through is allowed outright.
export const SCOPE_SETTINGS = ['governance.planScope', 'governance.adrEdits']
export const bySetting = (name, level, reason, target, allowed) => {
  if (level !== 'allow') return decision(level, reason, target)
  allowed.push(name)
  return null
}

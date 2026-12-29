// usiatech-engineering: governance guard decision logic. Pure apart from the injectable git probe and
// dependency lookups, so tests can call evaluate() directly. The hook entry point is governance-guard.mjs.
//
// Decisions: deny (refused) · ask (user must confirm) · null (allow, normal permission flow continues)
// Repo config: .claude/engineering.json  (keys: protectedPaths, immutableWhenCommitted, allowEnvExample, governance{...})
// Approved plan: .claude/plans/active.md  ("## Files" section lists paths/globs in scope)
import { realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SHELL_TOOLS } from './governance-state.mjs'
import { CASE_INSENSITIVE_FS, CONFIG_FILE, sanitizeConfig, pendingAdvice, decision, bySetting } from './guard-config.mjs'
import { EDIT_TOOLS, gitProbe, decideEdit } from './guard-edit.mjs'
import { decideBash } from './guard-command.mjs'
import { mergeRefusal } from './merge-status.mjs'
export { CASE_INSENSITIVE_FS, CONFIG_FILE, loadConfig, sanitizeConfig, configMarkerPath, pendingAdvice, recordAdvice } from './guard-config.mjs'
export { gitProbe, planFiles } from './guard-edit.mjs'
export { readOnlyCommand } from './guard-command.mjs'

/**
 * Decides what the guard does with one PreToolUse event.
 * @param {object} input  hook stdin payload ({ tool_name, tool_input, cwd })
 * @param {object} opts
 * @param {string} opts.root              project directory
 * @param {object} [opts.cfg]             parsed .claude/engineering.json
 * @param {string|null} [opts.configError] load problem reported by loadConfig
 * @param {typeof gitProbe} [opts.git]    git access (injectable for tests)
 * @param {typeof path} [opts.pathApi]    path module (path.win32 in tests)
 * @param {boolean} [opts.caseInsensitive] match paths ignoring case (defaults to true on Windows/macOS)
 * @param {{ registry: Function, advisories: Function }} [opts.lookups] dependency lookups (stubs in tests; npm by default)
 * @param {number} [opts.lookupDeadlineMs] shared deadline for the lookups (GUARD_DEADLINE_MS by default)
 * @param {string} [opts.markerFile]      the warn-once marker (configMarkerPath); without it advisory config problems aren't reported
 * @param {(p: string) => string} [opts.longName] long-name lookup for 8.3 paths (realpathSync.native with the native path module; a stub in tests)
 * @returns {Promise<{ decision: 'deny'|'ask'|null, reason: string, target: string, findings?: object[], failures?: object[], configWarning?: string, configLogReason?: string, configHash?: string, markerError?: string } | null>}
 *   null, or decision null, means allow. findings (workflow and dependency content checks) and failures (lookups
 *   that failed open) are set whenever there are any, so the hook can log them even when the edit is allowed.
 *   configWarning (advisory config problems due to be shown; the caller logs configLogReason, which names them all,
 *   then passes configHash to recordAdvice) and markerError never change the decision.
 */
export const evaluate = async (input, { root, cfg = {}, configError = null, git = gitProbe, pathApi = path, caseInsensitive = CASE_INSENSITIVE_FS, lookups, lookupDeadlineMs, homeDir = os.homedir(), tmpDir = os.tmpdir(), uid = process.getuid?.(), markerFile, longName = pathApi === path ? realpathSync.native : null, gh }) => {
  const tool = input.tool_name || ''
  const ti = input.tool_input || {}
  const safe = sanitizeConfig(cfg)
  const problems = configError ? [`${CONFIG_FILE} ${configError}`, ...safe.problems] : safe.problems
  const escalating = !!configError || safe.escalating.length > 0

  let result = null
  let target = ''
  // ESP-166: the settings that said "allow" on the way, named for the log.
  const allowed = []
  if (SHELL_TOOLS.includes(tool)) {
    target = String(ti.command || '')
    result = decideBash(target, safe, git, root, tool, input.cwd, pathApi, caseInsensitive, allowed)
  } else if (EDIT_TOOLS.includes(tool)) {
    target = ti.file_path || ti.notebook_path || ''
    if (!target) return null
    if (typeof target !== 'string') {
      target = JSON.stringify(target)
      result = bySetting('governance.uncheckable', safe.gov.settings.edit.uncheckable, 'The edit target is not a file path string. Confirm the edit.', target, allowed)
    } else result = await decideEdit(target, safe, git, root, pathApi, caseInsensitive, tool, ti, { lookups, deadlineMs: lookupDeadlineMs }, { homeDir, tmpDir, uid, session: input.session_id, longName, allowed })
  } else if (!tool.startsWith('mcp__')) return null
  // ADR-0006: a merge needs the repo's passing gate status. A deny, so no setting and no bypass lifts it.
  if ((SHELL_TOOLS.includes(tool) || tool.startsWith('mcp__')) && result?.decision !== 'deny') {
    const why = await mergeRefusal({ tool, command: target, cwd: input.cwd || root, gh })
    if (why) result = decision('deny', `Blocked: ${why}.`, target || tool)
  }
  if (tool.startsWith('mcp__') && !result) return null
  if (allowed.length) result = { ...(result ?? decision(null, '', target)), configAllowed: [...new Set(allowed)] }
  // ESP-166 (ADR-0005): governance.bypass lets every ask through that isn't fixed; denies stay. A broken config is
  // never read as a bypass, so the escalation below still asks.
  if (!escalating && safe.gov.settings.bypass && result?.decision === 'ask' && !result.fixed) {
    result = { ...result, decision: null, reason: `governance.bypass: ${result.reason}`, bypassed: true }
  }

  // Advisory problems alone (ESP-35 R1) don't change the decision; they are reported beside it, once per change (R4).
  if (!escalating && markerFile) {
    const { warning, logReason, hash, markerError } = pendingAdvice(safe.advisory, markerFile)
    if (!warning && !markerError) return result
    return { ...(result ?? decision(null, '', target)), ...(warning && { configWarning: warning, configLogReason: logReason, configHash: hash }), ...(markerError && { markerError }) }
  }
  if (!escalating) return result
  // R5: beside an escalating problem the marker is left alone, unless the config was read and has no advisory problem
  // left. Then it is cleared, so a problem fixed now and reintroduced later warns again.
  const markerError = markerFile && !configError && !safe.advisory.length ? pendingAdvice([], markerFile).markerError : null
  // Default deny rules still hold with a broken config; anything else becomes a confirmation, naming every problem.
  if (result?.decision === 'deny') return markerError ? { ...result, markerError } : result
  const warn = `Config problem: ${problems.join('; ')}. Repo-specific rules are not fully applied until it is fixed.`
  const asked = decision('ask', result?.decision ? `${result.reason} ${warn}` : warn, result?.target ?? target)
  if (markerError) asked.markerError = markerError
  if (result?.findings) asked.findings = result.findings
  if (result?.failures) asked.failures = result.failures
  return asked
}

/**
 * The governance-log entries for one decision, in order: an advisory config warning shown now (ESP-35 R4; decision
 * "warn") and a marker that couldn't be cleared (R7; "error"), each content finding (R16), each lookup that failed
 * open (R13; logged as decision "error", like other fail-opens, A11), then the deny or ask itself.
 * @param {Awaited<ReturnType<typeof evaluate>>} result
 * @param {string} tool
 * @returns {object[]}
 */
export const logEntries = (result, tool) => {
  if (!result) return []
  const at = { tool, target: result.target, ...(result.worktree && { worktree: result.worktree }) }
  const atConfig = { tool, target: CONFIG_FILE }
  return [
    ...(result.configWarning ? [{ ...atConfig, decision: 'warn', reason: result.configLogReason ?? result.configWarning }] : []),
    ...(result.markerError ? [{ ...atConfig, decision: 'error', reason: result.markerError }] : []),
    ...(result.findings || []).map((f) => ({ ...at, decision: 'finding', rule: f.rule, tier: f.tier, file: f.file, line: f.line, detail: f.detail, suppressed: !!f.suppressed })),
    ...(result.failures || []).map((f) => ({ ...at, decision: 'error', lookup: f.lookup, reason: `lookup failed open (${f.lookup}): ${f.reason}` })),
    ...(result.configAllowed || []).map((name) => ({ ...at, decision: 'allowed-by-config', reason: `${name} is "allow".` })),
    ...(result.decision ? [{ ...at, decision: result.decision, reason: result.reason }] : []),
    ...(!result.decision && result.trusted ? [{ ...at, decision: 'trusted', reason: result.reason }] : []),
    ...(result.bypassed ? [{ ...at, decision: 'bypassed', reason: result.reason }] : []),
  ]
}

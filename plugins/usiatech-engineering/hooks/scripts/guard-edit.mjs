// The guard's decisions about file edits: paths, trusted writes, the approved plan's scope and content checks.
// governance-policy.mjs is the public entry (ESP-180).
import { readFileSync, existsSync, lstatSync, statSync, realpathSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import {
  matchAny, isSecretEnvFile, findSecret, DEFAULT_ASK_PATHS, DEFAULT_PROTECTED_PATHS, GUARD_EXEMPT_PATHS, PLAN_PATH,
  checkWorkflow, isWorkflowPath, checkDependencies, dependencyKind, applyAllowlist, blockingFindings, formatFinding,
  TIER, askPathGroup, GUARD_CONFIG_PATHS, AGENT_CODE_PATHS,
} from '../../templates/github/scripts/governance-rules.mjs'
import { lookupTargets, runLookups, createLookups } from '../../templates/github/scripts/supply-chain-lookups.mjs'
import { CASE_INSENSITIVE_FS, PLACEHOLDERS, TRUSTED_ROOTS, GLOB_CHARS, decision, fixed, SCOPE_SETTINGS, bySetting } from './guard-config.mjs'

export const EDIT_TOOLS = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']
const PLAN_ARCHIVE_PATH = '.claude/plans/archive/**'

// R7: Windows reads "name:stream" and "name::$DATA" as a stream of "name" and drops trailing dots and spaces from
// every folder and file name, so `.github./workflows/x.yml::$DATA` writes `.github/workflows/x.yml`. decideEdit
// runs every in-project path check on this name (ESP-106 R2); paths outside the project keep the raw name.
const windowsCanonical = (rel) => rel.split('/').map((seg) => seg.replace(/:.*$/, '').replace(/[. ]+$/, '')).join('/')

// ESP-9: writes outside the project that need no prompt (still logged, as decision "trusted"). $TMP is the OS temp
// folder, ~ the home folder, {project} the project folder as Claude Code names it (each character other than
// A-Z, a-z, 0-9 becomes "-"). Memory and the scratchpad are trusted for this project only. ESP-125: {uid} is the
// user's numeric id, since Claude Code on Linux keeps the scratchpad in /tmp/claude-<uid>; with no uid (Windows) an
// entry naming it trusts nothing. ESP-155: {session} is the hook input's session_id, since the desktop app keeps the
// scratchpad in $TMP/claude/<hash>/<session id>/scratchpad; with no session id in UUID form an entry naming it trusts
// nothing, so the entry never reaches another session's folder.
const DEFAULT_TRUSTED_WRITE_PATHS = ['$TMP/claude/{project}/**', '$TMP/claude-{uid}/{project}/**', '$TMP/claude/*/{session}/scratchpad/**', '~/.claude/projects/{project}/memory/**', '~/.claude/session-data/**', '~/.claude/plans/**']
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Never trusted inside a trusted folder: agent config, git internals, hooks, plugins and keys (compared lower-case).
const NEVER_TRUSTED_NAMES = ['settings.json', 'settings.local.json', '.mcp.json', '.claude.json', 'claude.md', 'agents.md']
// A linked worktree's or submodule's .git is a file naming the git folder, so it counts as git internals too.
const GIT_PATHS = ['**/.git', '**/.git/**']
const NEVER_TRUSTED_SEGMENTS = ['.git', 'hooks', 'agents', 'plugins', '.ssh']

// The real path of a file that may not exist yet: its nearest existing parent is resolved, so a link anywhere on
// the way is followed. With a non-native path module (tests), paths are compared as written.
export const realOf = (target, p) => {
  if (p !== path) return target
  const tail = []
  let cur = target
  while (!existsSync(cur)) {
    // existsSync follows links, so a link to a missing target looks missing; writing through it creates the target.
    if (lstatSync(cur, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${cur} is a link to a missing target`)
    const parent = p.dirname(cur)
    if (parent === cur) return target
    tail.unshift(p.basename(cur))
    cur = parent
  }
  return p.join(realpathSync.native(cur), ...tail)
}

// ESP-113 items 7, 10: the long name of a path with an 8.3 segment, through longName (realpathSync.native), or null.
// The nearest existing parent is resolved and the rest kept: a short name that doesn't exist yet is a literal one.
// Any lookup error other than a missing path gives null, so the caller asks.
const SHORT_NAME = /~\d/
const longPathOf = (target, p, longName) => {
  if (!longName) return null
  const tail = []
  for (let cur = target; ; cur = p.dirname(cur)) {
    try {
      return p.join(longName(cur), ...tail)
    } catch (e) {
      if (!['ENOENT', 'ENOTDIR'].includes(e?.code) || p.dirname(cur) === cur) return null
    }
    tail.unshift(p.basename(cur))
  }
}

// Why a plan or archive write can't be trusted under planEdits "all", or null. The file must really be under the
// project's .claude/plans: not reached through a link or junction, and not a hard link sharing content elsewhere.
const planLinkProblem = (rel, root, p) => {
  if (p !== path) return null
  try {
    const real = realOf(p.join(root, rel), p)
    const inside = p.relative(p.join(realOf(root, p), '.claude', 'plans'), real)
    if (inside.startsWith('..') || p.isAbsolute(inside)) return `"${rel}" resolves outside .claude/plans through a link or junction.`
    if ((statSync(real, { throwIfNoEntry: false })?.nlink ?? 1) > 1) return `"${rel}" is a hard link to another file.`
    return null
  } catch (e) {
    return `could not check "${rel}" for links: ${e?.message || e}.`
  }
}

// The trusted entry an outside-project write falls under, or null. Only the temp and home folders themselves are
// resolved to real paths, so a link inside them (e.g. session-data pointing at ~/.claude) is never trusted.
const trustedWriteEntry = (file, gov, root, p, ic, places) => {
  const real = realOf(p.resolve(root, file), p)
  // A hard link shares its content with a file elsewhere, which a write would change in place.
  if (p === path && (statSync(real, { throwIfNoEntry: false })?.nlink ?? 1) > 1) return null
  const project = root.replace(/[^A-Za-z0-9]/g, '-')
  // A placeholder with no usable value (no uid on Windows, no session id) makes its entry trust nothing.
  const values = { project, uid: Number.isInteger(places.uid) ? String(places.uid) : null, session: typeof places.session === 'string' && SESSION_ID.test(places.session) ? places.session : null }
  for (const entry of gov.trustedWritePaths ?? DEFAULT_TRUSTED_WRITE_PATHS) {
    if ([...entry.matchAll(PLACEHOLDERS)].some(([, name]) => values[name] === null)) continue
    const { prefix, place } = TRUSTED_ROOTS.find((r) => entry.startsWith(r.prefix))
    // The entry after its "$TMP/" or "~/" marker, relative to the temp or home folder.
    const segs = entry.slice(prefix.indexOf('/') + 1).replace(PLACEHOLDERS, (_, name) => values[name]).split('/')
    // The plain folders before the first glob are the base; an entry with no glob names one file in its last folder.
    const firstGlob = segs.findIndex((s) => GLOB_CHARS.test(s))
    const literal = firstGlob === -1 ? segs.length - 1 : firstGlob
    const base = p.join(realOf(places[place], p), ...segs.slice(0, literal))
    // ESP-125: in a shared temp folder another user could create the entry's first folder before Claude Code does.
    if (place === 'tmpDir' && p === path && Number.isInteger(places.uid)) {
      const owner = statSync(p.join(realOf(places.tmpDir, p), segs[0]), { throwIfNoEntry: false })?.uid
      if (owner !== undefined && owner !== places.uid) continue
    }
    const rel = p.relative(base, real)
    if (!rel || rel.startsWith('..') || p.isAbsolute(rel)) continue
    const relPosix = rel.split(p.sep).join('/')
    const parts = relPosix.toLowerCase().split('/')
    // Windows drops a trailing "." or space and reads "name::$DATA" as name, so such a name could stand in for a
    // never-trusted one; it is never trusted either. Nor is a device name (CON, NUL, COM1…), which is not a file.
    const disguised = (s) => s.includes(':') || /[. ]$/.test(s) || /^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\..*)?$/.test(s)
    if (parts.some((s) => disguised(s) || NEVER_TRUSTED_SEGMENTS.includes(s)) || NEVER_TRUSTED_NAMES.includes(parts.at(-1))) return null
    if (matchAny(relPosix, [segs.slice(literal).join('/')], ic)) return entry
  }
  return null
}

// Arguments go to git directly (no shell), so file names can't inject commands.
export const gitProbe = {
  currentBranch: (root) => {
    try { return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' }
  },
  isTracked: (root, rel) => {
    try { execFileSync('git', ['ls-files', '--error-unmatch', '--', rel], { cwd: root, stdio: 'ignore' }); return true } catch { return false }
  },
  // ESP-82 R12: the top level of the linked worktree of this repository that holds `file`, or null. A worktree counts
  // only when git confirms all three: its common directory is the main checkout's, it isn't the main checkout, and
  // `git worktree list` from the main checkout names it (a hand-made .git file isn't listed). Any git failure is null,
  // so the edit gets the asks it had before.
  linkedWorktree: (root, file) => {
    const read = (cwd, args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString()
    const dir = existingFolder(path.resolve(root, file))
    if (!dir) return null
    try {
      // Cheapest check first: a folder outside any repo fails here, after one git call.
      const top = read(dir, ['rev-parse', '--show-toplevel']).trim()
      if (samePath(top, root)) return null
      // The project folder can be a subfolder of its checkout (a monorepo), so a file in that same checkout is not
      // in another worktree even when `top` differs from root.
      if (samePath(top, read(root, ['rev-parse', '--show-toplevel']).trim())) return null
      const commonDir = (cwd) => read(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim()
      const fileCommon = commonDir(dir)
      if (!samePath(fileCommon, commonDir(root))) return null
      // The main checkout's git dir is the common dir: it is never a linked worktree, even from a project in one.
      if (samePath(read(dir, ['rev-parse', '--path-format=absolute', '--git-dir']).trim(), fileCommon)) return null
      // AGENTS.md F6: paths read raw, split on \0.
      const listed = read(root, ['-c', 'core.quotePath=false', 'worktree', 'list', '--porcelain', '-z']).split('\0')
        .filter((line) => line.startsWith('worktree ')).map((line) => line.slice('worktree '.length))
      if (!listed.some((w) => samePath(w, top))) return null
      return top
    } catch {
      return null
    }
  },
}

// The real path (long names, links followed). A path that can't be resolved (gone, no access) is kept as written,
// which can only make it not match.
const realPath = (p) => {
  const full = path.resolve(p)
  try { return realpathSync.native(full) } catch { return full }
}
// The nearest folder above `file` that exists, or null.
const existingFolder = (file) => {
  let dir = path.dirname(file)
  while (!existsSync(dir)) {
    if (path.dirname(dir) === dir) return null
    dir = path.dirname(dir)
  }
  return dir
}
// git prints forward slashes and the real path; the hook gets the project folder as Claude Code spells it.
const canonicalPath = (p) => {
  const slashed = realPath(p).split(path.sep).join('/')
  return CASE_INSENSITIVE_FS ? slashed.toLowerCase() : slashed
}
const samePath = (a, b) => canonicalPath(a) === canonicalPath(b)

// Splits a plan at each heading (# to ######). Lines before the first heading form a section with name null.
const planSections = (text) => {
  const sections = [{ heading: null, name: null, lines: [] }]
  for (const l of text.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(l)) sections.push({ heading: l, name: l.replace(/^#{1,6}\s+/, ''), lines: [] })
    else sections.at(-1).lines.push(l)
  }
  return sections
}
const isSection = (s, re) => s.name != null && re.test(s.name)

export const planFiles = (root) => {
  const f = path.join(root, ...PLAN_PATH.split('/'))
  if (!existsSync(f)) return null
  const globs = []
  for (const s of planSections(readFileSync(f, 'utf8')).filter((x) => isSection(x, /^files\b/i))) {
    for (const l of s.lines) {
      const m = l.match(/^\s*[-*]\s+`?([^`\s]+)`?/)
      if (m) globs.push(m[1].replace(/^\.\//, ''))
    }
  }
  return globs
}

// Drops each `Evidence:` bullet and the lines indented deeper than it.
const withoutEvidence = (lines) => {
  const out = []
  let indent = -1
  for (const l of lines) {
    const lead = l.match(/^\s*/)[0].length
    if (indent >= 0 && l.trim() && lead > indent) continue
    indent = -1
    const m = l.match(/^(\s*)[-*]\s+Evidence:/)
    if (m) { indent = m[1].length; continue }
    out.push(l)
  }
  return out
}

// ESP-9: the plan with the parts that don't set scope blanked out: the Change log, task tick state and the Evidence
// blocks under Acceptance criteria. Headings always stay, so an added or renamed section shows up as a change.
const scopeView = (text) => planSections(text).flatMap((s) => {
  if (isSection(s, /^change\s*log\b/i)) return [s.heading]
  if (isSection(s, /^tasks\b/i)) return [s.heading, ...s.lines.map((l) => l.replace(/^(\s*[-*]\s+)\[[ xX]\]/, '$1[ ]'))]
  if (isSection(s, /^acceptance criteria\b/i)) return [s.heading, ...withoutEvidence(s.lines)]
  return [s.heading, ...s.lines]
}).join('\n')

// True when an edit to an existing plan leaves its scope view unchanged. A new plan, or an edit whose result can't
// be worked out, is never evidence-only. Nor is a plan that can't be read: the edit goes on to the plan-scope ask.
const evidenceOnlyPlanEdit = (rel, tool, ti, root, p) => {
  let edit
  try {
    edit = readEdit(rel, tool, ti, root, p)
  } catch {
    return false
  }
  return edit.before != null && edit.content != null && scopeView(edit.before) === scopeView(edit.content)
}

// The text an edit would write, so content rules can check it. Non-string parts are ignored rather than thrown on.
const editedText = (tool, ti) => {
  const parts = tool === 'Write' ? [ti.content]
    : tool === 'Edit' ? [ti.new_string]
    : tool === 'MultiEdit' ? (Array.isArray(ti.edits) ? ti.edits.map((e) => e?.new_string) : [])
    : tool === 'NotebookEdit' ? [ti.new_source]
    : []
  return parts.filter((s) => typeof s === 'string').join('\n')
}

// ESP-9: an edit outside the project asks, unless it falls under a trusted write path. A trusted write still gets
// the env-file and secret checks, and is returned as an allow (decision null) that logEntries records as "trusted".
// ESP-166: an outside path naming agent config, git internals, hooks, plugins or keys, which always asks.
const agentConfigTarget = (file, root, p) => {
  const parts = p.resolve(root, file).split(/[\\/]/).map((s) => s.toLowerCase())
  return parts.some((s) => NEVER_TRUSTED_SEGMENTS.includes(s)) || NEVER_TRUSTED_NAMES.includes(parts.at(-1))
}

// The env-file and secret checks for an edit, by their settings: the first deny, else every ask, or [] (ESP-166).
const contentDecisions = (file, base, cfg, s, ic, tool, ti, allowed) => {
  const found = []
  if (isSecretEnvFile(base, cfg.allowEnvExample !== false, ic)) found.push(bySetting('governance.envFiles', s.envFiles, 'Env files hold secrets.', file, allowed))
  const secret = findSecret(editedText(tool, ti))
  if (secret?.decision === 'deny') found.push(bySetting('governance.secrets', s.secrets, `The edit writes what looks like a ${secret.why}. Keep secrets in env files or a secret manager.`, file, allowed))
  else if (secret) found.push(bySetting('governance.possibleSecrets', s.possibleSecrets, `The edit looks like it hard-codes a ${secret.why}. Confirm it is not a real secret.`, file, allowed))
  return found.filter(Boolean)
}

const decideOutsideEdit = (file, gov, root, p, ic, tool, ti, places, cfg) => {
  const s = gov.settings.edit
  const allowed = places.allowed
  // An uncheckable lookup set to "allow" only drops that ask: the edit gets no trusted entry and the checks below still run.
  let entry = null
  if (p.sep === '\\' && SHORT_NAME.test(file)) {
    const long = longPathOf(p.resolve(root, file), p, places.longName)
    if (long && !SHORT_NAME.test(long)) {
      const result = decideOutsideEdit(long, gov, root, p, ic, tool, ti, places, cfg)
      return result && { ...result, target: file }
    }
    const d = bySetting('governance.uncheckable', s.uncheckable, `Edit outside the project folder (${file}) through a Windows short name (8.3) the guard could not resolve.`, file, allowed)
    if (d) return d
  } else {
    // Fail closed: a lookup that throws (an unreadable folder, a link loop, a dangling link) must not reach the hook's
    // fail-open catch, since an outside edit asked before trusted write paths existed.
    try {
      entry = trustedWriteEntry(file, gov, root, p, ic, places)
    } catch (e) {
      const d = bySetting('governance.uncheckable', s.uncheckable, `Edit outside the project folder (${file}). The guard could not check it against the trusted write paths: ${e?.message || e}.`, file, allowed)
      if (d) return d
    }
  }
  if (!entry) {
    // Agent config and keys outside the project always ask (ADR-0005), whatever outsideWrites says.
    if (agentConfigTarget(file, root, p)) return fixed('ask', `Edit outside the project folder (${file}), to agent config, git internals, hooks, plugins or keys.`, file)
    const d = bySetting('governance.outsideWrites', s.outsideWrites, `Edit outside the project folder (${file}).`, file, allowed)
    if (d) return d
  }
  const found = contentDecisions(file, p.basename(file), cfg, s, ic, tool, ti, allowed)
  const deny = found.find((d) => d.decision === 'deny')
  if (deny) return deny
  if (found.length) return decision('ask', found.map((d) => d.reason).join(' Also: '), file)
  return entry ? { ...decision(null, `Trusted write path "${entry}".`, file), trusted: true } : null
}

// ESP-82: where Claude Code puts the worktrees of isolated agents.
const WORKTREES_PATH = '.claude/worktrees/**'

// ESP-82 R13: an edit in a linked worktree is decided as a project edit relative to the worktree's top level, with
// the main checkout's config, and the worktree's plan or else the main checkout's. Returns null when git doesn't
// confirm a linked worktree (R14), else { result } with the decision (null allows). `fallback` is the decision the
// edit gets otherwise; a lookup that throws keeps an ask and says why.
const decideWorktreeEdit = async (file, safe, git, root, p, ic, tool, ti, net, places, fallback) => {
  let top = null
  try {
    top = git.linkedWorktree?.(root, file) ?? null
  } catch (e) {
    const why = `The guard could not check whether it is in a linked worktree: ${e?.message || e}.`
    if (fallback?.decision === 'ask') return { result: { ...fallback, reason: `${fallback.reason} ${why}` } }
    const d = bySetting('governance.uncheckable', safe.gov.settings.edit.uncheckable, `Edit ${file}. ${why}`, file, places.allowed)
    // Allowed: decide it as a project edit (null), so the content, path and scope checks still run.
    return d ? { result: d } : null
  }
  if (!top) return null
  // git gives the real path; compare the file's real folder with it, so an 8.3 name (C:\Users\RUNNER~1) or a link
  // (/var as /private/var) in the spelling Claude Code passes still reads as inside the worktree.
  const abs = p.resolve(root, file)
  const folder = existingFolder(abs)
  const realAbs = folder ? p.join(realPath(folder), p.relative(folder, abs)) : abs
  const realTop = realPath(top)
  const inner = p.relative(realTop, realAbs)
  if (inner.startsWith('..') || p.isAbsolute(inner)) return null
  const result = await decideEdit(realAbs, safe, git, realTop, p, ic, tool, ti, net, { ...places, planRoot: places.planRoot ?? root })
  return { result: result && { ...result, target: file, worktree: top } }
}

export const decideEdit = async (file, { cfg, gov }, git, root, p, ic, tool, ti, net, places) => {
  // ESP-113 item 7: an existing 8.3 path is decided as its long name, if that stays in the project; otherwise the
  // short-name asks below apply. The path as written is resolved, so a short spelling of the project folder itself
  // (`C:\REPO~1\x`) is still read as inside it.
  if (p.sep === '\\' && SHORT_NAME.test(file)) {
    const long = longPathOf(p.resolve(root, file), p, places.longName)
    const longRoot = long && longPathOf(root, p, places.longName)
    const longRel = longRoot && p.relative(longRoot, long)
    if (longRel && !longRel.startsWith('..') && !p.isAbsolute(longRel) && !SHORT_NAME.test(longRel)) {
      const result = await decideEdit(longRel, { cfg, gov }, git, root, p, ic, tool, ti, net, places)
      return result && { ...result, target: file }
    }
  }
  const relNative = p.relative(root, p.resolve(root, file))
  // On Windows a path on another drive comes back absolute rather than starting with "..".
  const outside = relNative.startsWith('..') || p.isAbsolute(relNative)
  const rel = relNative.split(p.sep).join('/')
  const worktreeEdit = (fallback) => decideWorktreeEdit(file, { cfg, gov }, git, root, p, ic, tool, ti, net, places, fallback)
  if (outside) {
    // A trusted write or a deny needs no worktree check. Every other outside edit gets one, including one that
    // outsideWrites or uncheckable allowed: an edit in a linked worktree keeps the project's rules (ESP-82 R13).
    const result = decideOutsideEdit(file, gov, root, p, ic, tool, ti, places, cfg)
    if (result?.decision === 'deny' || result?.trusted) return result
    const worktree = await worktreeEdit(result)
    if (!worktree) return result
    // Decided as a project edit, so outsideWrites didn't allow it.
    const i = places.allowed.indexOf('governance.outsideWrites')
    if (i >= 0) places.allowed.splice(i, 1)
    return worktree.result
  }
  if (matchAny(rel, [WORKTREES_PATH], ic)) {
    const worktree = await worktreeEdit(null)
    if (worktree) return worktree.result
  }
  // R2 (ESP-106): decide a variant as the file it writes; the decision keeps the name as written, so the log shows it.
  if (p.sep === '\\' && windowsCanonical(rel) !== rel) {
    const result = await decideEdit(windowsCanonical(rel), { cfg, gov }, git, root, p, ic, tool, ti, net, places)
    return result && { ...result, target: rel }
  }

  // ESP-166: each restriction follows its own setting (ADR-0005). A deny returns at once; an ask joins the others.
  const s = gov.settings.edit
  const allowed = places.allowed
  const found = []
  // ESP-110 item 10: an 8.3 short name (AGENTS~1.MD) may stand for any long name, so the path checks can't see it.
  // It is an ask, so it never turns a deny into an ask or hides another ask.
  if (p.sep === '\\' && SHORT_NAME.test(rel)) found.push(bySetting('governance.uncheckable', s.uncheckable, `"${rel}" has a Windows short name (8.3) segment, which may stand for a governance, plan or protected file. Confirm the edit.`, rel, allowed))
  // Before the plan/exempt/ask checks: a secret is never fine, wherever it is written.
  found.push(...contentDecisions(rel, path.posix.basename(rel), cfg, s, ic, tool, ti, allowed))
  const prot = matchAny(rel, cfg.protectedPaths || DEFAULT_PROTECTED_PATHS, ic)
  if (prot) found.push(bySetting('governance.protectedPaths', s.protectedPaths, `Protected path "${prot}" (generated or managed file; regenerate instead).`, rel, allowed))
  const immutable = (cfg.immutableWhenCommitted || []).find((g) => matchAny(rel, [g], ic) && existsSync(p.join(root, rel)) && git.isTracked(root, rel))
  if (immutable) found.push(bySetting('governance.immutableFiles', s.immutableFiles, `"${rel}" matches "${immutable}" and is already committed; create a new file instead.`, rel, allowed))
  const firstDeny = found.find((d) => d?.decision === 'deny')
  if (firstDeny) return firstDeny
  const kind = isWorkflowPath(rel) ? 'workflow' : dependencyKind(rel) ? 'dependency' : null
  const { findings, failures } = kind === 'workflow' ? { findings: workflowFindings(rel, tool, ti, gov, root, p, ic), failures: [] }
    : kind === 'dependency' ? await dependencyFindings(rel, tool, ti, gov, root, p, ic, net)
    : { findings: [], failures: [] }
  const blocking = blockingFindings(findings)
  // ESP-24: under "all" every plan and archive write is trusted; the secret ask above and the denies before it still win.
  // A path that leaves .claude/plans through a link asks instead (R9).
  const allPlan = gov.planEdits === 'all' && matchAny(rel, [PLAN_PATH, PLAN_ARCHIVE_PATH], ic)
  const linkProblem = allPlan && planLinkProblem(rel, root, p)
  const scope = linkProblem ? bySetting('governance.uncheckable', s.uncheckable, `Plan or archive write not trusted by governance.planEdits "all": ${linkProblem}`, rel, allowed)
    : allPlan ? { ...decision(null, 'Plan or archive write trusted by governance.planEdits "all".', rel), trusted: true, planWrite: true }
    : matchAny(rel, [PLAN_PATH], ic) && gov.planEdits !== 'ask' && evidenceOnlyPlanEdit(rel, tool, ti, root, p)
      ? { ...decision(null, 'The plan edit only changes evidence, task ticks or the change log.', rel), trusted: true, planWrite: true }
      : decideScope(rel, gov, root, ic, places.planRoot, p, allowed)
  const findingsKey = kind === 'workflow' ? 'workflowFindings' : 'dependencyFindings'
  if (blocking.length) found.push(bySetting(`governance.${findingsKey}`, s[findingsKey], `The ${kind} change has ${blocking.length} high-risk finding(s).`, rel, allowed))
  if (scope?.decision) found.push(scope)
  const asks = found.filter(Boolean)
  const deny = asks.find((d) => d.decision === 'deny')
  // A credential or content ask must not hide a scope or governance ask; the user confirms them all at once.
  const result = deny ? { ...deny }
    : asks.length ? { ...decision('ask', asks.map((d) => d.reason).join(' Also: ') + (findings.length ? ` Findings: ${findings.map(formatFinding).join(' ')}` : ''), rel), ...(asks.some((d) => d.fixed) && { fixed: true }) }
    : scope?.trusted || scope?.inPlan ? scope
    // ESP-166: an edit the scope settings let through (planScope or adrEdits stand in for the plan's Files list) is
    // allowed outright, as an in-plan edit is, and never in a git folder or through a link (the checks above read the
    // path as written). Other settings only drop the guard's own ask, so Claude Code's mode decides, as for any edit.
    : allowed.some((name) => SCOPE_SETTINGS.includes(name)) && !matchAny(rel, GIT_PATHS, ic) && reachedDirectly(rel, root, p, ic) ? { ...decision(null, '', rel), allowEdit: true }
    : findings.length || failures.length ? decision(null, '', rel) : null
  if (result && findings.length) result.findings = findings
  if (result && failures.length) result.failures = failures
  return result
}

// The file as it would be after the edit, or null when that can't be worked out.
const postEditContent = (tool, ti, before) => {
  if (tool === 'Write') return typeof ti.content === 'string' ? ti.content : null
  const edits = tool === 'Edit' ? [ti] : tool === 'MultiEdit' && Array.isArray(ti.edits) ? ti.edits : []
  if (!edits.length) return null
  // An edit whose first old_string is empty creates the file from its new_string.
  let text = before ?? (edits[0]?.old_string === '' ? '' : null)
  if (text == null) return null
  for (const e of edits) {
    if (typeof e?.old_string !== 'string' || typeof e?.new_string !== 'string' || !text.includes(e.old_string)) return null
    text = e.replace_all ? text.split(e.old_string).join(e.new_string) : text.replace(e.old_string, () => e.new_string)
  }
  return text
}

// The file on disk before the edit (the base) and after it (null when that can't be worked out).
// An unreadable file throws: the hook logs it as a fail-open error rather than skipping the checks silently.
const readEdit = (rel, tool, ti, root, p) => {
  const abs = p.join(root, rel)
  const before = existsSync(abs) ? readFileSync(abs, 'utf8') : null
  return { before, content: postEditContent(tool, ti, before) }
}

// Fail closed: without the resulting file the rules can't run, so ask rather than let the edit through unchecked.
const unreadableEdit = (rule, rel, checks) =>
  ({ rule, tier: TIER.HIGH, file: rel, line: 1, suppressed: false, detail: `The guard could not work out the file content after this edit, so the ${checks} checks did not run.` })

// R11: the shared workflow rules run on the post-edit content; the base is the file on disk before the edit.
const workflowFindings = (rel, tool, ti, gov, root, p, ic) => {
  const { before, content } = readEdit(rel, tool, ti, root, p)
  const findings = content == null ? [unreadableEdit('wf-unparsed', rel, 'workflow')]
    : applyAllowlist(checkWorkflow({ file: rel, content, base: before }), gov.allowlist || [], ic)
  return [...findings, ...(gov.allowlistWarnings || [])]
}

// B9: offline dependency rules, then the registry and advisory lookups under the guard's deadline (R13, R14).
// A failed lookup is returned in `failures` for the hook to log; the offline findings stand either way.
// A lockfile edited on its own counts as drift here: the guard sees one file at a time.
const dependencyFindings = async (rel, tool, ti, gov, root, p, ic, net) => {
  const { before, content } = readEdit(rel, tool, ti, root, p)
  if (content == null) return { findings: [unreadableEdit('sc-unparsed', rel, 'dependency')], failures: [] }
  const file = { file: rel, content, base: before }
  const offline = checkDependencies(file)
  // lookupTargets skips a file the parser can't read, so an sc-unparsed file makes no lookups.
  const { findings, failures } = await runLookups({ targets: lookupTargets([file]), lookups: net.lookups ?? createLookups(), deadlineMs: net.deadlineMs })
  return { findings: applyAllowlist([...offline, ...findings], gov.allowlist || [], ic), failures }
}

// Plan, governance-file and plan-scope checks for a project-relative path. In a linked worktree with no plan of its
// own, the main checkout's plan (planRoot) sets the scope (ESP-82 R13).
// Whether a project file is reached as written: no link or junction on the way changes where it lands. With a
// non-native path module (tests) paths are taken as written. A path that can't be resolved is not, so it keeps the
// prompt (fails closed).
const reachedDirectly = (rel, root, p, ic) => {
  if (p !== path) return true
  try {
    const realRel = p.relative(realOf(root, p), realOf(p.join(root, rel), p)).split(p.sep).join('/')
    return ic ? realRel.toLowerCase() === rel.toLowerCase() : realRel === rel
  } catch {
    return false
  }
}

const AGENT_INTERNAL_PATHS = [...GIT_PATHS, ...AGENT_CODE_PATHS]

const decideScope = (rel, gov, root, ic, planRoot, p = path, allowed = []) => {
  const { edit: s, adrPaths } = gov.settings
  // Otherwise a plan could widen its own Files list (e.g. to `**`) and unlock every later edit.
  if (matchAny(rel, [PLAN_PATH], ic)) return decision('ask', `The approved plan sets the edit scope. Changing ${PLAN_PATH} needs explicit confirmation.`, rel)
  if (matchAny(rel, GUARD_EXEMPT_PATHS, ic)) return null
  // ESP-166 (ADR-0005): the guard's own config always asks, so only the user can loosen the guard.
  if (matchAny(rel, GUARD_CONFIG_PATHS, ic)) return fixed(s.claudeConfig === 'deny' ? 'deny' : 'ask', `"${rel}" is the guard's own config. Changes always need explicit confirmation.`, rel)
  // Git internals and Claude Code's hooks and agents run code or change what runs, so no setting or bypass lifts this
  // ask (security review 2026-11-16).
  if (matchAny(rel, AGENT_INTERNAL_PATHS, ic)) {
    const deny = s.claudeConfig === 'deny' && matchAny(rel, ['.claude/**'], ic)
    return fixed(deny ? 'deny' : 'ask', `"${rel}" is git internals or a Claude Code hook or agent. Changes always need explicit confirmation.`, rel)
  }
  const hit = matchAny(rel, gov.askPaths || DEFAULT_ASK_PATHS, ic)
  if (hit) {
    // A path in a group follows the group's setting; a repo's own askPaths entry outside every group always asks.
    const group = askPathGroup(rel, ic)
    const reason = `"${rel}" is a governance, CI or dependency file (${hit}). Changes need explicit confirmation.`
    const d = group ? bySetting(`governance.${group}`, s[group], reason, rel, allowed) : decision('ask', reason, rel)
    if (d) return d
  }
  const plan = planFiles(root) ?? (planRoot ? planFiles(planRoot) : null)
  if (plan && plan.length) {
    const covered = matchAny(rel, plan, ic)
    // ADRs outside the Files list follow governance.adrEdits instead, so a comment or a renumber doesn't ask. Only with
    // an active plan: with none, requirePlan keeps its meaning (ADR-0005).
    if (!covered && matchAny(rel, adrPaths, ic)) return bySetting('governance.adrEdits', s.adrEdits, `"${rel}" is an architecture decision record (governance.adrEdits). Confirm the edit.`, rel, allowed)
    if (!covered) return bySetting('governance.planScope', s.planScope, `"${rel}" is not in the approved plan (.claude/plans/active.md → Files). Confirm the scope change or update the plan.`, rel, allowed)
    // ESP-163: marked so the hook can tell Claude Code to allow it; otherwise Claude Code prompts for every edit. Never
    // for a git folder, the project's or a nested repo's: a broad Files glob must not let a hook or config there be
    // written unprompted.
    // Nor through a link or junction: the checks above read the path as written, so `tools -> .git` with `tools/**` in
    // Files would reach git's hooks (security review 2026-11-13). Such an edit keeps Claude Code's prompt.
    const result = decision(null, `"${rel}" is in the approved plan (Files: ${covered}).`, rel)
    return matchAny(rel, GIT_PATHS, ic) || !reachedDirectly(rel, root, p, ic) ? result : { ...result, inPlan: true }
  }
  if (!plan && gov.requirePlan) return decision('ask', 'No approved plan is active (.claude/plans/active.md). Run the approve-plan skill first.', rel)
  return null
}

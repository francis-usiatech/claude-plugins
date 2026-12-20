// usiatech-engineering: which reviewers `release` spawns for this branch, decided from the diff (ESP-175; spec R5).
// Prints {"stage1": […], "stage2": […], "skipped": [{agent, reason}], "warnings": […]}. Only silent-failure-reviewer is
// ever skipped, and only when every changed file is known to hold no error handling, before or after. Any doubt keeps it.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { baseBranchOf, changedFiles, coversBranch, gitList, isRef, resolveBase } from '../skills/verify/changed-files.mjs'
import { isDocsOnly, instructionImports } from '../skills/verify/docs-only.mjs'
import { printable } from '../skills/verify/gate-steps.mjs'
import { isMainModule } from '../templates/github/scripts/main-module.mjs'
import { isStringArray } from '../templates/github/scripts/governance-rules.mjs'
import { isPlainObject } from '../templates/github/scripts/workflow-rules.mjs'
import { dependencyKind } from '../templates/github/scripts/supply-chain-rules.mjs'

const GOVERNANCE = 'governance-reviewer'
const SILENT = 'silent-failure-reviewer'
const WORKFLOW = 'workflow-reviewer'
const SUPPLY = 'supply-chain-reviewer'
const DEFAULT_REVIEWERS = [GOVERNANCE, 'convention-reviewer', SILENT, 'security-reviewer']

// Files whose error handling the patterns below can read.
const READABLE = /\.(?:[cm]?[jt]sx?|py|sh|bash|ya?ml|json)$/i
const ERROR_HANDLING = [
  /\b(?:try|catch|finally|throw|await|allSettled|except|raise|suppress|trap|onerror|onError|returncode)\b/,
  /\breject(?:s|ed)?\b/,
  /\.then\s*\(/,
  /['"`]error['"`]/,
  /\bexit(?:Code)?\b/,
  /\?\?/,
  /\|\|=?\s*(?:['"`\[{]|-?\d|(?:null|undefined|false|true)\b|[A-Z][A-Z0-9_]+\b)/,
  /\basync\b/,
  /\bvoid\s+[\w$.]+\s*\(/,
  /\.(?:status|ok)\b/,
  /\|\|\s*(?::|true\b|echo\b|return\b|continue\b)/,
  /(?:2|&)>\s*\/dev\/null|>\s*\/dev\/null\s+2>&1/,
  /\bset\s+[-+][a-z]*[eo]/,
  /\bcontinue-on-error\b/,
]

const handlesErrors = (text) => ERROR_HANDLING.some((p) => p.test(text))

// A changed file as it was and as it is now, or null when either can't be read as text. The whole file is read, so a
// change deep inside a catch body still counts.
const bothVersions = (root, base, file) => {
  let before = ''
  const entry = execFileSync('git', ['-c', 'core.quotePath=false', '--literal-pathspecs', 'ls-tree', '-z', base, '--', file], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (entry) {
    // A link or a submodule isn't a file to read.
    if (!entry.startsWith('100')) return null
    before = execFileSync('git', ['cat-file', 'blob', `${base}:${file}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
  }
  const now = lstatSync(path.join(root, file), { throwIfNoEntry: false })
  // A link or a pipe isn't read: it could point anywhere, or never end.
  if (now && !now.isFile()) return null
  const text = `${before}\n${now ? readFileSync(path.join(root, file), 'utf8') : ''}`
  return text.includes('\0') ? null : text
}

// Why silent-failure-reviewer must run, or null when no changed file holds error handling.
const errorHandlingIn = (root, base, changed, cfg) => {
  const untracked = new Set(gitList(root, ['ls-files', '--others', '--exclude-standard']))
  const imports = instructionImports(root, [...gitList(root, ['ls-files']), ...untracked])
  for (const file of changed) {
    if (READABLE.test(file)) {
      const text = bothVersions(root, base, file)
      if (text === null) return `${file} can't be read as text`
      if (handlesErrors(text)) return `${file} holds error handling`
    } else if (!isDocsOnly([file], cfg, imports)) return `${file} is a file type this script can't judge`
  }
  return null
}

const reviewerList = (text) => {
  const cfg = text == null ? {} : JSON.parse(text)
  if (!isPlainObject(cfg)) throw new Error('it is not an object')
  const list = cfg.reviewers ?? DEFAULT_REVIEWERS
  if (!isStringArray(list)) throw new Error('"reviewers" must be a list of strings')
  return { cfg, list }
}

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

// The working copy belongs to the branch under review: it names the base branch, and can only ever add reviewers.
const workingCopy = (root, warnings) => {
  const file = path.join(root, '.claude', 'engineering.json')
  if (!existsSync(file)) return null
  try {
    return reviewerList(readFileSync(file, 'utf8'))
  } catch (e) {
    warnings.push(`the working-copy .claude/engineering.json is invalid (${e.message}): a repo-added reviewer may be missing, add it by hand`)
    return { cfg: {}, list: [] }
  }
}

// The config on the base branch, the pushed copy first: a local branch can be behind or missing. Null when neither has it.
const baseText = (root, base) => {
  for (const ref of [`origin/${base}`, base]) {
    try {
      return git(root, ['show', '--end-of-options', `${ref}:.claude/engineering.json`])
    } catch {
      // try the next ref; none at all is handled by the caller
    }
  }
  return null
}

/**
 * The reviewer list from the base branch (AGENTS.md F11). It is trusted only when the diff covers the whole branch from
 * the repo's own base and the list came from there: otherwise the branch could choose a base that drops reviewers, so
 * the default, usual-base and working-copy reviewers are all added and nothing is skipped.
 */
const configured = (root, base, covered, warnings) => {
  const local = workingCopy(root, warnings)
  let found = null
  const text = isRef(base) ? baseText(root, base) : null
  if (text !== null) {
    try {
      found = reviewerList(text)
    } catch (e) {
      warnings.push(`the base-branch .claude/engineering.json is invalid (${e.message}): every configured and default reviewer is kept`)
    }
  } else if (local) warnings.push(`the base branch has no readable .claude/engineering.json: every configured and default reviewer is kept`)
  else found = reviewerList(null)
  if (found && covered) return { ...found, trusted: true }
  return { cfg: found?.cfg ?? {}, list: [...DEFAULT_REVIEWERS, ...(found?.list ?? []), ...usualLists(root, warnings), ...(local?.list ?? [])], trusted: false }
}

// The branch may have named another base, so an untrusted list also takes the reviewers that the usual base branches
// and the repo's declared one configure. These only ever add.
const usualLists = (root, warnings) => {
  const branches = new Set(['develop', 'main'])
  try {
    branches.add(repoBase(root))
  } catch (e) {
    warnings.push(`the repo's base branch can't be worked out (${e.message})`)
  }
  return [...branches].flatMap((branch) => {
    const text = baseText(root, branch)
    if (text === null) return []
    try {
      return reviewerList(text).list
    } catch (e) {
      warnings.push(`${branch}'s .claude/engineering.json is invalid (${e.message})`)
      return []
    }
  })
}

// The base the repo itself declares, so a branch can't pick another one: what develop's config names (develop when it
// names none), and in a repo with no develop, the same for the remote's default branch.
const repoBase = (root) => {
  const declared = (branch) => {
    const text = baseText(root, branch)
    return text === null ? branch : baseBranchOf(JSON.parse(text))
  }
  try {
    git(root, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/develop'])
  } catch {
    let head = 'develop'
    try {
      head = git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).replace(/^origin\//, '')
    } catch {
      // the remote's default branch isn't recorded here: the documented default stands
    }
    return head === 'develop' ? head : declared(head)
  }
  return declared('develop')
}

// The base branch the working copy names, and the changed files since it. `doubt` says why the list can't be relied on.
const diffOf = (root) => {
  let base = 'develop'
  try {
    const file = path.join(root, '.claude', 'engineering.json')
    if (existsSync(file)) base = baseBranchOf(JSON.parse(readFileSync(file, 'utf8')))
  } catch (e) {
    return { base, commit: null, changed: null, doubt: `the working copy names no usable base branch (${e.message})` }
  }
  try {
    const expected = repoBase(root)
    if (base !== expected) throw new Error(`"${base}" isn't the repo's base branch "${expected}"`)
    const found = resolveBase(root, base)
    if (!found.resolved) throw new Error(found.note)
    if (!coversBranch(root, base, { ...found, explicit: false })) throw new Error(`"${base}" doesn't show every change on this branch`)
    const changed = changedFiles(root, found.commit)
    if (!changed.length) throw new Error('nothing has changed')
    return { base, commit: found.commit, changed, doubt: null }
  } catch (e) {
    return { base, commit: null, changed: null, doubt: `the diff can't be relied on (${e.message})` }
  }
}

const select = (cwd) => {
  const root = git(cwd, ['rev-parse', '--show-toplevel'])
  const warnings = []
  const { base, commit, changed, doubt } = diffOf(root)
  const { cfg, list, trusted } = configured(root, base, doubt === null, warnings)

  let reason = doubt
  if (!reason) {
    try {
      reason = errorHandlingIn(root, commit, changed, cfg)
    } catch (e) {
      reason = `the diff can't be read (${e.message})`
      warnings.push(reason)
    }
  } else warnings.push(reason)

  const touches = (test) => changed === null || changed.some(test)
  const names = new Set(list.map((n) => n.trim()).filter(Boolean))
  if (touches((f) => f.toLowerCase().startsWith('.github/workflows/'))) names.add(WORKFLOW)
  if (touches((f) => dependencyKind(f) !== null)) names.add(SUPPLY)
  const skipped = []
  if (trusted && !reason && names.delete(SILENT)) skipped.push({ agent: SILENT, reason: 'no changed file holds error handling' })
  return {
    stage1: [...names].filter((n) => n === GOVERNANCE),
    stage2: [...names].filter((n) => n !== GOVERNANCE),
    skipped,
    warnings: warnings.map((w) => printable(w)),
  }
}

if (isMainModule(import.meta.url)) {
  try {
    console.log(JSON.stringify(select(process.cwd())))
  } catch (e) {
    console.error(`select-reviewers: ${printable(e.stderr?.trim() || e.message)}`)
    process.exitCode = 1
  }
}

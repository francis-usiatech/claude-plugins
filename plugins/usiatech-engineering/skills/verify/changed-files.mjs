// The base commit a branch is compared with, and the files changed since it. Shared by the verify gate (gate.mjs) and
// the release reviewer selection (scripts/select-reviewers.mjs).
import { execFileSync } from 'node:child_process'
import { printable } from './gate-steps.mjs'
import { hasControlChar } from '../../templates/github/scripts/governance-rules.mjs'
import { isPlainObject, isNonEmptyString } from '../../templates/github/scripts/workflow-rules.mjs'

// The two helpers below repeat what templates/github/scripts/fake-pass-check.mjs does. That file is a CI template
// repos copy, and it keeps these two to itself, so the list is rebuilt here rather than imported.
// -z keeps non-ASCII and unusual paths unquoted.
export const gitList = (cwd, args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args, '-z'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
  .split('\0').filter(Boolean)

// The files `verify` treats as changed: the diff against `base` (HEAD, or the merge-base for the full gate) plus
// untracked files, relative to the repo root. The diff is with the working tree, so uncommitted changes count too.
// A rename is listed as its old and its new path, so a file moved out of a folder still counts as a change there.
export const changedFiles = (root, base) => [...gitList(root, ['diff', '--name-only', '--no-renames', base]), ...gitList(root, ['ls-files', '--others', '--exclude-standard'])]

// A ref that starts with a dash would reach git as an option, and one with a control character can't be printed.
export const isRef = (ref) => isNonEmptyString(ref) && !ref.startsWith('-') && !hasControlChar(ref) && !/\s/.test(ref)

// The branch the full gate compares with (ESP-55): `--base <ref>`, else git.baseBranch, else develop.
export const baseBranchOf = (cfg) => {
  const git = cfg.git ?? {}
  if (!isPlainObject(git)) throw new Error('.claude/engineering.json "git" is not an object.')
  if (git.baseBranch === undefined) return 'develop'
  if (!isRef(git.baseBranch)) throw new Error('.claude/engineering.json "git.baseBranch" must be a branch name.')
  return git.baseBranch
}

const mergeBase = (root, ref) => execFileSync('git', ['merge-base', 'HEAD', ref], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

// Whether commit `a` is an ancestor of commit `b`. git exits 1 for "no"; both are commits merge-base just printed, so
// any other failure is also read as "no", and the caller keeps the local branch's merge-base.
const isAncestor = (root, a, b) => {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', a, b], { cwd: root, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/**
 * The commit the full gate compares with: the merge-base of HEAD and `ref` or `origin/<ref>`, whichever is newer, since
 * a local branch can be behind the one the work was cut from. When neither resolves, HEAD, with a note that says so, so
 * the gate still runs; a base the user named with --base (`explicit`) that can't be found stops the gate instead.
 * @returns {{ commit: string, note: string, resolved: boolean }} resolved is false on the HEAD fallback
 */
export const resolveBase = (root, ref, { explicit = false } = {}) => {
  const found = []
  const errors = []
  for (const candidate of [ref, `origin/${ref}`]) {
    try {
      found.push({ candidate, commit: mergeBase(root, candidate) })
    } catch (e) {
      errors.push((e.stderr || e.message).replace(/\s+/g, ' ').trim())
    }
  }
  if (found.length) {
    const [first, second] = found
    const best = second && second.commit !== first.commit && isAncestor(root, first.commit, second.commit) ? second : first
    return { commit: best.commit, note: `Base: merge-base with ${printable(best.candidate)} (${best.commit.slice(0, 7)})`, resolved: true }
  }
  const why = errors.filter(Boolean).join('; ')
  const missing = `could not find "${printable(ref)}" or "origin/${printable(ref)}"${why ? ` (${printable(why)})` : ''}`
  if (explicit) throw new Error(`--base ${missing}.`)
  return { commit: 'HEAD', note: `Base: ${missing}, so changed files are compared with HEAD.`, resolved: false }
}

const gitOk = (root, args) => {
  try {
    execFileSync('git', args, { cwd: root, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/**
 * Whether the changed-file list covers every change on the branch, so a docs-only verdict can be trusted. Only the
 * configured base branch qualifies, and only from another branch: a `--base` ref, a fallback to HEAD, a ref that is no
 * branch (`@`, `HEAD~0`, a commit) or the current branch itself gives a merge-base at HEAD that hides committed code.
 * A detached HEAD, or a local base moved onto unpushed work (`git branch -f develop HEAD`), is not trusted either.
 * On any doubt the answer is no, so the gate runs.
 */
export const coversBranch = (root, ref, { resolved, explicit, commit }) => {
  if (!resolved || explicit) return false
  const hasRemote = gitOk(root, ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${ref}`])
  if (!hasRemote && !gitOk(root, ['show-ref', '--verify', '--quiet', `refs/heads/${ref}`])) return false
  let current
  try {
    current = execFileSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return false // detached HEAD (or symbolic-ref failed): the branch's own commits can't be told apart
  }
  // Branch names compare without case: on Windows `Develop` checks out `develop`.
  const lower = current.toLowerCase()
  if (lower === ref.toLowerCase() || lower === `origin/${ref}`.toLowerCase()) return false
  // With a remote base, the merge-base must already be on it, so local commits moved onto the base still count.
  return !hasRemote || isAncestor(root, commit, `origin/${ref}`)
}

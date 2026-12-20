// usiatech-engineering: the release merge, tag and clean-up without a model in the loop (ESP-174).
//   release-git.mjs promote                 merges the base branch into the release branch and tags it, locally.
//   release-git.mjs cleanup --branch <name> deletes a released local branch.
// It never pushes: it prints { run: [...] } and the caller runs each command on its own, so the guard reads every
// push and remote delete. Exit 1 means stop: nothing later may run. Node built-ins only.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readConfigText } from './session-check.mjs'
import { isMainModule } from '../templates/github/scripts/main-module.mjs'
import { isPlainObject } from '../templates/github/scripts/governance-rules.mjs'

const SEMVER_FORMAT = 'vX.Y.Z'
const DATE_FORMAT = 'DDMMMYYYY-XX'
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
// Names go into commands the caller runs in a shell, so only characters no shell reads as syntax.
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_./+-]*$/

const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const exists = (cwd, ref) => {
  try {
    git(cwd, 'rev-parse', '--verify', '--quiet', ref)
    return true
  } catch (e) {
    if (e.status === 1) return false
    throw e
  }
}
const isAncestor = (cwd, ref, of) => {
  try {
    git(cwd, 'merge-base', '--is-ancestor', ref, of)
    return true
  } catch (e) {
    if (e.status === 1) return false
    throw e
  }
}
const safe = (name, what) => {
  if (typeof name !== 'string' || !SAFE_NAME.test(name)) throw new Error(`${what} "${name}" is not a plain branch or tag name`)
  return name
}

// Settings come from the base-branch config (AGENTS.md F11), with the documented defaults.
const settings = (cwd) => {
  const { text, warning, base } = readConfigText(cwd)
  if (warning) throw new Error(`${warning} isn't enough: the release settings must be on the base branch`)
  const cfg = text == null ? {} : JSON.parse(text)
  const section = isPlainObject(cfg) && isPlainObject(cfg.git) ? cfg.git : {}
  return {
    base: safe(base, 'base branch'),
    release: safe(section.releaseBranch ?? 'main', 'release branch'),
    tagFormat: section.tagFormat ?? DATE_FORMAT,
  }
}

const dateTag = (cwd) => {
  const now = new Date()
  const day = `${String(now.getDate()).padStart(2, '0')}${MONTHS[now.getMonth()]}${now.getFullYear()}`
  const used = git(cwd, 'tag', '-l', `${day}-*`).split('\n').map((t) => Number(t.slice(day.length + 1)) || 0)
  return `${day}-${String(Math.max(0, ...used) + 1).padStart(2, '0')}`
}

// next-version.mjs already checks that every version file holds the bumped version.
const semverTag = (cwd) => {
  const script = fileURLToPath(new URL('./next-version.mjs', import.meta.url))
  let out
  try {
    out = JSON.parse(execFileSync(process.execPath, [script], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))
  } catch (e) {
    throw new Error(e.stderr?.trim() || e.message)
  }
  if (!out.bumpMerged) throw new Error('no merged version bump since the last tag: bump the version before releasing')
  return out.nextTag
}

const promote = (cwd) => {
  const { base, release, tagFormat } = settings(cwd)
  if (tagFormat !== SEMVER_FORMAT && tagFormat !== DATE_FORMAT) throw new Error(`unknown "git.tagFormat" ${tagFormat}: use ${SEMVER_FORMAT} or ${DATE_FORMAT}`)
  if (git(cwd, 'status', '--porcelain', '-z', '--untracked-files=no')) throw new Error('the working tree has uncommitted changes')
  git(cwd, 'fetch', '--quiet', '--tags', 'origin')
  if (git(cwd, 'rev-parse', `refs/heads/${base}`) !== git(cwd, 'rev-parse', `refs/remotes/origin/${base}`)) {
    throw new Error(`the local "${base}" differs from origin/${base}: update it first`)
  }
  const start = git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD')
  if (start === 'HEAD') throw new Error('HEAD is detached: check out a branch first')
  // Commits only the local release branch holds are a release whose push didn't happen, or work nobody reviewed.
  if (exists(cwd, `refs/heads/${release}`) && !isAncestor(cwd, `refs/heads/${release}`, `origin/${release}`)) {
    const pending = git(cwd, 'tag', '--points-at', release).split('\n').filter(Boolean)
    const redo = `${pending.length ? `git tag -d ${pending.join(' ')} && ` : ''}git branch -f ${release} origin/${release}`
    const push = pending.length ? `If they are the release from an earlier run, push it with \`git push --atomic origin ${release} ${pending[0]}\`. ` : ''
    throw new Error(`"${release}" holds commits that are not in origin/${release}. ${push}To drop them and release again: \`${redo}\`.`)
  }
  const tag = safe(tagFormat === SEMVER_FORMAT ? semverTag(cwd) : dateTag(cwd), 'tag')
  if (exists(cwd, `refs/tags/${tag}`)) throw new Error(`the tag ${tag} already exists`)
  git(cwd, 'checkout', '--quiet', release)
  try {
    git(cwd, 'merge', '--quiet', '--ff-only', `origin/${release}`)
    try {
      git(cwd, 'merge', '--quiet', '--no-ff', '--no-edit', `origin/${base}`)
    } catch (e) {
      const why = (e.stdout || e.stderr || e.message).trim()
      if (exists(cwd, 'MERGE_HEAD')) git(cwd, 'merge', '--abort')
      throw new Error(`the merge of ${base} into ${release} failed, and nothing was tagged: ${why}`)
    }
    git(cwd, 'tag', tag)
  } finally {
    git(cwd, 'checkout', '--quiet', start)
  }
  return { tag, run: [`git push --atomic origin ${release} ${tag}`] }
}

const cleanup = (cwd, name) => {
  const { base, release } = settings(cwd)
  const branch = safe(name, 'branch')
  if (branch === base || branch === release) throw new Error(`"${branch}" is the base or release branch`)
  git(cwd, 'fetch', '--quiet', '--prune', 'origin')
  const refs = [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`].filter((ref) => exists(cwd, ref))
  if (!refs.length) throw new Error(`there is no branch "${branch}" here or on origin, so nothing was deleted`)
  // Judged against the pushed release branch, so a push that failed deletes nothing.
  for (const ref of refs) {
    if (!isAncestor(cwd, ref, `origin/${release}`)) throw new Error(`${ref} is not in origin/${release} yet, so nothing was deleted`)
  }
  if (refs.includes(`refs/heads/${branch}`)) {
    // git can't delete the branch that is checked out, so leave it for the base branch first.
    if (git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD') === branch) git(cwd, 'checkout', '--quiet', base)
    git(cwd, 'branch', '--quiet', '-d', branch)
  }
  return { deleted: branch, run: refs.includes(`refs/remotes/origin/${branch}`) ? [`git push origin --delete ${branch}`] : [] }
}

if (isMainModule(import.meta.url)) {
  const [command, flag, value] = process.argv.slice(2)
  try {
    if (command === 'promote') console.log(JSON.stringify(promote(process.cwd())))
    else if (command === 'cleanup' && flag === '--branch') console.log(JSON.stringify(cleanup(process.cwd(), value)))
    else throw new Error('usage: release-git.mjs promote | cleanup --branch <name>')
  } catch (e) {
    console.error(`release-git: ${e.stderr?.trim() || e.message}`)
    process.exitCode = 1
  }
}

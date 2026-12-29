// The gate policy a repo declares (`fullGate`, `governance.mergeStatus`), and the guard's refusal of a merge whose PR
// head has no passing gate status (ADR-0006). Unlike the dependency lookups (ADR-0001), this check refuses whenever it
// can't tell: a merge that waits costs less than one that skipped the gate.
import { execFile, execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isPlainObject } from '../../templates/github/scripts/workflow-rules.mjs'
import { baseBranchOf } from '../../skills/verify/changed-files.mjs'
import { simpleCommands, withoutDataText } from './guard-command.mjs'
import { loadConfig, isStatusName } from './guard-config.mjs'

const CONFIG = '.claude/engineering.json'
const FULL_GATE = ['session', 'pr']
// One deadline for both lookups, inside the hook's 10 s timeout: a hook that times out would let the merge through.
const DEADLINE_MS = 7000

const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const hasRef = (root, ref) => {
  try {
    git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
    return true
  } catch {
    return false
  }
}

// The repo's top folder, so a command run from a subfolder reads the same config. Outside a repo, the folder itself.
const topOf = (folder) => {
  try {
    return git(folder, ['rev-parse', '--show-toplevel']).trim()
  } catch {
    return folder
  }
}

class NoBaseBranch extends Error {}

// engineering.json on `ref`: its object, {} when the branch has none, or a thrown error.
const configOn = (root, ref) => {
  if (!git(root, ['ls-tree', '--name-only', ref, '--', CONFIG]).trim()) return {}
  let cfg
  try {
    cfg = JSON.parse(git(root, ['show', `${ref}:${CONFIG}`]))
  } catch (e) {
    throw new Error(`${CONFIG} on ${ref} could not be parsed: ${e.message}`)
  }
  if (!isPlainObject(cfg)) throw new Error(`${CONFIG} on ${ref} could not be parsed: not a JSON object`)
  return cfg
}

// The base-branch config, then origin/HEAD's when that is another ref. The working copy names the base branch, so the
// second keeps a status that a changed `git.baseBranch` would otherwise drop.
const baseConfigs = (folder) => {
  const root = topOf(folder)
  const branch = baseBranchOf(loadConfig(root).cfg)
  const ref = [`origin/${branch}`, 'origin/HEAD', branch].find((r) => hasRef(root, r))
  if (!ref) throw new NoBaseBranch(`the base branch "${branch}" was not found`)
  const refs = ref !== 'origin/HEAD' && hasRef(root, 'origin/HEAD') ? [ref, 'origin/HEAD'] : [ref]
  return refs.map((r) => configOn(root, r))
}

/**
 * The gate policy of the repo at `root`, from its base branch.
 * @returns {{ mergeStatus: string|null, fullGate: 'session'|'pr', note: string|null, error: string|null }}
 *   `pr` needs a merge status, since that status is then the only proof of the full gate.
 */
export const readGatePolicy = (root) => {
  const none = { mergeStatus: null, fullGate: 'session', note: null, error: null }
  let configs
  try {
    configs = baseConfigs(root)
  } catch (e) {
    // With no base branch at all, only a repo whose working copy names a key (or is broken) is held back: otherwise it
    // can't be told from a repo that never used the setting.
    const local = e instanceof NoBaseBranch ? loadConfig(topOf(root)) : null
    const unused = local && !local.error && local.cfg.governance?.mergeStatus == null && local.cfg.fullGate == null
    return unused ? none : { ...none, error: e.message }
  }
  if (configs.some((c) => c.governance != null && !isPlainObject(c.governance))) return { ...none, error: '"governance" must be an object' }
  const names = configs.map((c) => c.governance?.mergeStatus ?? null).filter((v) => v !== null)
  if (!names.every(isStatusName)) return { ...none, error: '"governance.mergeStatus" must be a status name' }
  const mergeStatus = names[0] ?? null
  const [cfg] = configs
  const fullGate = cfg.fullGate ?? 'session'
  if (!FULL_GATE.includes(fullGate)) return { ...none, mergeStatus, error: '"fullGate" must be "session" or "pr"' }
  if (fullGate === 'pr' && !mergeStatus) return { ...none, note: '"fullGate": "pr" needs "governance.mergeStatus", so the gate stays in the session' }
  return { ...none, mergeStatus, fullGate }
}

/** Runs `gh` and returns its output; throws on a failure or after `timeout`. */
export const runGh = (args, { cwd, timeout }) => new Promise((resolve, reject) => {
  execFile('gh', args, { cwd, timeout, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) reject(new Error(stderr.trim() || error.message))
    else resolve(stdout)
  })
})

// Whether text could hold a merge or a status write. Separate tests, not one pattern: a `[\s\S]*?` chain backtracks
// badly enough on a long command to outlast the hook's timeout, which would let everything through.
const GH = /\bgh(?:\.exe)?\b/i
const isCandidate = (text) => GH.test(text) && (/\bapi\b/i.test(text) || (/\bpr\b/i.test(text) && /\bmerge\b/i.test(text)))
// The same for text the guard can't split into words, or that another program would run: a PR merge, or an API call that
// could write one (a read of the statuses is not held back).
const WRITE_FLAG = /(?:^|\s)(?:-[XfF]|--(?:method|field|raw-field|input)\b)/
const couldWrite = (text) => MERGE_MUTATION.test(text) || (/merge|statuses/i.test(text) && WRITE_FLAG.test(text)) || (/\bgraphql\b/i.test(text) && /--input\b|query=@/.test(text))
const mentionsMerge = (text) => GH.test(text) && ((/\bapi\b/i.test(text) && couldWrite(text)) || (/\bpr\b/i.test(text) && /\bmerge\b/i.test(text)))
const MCP_MERGE = /^mcp__.*(?:merge_pull_request|merge_pr|pr_merge|auto_merge)/i
// Only these programs take a named merge as text; anything else (a shell keyword such as `do` or `!`, a wrapper such as
// `bash -c` or `setsid`) may run it, and the guard can't check that.
const TEXT_ONLY = ['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'findstr', 'select-string', 'sls', 'git']
const CD = ['cd', 'pushd', 'set-location', 'sl', 'chdir', 'push-location']
// Words that can stand before a `cd` that still changes the folder.
const BEFORE_CD = ['builtin', 'command', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', 'time']
const CD_FLAG = /^(?:-[LPe@]+|--|-(?:literal)?path)$/i
// A folder change anywhere in the text, so that unreadable commands and quoted scripts count too.
const CD_TARGET = /(?:^|[;&|({!\n"']|\b(?:then|do|if|else|builtin|command)\b)[ \t]*(?:cd|pushd|set-location|sl|chdir|push-location)[ \t]+(?:(?:-[LPe@]+|--|-(?:literal)?path)[ \t]+)*("[^"\n]*"|'[^'\n]*'|[^\s;&|)}"']+)/gi
// More changes than this, or more repos, can't be checked inside the hook's timeout.
const MAX_CHANGES = 50
const MAX_REPOS = 8
const VALUE_FLAGS = ['--body', '--body-file', '--subject', '--author-email', '--match-head-commit']
// A short flag (alone or bundled, as in `-sb`) whose value is the next word.
const SHORT_VALUE = /^-[dmrs]*[bFtA]$/
// -R/--repo in any spelling gh accepts; the value is attached or the next word.
const REPO_FLAG = /^(?:--repo(?:=|$)|-[dmrs]*R=?)(.*)$/
const WRITE_ENDPOINT = /(?:\/pulls\/[^/]+\/merge|\/statuses\/[^/]+|\/merges)\/?(?:\?|$)/i
const MERGE_MUTATION = /mergePullRequest|enablePullRequestAutoMerge|mergeBranch|createCommitStatus/i

const programName = (word) => word.split(/[\\/]/).at(-1).toLowerCase().replace(/\.exe$/, '')

// The words of `gh pr merge …` after "merge" and the repository it names, or null when this isn't a merge.
const mergeArgs = (words, envRepo) => {
  let repo = envRepo
  const rest = []
  for (let i = 1; i < words.length; i++) {
    const flag = REPO_FLAG.exec(words[i])
    if (flag) repo = flag[1] || words[++i]
    else rest.push(words[i])
  }
  return rest[0] === 'pr' && rest[1] === 'merge' ? { args: rest.slice(2), repo } : null
}

const apiWrite = (words) => {
  const args = []
  for (let i = 1; i < words.length; i++) {
    const flag = REPO_FLAG.exec(words[i])
    if (!flag) args.push(words[i])
    else if (!flag[1]) i++
  }
  if (args[0] !== 'api') return null
  const rest = args.slice(1)
  const method = rest.map((w, i) => (w === '-X' || w === '--method' ? rest[i + 1] : /^(?:-X|--method=)(.+)$/.exec(w)?.[1])).find(Boolean)
  const hasFields = rest.some((w) => /^(?:-[fF]|--(?:field|raw-field|input)(?:=|$))/.test(w))
  const writes = method ? method.toUpperCase() !== 'GET' : hasFields
  if (rest.includes('graphql')) {
    if (rest.some((w) => MERGE_MUTATION.test(w))) return 'a merge or status through GraphQL'
    if (rest.some((w) => /^--input(?:=|$)|query=@/.test(w))) return 'a GraphQL request read from a file'
  }
  return writes && rest.some((w) => WRITE_ENDPOINT.test(w)) ? 'a merge or commit status written through the API' : null
}

const wordsOf = (all) => {
  const start = all.findIndex((w) => !/^\w+=/.test(w))
  return start < 0 ? { words: [], env: all } : { words: all.slice(start), env: all.slice(0, start) }
}
const nameOf = (all) => {
  const [first] = wordsOf(all).words
  return first ? programName(first) : ''
}

// The merges a shell command makes and its commands, or a reason to refuse it in a gated repo.
const readCommand = (command, tool) => {
  const text = withoutDataText(command, tool, false)
  if (!isCandidate(text)) return { merges: [] }
  const commands = simpleCommands(text, tool === 'Bash')
  if (!commands) return mentionsMerge(text) ? { text, refuse: 'the guard could not read this command. Run `gh pr merge <number>` on its own, with plain arguments' } : { merges: [] }
  const merges = []
  let refuse = null
  for (const all of commands) {
    const { words, env } = wordsOf(all)
    if (!words.length) continue
    const name = programName(words[0])
    if (name !== 'gh') {
      if (!TEXT_ONLY.includes(name) && mentionsMerge(words.join(' '))) refuse ??= `a merge run through \`${name}\` can't be checked. Run \`gh pr merge <number>\` on its own`
      continue
    }
    const written = apiWrite(words)
    if (written) refuse ??= `${written} skips the gate status check`
    const merge = mergeArgs(words, env.find((w) => w.startsWith('GH_REPO='))?.slice(8) ?? null)
    if (merge) merges.push(merge)
  }
  return { text, commands, merges, refuse }
}

// The folder `cd <target>` leads to from `from`, or null when the target is only known at run time.
const resolveFolder = (from, target) => {
  const named = target.replace(/^(["'])(.*)\1$/, '$2').replace(/^(?:~|\$HOME|\$\{HOME\})(?=$|\/)/, os.homedir())
  // Git Bash writes `C:\repo` as `/c/repo`, which Node would read as a folder on the current drive.
  const bare = process.platform === 'win32' ? named.replace(/^\/([a-z])(?=$|\/)/i, '$1:/') : named
  return /^[-~]|[$`]/.test(bare) ? null : path.resolve(from, bare)
}

const isFolder = (folder) => {
  try {
    return statSync(folder).isDirectory()
  } catch {
    return false
  }
}

// The folder change a command makes, or null. `plain` is a bare `cd <dir>`, the only form the guard follows to a merge.
const changeOf = (all) => {
  const { words, env } = wordsOf(all)
  let i = 0
  while (BEFORE_CD.includes(words[i])) i++
  const name = words[i] ? programName(words[i]) : ''
  if (name === 'popd') return { popd: true, args: [], plain: false }
  if (!CD.includes(name)) return null
  return { popd: false, args: words.slice(i + 1).filter((w) => !CD_FLAG.test(w)), plain: i === 0 && !env.length }
}

// Every folder the command could run in (the session's, and each one it changes to, from there or from the one before),
// and whether a change can't be followed.
const reachedFolders = (text, commands, cwd) => {
  const targets = [...(commands ?? []).map((c) => changeOf(c)?.args[0]), ...Array.from(text.matchAll(CD_TARGET), (m) => m[1])].filter(Boolean)
  if (targets.length > 2 * MAX_CHANGES) return { folders: [cwd], refuse: 'the command changes folder too often to check' }
  const folders = new Set([cwd])
  let last = cwd
  let unknown = false
  for (const target of targets) {
    for (const from of [cwd, last]) {
      const folder = resolveFolder(from, target)
      if (!folder) unknown = true
      // Only a real folder counts, so a made-up one neither grows the path nor stands in for a repo.
      else if (isFolder(folder)) {
        folders.add(folder)
        last = folder
      }
    }
  }
  return { folders: [...folders], refuse: unknown ? 'the folder the merge runs in could not be read. Use a literal path after `cd`' : null }
}

// The folder the merge runs in, or null when it can't be told. Other commands may share the line; a folder change before
// the merge must be a plain `cd <dir>`, outside any subshell, pipe or background job.
const mergeFolder = (text, commands, cwd) => {
  const at = commands.findIndex((c) => nameOf(c) === 'gh' && mergeArgs(wordsOf(c).words, null))
  const changes = commands.slice(0, at).map(changeOf).filter(Boolean)
  if (!changes.length) return cwd
  const bare = text.replace(/'[^']*'|"[^"$`\\]*"/g, 'Q').replace(/\d?>&\d/g, '')
  if (/[(){}`]|\|\||(?<!&)&(?!&)/.test(bare)) return null
  const pipe = bare.indexOf('|')
  if (pipe >= 0 && pipe < bare.search(/\bmerge\b/)) return null
  return changes.reduce((folder, c) => (folder && c.plain && c.args.length === 1 ? resolveFolder(folder, c.args[0]) : null), cwd)
}

const selectorOf = (args) => {
  for (let i = 0; i < args.length; i++) {
    if (VALUE_FLAGS.includes(args[i]) || SHORT_VALUE.test(args[i])) i++
    else if (!args[i].startsWith('-')) return args[i]
  }
  return null
}

const checkStatus = async (merge, name, gh) => {
  if (merge.args.some((a) => a.startsWith('--auto'))) return '`--auto` merges a later head, which may have no passing status'
  const deadline = Date.now() + DEADLINE_MS
  const call = (args) => gh(args, { cwd: merge.folder, timeout: Math.max(1, deadline - Date.now()) })
  const selector = selectorOf(merge.args)
  const pr = JSON.parse(await call(['pr', 'view', ...(selector ? [selector] : []), ...(merge.repo ? ['-R', merge.repo] : []), '--json', 'headRefOid,url']))
  const repo = /github[^/]*\/([^/]+\/[^/]+)\/pull\//.exec(pr.url)?.[1]
  if (!repo || !/^[0-9a-f]{40,64}$/.test(pr.headRefOid)) return 'GitHub did not return the PR head'
  const { statuses } = JSON.parse(await call(['api', `repos/${repo}/commits/${pr.headRefOid}/status?per_page=100`]))
  const state = statuses.find((s) => s.context === name)?.state
  return state === 'success' ? null : `the PR head ${pr.headRefOid.slice(0, 7)} has ${state ? `a "${state}"` : 'no'} "${name}" status`
}

/**
 * Why the guard refuses this tool call as a merge, or null to leave it alone. Never throws.
 * @param {{ tool: string, command: string, cwd: string, gh?: typeof runGh }} call
 * @returns {Promise<string|null>}
 */
export const mergeRefusal = async ({ tool, command, cwd, gh = runGh }) => {
  const mcp = MCP_MERGE.test(tool)
  try {
    const found = mcp ? { merges: [] } : readCommand(command, tool)
    if (!mcp && !found.refuse && !found.merges.length) return null
    const reached = mcp ? { folders: [cwd], refuse: null } : reachedFolders(found.text, found.commands, cwd)
    if (reached.refuse) return reached.refuse
    const repos = [...new Set(reached.folders.filter(isFolder).map(topOf))]
    if (repos.length > MAX_REPOS) return 'the command reaches too many repos to check'
    const required = repos.map(readGatePolicy)
    const unreadable = required.find((r) => r.error)
    if (unreadable) return `the gate policy could not be read: ${unreadable.error}`
    if (!required.some((r) => r.mergeStatus)) return null
    if (mcp) return 'a connector merge tool skips the gate status check. Use `gh pr merge <number>`'
    if (found.refuse) return found.refuse
    if (found.merges.length > 1) return 'run one merge per command, so each PR is checked'
    const folder = mergeFolder(found.text, found.commands, cwd)
    if (folder === null || !isFolder(folder)) return 'the folder the merge runs in could not be read. Run `cd <dir> && gh pr merge <number>`'
    const { mergeStatus, error } = readGatePolicy(folder)
    if (error) return `the gate policy could not be read: ${error}`
    return mergeStatus ? await checkStatus({ ...found.merges[0], folder }, mergeStatus, gh) : null
  } catch (e) {
    return `the gate status could not be checked (${e.message.replace(/\s+/g, ' ').trim()})`
  }
}

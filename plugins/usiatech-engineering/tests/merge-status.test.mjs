import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { makeRepo, cleanupTempDirs, git, writeFiles, runNode, PLUGIN_ROOT } from './helpers.mjs'
import { readGatePolicy, mergeRefusal } from '../hooks/scripts/merge-status.mjs'
import { evaluate, sanitizeConfig } from '../hooks/scripts/governance-policy.mjs'

after(cleanupTempDirs)

const CONFIG = '.claude/engineering.json'
const config = (value) => ({ [CONFIG]: JSON.stringify(value) })
const gated = () => makeRepo({ baseFiles: config({ governance: { mergeStatus: 'gate' } }) })

// A stub for `gh`: the head commit and its statuses, or a failure.
const stubGh = (statuses, calls = []) => async (args) => {
  calls.push(args)
  if (statuses instanceof Error) throw statuses
  if (args[0] === 'pr') return JSON.stringify({ headRefOid: 'a'.repeat(40), url: 'https://github.com/o/r/pull/7' })
  return JSON.stringify({ statuses })
}
const run = async (root, command, gh, tool = 'Bash') => {
  const input = tool.startsWith('mcp__') ? { tool_name: tool, tool_input: {}, cwd: root } : { tool_name: tool, tool_input: { command }, cwd: root }
  const cfg = {}
  return evaluate(input, { root, cfg, gh })
}
const refused = (r) => r?.decision === 'deny'
// A folder as a shell command names it: bash reads a Windows backslash as an escape.
const sh = (folder) => folder.replaceAll('\\', '/')
const passing = [{ context: 'gate', state: 'success' }]

describe('readGatePolicy (R2, R6)', () => {
  it('should read the keys from the base branch, not the working tree', () => {
    const root = gated()
    writeFiles(root, config({ governance: {} }))
    assert.equal(readGatePolicy(root).mergeStatus, 'gate')
  })

  it('should read pr mode only with a merge status, and say why otherwise', () => {
    const both = makeRepo({ baseFiles: config({ fullGate: 'pr', governance: { mergeStatus: 'gate' } }) })
    assert.equal(readGatePolicy(both).fullGate, 'pr')
    const alone = readGatePolicy(makeRepo({ baseFiles: config({ fullGate: 'pr' }) }))
    assert.equal(alone.fullGate, 'session')
    assert.match(alone.note, /mergeStatus/)
    assert.equal(readGatePolicy(makeRepo()).fullGate, 'session')
  })

  it('should keep a status origin/HEAD names when the working copy points the base branch elsewhere', async () => {
    const root = gated()
    git(root, 'push', '-q', 'origin', 'develop:main')
    git(root, 'remote', 'set-head', 'origin', 'main')
    git(root, 'checkout', '-q', '-b', 'loose', 'develop')
    writeFiles(root, config({}))
    git(root, 'commit', '-qam', 'no status')
    git(root, 'push', '-q', 'origin', 'loose')
    writeFiles(root, config({ git: { baseBranch: 'loose' } }))
    assert.equal(readGatePolicy(root).mergeStatus, 'gate')
    assert.ok(refused(await run(root, 'gh pr merge 7', stubGh([]))))
  })

  it('should report a bad value as an error', () => {
    assert.match(readGatePolicy(makeRepo({ baseFiles: config({ fullGate: 'ci' }) })).error, /fullGate/)
    assert.match(readGatePolicy(makeRepo({ baseFiles: config({ governance: { mergeStatus: '' } }) })).error, /mergeStatus/)
    assert.match(readGatePolicy(makeRepo({ baseFiles: { [CONFIG]: '{' } })).error, /parsed/)
  })
})

describe('a repo with no base branch and no key (R6; AC6)', () => {
  it('should read as the session gate, not as an error', () => {
    const root = makeRepo()
    git(root, 'remote', 'remove', 'origin')
    git(root, 'branch', '-D', 'develop')
    assert.deepEqual(readGatePolicy(root), { mergeStatus: null, fullGate: 'session', note: null, error: null })
  })
})

describe('gate.mjs --full-gate (R2; AC2)', () => {
  const GATE = path.join(PLUGIN_ROOT, 'skills', 'verify', 'gate.mjs')
  const mode = (cfg) => runNode(GATE, { cwd: makeRepo({ baseFiles: config(cfg) }), args: ['--full-gate'] })

  it('should print the mode the base branch declares, and exit 2 on a bad value', async () => {
    assert.match((await mode({ fullGate: 'pr', governance: { mergeStatus: 'gate' } })).stdout, /^full gate: pr$/m)
    assert.match((await mode({})).stdout, /^full gate: session$/m)
    assert.match((await mode({ fullGate: 'pr' })).stdout, /^full gate: session \(.*mergeStatus/m)
    assert.equal((await mode({ fullGate: 'ci' })).code, 2)
  })
})

describe('merge refusal (R6; AC6)', () => {
  it('should allow a merge whose head status is success, and ask GitHub about that PR', async () => {
    const calls = []
    assert.ok(!refused(await run(gated(), 'gh pr merge 7 --squash', stubGh(passing, calls))))
    assert.deepEqual(calls[0].slice(0, 3), ['pr', 'view', '7'])
    assert.match(calls[1].join(' '), new RegExp(`repos/o/r/commits/${'a'.repeat(40)}/status`))
  })

  it('should refuse a missing, failed or unreadable status', async () => {
    const root = gated()
    for (const statuses of [[], [{ context: 'gate', state: 'failure' }], [{ context: 'other', state: 'success' }], new Error('timeout')]) {
      assert.ok(refused(await run(root, 'gh pr merge 7', stubGh(statuses))), String(statuses))
    }
  })

  it('should change nothing in a repo that names no status', async () => {
    const calls = []
    assert.ok(!refused(await run(makeRepo(), 'gh pr merge 7', stubGh([], calls))))
    assert.equal(calls.length, 0)
  })

  it('should refuse the other ways in', async () => {
    const root = gated()
    for (const command of [
      'gh pr merge 7 --auto',
      'gh -R o/r pr merge 7 --auto',
      'bash -c "gh pr merge 7"',
      'gh pr merge $PR',
      'gh pr merge 7 && gh pr merge 8',
      'gh api -X PUT repos/o/r/pulls/7/merge',
      'gh api repos/o/r/statuses/abc -f state=success',
      "gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'",
      'gh api -X POST repos/o/r/merges -f base=main -f head=develop',
      'gh api repos/o/r/statuses/abc -fstate=success',
      'gh pr merge 7 --auto=true',
    ]) assert.ok(refused(await run(root, command, stubGh(passing))), command)
    assert.ok(refused(await run(root, '', stubGh(passing), 'mcp__github__merge_pull_request')))
  })

  it('should refuse a merge from a subfolder with no passing status', async () => {
    const root = gated()
    writeFiles(root, { 'sub/a.txt': 'a' })
    assert.equal(readGatePolicy(path.join(root, 'sub')).mergeStatus, 'gate')
    assert.ok(refused(await run(root, 'cd sub && gh pr merge 7', stubGh([]))))
    assert.ok(refused(await run(path.join(root, 'sub'), 'gh pr merge 7', stubGh([]))))
    assert.ok(refused(await run(root, 'cd nowhere; gh pr merge 7', stubGh(passing))))
  })

  it('should refuse a merge inside a shell construct or behind another program', async () => {
    const root = gated()
    for (const command of [
      'if true; then gh pr merge 7; fi',
      'for n in 7; do gh pr merge $n; done',
      'while true; do gh pr merge 7; done',
      '! gh pr merge 7',
      '{ gh pr merge 7; }',
      '(gh pr merge 7)',
      'setsid gh pr merge 7',
      'stdbuf -oL gh pr merge 7',
      'then_x=1; true && ! gh api -X PUT repos/o/r/pulls/7/merge',
      'gh -R o/r api -X PUT repos/o/r/pulls/7/merge',
      'gh -R o/r api repos/o/r/statuses/abc -f state=success',
    ]) assert.ok(refused(await run(root, command, stubGh([]))), command)
  })

  it('should allow other commands on the same line, and check the head as it is now', async () => {
    const root = gated()
    writeFiles(root, { 'sub/a.txt': 'a' })
    for (const command of ['cd sub && gh pr merge 7', 'gh pr merge 7 --squash 2>&1 | tail -5', 'gh pr merge 7 --body "a; b (c)"',
      'git push && gh pr merge 7 --squash', 'gh pr checkout 8 && gh pr merge 7', 'echo y | gh pr merge 7', 'cd -P sub && git status && gh pr merge 7']) {
      assert.ok(!refused(await run(root, command, stubGh(passing))), command)
      assert.ok(refused(await run(root, command, stubGh([]))), command)
    }
    for (const command of [
      'pushd /tmp && git pull && popd && gh pr merge 7',
      'gh api graphql -f query="mutation { mergePullRequest(input: {pullRequestId: \\"$ID\\"}) { clientMutationId } }"',
      'gh api graphql -f query="mutation { enablePullRequestAutoMerge(input: {pullRequestId: \\"$ID\\"}) { clientMutationId } }"',
      'gh api graphql --input "$F"',
      'gh api graphql -F query=@"$F"',
      'gh api -X PUT "repos/o/r/pulls/$N/merge"',
      'cd README.md; gh pr merge 7',
    ]) assert.ok(refused(await run(root, command, stubGh([]))), command)
    assert.ok(!refused(await run(root, 'gh api "repos/o/r/commits/$SHA/statuses"', stubGh([]))), 'a read')
  })

  it('should follow or refuse a folder change from outside a gated repo', async () => {
    const root = gated()
    const open = makeRepo()
    for (const command of [`cd -- ${sh(root)} && gh pr merge 7`, `cd -P ${sh(root)} && gh pr merge 7`, `if cd ${sh(root)}; then gh pr merge 7; fi`,
      `builtin cd ${sh(root)} && gh pr merge 7`, `X=1 cd ${sh(root)} && gh pr merge 7`, `bash -c "cd ${sh(root)} && gh pr merge 7"`,
      'cd "$REPO" && gh pr merge 7', 'cd - && gh pr merge 7']) {
      assert.ok(refused(await run(open, command, stubGh([]))), command)
    }
    const many = Array.from({ length: 12 }, (_, i) => `cd ${sh(open)}/d${i}; `).join('')
    writeFiles(open, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`d${i}/a`, 'a'])))
    assert.ok(!refused(await run(open, `${many}gh pr merge 7`, stubGh([]))), 'many folders of one ungated repo')
  })

  it('should follow a folder written as Git Bash writes it (/c/repo on Windows)', async () => {
    const root = gated()
    const drive = sh(root).replace(/^([a-z]):/i, (_, letter) => `/${letter.toLowerCase()}`)
    assert.ok(refused(await run(makeRepo(), `cd ${drive} && gh pr merge 7`, stubGh([]))))
  })

  it('should apply the policy of every folder the command reaches', async () => {
    const root = gated()
    const open = makeRepo()
    for (const command of [`(cd ${sh(open)} && ls) && gh pr merge 7`, `(cd ${sh(open)}); gh pr merge 7`, `ls | (cd ${sh(open)}) ; gh pr merge 7`]) {
      assert.ok(refused(await run(root, command, stubGh([]))), command)
    }
    for (const [command, tool] of [
      [`cd ${sh(root)} && gh api -X PUT repos/o/r/pulls/7/merge`],
      [`cd ${sh(root)} && bash -c "gh pr merge 7"`],
      [`gh pr merge 1; cd ${sh(root)} && gh pr merge 7`],
      [`Set-Location ${sh(root)}; gh pr merge 7`, 'PowerShell'],
      [`Push-Location -Path ${sh(root)}; gh pr merge 7`, 'PowerShell'],
    ]) assert.ok(refused(await run(open, command, stubGh([]), tool)), command)
    assert.ok(!refused(await run(root, `cd ${sh(open)} && gh pr merge 7`, stubGh([]))), 'a merge that really runs in an ungated repo')
  })

  it('should stay linear on a long command that mentions a merge', async () => {
    const root = gated()
    const command = `cat <<EOF\n${'gh pr '.repeat(20000)}${'\n'.repeat(20000)}EOF`
    const started = Date.now()
    await mergeRefusal({ tool: 'Bash', command, cwd: root, gh: stubGh([]) })
    assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`)
  })

  it('should stay fast and still see a gated folder behind many folder changes', async () => {
    const root = gated()
    const open = makeRepo()
    const fakes = Array.from({ length: 12 }, (_, i) => `cd /nowhere${i}; `).join('')
    assert.ok(refused(await run(open, `${fakes}cd ${sh(root)}; gh pr merge 7`, stubGh([]))))
    const started = Date.now()
    assert.ok(refused(await run(root, `${'cd x; '.repeat(20000)}gh pr merge 7`, stubGh([]))))
    assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`)
  })

  it('should refuse a GraphQL request read from a file, and keep the deny under bypass', async () => {
    const root = gated()
    for (const command of ['gh api graphql --input merge.json', 'gh api graphql -F query=@merge.graphql']) {
      assert.ok(refused(await run(root, command, stubGh(passing))), command)
    }
    const r = await evaluate({ tool_name: 'Bash', tool_input: { command: 'gh pr merge 7' }, cwd: root }, { root, cfg: { governance: { bypass: true } }, gh: stubGh([]) })
    assert.ok(refused(r))
  })

  it('should check the repo the merge names, however it is written', async () => {
    const root = gated()
    for (const command of ['gh -Ro/other pr merge 7', 'gh pr merge 7 -Ro/other', 'gh pr merge -sR o/other 7', 'GH_REPO=o/other gh pr merge 7']) {
      const calls = []
      await run(root, command, stubGh(passing, calls))
      assert.deepEqual(calls[0]?.slice(0, 5), ['pr', 'view', '7', '-R', 'o/other'], command)
    }
  })

  it('should not take the value of a bundled flag for the PR', async () => {
    const calls = []
    await run(gated(), 'gh pr merge -sb done 7', stubGh(passing, calls))
    assert.equal(calls[0]?.[2], '7')
  })

  it('should leave reads and text that only mentions a merge alone', async () => {
    const root = gated()
    for (const command of ['gh api repos/o/r/commits/abc/statuses', 'gh pr view 7', 'git commit -m "explain gh pr merge"', 'grep -r "gh pr merge" .']) {
      assert.ok(!refused(await run(root, command, stubGh([]))), command)
    }
  })

  it('should refuse when the base config is broken', async () => {
    const root = makeRepo({ baseFiles: { [CONFIG]: '{' } })
    assert.ok(refused(await run(root, 'gh pr merge 7', stubGh(passing))))
  })

  it('should refuse when the base ref is missing and the working tree names a status', async () => {
    const root = makeRepo()
    git(root, 'remote', 'remove', 'origin')
    git(root, 'branch', '-D', 'develop')
    writeFiles(root, config({ governance: { mergeStatus: 'gate' } }))
    assert.ok(refused(await run(root, 'gh pr merge 7', stubGh(passing))))
  })
})

describe('merge check wiring (R6; AC6)', () => {
  it('should run the guard hook for shell and connector merge tools', () => {
    const [entry] = JSON.parse(readFileSync(path.join(PLUGIN_ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks.PreToolUse
    const matcher = new RegExp(`^(?:${entry.matcher})$`)
    for (const tool of ['Bash', 'PowerShell', 'mcp__github__merge_pull_request', 'mcp__x__enable_pr_auto_merge']) assert.match(tool, matcher)
    assert.doesNotMatch('mcp__github__get_pull_request', matcher)
  })

  it('should report a bad value of either key', () => {
    const problems = (cfg) => JSON.stringify(sanitizeConfig(cfg))
    assert.match(problems({ governance: { mergeStatus: 3 } }), /governance\.mergeStatus[^,]* must be a status name/)
    assert.match(problems({ fullGate: 'ci' }), /fullGate[^,]* must be/)
  })
})

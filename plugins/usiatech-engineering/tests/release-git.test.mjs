// scripts/release-git.mjs (ESP-174; spec R4, AC5): the release merge, tag and clean-up in temp repos with a bare origin.
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { PLUGIN_ROOT, cleanupTempDirs, git, makeRepo, runNode, writeFiles } from './helpers.mjs'

after(cleanupTempDirs)

const SCRIPT = path.join(PLUGIN_ROOT, 'scripts', 'release-git.mjs')
const run = (cwd, ...args) => runNode(SCRIPT, { cwd, args })

// A repo whose develop holds one merged feature that main doesn't have yet. `config` is the base-branch config.
const repo = ({ config = {}, release = 'main', baseFiles = {} } = {}) => {
  const work = makeRepo({ baseFiles: { '.claude/engineering.json': JSON.stringify(config), 'a.txt': 'base\n', ...baseFiles } })
  git(work, 'push', '-q', 'origin', `develop:${release}`)
  git(work, 'branch', release, 'develop')
  writeFiles(work, { 'feature.txt': 'x\n' })
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'feat: x')
  git(work, 'push', '-q', 'origin', 'feature/x')
  git(work, 'checkout', '-q', 'develop')
  git(work, 'merge', '-q', '--no-ff', 'feature/x', '-m', 'merge feature')
  git(work, 'push', '-q', 'origin', 'develop')
  return work
}
const tags = (work) => git(work, 'tag', '-l')
const branches = (work) => git(work, 'branch', '--format=%(refname:short)').split('\n')
const today = () => {
  const d = new Date()
  return `${String(d.getDate()).padStart(2, '0')}${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][d.getMonth()]}${d.getFullYear()}`
}

describe('release-git.mjs promote (ESP-174 AC5)', () => {
  it('should merge the base into the release branch, tag it and print the push without pushing', async () => {
    const work = repo()
    git(work, 'tag', `${today()}-01`)
    const r = await run(work, 'promote')
    assert.equal(r.code, 0, r.stderr)
    const out = JSON.parse(r.stdout)
    assert.equal(out.tag, `${today()}-02`)
    assert.deepEqual(out.run, [`git push --atomic origin main ${today()}-02`])
    assert.equal(git(work, 'rev-parse', `${out.tag}^{commit}`), git(work, 'rev-parse', 'main'))
    assert.equal(git(work, 'show', 'main:feature.txt'), 'x')
    assert.notEqual(git(work, 'rev-parse', 'origin/main'), git(work, 'rev-parse', 'main'), 'the script does not push')
    assert.equal(git(work, 'rev-parse', '--abbrev-ref', 'HEAD'), 'develop', 'back on the starting branch')
  })

  it('should leave no tag and print no command when the merge conflicts', async () => {
    const work = repo()
    git(work, 'checkout', '-q', 'main')
    writeFiles(work, { 'feature.txt': 'other\n' })
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '-m', 'hotfix')
    git(work, 'push', '-q', 'origin', 'main')
    git(work, 'checkout', '-q', 'develop')
    const before = git(work, 'rev-parse', 'main')
    const r = await run(work, 'promote')
    assert.equal(r.code, 1)
    assert.match(r.stderr, /merge/i)
    assert.equal(r.stdout, '')
    assert.equal(tags(work), '')
    assert.equal(git(work, 'rev-parse', 'main'), before)
    assert.equal(git(work, 'status', '--porcelain'), '')
    assert.ok(branches(work).includes('feature/x'))
  })

  it('should use the release branch the base config names', async () => {
    const work = repo({ config: { git: { releaseBranch: 'production' } }, release: 'production' })
    const r = await run(work, 'promote')
    assert.equal(r.code, 0, r.stderr)
    assert.match(JSON.parse(r.stdout).run[0], /^git push --atomic origin production /)
  })

  // A second run after a push that failed or was never made must not add a tag or publish the old one unasked.
  it('should stop a rerun while the first merge and tag are unpushed, and say how to go on', async () => {
    const work = repo()
    const first = JSON.parse((await run(work, 'promote')).stdout)
    const r = await run(work, 'promote')
    assert.equal(r.code, 1)
    assert.equal(r.stdout, '')
    assert.match(r.stderr, new RegExp(`git push --atomic origin main ${first.tag}`))
    assert.match(r.stderr, /git branch -f main origin\/main/)
    assert.equal(tags(work), first.tag)
  })

  it('should publish neither the branch nor the tag when the printed push is rejected', async () => {
    const work = repo()
    const out = JSON.parse((await run(work, 'promote')).stdout)
    const origin = git(work, 'remote', 'get-url', 'origin')
    const moved = git(origin, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit-tree', 'main^{tree}', '-p', 'main', '-m', 'moved')
    git(origin, 'update-ref', 'refs/heads/main', moved)
    assert.throws(() => git(work, ...out.run[0].split(' ').slice(1)))
    assert.equal(git(origin, 'tag', '-l'), '')
  })

  it('should not tag commits that only the local release branch holds', async () => {
    const work = repo()
    git(work, 'checkout', '-q', 'main')
    git(work, 'commit', '-q', '--allow-empty', '-m', 'local only')
    git(work, 'checkout', '-q', 'develop')
    const r = await run(work, 'promote')
    assert.equal(r.code, 1)
    assert.match(r.stderr, /not in origin\/main/)
    assert.equal(tags(work), '')
  })

  it('should refuse a detached HEAD', async () => {
    const work = repo()
    git(work, 'checkout', '-q', '--detach')
    const r = await run(work, 'promote')
    assert.equal(r.code, 1)
    assert.match(r.stderr, /detached/)
    assert.equal(tags(work), '')
  })

  const semver = { git: { versionFiles: ['v.txt', 'w.txt'], tagFormat: 'vX.Y.Z' } }
  const bumped = (w) => {
    const work = repo({ config: semver, baseFiles: { 'v.txt': '1.0.0\n', 'w.txt': '1.0.0\n' } })
    git(work, 'tag', 'v1.0.0', 'main')
    writeFiles(work, { 'v.txt': '1.1.0\n', 'w.txt': `${w}\n` })
    git(work, 'commit', '-q', '-am', 'chore(release): 1.1.0')
    git(work, 'push', '-q', 'origin', 'develop')
    return work
  }

  it('should tag vX.Y.Z from the merged bump', async () => {
    const work = bumped('1.1.0')
    const r = await run(work, 'promote')
    assert.equal(r.code, 0, r.stderr)
    assert.equal(JSON.parse(r.stdout).tag, 'v1.1.0')
  })

  it('should stop with no merge and no tag when the version files disagree', async () => {
    const work = bumped('1.0.0')
    const before = git(work, 'rev-parse', 'main')
    const r = await run(work, 'promote')
    assert.equal(r.code, 1)
    assert.match(r.stderr, /w\.txt/)
    assert.equal(tags(work), 'v1.0.0')
    assert.equal(git(work, 'rev-parse', 'main'), before)
  })

  it('should stop when the version tag already exists', async () => {
    const work = bumped('1.1.0')
    git(work, 'tag', 'v1.1.0', 'main')
    const before = git(work, 'rev-parse', 'main')
    const r = await run(work, 'promote')
    assert.equal(r.code, 1)
    assert.equal(r.stdout, '')
    assert.equal(git(work, 'rev-parse', 'main'), before)
  })

  it('should stop on a tag format it does not know', async () => {
    const r = await run(repo({ config: { git: { tagFormat: 'rel-N' } } }), 'promote')
    assert.equal(r.code, 1)
    assert.match(r.stderr, /rel-N/)
  })

  it('should stop when the local base branch is not the pushed one', async () => {
    const work = repo()
    git(work, 'commit', '-q', '--allow-empty', '-m', 'local only')
    const r = await run(work, 'promote')
    assert.equal(r.code, 1)
    assert.match(r.stderr, /develop/)
    assert.equal(tags(work), '')
  })
})

describe('release-git.mjs cleanup (ESP-174 AC5)', () => {
  it('should delete the released local branch and print the remote delete', async () => {
    const work = repo()
    assert.equal((await run(work, 'promote')).code, 0)
    git(work, 'push', '-q', 'origin', 'main')
    const r = await run(work, 'cleanup', '--branch', 'feature/x')
    assert.equal(r.code, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout).run, ['git push origin --delete feature/x'])
    assert.ok(!branches(work).includes('feature/x'))
  })

  it('should delete nothing and print no command while the release push has not happened', async () => {
    const work = repo()
    assert.equal((await run(work, 'promote')).code, 0)
    const r = await run(work, 'cleanup', '--branch', 'feature/x')
    assert.equal(r.code, 1)
    assert.equal(r.stdout, '')
    assert.ok(branches(work).includes('feature/x'))
  })

  it('should fail for a branch that exists nowhere', async () => {
    const r = await run(repo(), 'cleanup', '--branch', 'feature/typo')
    assert.equal(r.code, 1)
    assert.equal(r.stdout, '')
    assert.match(r.stderr, /feature\/typo/)
  })

  for (const name of ['main', 'develop', '--force', 'a;rm']) {
    it(`should refuse to clean up "${name}"`, async () => {
      const r = await run(repo(), 'cleanup', '--branch', name)
      assert.equal(r.code, 1)
      assert.equal(r.stdout, '')
    })
  }
})

import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { makeRepo, cleanupTempDirs, git, writeFiles } from './helpers.mjs'
import { treeHash, configHash, writeRecord, LAST_FULL_PASS } from '../skills/verify/gate-record.mjs'
import { postGateStatus } from '../scripts/post-gate-status.mjs'

after(cleanupTempDirs)

const CONFIG = '.claude/engineering.json'
const ARCHIVE = '.claude/plans/archive/2026-01-01-x.md'
const repo = (cfg = { governance: { mergeStatus: 'gate' } }, extra = {}) => makeRepo({ baseFiles: { [CONFIG]: JSON.stringify(cfg), 'src/a.js': '1\n', 'docs/a.md': 'a\n', ...extra } })
const commit = (root, files) => {
  writeFiles(root, files)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'work')
}
// The record a full gate pass leaves, taken of the working tree as it is now.
const pass = (root) => writeRecord(root, LAST_FULL_PASS, { tree: treeHash(root), config: configHash(root), base: 'x', steps: {} })
const post = async (root) => {
  const calls = []
  const out = await postGateStatus(root, { gh: async (args) => { calls.push(args); return '{}' } })
  return { ...out, calls }
}

describe('postGateStatus (R6; AC7)', () => {
  it('should post when the commit holds the passed tree plus the plan archive', async () => {
    const root = repo()
    writeFiles(root, { 'src/a.js': '2\n' })
    pass(root)
    commit(root, { [ARCHIVE]: 'plan\n' })
    const r = await post(root)
    assert.equal(r.posted, true, r.reason)
    assert.match(r.calls[0].join(' '), new RegExp(`statuses/${git(root, 'rev-parse', 'HEAD')}`))
    assert.ok(r.calls[0].includes('context=gate') && r.calls[0].includes('state=success'))
  })

  it('should not post when anything else differs', async () => {
    const root = repo()
    writeFiles(root, { 'src/a.js': '2\n' })
    pass(root)
    commit(root, { 'src/a.js': '3\n' })
    const r = await post(root)
    assert.equal(r.posted, false)
    assert.match(r.reason, /src\/a\.js/)
    assert.equal(r.calls.length, 0)
  })

  it('should not treat an edit to an old archive as the plan archive', async () => {
    const root = repo(undefined, { [ARCHIVE]: 'old\n' })
    writeFiles(root, { 'src/a.js': '2\n' })
    pass(root)
    commit(root, { [ARCHIVE]: 'new\n' })
    assert.equal((await post(root)).posted, false)
  })

  it('should not post with no record', async () => {
    const root = repo()
    commit(root, { 'src/a.js': '2\n' })
    assert.equal((await post(root)).posted, false)
  })

  it('should post for a docs-only diff that also adds a plan archive', async () => {
    const root = repo()
    commit(root, { 'docs/a.md': 'b\n', [ARCHIVE]: 'plan\n' })
    const r = await post(root)
    assert.equal(r.posted, true, r.reason)
  })

  it('should decide the same from a subfolder', async () => {
    const root = repo()
    commit(root, { 'src/a.js': '2\n', 'sub/a.md': 'a\n' })
    const r = await post(`${root}/sub`)
    assert.equal(r.posted, false)
  })

  it('should post for docs from a subfolder, and not with a broken working-copy config', async () => {
    const root = repo()
    commit(root, { 'docs/a.md': 'b\n' })
    assert.equal((await post(`${root}/docs`)).posted, true)
    writeFiles(root, { [CONFIG]: '{' })
    const r = await post(root)
    assert.equal(r.posted, false)
    assert.match(r.reason, /could not be read/)
  })

  it("should apply the repo's own ask paths from a subfolder", async () => {
    const root = repo({ governance: { mergeStatus: 'gate', askPaths: ['docs/**'] } })
    commit(root, { 'docs/a.md': 'b\n' })
    assert.equal((await post(`${root}/docs`)).posted, false)
  })

  it('should never post in pr mode', async () => {
    const root = repo({ fullGate: 'pr', governance: { mergeStatus: 'gate' } })
    commit(root, { 'docs/a.md': 'b\n' })
    const r = await post(root)
    assert.equal(r.posted, false)
    assert.equal(r.calls.length, 0)
  })

  it('should do nothing where no status is named', async () => {
    const root = repo({})
    const r = await post(root)
    assert.equal(r.posted, false)
    assert.equal(r.skipped, true)
  })
})

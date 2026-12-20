// The CI kit's planning job (ESP-179): which conditional suites run, each as its own job, and what is cached.
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { makeRepo, makeGovTree, runNode, tempDir, writeFiles, cleanupTempDirs } from './helpers.mjs'

after(cleanupTempDirs)

const step = (name, when) => ({ name, run: 'node -e "process.exit(0)"', ...(when && { when }) })

const plan = async ({ repo, config }) => {
  const output = path.join(tempDir('usiatech-output-'), 'out.txt')
  writeFiles(path.dirname(output), { 'out.txt': '' })
  const r = await runNode(path.join(makeGovTree(config), 'ci-plan.mjs'), { cwd: repo, env: { BASE_REF: 'develop', GITHUB_OUTPUT: output } })
  return { ...r, output: readFileSync(output, 'utf8') }
}
const suitesOf = (r) => JSON.parse(r.output.match(/^suites=(.*)$/m)[1])
const cacheOf = (r) => r.output.match(/^cache_paths<<(\w+)\n([\s\S]*?)\n?\1$/m)[2].split('\n').filter(Boolean)

describe('ci-plan (ESP-179)', () => {
  const config = { verify: [step('base')], verifyConditional: [step('db', ['packages/db/']), step('web', ['apps/web/'])] }

  it('should list only the suites a changed file selects, a non-ASCII path included', async () => {
    const r = await plan({ repo: makeRepo({ headFiles: { 'packages/db/café.sql': 'x' } }), config })
    assert.equal(r.code, 0, r.stderr)
    assert.deepEqual(suitesOf(r), ['db'])
  })

  it('should read the base config, so a config changed on the PR side selects nothing different', async () => {
    const repo = makeRepo({ headFiles: { 'apps/web/a.tsx': 'x', '.claude/engineering.json': JSON.stringify({ verify: [step('base')] }) } })
    assert.deepEqual(suitesOf(await plan({ repo, config })), ['web'])
  })

  it('should give the default cache paths, or those configured', async () => {
    const repo = makeRepo()
    assert.deepEqual(cacheOf(await plan({ repo, config })), ['.next/cache'])
    assert.deepEqual(cacheOf(await plan({ repo, config: { ...config, ci: { cachePaths: ['dist/'] } } })), ['dist/'])
    assert.deepEqual(cacheOf(await plan({ repo, config: { ...config, ci: { cachePaths: [] } } })), [])
  })

  for (const [what, bad] of [
    ['a cache path that leaves the project', { ci: { cachePaths: ['../x'] } }],
    ['a cache path with a line break', { ci: { cachePaths: ['a\nb'] } }],
    ['cache paths that are not a list', { ci: { cachePaths: 'dist' } }],
    ['two suites with one name', { verifyConditional: [step('db', ['a/']), step('db', ['b/'])] }],
  ]) {
    it(`should fail on ${what}`, async () => {
      const r = await plan({ repo: makeRepo(), config: { ...config, ...bad } })
      assert.equal(r.code, 1, r.stdout)
      assert.match(r.stderr, /ci\.cachePaths|same name/)
      assert.doesNotMatch(r.output, /^suites=/m)
    })
  }
})

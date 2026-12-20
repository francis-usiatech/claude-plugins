// The warning for a repo whose copied CI scripts differ from the running plugin's templates (ESP-179).
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { CI_SCRIPTS, PLUGIN_ROOT, tempDir, cleanupTempDirs, runNode } from './helpers.mjs'

after(cleanupTempDirs)

const SCRIPT = path.join(PLUGIN_ROOT, 'hooks', 'scripts', 'ci-drift.mjs')

// A project with an exact copy of the kit's scripts.
const project = () => {
  const root = tempDir('usiatech-drift-')
  cpSync(CI_SCRIPTS, path.join(root, '.github', 'scripts'), { recursive: true })
  return root
}
const script = (root, name) => path.join(root, '.github', 'scripts', name)
const endings = (root, name, eol) => writeFileSync(script(root, name), readFileSync(script(root, name), 'utf8').replace(/\r?\n/g, eol))
const session = async (root, source = 'startup') => {
  const r = await runNode(SCRIPT, { cwd: root, env: { CLAUDE_PROJECT_DIR: root }, input: JSON.stringify({ hook_event_name: 'SessionStart', source, cwd: root }) })
  assert.equal(r.code, 0, r.stderr)
  return r.stdout.trim() ? JSON.parse(r.stdout) : null
}

describe('ci-drift hook (ESP-179)', () => {
  it('should say nothing for an exact copy, and nothing for a repo without the kit', async () => {
    assert.equal(await session(project()), null)
    assert.equal(await session(tempDir('usiatech-nokit-')), null)
  })

  it('should name an edited script and a missing one', async () => {
    const root = project()
    writeFileSync(script(root, 'run-verify.mjs'), '// changed\n')
    rmSync(script(root, 'ci-plan.mjs'))
    const out = await session(root)
    assert.match(out.systemMessage, /run-verify\.mjs/)
    assert.match(out.systemMessage, /ci-plan\.mjs/)
    assert.match(out.systemMessage, /differ from plugin \d+\.\d+\.\d+/)
    assert.doesNotMatch(out.systemMessage, /governance-gate\.mjs/)
  })

  it('should ignore line endings, either way round, and extra scripts of the repo', async () => {
    const root = project()
    endings(root, 'run-verify.mjs', '\r\n')
    endings(root, 'governance-gate.mjs', '\n')
    writeFileSync(script(root, 'own-script.mjs'), '// theirs\n')
    assert.equal(await session(root), null)
  })

  it('should say nothing after a compaction', async () => {
    const root = project()
    writeFileSync(script(root, 'run-verify.mjs'), '// changed\n')
    assert.equal(await session(root, 'compact'), null)
  })

  it('should say why, without blocking, when a script cannot be read', async () => {
    const root = project()
    rmSync(script(root, 'run-verify.mjs'))
    mkdirSync(script(root, 'run-verify.mjs'))
    assert.match((await session(root)).systemMessage, /could not be compared/)
  })
})

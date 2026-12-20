#!/usr/bin/env node
// Runs the same verification gate as the local `verify` skill, from .claude/engineering.json.
// Env: BASE_REF, and for a CI job that runs one part (ESP-179): VERIFY_SCOPE=main for the `verify` steps only, or
// VERIFY_SUITE=<name> for one `verifyConditional` step. With neither, everything selected runs. Entries: { name, run, when?: [path prefixes], unless?: [globs], expectNoDiff?: [paths] }
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, existsSync, appendFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { skipReason } from './verify-select.mjs'

// Read the config from the tree this script was loaded from, not the working directory.
// The workflow runs the base-branch copy (_gov/) against the PR checkout; resolving
// relative to cwd would let a PR empty its own verify list and pass the gate.
const govRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const configPath = path.join(govRoot, '.claude/engineering.json')

const cfg = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {}
const base = process.env.BASE_REF
// -z gives raw paths; without it git quotes non-ASCII names and no `when` prefix matches them.
const changed = base ? execFileSync('git', ['-c', 'core.quotePath=false', 'diff', '--name-only', '-z', `origin/${base}...HEAD`], { encoding: 'utf8' }).split('\0').filter(Boolean) : []
// The bootstrap skip holds only while the base branch has no package.json either; a PR that deletes it must not
// skip every npm step and pass (R6). govRoot is the base-branch checkout.
const hasPkg = existsSync('package.json') || existsSync(path.join(govRoot, 'package.json'))
// The same selection as the local gate (ESP-160): a `when` prefix match that no `unless` glob excludes.
const { VERIFY_SCOPE: scope, VERIFY_SUITE: suite } = process.env
if (scope && scope !== 'main') {
  console.error(`VERIFY_SCOPE can only be "main", not "${scope}".`)
  process.exit(1)
}
const conditional = (cfg.verifyConditional || []).filter((s) => skipReason(s, changed) === null)
// A named suite was picked by ci-plan.mjs from this same config, so one that isn't there is an error, not a pass.
const steps = suite ? (cfg.verifyConditional || []).filter((s) => s.name === suite) : [...(cfg.verify || []), ...(scope === 'main' ? [] : conditional)]

// A missing or empty config must not report a pass. Without this, an absent
// engineering.json yields zero steps and the gate reports PASS having run nothing.
if (!steps.length) {
  console.error(`No verify steps found. Expected a non-empty "verify" array in ${configPath}.`)
  process.exit(1)
}

const rows = []
let failed = false
for (const s of steps) {
  if (failed) { rows.push([s.name, s.run, '⏭️ not run']); continue }
  if (!hasPkg && /^(pnpm|npm|npx|yarn)\b/.test(s.run)) { rows.push([s.name, s.run, '⏭️ skipped (no package.json yet)']); continue }
  console.log(`\n▶ ${s.name}: ${s.run}`)
  const r = spawnSync(s.run, { shell: true, stdio: 'inherit' })
  let ok = r.status === 0
  let note = ok ? '✅ pass' : `❌ exit ${r.status}`
  if (ok && s.expectNoDiff?.length) {
    const d = spawnSync('git', ['diff', '--quiet', '--', ...s.expectNoDiff])
    if (d.status !== 0) { ok = false; note = `❌ ${s.expectNoDiff.join(', ')} out of date. Run \`${s.run}\` and commit the result.` }
  }
  if (!ok) failed = true
  rows.push([s.name, s.run, note])
}
const out = ['## Verify gate', '', '| Check | Command | Result |', '|---|---|---|', ...rows.map((r) => `| ${r[0]} | \`${r[1]}\` | ${r[2]} |`), '', `**Gate: ${failed ? 'FAIL' : 'PASS'}**`, ''].join('\n')
console.log(out)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, out)
process.exit(failed ? 1 : 0)

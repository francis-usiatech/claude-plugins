#!/usr/bin/env node
// Plans the CI jobs (ESP-179): the `verifyConditional` suites the changed files select, each run as a job of its own,
// and the build folders to cache. Writes `suites` and `cache_paths` to GITHUB_OUTPUT. Env: BASE_REF, GITHUB_OUTPUT.
// Like run-verify.mjs, it reads the config of the tree it was loaded from, the base branch's in CI, so a PR can't
// plan its own suites away.
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync, appendFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { skipReason } from './verify-select.mjs'
import { isPathPrefix, isPlainObject } from './governance-rules.mjs'
import { isMainModule } from './main-module.mjs'

// Not .turbo: its stored task results are replayed, so one commit of a PR could leave a "pass" for the next.
const DEFAULT_CACHE_PATHS = ['.next/cache']

const cachePathsOf = (cfg) => {
  const paths = isPlainObject(cfg.ci) && 'cachePaths' in cfg.ci ? cfg.ci.cachePaths : DEFAULT_CACHE_PATHS
  if (!Array.isArray(paths) || !paths.every(isPathPrefix)) throw new Error('.claude/engineering.json "ci.cachePaths" must be a list of paths relative to the repo root with forward slashes (for example ".turbo").')
  return paths
}

const main = () => {
  const govRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const configPath = path.join(govRoot, '.claude/engineering.json')
  const cfg = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {}
  const conditional = cfg.verifyConditional || []
  const names = conditional.map((s) => s.name)
  const twice = names.find((n, i) => names.indexOf(n) !== i)
  if (twice !== undefined) throw new Error(`.claude/engineering.json "verifyConditional" has two steps with the same name "${twice}". Each runs as its own job, so give them different names.`)
  const cachePaths = cachePathsOf(cfg)
  const base = process.env.BASE_REF
  // -z gives raw paths; without it git quotes non-ASCII names and no `when` prefix matches them.
  const changed = base ? execFileSync('git', ['-c', 'core.quotePath=false', 'diff', '--name-only', '-z', `origin/${base}...HEAD`], { encoding: 'utf8' }).split('\0').filter(Boolean) : []
  const suites = conditional.filter((s) => skipReason(s, changed) === null).map((s) => s.name)
  const out = [`suites=${JSON.stringify(suites)}`, 'cache_paths<<EOF_CACHE', ...cachePaths, 'EOF_CACHE', ''].join('\n')
  console.log(out)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, out)
}

if (isMainModule(import.meta.url)) main()

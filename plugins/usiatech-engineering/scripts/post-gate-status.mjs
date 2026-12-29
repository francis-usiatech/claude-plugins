#!/usr/bin/env node
// Posts the repo's merge status (governance.mergeStatus) on HEAD after a session-run gate (ADR-0006). It posts only when
// the commit holds what the last full gate passed, or the branch is docs-only. The release flow runs it after the push.
// Exit 0: posted, or nothing to post here. Exit 1: not posted, with the reason.
import { execFileSync } from 'node:child_process'
import { isMainModule } from '../templates/github/scripts/main-module.mjs'
import { readGatePolicy, runGh } from '../hooks/scripts/merge-status.mjs'
import { loadConfig } from '../hooks/scripts/guard-config.mjs'
import { configHash, changedBetween, readRecord, LAST_FULL_PASS } from '../skills/verify/gate-record.mjs'
import { baseBranchOf, gitList, resolveBase, coversBranch } from '../skills/verify/changed-files.mjs'
import { isDocsOnly, instructionImports } from '../skills/verify/docs-only.mjs'

const GH_TIMEOUT_MS = 30000
const ARCHIVE = /^\.claude\/plans\/archive\/[^/]+\.md$/
// The plan's own files: the release flow moves the plan after the gate has run.
const PLAN_FILES = ['.claude/plans/active.md', '.claude/plans/active.state.md']

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

// Whether `file` is new in HEAD compared with `from` (a commit or tree).
const addedSince = (root, from, file) => !gitList(root, ['ls-tree', '--name-only', from, '--', file]).length

const ignorable = (root, from, file) => PLAN_FILES.includes(file) || (ARCHIVE.test(file) && addedSince(root, from, file))

const docsOnly = (root, cfg) => {
  const ref = baseBranchOf(cfg)
  const base = resolveBase(root, ref)
  if (!coversBranch(root, ref, { ...base, explicit: false })) return false
  const changed = gitList(root, ['diff', '--name-only', '--no-renames', base.commit, 'HEAD'])
    .filter((f) => !ignorable(root, base.commit, f))
  const tracked = gitList(root, ['ls-files'])
  return isDocsOnly(changed, cfg, instructionImports(root, tracked))
}

// Why HEAD isn't what the last full gate passed, or null when it is.
const notPassed = (root) => {
  const { record, note } = readRecord(root, LAST_FULL_PASS)
  if (!record) return note ?? 'no full gate pass is recorded'
  if (record.config !== configHash(root)) return 'engineering.json changed since the last full gate pass'
  const other = changedBetween(root, record.tree, git(root, 'rev-parse', 'HEAD^{tree}'))
    .filter((f) => !ignorable(root, record.tree, f))
  return other.length ? `these differ from the last full gate pass: ${other.slice(0, 10).join(', ')}` : null
}

/**
 * @param {string} root the repo root
 * @param {{ gh?: typeof runGh }} [opts]
 * @returns {Promise<{ posted: boolean, skipped?: boolean, reason: string }>}
 */
export const postGateStatus = async (folder, { gh = runGh } = {}) => {
  // The config, the gate record and git's paths are all relative to the repo's top folder.
  const root = git(folder, 'rev-parse', '--show-toplevel')
  const policy = readGatePolicy(root)
  if (policy.error) return { posted: false, reason: policy.error }
  if (!policy.mergeStatus) return { posted: false, skipped: true, reason: 'no merge status is configured' }
  if (policy.fullGate === 'pr') return { posted: false, skipped: true, reason: 'the gate runs on the PR, which posts the status itself' }
  // A broken working copy would drop the repo's ask paths from the docs-only rule.
  const local = loadConfig(root)
  if (local.error) return { posted: false, reason: `engineering.json could not be read: ${local.error}` }
  const why = docsOnly(root, local.cfg) ? null : notPassed(root)
  if (why) return { posted: false, reason: why }
  const head = git(root, 'rev-parse', 'HEAD')
  await gh(['api', '-X', 'POST', `repos/{owner}/{repo}/statuses/${head}`, '-f', 'state=success', '-f', `context=${policy.mergeStatus}`, '-f', 'description=Session gate passed'], { cwd: root, timeout: GH_TIMEOUT_MS })
  return { posted: true, reason: `"${policy.mergeStatus}" posted on ${head.slice(0, 7)}` }
}

if (isMainModule(import.meta.url)) {
  try {
    const result = await postGateStatus(process.cwd())
    console.log(`${result.posted ? 'Posted' : 'Not posted'}: ${result.reason}`)
    process.exitCode = result.posted || result.skipped ? 0 : 1
  } catch (e) {
    console.log(`Not posted: ${e.message}`)
    process.exitCode = 1
  }
}

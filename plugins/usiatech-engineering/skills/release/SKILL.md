---
name: release
description: Commits, opens a PR, merges and tags following GitFlow-lite with scoped staging, the verification gate, conventional commits and branch cleanup. Use when the user says "commit", "open a PR", "release", "merge to main", "tag" or "deploy".
---

# Release

Settings come from `.claude/engineering.json` → `git`. Defaults:
- base `develop`, release branch `main`
- tag `DDMMMYYYY-XX`
- conventional commits, one commit per PR

Repo `AGENTS.md` rules win on conflict.

## Sections the config turns on
Read the base-branch `.claude/engineering.json` (`git show <base>:.claude/engineering.json`). Read each file below, from `${CLAUDE_PLUGIN_ROOT}/skills/release/`, only when its key says so. When the config can't be read or parsed, read all three.
- `tickets.tracker` is `"jira"`: `jira.md`
- `git.versionFiles` is listed: `version-bump.md`
- `docVersions` is listed: `docs-version.md`

## 0. Session check
Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/session-check.mjs"` from the repo root and show what it prints: a stale plugin version (save the session and start a new one), or a context above `session.contextAdvisoryTokens` (default 300000; compact or start fresh before the review round). Don't block: the user decides. A non-zero exit or "Cannot find module" (the running plugin folder was replaced) is reported too; the second also means the plugin is stale.

## 1. Commit (feature branch off the base branch)
1. Confirm the current branch is a feature branch off the base branch. Never commit on the release branch.
2. Run `git status`. Pick **only** the files that belong to the approved change; `release-steps` stages exactly those (never `git add -A` / `git add .`).
   - List any untracked or unrelated files and ask what to do with them.
   - Never stage `.env*` (except `.env.example`), credentials or scratch output.
3. **Gate and review round together (ESP-159):** first run `node "${CLAUDE_PLUGIN_ROOT}/skills/verify/gate.mjs" --full-gate` (exit 2 stops the commit). With `full gate: pr` (ADR-0006), run `verify --iterate` in place of the full gate, alongside the review round. Record each criterion that needs the full suite as `- Evidence: pending: PR gate (<UTC timestamp>)`, and the others with the evidence you have. The **Rerun rule** and the **Final evidence check** below don't apply; a failed partial run still stops the commit. With `full gate: session`, start the review round (step 4) and the full gate at the same time. Spawn the step-4 reviewers first, in the background, then run the `verify` skill, passing as its argument the evidence for each acceptance criterion the repo state can't show. It runs forked and returns its report. Tell each reviewer that the gate runs alongside, so `governance-reviewer` reports missing AC evidence as `pending (gate running)`.
   - A gate `FAIL` stops the commit. After an infrastructure failure (a container or service that didn't start) with no code change, run `verify --resume`: it reruns from the failed step and reuses the steps that passed at the same tree.
   - A review fix that changes code discards that gate run: run the gate again after the last fix. Tests-only fixes count as code.
   - **Rerun rule:** any code change after a full gate needs the full gate again. A repo whose task runner caches its suites keeps that rule; the cache makes the rerun cheap. A repo that sets `"verifyRerun": "fix-diff"` in `.claude/engineering.json` may run `verify --rerun-fix` instead: the `verify` steps, the fake-pass check and only the conditional steps the fix's diff selects since the last full pass, at the same config. Without a recorded full pass it refuses, and the full gate runs. With `governance.mergeStatus` set on the base branch, don't use `--rerun-fix`: the status is posted only after a full pass, so a fix needs the full gate again.
   - **Final evidence check:** after the last gate run and before step 5, make sure every AC evidence line in the plan comes from that run (stamped after the last code change), and that its `Gate tree:` equals `node "${CLAUDE_PLUGIN_ROOT}/skills/verify/gate.mjs" --tree-hash`. If not, run `verify` again. When the narrow re-review (`review-round.md`, **One round per PR**) ran before that last gate, give it the gate report too.
   - **One full gate per PR:** use `verify --iterate` while building. The full gate runs once per PR, alongside the review round, and again only after a code fix (or the narrowed rerun above).
4. **Review round:** before you spawn any reviewer, read `${CLAUDE_PLUGIN_ROOT}/skills/release/review-round.md` and follow it. It runs alongside the gate (step 3).
   - With `tickets.tracker` `"jira"`: after the round and the final evidence check, fire `testingComplete` as `jira.md` says, before step 5 (in `pr` mode it waits for the PR gate).
5. Close and archive the plan with the `approve-plan` skill. This is the last step before the commit, after the review round and the fixes that follow it, so the reviewers still read `.claude/plans/active.md`. Add the archived file to the files to stage, so it goes into the same commit as the work. The commit and PR follow at once, so record the final status as shipped and tick the commit and PR tasks; if the commit or PR then fails, correct the archive before retrying.
6. Write the commit message to a file in the session scratchpad, in conventional format: `type(scope): summary` (≤ 72 chars), with a body giving the why, references (intent §, ADR, issue) and migration notes. Write the PR body to a second file: summary, motivation, references, test evidence (the gate table), screenshots for UI, migration/rollback notes, whether the user guide was updated, and the nits for the PR from the report files.
   - If the change is user-visible and the guide wasn't updated, run the `user-guide-update` skill first.
7. Run the `release-steps` skill with phase `commit`, the files to stage and the two file paths. It commits once, pushes and opens the PR in a forked subagent and returns a short summary.

## 2. Merge into the base branch
- When the user approves the merge (or a standing merge rule applies), run `release-steps` with phase `merge` and the PR number. It merges and does the Jira merged update.

## 3. Release (only when the user asks)
- With `git.versionFiles` listed, follow `version-bump.md` before promotion.
- With `docVersions` listed, follow `docs-version.md` before promotion.
- Run `release-steps` with phase `release`. It merges base → release branch, tags and pushes. It cleans up the branch only when the commits name no Jira keys.
- With `tickets.tracker` `"jira"`, handle the Jira keys it returns as `jira.md` says.

## Summaries and decisions
- Each `release-steps` run returns at most 15 lines: what ran, each failure with its message, and open decisions as a list. Ask the user about the open decisions in one question (or one at a time when `decisions.batch` is `false`). A failed Jira step never undoes a git step: report it as one the user must fix.
- Never force-push, rewrite published history or delete unmerged branches without explicit approval.

# Plan: one full gate on the PR, and no agent merge without a gate status

## Goal
A repo can run its full gate once, on the PR, and an agent session can't merge a PR whose head lacks a passing gate status in a repo that names one.

## Requirement references
- docs/specs/2026-12-28-release-lead-time.md (R1 plugin part, R2, R6; AC1, AC2, AC6, AC7, AC8)
- ESP-183, ESP-184
- docs/adr/0001-guard-network-lookups.md

## Pre-plan checklist
- (a) New validation rules: two config keys (`fullGate`, `governance.mergeStatus`). Callers: `gate.mjs` config checks, `guard-config.mjs` sanitizeConfig. Fixtures: gate.test.mjs, governance-guard.test.mjs, governance-policy.test.mjs, plugin-structure.test.mjs, templates/engineering.json. No existing fixture uses either name.
- (b) Mechanisms relied on: GitHub commit statuses on a private repo (already in use: heiit's local-governance.mjs posts `local-governance-gate`); a PreToolUse hook with a 10 s timeout calling `gh` (a timed-out hook fails open, so each lookup has its own shorter limit and refuses on timeout; T3 measures it).
- (c) Docs and ADRs: docs/ARCHITECTURE.md, docs/adr/0001, plugin README.md, GUARD.md, new docs/adr/0006.

## Acceptance criteria
- AC1: `templates/REVIEW.example-hei.md` excepts only added files under `.claude/plans/archive/` from its `.claude/**` rules.
  - Evidence: diff of `templates/REVIEW.example-hei.md` excepts only *added* files under `.claude/plans/archive/` on both `.claude/**` lines; test "should except only added plan archives from both .claude rules of the review template (ESP-183)" passed in this gate run (tree a845464238327b9e539785923e13bfca92830906) (shown, 2026-12-29T19:26Z)
- AC2: A top-level `fullGate` key read from the base branch, `"pr"` or `"session"` (default), decides the mode; `gate.mjs` prints the mode; `pr` without `governance.mergeStatus` reads as `session` and says why; another value exits 2. Tests cover each case. The `release`, `release-steps` and `verify` skills and `governance-reviewer` follow the printed mode: in `pr` mode the session runs `verify --iterate`, and a criterion needing the full suite is `pending: PR gate`; `release-steps` makes the `testingComplete` move only after the PR head status is `success`, and the archived plan records the pending criteria as settled by that PR gate.
  - Evidence: this gate run passed `tests/merge-status.test.mjs` (readGatePolicy, gate.mjs --full-gate) and "should make verify, release, release-steps and governance-reviewer follow the full-gate mode"; diffs of the verify, release, release-steps, approve-plan skills and `agents/governance-reviewer.md` carry the stated behaviour (shown, 2026-12-29T19:26Z)
- AC6: With `governance.mergeStatus` set on the base branch, guard tests show `gh pr merge` refused when the head status is missing, not `success`, or the lookup fails or times out, refused with `--auto`, allowed on `success`; `gh api` writes (and GraphQL `mergePullRequest`) to a PR merge or a commit-status endpoint are refused, also with `gh -R`; MCP merge tools are refused; an invalid value, an unreadable base-branch config or an error in the check refuses the merge; the lookups share one deadline inside the hook's 10 s; `governance.bypass` doesn't lift these; with a config that was read and has no key nothing changes. A status named on the base branch or on `origin/HEAD` is required. With no base branch at all and no key in the working copy, the merge is allowed. Other commands may share the line with a merge; the head is checked before the line runs. A merge after a `cd` whose target is only known at run time is refused.
  - Evidence: this gate run passed `tests/merge-status.test.mjs`, including the bypass case and the timing cases; real hook on 2026-12-29 (passed in, not rerun here): hung `gh` refused after 7.1 s, large commands decided in at most 0.8 s (shown, 2026-12-29T19:26Z)
- AC7: `post-gate-status.mjs` posts the named status only when the committed tree equals the last full pass, apart from added plan archive files, `.claude/plans/active.md` and `.claude/plans/active.state.md`, or the branch diff without added plan archive files is docs-only; it never posts when the mode is `pr`; a `--rerun-fix` pass doesn't count. Tests show no post for any other difference, with no record, or in `pr` mode, and a post for docs plus an archive file.
  - Evidence: this gate run passed `tests/post-gate-status.test.mjs`; `gate.mjs` writes the last-full-pass record only when not `--rerun-fix` (shown, 2026-12-29T19:26Z)
- AC8: `npm test`, `claude plugin validate .` and `claude plugin validate plugins/usiatech-engineering` pass.
  - Evidence: this gate run at tree a845464238327b9e539785923e13bfca92830906: npm test 2645 pass, 0 fail, 2 skipped; both validate steps exit 0 (shown, 2026-12-29T19:26Z)

## Tasks
- [x] T1: review template exception (covers AC1; ESP-183)
- [x] T2: `fullGate` mode in the gate runner, skills and reviewer (covers AC2; ESP-183)
- [x] T3: merge refusal in the guard (covers AC6; ESP-184)
- [x] T4: status posting after commit (covers AC7; ESP-184)
- [x] T5: ADR, README, GUARD, architecture; run the gate (covers AC8; ESP-183, ESP-184)

## Files
- `plugins/usiatech-engineering/templates/REVIEW.example-hei.md`
- `plugins/usiatech-engineering/templates/engineering.json`
- `plugins/usiatech-engineering/skills/verify/gate.mjs`
- `plugins/usiatech-engineering/skills/verify/SKILL.md`
- `plugins/usiatech-engineering/skills/release/SKILL.md`
- `plugins/usiatech-engineering/skills/release-steps/SKILL.md`
- `plugins/usiatech-engineering/agents/governance-reviewer.md`
- `plugins/usiatech-engineering/agents/release-runner.md`
- `plugins/usiatech-engineering/hooks/scripts/guard-command.mjs`
- `plugins/usiatech-engineering/hooks/scripts/guard-config.mjs`
- `plugins/usiatech-engineering/hooks/scripts/governance-policy.mjs`
- `plugins/usiatech-engineering/hooks/scripts/merge-status.mjs`
- `plugins/usiatech-engineering/scripts/post-gate-status.mjs`
- `plugins/usiatech-engineering/tests/gate.test.mjs`
- `plugins/usiatech-engineering/tests/bash-workflow-check.test.mjs`
- `plugins/usiatech-engineering/tests/governance-guard.test.mjs`
- `plugins/usiatech-engineering/tests/governance-policy.test.mjs`
- `plugins/usiatech-engineering/tests/merge-status.test.mjs`
- `plugins/usiatech-engineering/tests/post-gate-status.test.mjs`
- `plugins/usiatech-engineering/tests/plugin-structure.test.mjs`
- `plugins/usiatech-engineering/README.md`
- `plugins/usiatech-engineering/GUARD.md`
- `plugins/usiatech-engineering/hooks/hooks.json`
- `plugins/usiatech-engineering/skills/release/jira.md`
- `plugins/usiatech-engineering/skills/approve-plan/SKILL.md`
- `docs/architecture.html`
- `docs/adr/0006-merge-needs-gate-status.md`
- `docs/ARCHITECTURE.md`
- `docs/specs/2026-12-28-release-lead-time.md`

## Commands and actions
- none beyond tests and `claude plugin validate`.

## Out of scope
- heiit and WaypointCareer changes (ESP-185 to ESP-189).
- Version bump, changelog row and release of the plugin.
- Merges made on the GitHub website or outside an agent session. The guard stops mistakes, not a determined agent: a script can still call the API.

## Approved
- By: Francis Amalraj · Date: 2026-12-29
- Route: large (more than 5 production files; new public interface)
- Pre-flight: agent model, full (FLAG, fixes applied)

## Change log
- 2026-12-29: pre-flight (FLAG) fixes applied: status never posted in `pr` mode; archive files ignored for docs-only; fail-closed cases and MCP merge tools added to AC6; Jira and plan-close path for `pr` mode; `package.json` and `CHANGELOG.md` removed; route reason reworded (SD-1). Spec AC6, AC7 and R2 are updated to match on approval.
- 2026-12-29: approved by Francis Amalraj. Connector merge tools are covered; a review fix in a mergeStatus repo needs the full gate again.
- 2026-12-29: approved by Francis Amalraj: added `tests/bash-workflow-check.test.mjs` to Files (its partial plugin copy now needs `skills/`, which the guard's merge check imports).
- 2026-12-29: review decisions by Francis Amalraj: AC6 reads the status from the base branch and `origin/HEAD`, and allows the merge with no base branch and no key; AC7 also ignores `active.state.md`; the unplanned recursive delete of the temporary test folder in /tmp is confirmed.
- 2026-12-29: review decisions by Francis Amalraj: other commands may share the line with a merge (so `git push && gh pr merge` checks the earlier head); the remaining minor findings are fixed, which refuses a merge after `cd "$DIR"` or `cd -` in any repo.

## Final status
Shipped. Branch `review-release-process-gates-timing`; PR into `develop` from this commit.

| AC | Final evidence |
|---|---|
| AC1 | shown |
| AC2 | shown |
| AC6 | shown |
| AC7 | shown |
| AC8 | shown |

Full gate: PASS at tree `a845464238327b9e539785923e13bfca92830906` (2026-12-29).

Deviations:
- Review fixes made after the one narrow re-review were checked by the full gate only.
- `verify` moved ESP-183 and ESP-184 to In Testing after the gate run, not before it.

- After the PR opened, Windows CI failed: two tests used backslash paths in bash commands, and the guard did not read Git Bash `/c/...` paths. Both fixed in a second commit, checked by the gate only.

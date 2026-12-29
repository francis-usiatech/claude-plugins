# Spec: shorter release lead time

Status: approved (2026-12-29) · Date: 2026-12-28 · Author: Francis Amalraj

## Problem
Releases in `heiit` took about 2 to 9 hours from the first release-related PR to the merge into `main` (26 to 28 December 2026). The machine work was a small part of that. The rest came from:
- 15 of 20 local gate records read were `FLAG`, each with a row about a plan file or `.claude/`, so a person had to add a label.
- The full verify gate ran in the session and again in the local gate on the same change.
- One release needed three gated PRs (intent versions, release manifest, `develop` to `main`).
- The release PR was AI-reviewed again, and once blocked on a rule approved on `develop` but not yet on `main`.
- Merge and release steps each waited for approval.
- GitHub enforces no check on `heiit` or `WaypointCareer` on the current plan.

## Goals
- A feature PR needs one full gate run, and no approval for archiving its plan.
- A release needs two gated PRs and no second approval after it is asked for.
- An agent session can't merge a PR whose head has no passing gate record.

## Non-goals
- Finding or fixing the cause of the 6-hour silence on 26 to 27 December. No cause is known.
- Stopping merges made with the GitHub web button or outside an agent session.
- Turning on GitHub Actions billing or changing the GitHub plan.
- Changing `claude-plugins` CI triggers.
- Measuring or changing deploy time.

## Requirements
- R1: In `heiit` and `WaypointCareer`, a PR that only adds new files under `.claude/plans/archive/` gets no finding for changing `.claude/**`. Editing or deleting an existing archive file is still flagged, as is every other `.claude/**` change. The plugin's example review rules say the same.
- R2: A repo can declare that its full gate runs on the PR, outside the session. In that mode the session runs only the mapped tests, criteria that need the full suite are recorded as waiting for the PR gate, and reviewers accept that. The mode applies only when the repo also names a required gate status (R6). A repo that declares nothing behaves as today.
- R3: In `heiit`, one release-prep PR assigns the intent versions and adds the release manifest, and changes nothing else.
- R4: In `heiit`, the local gate skips the AI review on a `develop` to `main` PR only when every change it brings in came through a merged PR whose head has a passing gate status. Otherwise, or when this can't be determined, the AI review runs. Policy checks, the secret scan and the verify gate still apply, and the PR comment says the AI review was skipped and why.
- R5: In `heiit` and `WaypointCareer`, a standing decision lets a PR with a `PASS` merge into `develop` without asking, and a release request covers all its steps. `FLAG`, `BLOCK` and failed steps still stop.
- R6: When a repo names a required gate status, an agent's attempt to merge a PR is refused unless the PR head has a successful status of that name. A failed or impossible lookup also refuses. `heiit` uses its local gate's status. `WaypointCareer` gets a status posted by the release flow only when a full gate passed on the committed tree, or the diff is docs-only. The plan's own added archive files, `active.md` and `active.state.md` don't count as a difference. A narrowed fix rerun is not a full gate. Connector merge tools are refused in such a repo.

## Acceptance criteria
- AC1 (R1): In both repos' `REVIEW.md` and in `templates/REVIEW.example-hei.md`, the `.claude/**` rules name the exception for added archive files and only for added ones.
- AC2 (R2): With the setting on, the `release` and `verify` instructions run `verify --iterate` and not the full gate. With it absent, they are unchanged in behaviour. A test covers both readings of the setting.
- AC3 (R3): `docs/agent-rules.md` in `heiit` describes one release-prep PR, and no file there still calls for two.
- AC4 (R4): Tests show the AI review is skipped when every merged PR has a passing status, and runs when one has a failing status, one has none, a direct commit is present, or the lookup fails.
- AC5 (R5): Each repo's `.claude/governance.md` holds a dated standing decision that names what it covers and that it never covers `FLAG`, `BLOCK` or a failed step.
- AC6 (R6): Guard tests show `gh pr merge` is refused with a missing, failed or unreadable status, allowed with a successful one, and unaffected in a repo that names no status. A status named on the base branch or on `origin/HEAD` is required. With no base branch at all and no status in the working copy, the merge is allowed. Other commands may share the line with a merge; the head is checked before the line runs. A merge after a `cd` whose target is only known at run time is refused. Refusal also covers `--auto`, API merge and status writes, connector merge tools, an invalid value, an unreadable base config and an error in the check.
- AC7 (R6): A test shows the status is posted after a commit whose tree matches the last full pass, and not posted when the trees differ otherwise, with no record, or when the gate runs on the PR; it is posted for a docs-only diff that also adds a plan archive.
- AC8 (R2, R6): `npm test`, `claude plugin validate .` and `claude plugin validate plugins/usiatech-engineering` pass.

## Constraints & decisions
- Francis's choices of 2026-12-28: flag only edits to old archives, one full gate, one release-prep PR, skip the release re-review, standing merge approval, guard hook rather than GitHub Pro.
- `heiit` treats a reduced check in `REVIEW.md` as Important, so R1 and R5 will be blocked by its gate and need Francis's override.
- SD-6 does not cover a PR that changes `tools/local-governance.mjs` (R4). It merges on Francis's explicit go-ahead.
- R4 gives up the only review of the combined release diff.
- The new plugin version must be released and installed before R2 and R6 work in the other two repos.
- A release was in progress in `heiit` (28DEC2026-02) when this was written. Work there happens in a new worktree and merges after it.

## Open questions
- none

## Tickets
Filed in Jira (ESP) as subtasks of ESP-27.
- ESP-183 · Plugin: full gate on the PR, archive exception · Covers: R1, R2, AC1, AC2, AC8 · Blocked by: none
- ESP-184 · Plugin: refuse merges without a gate status · Covers: R6, AC6, AC7, AC8 · Blocked by: none
- ESP-185 · heiit rules: archives, prep PR, merge approval · Covers: R1, R3, R5, AC1, AC3, AC5 · Blocked by: none
- ESP-186 · heiit gate: skip AI review on reviewed release · Covers: R4, AC4 · Blocked by: none
- ESP-187 · WaypointCareer rules: archives, merge approval · Covers: R1, R5, AC1, AC5 · Blocked by: none
- ESP-188 · heiit: turn on PR gate mode and merge status · Covers: R2, R6 · Blocked by: ESP-183, ESP-184
- ESP-189 · WaypointCareer: turn on merge status · Covers: R6 · Blocked by: ESP-184

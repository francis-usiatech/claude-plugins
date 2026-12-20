# Spec: Speed and upkeep of usiatech-engineering

Status: approved · Date: 2026-12-19 · Author: Francis

## Problem
The people who use and maintain the plugin pay for time and context it doesn't need, and some of its files are hard to change safely. Sources: `docs/ARCHITECTURE.md` section 16.3 and local fork transcripts.

- `release-steps` runs as `agent: general-purpose`. Five recent local runs started at 53k to 56k of context, against 23k to 24k for the security and convention reviewers.
- Every code release runs `silent-failure-reviewer`, whether or not error handling changed.
- A long conversation has no handoff note, so resuming work means carrying the whole context.
- `skills/release/SKILL.md` (15 KB) loads Jira, version and docs-version steps in repos that use none of them.
- The gate runs one step at a time. CI repeats it with no cache, and copied CI scripts go stale after an upgrade.
- `hooks/scripts/governance-policy.mjs` is 1,535 lines and matches command text with separate patterns.
- The plugin README is mostly version history. No test checks the usage band's version strings.

## Goals
- Smaller starting context for release steps and long sessions.
- Fewer reviewer runs and shorter gate and CI times, with the same safety checks on code.
- Files that are easier to read and change.

## Non-goals
- Bumping the version inside the work PR (16.3 row 8).
- Naming a backup approver (row 11).
- Scripted skill evaluations (row 14, roadmap B20).
- A new measurement of speed and cost (row 1), beyond the checks below.
- Changing any guard decision.
- A reusable GitHub workflow.

## Requirements
- R1: A test fails when the version strings of any marketplace plugin disagree.
- R2: Version history lives in a plugin `CHANGELOG.md`, the guard rules have their own page, and the version bump writes to the new changelog.
- R3: Release steps run in a forked agent that has only the tools they need. Jira moves work on both the `connector` and `api` transports.
- R4: Merge, tag and branch clean-up are done by a script. A failure is reported and no later git step runs.
- R5: Reviewers are selected from the diff by code. `silent-failure-reviewer` runs only when error handling changes, or when the script can't tell. Governance, convention and security reviewers run on all code, and repo-added reviewers always run.
- R6: Jira, version and docs-version instructions are read only when the repo's config uses them.
  - ESP-176: to reach AC7's size, the review rules also moved, to `skills/release/review-round.md`. No config key turns them on; every commit reads them.
- R7: Above `session.contextAdvisoryTokens`, the plugin writes `.claude/plans/active.state.md` (progress, next step, plan forward) and suggests a new session that resumes from it.
- R8: When the user asks for an unattended (nightly) run, the plugin writes the note, suggests no new session and carries on. After a compaction the note is put back into context. Without that request this mode is off.
- R9: Gate steps marked `"parallel": true` run together, limited by the CPU count. Results are printed in config order, and unmarked steps run one at a time.
- R10: The CI kit caches dependencies and build output and runs conditional suites as separate jobs. The required check fails when any of them fails.
- R11: At session start, the plugin warns when a repo's copied CI scripts differ from the running plugin's templates.
- R12: The guard is split into command, edit and config modules with no change in behaviour.
- R13: The guard reads shell commands through one tokenizer, with no decision becoming more permissive.
- R14: After the other work has merged, `README.md`, `docs/ARCHITECTURE.md` and `docs/architecture.html` are updated together, including section 16.3.

## Acceptance criteria
- AC1 (R1): Changing any one version string of either plugin makes `npm test` fail.
- AC2 (R2): The plugin README has no version table. `git.changelogFile` names the new file, and the version test reads it.
- AC3 (R3): In a real release, the first call of the `release-steps` fork is under 30k tokens.
- AC4 (R3): A Jira move succeeds from a release on the `connector` transport, and the `api` transport tests pass.
- AC5 (R4): Tests in a temporary repo show the merge, tag and clean-up results, and that a failed merge leaves no tag and deletes no branch.
- AC6 (R5): Tests cover: error handling added, removed, absent, and an unreadable diff. Only "absent" drops `silent-failure-reviewer`.
- AC7 (R6): `skills/release/SKILL.md` is under 10 KB, and a test shows each moved section is referenced by the config key that needs it.
- AC8 (R7): Above the threshold the note exists with all three parts, and a new session given only the note names the same next step.
- AC9 (R8): In an unattended run the work continues past the threshold with no question to the user, and the note is in context after a compaction.
- AC10 (R9): Two marked steps that each sleep 5 s finish in under 9 s, and one failing step fails the gate.
- AC11 (R10): In a CI run, a second push restores the cache, and a failing conditional job fails `governance-gate`.
- AC12 (R11): Editing one copied script produces the warning, and an exact copy produces none.
- AC13 (R12): The guard tests pass unchanged, and the hook timing test passes.
- AC14 (R13): On every command in the guard tests, the new decision equals the old one or is stricter, and each difference is listed in the PR.
- AC15 (R14): Each row of 16.3 that this work delivered names the version that shipped it, the two architecture documents agree, and rows 1, 8, 11 and 14 are unchanged.

## Constraints & decisions
- ADR-0002, ADR-0003, ADR-0004 and ADR-0005 still apply.
- `AGENTS.md` audit rules apply to all new scripts.
- One PR per ticket, each branched from `develop`.
- The `README.md` and architecture document changes go in the same PR. This applies to the uncommitted ones on `francis-usiatech/docs-architecture-diagrams`, which are committed before the other work, and to R14.
- R7 and R8: the plugin can't run `/compact` itself, so R8 relies on Claude Code's automatic compaction.
- R3 and R4: the slim agent comes first, then the script.
- R11: compare file contents. No version stamp is added.

## Open questions
- Which Jira tool names does the slim agent list when the connector's server name differs between installs? Deferred: settled by a spike at the start of the R3 ticket.
  - Answered in ESP-174: the agent names each tool for the `claude.ai Atlassian MCP` and `plugin:design:atlassian` servers. A connector under another server name fails with every key reported.

## Tickets
Filed in Jira under ESP-27.

- ESP-173 · Test usage band versions and move the changelog · Covers: R1, R2, AC1, AC2 · Blocked by: none
- ESP-174 · Slim the release agent and script merge and tag · Covers: R3, R4, AC3, AC4, AC5 · Blocked by: none
- ESP-175 · Choose reviewers from the diff · Covers: R5, AC6 · Blocked by: none
- ESP-176 · Load release branches only when the repo uses them · Covers: R6, AC7 · Blocked by: ESP-174, ESP-175
- ESP-177 · Add the handoff note and unattended mode · Covers: R7, R8, AC8, AC9 · Blocked by: none
- ESP-178 · Run independent gate steps in parallel · Covers: R9, AC10 · Blocked by: none
- ESP-179 · Cache CI, split suites and warn on stale scripts · Covers: R10, R11, AC11, AC12 · Blocked by: none
- ESP-180 · Split the guard into three modules · Covers: R12, AC13 · Blocked by: none
- ESP-181 · Read commands with one shell tokenizer · Covers: R13, AC14 · Blocked by: ESP-180
- ESP-182 · Update README and architecture documents together · Covers: R14, AC15 · Blocked by: ESP-173, ESP-174, ESP-175, ESP-176, ESP-177, ESP-178, ESP-179, ESP-180, ESP-181

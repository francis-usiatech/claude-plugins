# Plan: ESP-174 slim release agent and release script

## Goal
Cut the starting context of release steps by running them in an agent with only the tools they need, and do the release merge, tag and clean-up in a script.

## Requirement references
- docs/specs/2026-12-19-speed-and-upkeep.md (approved): R3, R4
- ESP-174

## Pre-plan checklist
- (a) New checks: searched tests/ for readers of release-steps: plugin-structure.test.mjs (lines 100-140, 797-822, 976-977, 1111-1190), and the checks that run on every agents/*.md (lines 45-67, 105: model table, Write tool, reply size, date -u).
- (b) Spiked on 2026-12-19 with claude 2.1.353. First-call context of a forked skill: general-purpose 37.0k; agent with Bash, Read 4.2k; plus three Jira tools 10.5k; whole Jira servers 58.7k. Through a plugin (agent `plugin:name`, both connector name sets, AGENTS.md loaded) 14.1k, and an unknown tool name was ignored.
- (c) Docs and ADRs: ADR-0003 (Jira tracker), scripts/jira-moves.md, plugin README components table, the spec's open question. ARCHITECTURE documents are left to ESP-182.

## Acceptance criteria
- AC3 (R3): in a real release, the first call of the `release-steps` fork is under 30k tokens. Before merge: the same measure on a fork run from this branch with `--plugin-dir`.
  - Evidence: main thread (headless `--plugin-dir` runs from this branch, before merge): `release-runner` forks started at 14802 and 17102 tokens, under 30k. Two tools were added to the agent after that measure; it was not repeated. Real-release confirmation is pending per the Change log (shown, 2026-12-20T01:01Z)
- AC4 (R3): a Jira move succeeds from a release on the connector transport, and the api transport tests pass. Before merge: a fork run from this branch moves ESP-174 to In Testing, and `npm test` passes.
  - Evidence: main thread: a `release-runner` run from this branch moved ESP-174 to In Testing over the claude.ai connector (status read back as In Testing in this run). `Rerun after full gate at tree 03afd85972c451da2cdae88f2399fa3acd1e23d8 (2026-12-20T00:58:00Z): 5 files changed since.` `Gate tree: f6f1cf63bcc989991bc20bd41b7d370c46934bb3`: `npm test` PASS, including the api transport tests and the structure test of the agent's tool list (shown, 2026-12-20T01:01Z)
- AC5 (R4): tests in a temporary repo with a bare remote show the merge, tag and clean-up results; a failed merge, an existing tag or disagreeing version files leave no tag, delete no branch and print no push command; a failed push means no remote delete is run; a non-default branch name and tag format from the config are honoured.
  - Evidence: `tests/release-git.test.mjs` passed within `npm test`; `Rerun after full gate at tree 03afd85972c451da2cdae88f2399fa3acd1e23d8 (2026-12-20T00:58:00Z): 5 files changed since.` `Gate tree: f6f1cf63bcc989991bc20bd41b7d370c46934bb3`. The file run alone in this run: 19 of 19 pass (merge conflict, existing tag, disagreeing version files, rejected push, no delete before the release push, configured release branch, `vX.Y.Z`) (shown, 2026-12-20T01:01Z)

## Tasks
- [x] ESP-174 Add agents/release-runner.md and point release-steps at it; record the tool names as the spec's answer (AC3, AC4)
- [x] ESP-174 Test first: scripts/release-git.mjs for promote (merge and tag) and clean-up (AC5)
- [x] ESP-174 Make release-steps call the script and run the printed push commands; update tests and README (AC5)
- [x] ESP-174 Measure the fork, verify, review, commit and open the PR (AC3, AC4)

## Files
- `plugins/usiatech-engineering/agents/release-runner.md`
- `plugins/usiatech-engineering/skills/release-steps/SKILL.md`
- `plugins/usiatech-engineering/scripts/release-git.mjs`
- `plugins/usiatech-engineering/tests/release-git.test.mjs`
- `plugins/usiatech-engineering/tests/plugin-structure.test.mjs`
- `plugins/usiatech-engineering/README.md`
- `docs/specs/2026-12-19-speed-and-upkeep.md`

## Design
- `release-runner` runs on sonnet, with Bash, Read and, for each of the two Jira servers, the tools to read an issue, move it, comment and list transitions (`getJiraIssue`, `transitionJiraIssue`, the comment tool, and `getTransitionsForJiraIssue` or `executeRead`). The api transport needs only Bash.
- The agent tests: model, name and no-Edit checks stay for every agent (`release-runner: 'sonnet'` added); the report-file and reply-size checks apply to reviewers only.
- The skill keeps: the CI-green check, finding the previous tag, the deploy runbook, and leaving clean-up to `release-jira` when keys are found. The script does: choosing the tag (`DDMMMYYYY-XX` sequence, or `vX.Y.Z` from the version files, stopping on a mismatch or existing tag), the merge and tag, and clean-up.
- The script follows the AGENTS.md audit rules: `isMainModule`; branches and `tagFormat` from the base-branch `engineering.json` with the documented defaults; raw `-z` git paths; export only what a test imports; any git regex built on `GIT_PREFIX`.
- A push that fails stops the run: the agent runs no later push or delete and reports it.
- The script does the local merge and tag and safe local deletes, then prints each push and remote delete. The agent runs those as their own commands, so the guard still checks every push.
- Pull-request merges stay a single `gh pr merge` command.
- Jira tools are named one by one for the `claude.ai Atlassian MCP` and `plugin:design:atlassian` servers. A connector installed under another name fails loudly, as jira-moves.md section 2 requires.

## Commands and actions
- Branch `feat/esp-174-slim-release-agent` off origin/develop; short headless `claude -p` runs against a temporary repo to measure AC3 and AC4; commit, push and open a PR. No merge.

## Out of scope
- The `verify` fork, which has the same large start; guard changes; the commit phase; architecture documents.

## Approved
Francis, 2026-12-19. Route: large (ticket of an approved spec). Pre-flight: opus, full (FLAG).

## Change log
- 2026-12-19: Approved. AC3 and AC4 are recorded from the branch before merge and confirmed at the first real release; ESP-174 is not marked Released until then. The script prints pushes and remote deletes; the agent runs them.

## Final status
Shipped. Branch `feat/esp-174-slim-release-agent`. AC3, AC4, AC5 shown (gate tree f6f1cf63bcc989991bc20bd41b7d370c46934bb3); AC3 and AC4 from the branch, to be confirmed at the first real release. ESP-174 is not marked Released until then.
AC3 repeated with the final tool list: 17494 tokens. AC5: release-git.test.mjs has 19 tests.
Deviations: release-runner also has getAccessibleAtlassianResources for both servers (review finding).

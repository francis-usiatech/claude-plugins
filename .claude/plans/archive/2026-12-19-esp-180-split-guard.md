# Plan: ESP-180, split the guard into command, edit and config modules

## Goal
Split the 1,535-line `governance-policy.mjs` into three modules with no behaviour change. `governance-policy.mjs` stays as the public entry, so no importer or test changes.

## Requirement references
- `docs/specs/2026-12-19-speed-and-upkeep.md`: R12, AC13
- Jira ESP-180 (blocks ESP-181 and ESP-182)
- AGENTS.md (F15, F3, F6, the no-change-path import limit), ADR-0004, ADR-0005

## Design
Imports run one way: `guard-config` ← `guard-edit` ← `guard-command` ← `governance-policy`.

| Module | Holds |
|---|---|
| `guard-config.mjs` | `loadConfig`, `sanitizeConfig` and its validators, warn-once marker functions, `CONFIG_FILE`, `CASE_INSENSITIVE_FS`, `decision`, `fixed`, `bySetting`, constants shared with edit and command |
| `guard-edit.mjs` | `gitProbe`, path helpers, trusted writes, plan reading and scope, `decideEdit` and related |
| `guard-command.mjs` | From `SNAPSHOT_COMMAND` through `decideBash`: data-text blanking, the command splitter, `readOnlyCommand`, trusted deletes |
| `governance-policy.mjs` | `evaluate`, `logEntries`, re-exports of today's public names |

- Code moves verbatim, with its comments. Only `import` and `export` lines are new. No renames or cleanup.
- Each new module exports only what another file imports (F15).

## Pre-plan checklist
- (a) New validation rules and format checks: n/a, none. Importers searched: `governance-guard.mjs`, `bash-workflow-check.mjs` (three dynamic imports), `governance-policy.test.mjs`, `workflow-parity.test.mjs`. `bash-workflow-check.test.mjs` names `governance-policy.mjs` in its list of modules that must not load on the no-change path.
- (b) Database or infrastructure mechanisms: none, so no spike.
- (c) Docs and ADRs touched: none in this PR. `docs/ARCHITECTURE.md` (the `hooks/scripts` row) and `docs/architecture.html` belong to ESP-182. The comment in `governance-rules.mjs` naming `governance-policy.mjs` stays true. No changelog or version change.

## Acceptance criteria
- AC1: `git diff origin/develop -- plugins/usiatech-engineering/tests` is empty and `npm test` passes, including `bash-workflow-timing.perf.mjs`.
  - Evidence: `git diff --stat origin/develop` on the tests folder is empty with no untracked test files; full gate at Gate tree: d4b3702619cf2479e1ecdcf1d76003c7b09e54f7: `npm test` exit 0 (2551 pass, 0 fail, 2 skipped), then the after-Bash timing test 1 pass (shown, 2026-12-20T04:42Z)
- AC2: `governance-policy.mjs` exports the same 12 names as on `origin/develop`.
  - Evidence: node import in this run of both versions lists the same 12 exports: CASE_INSENSITIVE_FS, CONFIG_FILE, configMarkerPath, evaluate, gitProbe, loadConfig, logEntries, pendingAdvice, planFiles, readOnlyCommand, recordAdvice, sanitizeConfig (shown, 2026-12-20T04:42Z)
- AC3: A scripted line comparison of the old file on `origin/develop` against the four new files (including untracked ones) leaves only imports, exports and module header comments.
  - Evidence: scripted line comparison rerun in this run (untracked files included; imports, export lists and `export` prefixes ignored): no line lost; added lines are 5 module header comment lines and 4 net blank separator lines (shown, 2026-12-20T04:42Z)
- AC4: A `NODE_DEBUG=esm` run of the after-Bash hook with no workflow change loads none of the `guard-*.mjs` modules.
  - Evidence: `NODE_DEBUG=esm` run of bash-workflow-check.mjs on a PostToolUse `ls` event in a temp repo with no workflow change: 1572 lines of module-load output, 0 mentions of guard-config, guard-edit, guard-command or governance-policy; recorded before the review fix, which touched no import of a guard module (main-thread evidence) (shown, 2026-12-20T04:42Z)

## Tasks
- [x] T1: Record the baseline (`npm test` result and export names) (covers AC1, AC2)
- [x] T2: Move the config code to `guard-config.mjs`, then run the guard tests (covers AC3)
- [x] T3: Move the edit code to `guard-edit.mjs`, then run the guard tests (covers AC3)
- [x] T4: Move the command code to `guard-command.mjs`, leaving the facade (covers AC2, AC3)
- [x] T5: Run the full gate, the moved-lines check and the module-load check (covers AC1, AC4)

## Files
- `plugins/usiatech-engineering/hooks/scripts/governance-policy.mjs`
- `plugins/usiatech-engineering/hooks/scripts/guard-config.mjs`
- `plugins/usiatech-engineering/hooks/scripts/guard-edit.mjs`
- `plugins/usiatech-engineering/hooks/scripts/guard-command.mjs`

## Commands and actions
- `npm test`
- Branch from `origin/develop`; commit, push, one PR, merge into `develop`
- `claude plugin validate .` and `claude plugin validate plugins/usiatech-engineering`

## Out of scope
- Any change to a decision, message or rule; the tokenizer (ESP-181); splitting tests; architecture documents.

## Open decisions for the user
1. Where the shared decision helpers live.
   - Recommended: in `guard-config.mjs`, which keeps exactly the three modules R12 names.
   - Alternative: a fourth `guard-decision.mjs`, which is cleaner but goes beyond the spec's wording.

## Approved
Francis, 2026-12-19 (accept all on the review page). Route: large (more than 5 production files, or a new public interface, per the approved spec's tickets). Pre-flight: sonnet, full. Verdict: FLAG, no BLOCK.

## Change log
- 2026-12-19: pre-flight fixes applied to this draft (origin/develop as base; scripted moved-lines check; commands listed).

## Close
Status: shipped. Branch: refactor/esp-180-split-guard. AC1 to AC4: shown at gate tree d4b37026 (2026-12-20T04:39Z); AC4's module-load run was taken before the spacing fix, which touched no guard import.
Deviations: two review rounds; the first added blank lines and an unused import were fixed. Three path constants moved to guard-config.mjs because a config validator uses them.

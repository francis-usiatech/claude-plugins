# Plan: ESP-178, run marked gate steps in parallel

Paths starting `skills/`, `tests/`, `templates/` or `README.md` in the prose are under `/home/famalraj/orca/workspaces/claude-plugins/fangtooth/plugins/usiatech-engineering/`.

## Goal
Gate steps marked `"parallel": true` run together, up to the CPU count. Their results print in config order, and unmarked steps still run one at a time.

## Requirement references
- ESP-178 (matches the spec; blocks ESP-182)
- `docs/specs/2026-12-19-speed-and-upkeep.md` R9, AC10
- `AGENTS.md` audit rules

## Pre-plan checklist
- (a) New validation: `parallel` must be a boolean and can't be combined with a non-empty `expectNoDiff`. `checkSteps` is called only in `gate.mjs`, for `verify`, `verifyConditional` and `verifyIterate`. Neither this repo's `.claude/engineering.json` nor the template uses a step key `parallel`, and I found no test fixture that does.
- (b) n/a: no database or infrastructure mechanism. Process groups, timeouts and aborts are already per call in `runCommand`.
- (c) Docs: the plugin `README.md` "Gate runner" section and settings table, and `skills/verify/SKILL.md` step 3. `docs/ARCHITECTURE.md` (section 8.7 diagram, 16.3 row 6) and `architecture.html` are left to ESP-182 (R14). I found no ADR on gate step order.

## Design
- **Batches:** after `bySpeed`, a batch is a run of consecutive `parallel` steps. An unmarked step ends it, and so does the change from non-slow to slow. Skipped and `PASSED EARLIER` steps don't end it or take a slot.
- **Limit:** `os.availableParallelism()`, passed to `runSelected` as an option so tests can set it.
- **Order:** results are stored by index, so lines follow run order (config order, slow steps last as today). Each failing step's last 40 lines follow its own line.
- **Failure:** the whole batch finishes, including queued steps. Nothing after the batch starts.
- **Interrupts:** the shared abort signal stops every running tree. Running steps show `interrupted`, queued and later steps show `NOT RUN`, and the exit code stays 130.
- **Unexpected errors:** wait for every worker (`Promise.allSettled`), then rethrow. An early rejection would close `gate.log` while other steps were still running.
- **Timeouts:** each step's timer starts when it spawns, not while it waits for a slot. Contention can make a step slower, so tight `timeoutMs` values may need raising.
- **Logs:** each step already has its own `step-NN.log`, numbered in start order. `gate.log` header and result lines can interleave, but each carries the step name.
- **`--resume`:** every step that passed is recorded, including those after a failed sibling in config order. Changing a `parallel` mark changes the config hash, so everything reruns.
- **`expectNoDiff`:** rejected with `parallel` (exit 2), because a change can't be attributed to one of several running steps.
- **Shared resources:** the runner can't detect clashes over ports, databases or build output. The README must say to mark only independent steps.

## Acceptance criteria
- AC1: With at least 2 CPUs, two marked steps that each sleep 5 s give a whole gate run under 9 s of wall time and `Gate: PASS`.
  - Evidence: tests/gate.test.mjs "should finish two marked 5 s steps in under 9 s and pass" passed (5.2 s, 8 CPUs), gate tree 2c79ddf1bf183e28984ff1460072f2925a400be0 (shown, 2026-12-20T04:24Z)
- AC2: With one of two marked steps exiting 3, the gate exits 1 with `Gate: FAIL`, both results print, and a later unmarked step shows `NOT RUN`.
  - Evidence: tests/gate.test.mjs "should fail the gate when one marked step fails, print both, and run nothing after" passed (shown, 2026-12-20T04:24Z)
- AC3: When the second marked step finishes first, the output still lists them in config order.
  - Evidence: tests/gate-steps.test.mjs "should run marked steps together and list them in config order, though the second finishes first" passed (shown, 2026-12-20T04:24Z)
- AC4: Unmarked steps never overlap each other or a batch, and a slow marked step starts only after the non-slow batch ends (checked by start and end markers).
  - Evidence: tests/gate-steps.test.mjs "should keep an unmarked step apart from the batches around it" and "should start a slow marked step only after the batch before it ends" passed (shown, 2026-12-20T04:24Z)
- AC5: With `limit: 1` marked steps don't overlap, and with `limit: 2` no more than two of three run at once.
  - Evidence: tests/gate-steps.test.mjs "should run one marked step at a time with a limit of 1", "should never run more marked steps than the limit" and "should run batched steps even with a limit of 0, never skipping them" passed (shown, 2026-12-20T04:24Z)
- AC6: SIGTERM during a batch stops both process trees, shows both `interrupted` and the rest `NOT RUN`, and exits 130.
  - Evidence: tests/gate.test.mjs "should stop every running step of a batch when interrupted" passed (shown, 2026-12-20T04:24Z)
- AC7: A marked step that times out fails alone, and its sibling still passes.
  - Evidence: tests/gate-steps.test.mjs "should fail only the marked step that times out" passed (shown, 2026-12-20T04:24Z)
- AC8: After one sibling fails, `--resume` at an unchanged tree shows the other as `PASSED EARLIER` (the fixture's marker files must be git-ignored or outside the repo).
  - Evidence: tests/gate.test.mjs "should reuse the passed sibling of a failed step on --resume" passed, and tests/gate-steps.test.mjs "should not record a batched step as passed when its same-named twin failed" and "should not record a sequential step as passed when its same-named twin failed" passed (shown, 2026-12-20T04:24Z)
- AC9: A non-boolean `parallel`, or `parallel` with a non-empty `expectNoDiff`, exits 2 and runs nothing.
  - Evidence: tests/gate.test.mjs "should refuse a "parallel" that is not true or false and run nothing" and "should refuse "parallel" with "expectNoDiff" and run nothing" passed (shown, 2026-12-20T04:24Z)
- AC10: `npm test` passes, and both `claude plugin validate` commands pass.
  - Evidence: full gate run: npm test exit 0 (2551 pass, 0 fail, 2 skipped), both claude plugin validate steps exit 0, Gate: PASS, gate tree 2c79ddf1bf183e28984ff1460072f2925a400be0 (shown, 2026-12-20T04:24Z)

## Tasks
- [x] T1: Write failing tests for AC1 to AC9. Put limit cases in `gate-steps.test.mjs` and whole-gate cases in `gate.test.mjs`. AC1 and AC6 skip with a reason where they can't run (1 CPU; signals on Windows).
- [x] T2: In `gate.mjs`, validate `parallel`, keep it in the mapped step object (unknown keys are dropped there) and update the header comment (covers AC9).
- [x] T3: In `gate-steps.mjs`, pull the single-step body into a helper and add batching with a small worker pool. Call `events.setMaxListeners` on the signal when one is given, to avoid warnings above 10 concurrent steps (covers AC1 to AC8).
- [x] T4: Update the plugin README and `SKILL.md` step 3.
- [x] T5: Run the full gate (covers AC10).

## Files
- `plugins/usiatech-engineering/skills/verify/gate.mjs`
- `plugins/usiatech-engineering/skills/verify/gate-steps.mjs`
- `plugins/usiatech-engineering/skills/verify/SKILL.md`
- `plugins/usiatech-engineering/tests/gate.test.mjs`
- `plugins/usiatech-engineering/tests/gate-steps.test.mjs`
- `plugins/usiatech-engineering/README.md`

`gate-record.mjs` needs no change.

## Commands and actions
- `npm test`
- `claude plugin validate .`
- `claude plugin validate plugins/usiatech-engineering`
- Branch from `develop`, one PR.

## Out of scope
- CI runner changes: `run-verify.mjs` ignores the extra key and runs steps one at a time, which is still correct. `verify-select.mjs` only selects steps.
- CI caching and splitting (ESP-179), and the architecture documents (ESP-182).
- Marking any step `parallel` in this repo's config or the template.
- Version bump and changelog row (release step)

## Open decisions for the user
1. **When one step in a batch fails**
   - Recommended: let the others finish. You see every failure at once, and their passes count for `--resume`.
   - Alternative: stop the others at once. The failure is reported sooner, but their work is lost.
2. **CI runner**
   - Recommended: leave it sequential. R9 and AC10 are about gate steps, the problem statement treats CI time separately, and ESP-179 covers it.
   - Alternative: add parallel running to `run-verify.mjs` now. This needs an async rewrite with buffered output, and repos must re-copy the script.
3. **One-CPU machines**
   - Recommended: follow the CPU count strictly, so marked steps run one at a time there.
   - Alternative: always allow at least 2, which helps steps that mostly wait but goes beyond "limited by CPU count".

## Approved
Francis, 2026-12-19 (accept all on the review page). Route: large (more than 5 production files, or a new public interface, per the approved spec's tickets). Pre-flight: full. Verdict: FLAG, no BLOCK.

## Change log
- 2026-12-19: pre-flight fixes applied to this draft (version files and changelog removed from Files).

## Close
Status: shipped. Branch: feat/esp-178-parallel-gate. AC1 to AC10: shown by the full gate at tree 2c79ddf1 (2026-12-20T04:24Z).
Deviations: the CPU limit is a sixth parameter of `runSelected`, not a named option. Two review rounds: the first silent-failure review found a `--resume` false PASS for two steps with one name and command, fixed in the same PR.

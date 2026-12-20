# Plan: ESP-181, read shell commands through one tokenizer

## Goal
Replace the guard's two hand-written shell readers with consumers of one tokenizer, with identical output, so no decision becomes more permissive.

## Requirement references
- `docs/specs/2026-12-19-speed-and-upkeep.md`: R13, AC14, and the non-goal "Changing any guard decision"
- Jira ESP-181 (blocked by ESP-180)
- ADR-0004 (the split fails closed), ADR-0005, AGENTS.md (F3, F15)

## Spec conflict
R13 and AC14 allow stricter decisions, but the non-goal says no decision changes. This plan targets zero differences, which satisfies both (see decision 1).

## Design
- `shell-tokens.mjs` is a pure, linear, lossless lexer for Bash and PowerShell. The token slices concatenate back to the input. It never rejects and never throws.
- `withoutDataText` and `simpleCommands` consume its tokens. Each keeps its own fail-closed conditions.
- Unchanged: the rule regexes (`GIT_PREFIX`, shared with CI), `unescaped`, `denyPieces`, `encodedCommands`, and the parsing in `workflow-rules.mjs`.
- **Proof is at function level.** The new blanked text and command split must equal the old byte for byte. Nothing else changes, so decisions cannot differ.
- "Fail closed is always stricter" is not safe to assume. Leaving more text visible can suppress an ask, because the ansible rule has a `(?!.*--check)` lookahead. So any difference is treated as a failure until reviewed.
- **Main risks.** The guard fails open on an exception or a 10 s timeout, so a tokenizer crash or slowdown is itself more permissive.

## Pre-plan checklist
- (a) New validation rules and format checks: none intended. Callers searched: `decideBash` (blanking), `readOnlyCommand` (database-drop deny, and the after-Bash skip for background commands in `bash-workflow-check.mjs`), `trustedDeleteReason` (the split). Fixtures: inline commands in `governance-policy`, `governance-guard`, `bash-workflow-check` and `workflow-parity` tests.
- (b) Database or infrastructure mechanisms: none, so no spike.
- (c) Docs and ADRs touched: `GUARD.md` and ADR-0004 describe behaviour, which does not change. ESP-182 should word 16.3 row 10 to match what shipped.

## Acceptance criteria
- AC1: A corpus recorded before any tokenizer change holds every shell command the four test files send. For each it stores the blanked text, the split, the `readOnlyCommand` result and `(decision, fixed)` under a fixed config matrix. The replay matches all of them.
  - Evidence: "should answer every recorded command as before, for Bash and PowerShell" passed in gate run 2026-12-20T05:32:26Z, Gate tree: bb23da764e41cb8823e6334e153057737876785e; 693-line corpus (691 commands), committed first as 23fc6f7 and unchanged since; per the caller, the test-fixture fix replaced home paths and the old readers regenerated the expected answers (shown, 2026-12-20T05:32Z)
- AC2: The matrix covers default, protected branch, trusted delete paths, `bypass`, a moved `cwd`, and both Bash and PowerShell. Order is allow < ask < deny, and a fixed ask never becomes unfixed.
  - Evidence: same test in gate run 2026-12-20T05:32:26Z, Gate tree: bb23da764e41cb8823e6334e153057737876785e; the matrix default, protectedBranch, trustedDeletes, bypass and movedCwd runs for Bash and PowerShell and is compared exactly, fixed asks included (shown, 2026-12-20T05:32Z)
- AC3: A seeded differential run of at least 100,000 generated commands, old against new, shows 0 differences and 0 exceptions, over both Bash and PowerShell and both `shellMoved` values. Seed and count go in the PR.
  - Evidence: from the caller: seeded differential outside the repo, seeds 181-184 x 75,000 generated commands: 0 differences, 0 exceptions; no reader code changed since that run (shown, 2026-12-20T05:32Z)
- AC4: Token slices rejoin to the input for every corpus command, and inputs of the maximum length built from quotes, escapes or heredoc operators finish within 1 s at 16 KB, with length checks before lexing.
  - Evidence: "should give back every recorded command when its tokens are joined" and "should read 16 KB of quotes, escapes or heredoc operators, with both readers, within 1 s" passed in gate run 2026-12-20T05:32:26Z, Gate tree: bb23da764e41cb8823e6334e153057737876785e; the MAX_COMMAND_CHARS (16 KB) checks in guard-command.mjs come before lexing (shown, 2026-12-20T05:32Z)
- AC5: `npm test` passes with existing tests unchanged, and the PR lists differences from the old decisions (target: "none").
  - Evidence: npm test passed in gate run 2026-12-20T05:32:26Z, Gate tree: bb23da764e41cb8823e6334e153057737876785e (2559 tests, 0 fail, 2 skipped, plus 1 timing test); against the merge-base no existing test file changed; difference list: none (the PR is not written yet and must carry it) (shown, 2026-12-20T05:32Z)
- AC6: Mutation testing of the tokenizer and both consumers leaves no surviving mutation.
  - Evidence: mutation test skipped by the user (see the Change log): skipped, not met (not shown, 2026-12-20T05:32Z)

## Tasks
- [x] T1: Export the two readers, record the corpus from the post-ESP-180 code with a temporary uncommitted recorder, and commit it with its replay test (covers AC1, AC2)
- [x] T2: Write `shell-tokens.mjs` test-first, with the round-trip and length tests (covers AC4)
- [x] T3: Move `simpleCommands` onto the tokens and replay (covers AC1)
- [x] T4: Move `withoutDataText` onto the tokens and replay (covers AC1)
- [x] T5: Run the differential against the pre-change tree, extracted to the scratchpad. Add any difference found to the corpus and fix it (covers AC3)
- [ ] T6: Run the mutation test and the full gate, then write the PR difference list (covers AC5, AC6)

## Files
- `plugins/usiatech-engineering/hooks/scripts/shell-tokens.mjs`
- `plugins/usiatech-engineering/hooks/scripts/guard-command.mjs`
- `plugins/usiatech-engineering/tests/shell-tokens.test.mjs`
- `plugins/usiatech-engineering/tests/fixtures/shell-corpus.json`

## Commands and actions
- `npm test`
- One-off record and differential scripts in the scratchpad, not committed
- `mutation-test` skill
- Branch from `origin/develop` after ESP-180 merges; commit the recorded corpus first; push, one PR, merge into `develop`
- Extract the pre-change tree to the scratchpad; `claude plugin validate .` and `claude plugin validate plugins/usiatech-engineering`

## Out of scope
- New or tighter rules, bypass fixes, rewriting rule regexes to match tokens, CI workflow parsing, version bump.

## Open decisions for the user
1. Whether stricter decisions are allowed.
   - Recommended: zero differences. Any stricter behaviour worth having gets its own ticket.
   - Alternative: allow reviewed, listed stricter differences under AC14, and amend the non-goal in the spec.
2. How far the tokenizer reaches.
   - Recommended: only the two existing readers. It is a contained change that can be proved equivalent. It does not fully deliver 16.3's "replace ad hoc patterns" and fixes no bypasses.
   - Alternative: also match the rules against tokenised statements. That is much larger, will change decisions, and needs its own spec and a relaxed non-goal.
3. Whether to keep the corpus after merge.
   - Recommended: keep it as a regression test, and update an entry only when a decision is deliberately changed.
   - Alternative: list the results in the PR and delete it, which avoids upkeep on every later rule change.

## Approved
Francis, 2026-12-19 (accept all on the review page). Route: large (more than 5 production files, or a new public interface, per the approved spec's tickets). Pre-flight: sonnet, full. Verdict: FLAG, no BLOCK.

## Change log
- 2026-12-19: pre-flight fixes applied to this draft (differential covers both tools and shellMoved; AC4 bounds; commands listed; narrow reading of R13 recorded).
- 2026-12-19: Francis chose to skip the mutation test, so AC6 is skipped (not met).
- 2026-12-19: Francis accepted the governance FLAG (one earlier guard error entry: the after-Bash check skipped a read-only background CI watch).

## Close
Status: shipped, partial on evidence. Branch: refactor/esp-181-shell-tokenizer. AC1 to AC5 shown at gate tree bb23da76 (2026-12-20T05:32Z). AC6 (mutation test) skipped by the user, so T6 is only partly done.
Deviations: the corpus commit was amended before any push to remove a home directory path; its expected answers were regenerated with the old readers.

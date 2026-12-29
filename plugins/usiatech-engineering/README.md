# UsiaTech Engineering (`usiatech-engineering`)

Shared engineering workflow **and governance** for UsiaTech repositories (WaypointCareer, HEI Impact Intelligence). Project rules stay in each repo's `AGENTS.md`. This plugin supplies the procedures, reviewers and guard that are the same everywhere.

## Components

| Type | Name | What it does |
|---|---|---|
| Skill | `verify` | Runs the repo's definition-of-done gate (from `.claude/engineering.json` or AGENTS.md) and reports PASS/FAIL; checks the active plan's acceptance criteria against evidence from this session (unshown criteria warn, they don't fail the gate) |
| Skill | `release` | Scoped staging → verify → reviewers (picked from the diff by `scripts/select-reviewers.mjs`) → one conventional commit → PR → merge → `DDMMMYYYY-XX` or `vX.Y.Z` tag (with a semver bump PR when the repo lists `git.versionFiles`) → branch cleanup; the steps after the review run in `release-steps` |
| Skill | `release-steps` | Called by `release`, runs in a forked subagent with no session history: commit, push and PR; merge and the Jira merged update; release-branch merge, tag, Jira released update and branch clean-up. Runs on `sonnet`, since the steps are mechanical. Returns a short summary and open decisions as a list. `verify` also runs forked; pass it evidence for criteria the repo state can't show. `verify` stays on the session model because it judges acceptance criteria |
| Skill | `user-guide-update` | Finds and updates affected user-guide pages and the changelog |
| Skill | `setup-engineering` | Creates `.claude/engineering.json` for a repo and checks the AGENTS.md/CLAUDE.md layout |
| Skill | `approve-plan` | Routes work small (plan directly) or large (`clarify` → `to-spec` → `to-tickets` first); records the approved plan with a pre-plan checklist, acceptance criteria and tasks as the scope baseline (`.claude/plans/active.md`) after a governance pre-flight; updates it on approved scope changes; archives it when done |
| Skill | `unattended` | Only when the user asks for an unattended or nightly run: keeps `.claude/plans/active.state.md` up to date and carries on without asking; approves nothing. See "Keeping sessions cheap" |
| Skill | `tdd` | Test-first cycles (red → green → refactor) with the failing and passing evidence for each cycle, then the verify gate |
| Skill | `debug` | Root cause before fix: reproduce → localize (hypotheses, bisect) → reduce → approved fix via `tdd` → regression guard test |
| Skill | `mutation-test` | Breaks the change's fix points one at a time from a mutation list Claude writes, using the shipped `mutation-runner.mjs`; reports each surviving mutation as a missing test and asks whether to add one. On demand, never a gate |
| Skill | `clarify` | One question at a time until purpose, success, constraints and scope edges are clear; ends with an understanding note the user corrects. Writes no files |
| Skill | `to-spec` | Writes the confirmed understanding to `docs/specs/YYYY-MM-DD-<slug>.md`: requirements R1…, measurable acceptance criteria AC1…, open questions answered or deferred before approval |
| Skill | `to-tickets` | Splits an approved spec into small tickets (covers R/AC, blocked by, done when); files GitHub issues after one confirmation, or writes a Tickets section into the spec without `gh` |
| Agent | `governance-reviewer` | Read-only gate: traces every change to a requirement, flags out-of-plan work, ADR/rule violations and dangerous actions; verdict PASS/FLAG/BLOCK |
| Agent | `convention-reviewer` | Read-only review of a diff against the repo's root and folder AGENTS.md |
| Agent | `silent-failure-reviewer` | Read-only review for swallowed errors, masking fallbacks, lost async errors, ignored exit codes and tests that can't fail |
| Agent | `security-reviewer` | Read-only security review of a diff: injection, access control, input handling, secrets, SSRF/path traversal, crypto, dependencies and CI workflows |
| Agent | `workflow-reviewer` | Read-only review of `.github/workflows/` changes: privileged triggers running PR code, script and prompt injection, exposed secrets, pinning and token permissions; judges the `wf-*` rule findings |
| Agent | `supply-chain-reviewer` | Read-only review of `package.json` and lockfile changes: typosquats and dependency confusion, advisories, install scripts, deprecated or stale packages, lockfile drift and widened ranges; judges the `sc-*` rule findings and lookup fail-opens |
| Agent | `release-runner` | Runs `release-steps` with only Bash, Read and the named Jira connector tools, so the fork starts small. The release merge, tag and clean-up are `scripts/release-git.mjs`, which never pushes: the agent runs each printed push itself, where the guard checks it. |
| Hook | Handoff note (PostToolBatch, UserPromptSubmit, SessionStart) | Above `session.contextAdvisoryTokens`, asks for `.claude/plans/active.state.md`; in an unattended run puts it back after a compaction. Advice only |
| Hook | CI script drift (SessionStart) | Warns when a repo's `.github/scripts` differ from the running plugin's `templates/github/scripts` (line endings aside). Advice only |
| Hook | Governance guard (PreToolUse on Bash + edits) | **Deny:** catastrophic or rule-breaking actions and edits that write secrets. **Ask:** risky commands, likely hard-coded credentials, high-risk workflow or dependency content, governance/CI/dependency files, edits outside the approved plan. **Log:** every decision, workflow and dependency finding, and failed dependency lookup to `.claude/governance-log.jsonl` |
| Hook | After-Bash workflow check (PostToolUse and PostToolUseFailure on Bash) | Runs the workflow content checks on every `.github/workflows/*.yml` file a Bash command added or changed (on disk, staged or committed), shows high-risk findings at once and logs every finding. See "After-Bash workflow check" in [GUARD.md](GUARD.md) |

### Mutation testing
`mutation-test` runs `skills/mutation-test/mutation-runner.mjs` from the plugin (it isn't copied into the repo; Node built-ins only). The list is JSON: `{ "timeoutMs"?, "mutations": [{ "label", "file", "find", "replace", "command", "timeoutMs"? }] }`, with `file` relative to the repo root and `find` occurring exactly once. The runner runs each distinct command unmutated first (with the largest `timeoutMs` of the entries that share it), then applies one mutation at a time and restores the file from its original bytes after each one, on error and on interrupt (CRLF preserved; `find` is matched on bytes, so a file that isn't UTF-8 is never re-encoded). `timeoutMs` is a whole number from 1 to 2147483647. It never stages or commits. Each mutation is reported as `CAUGHT` (tests failed), `SURVIVED` (tests passed: a missing test), `NOT-FOUND` (`find` matched 0 or 2+ times), `TIMEOUT` (process tree killed) or `ERROR` (the file couldn't be read or written, the command was killed by a signal, its process tree couldn't be killed and it didn't close within 2 s, or the run was interrupted). Exit codes: 0 when the run completes (survivors never block), 1 when the baseline failed and nothing was mutated, 2 for an invalid list (including paths into `.git` or out of the repo, directly or through a link) or no git repo, 3 when a restore failed (the file is named and its original bytes saved to a temp file) or the file changed while its command ran (it is left as it is, not overwritten, and its current bytes are saved too), 130 when interrupted. The runner prints every distinct command before running any; the skill has the user confirm them first, because they run through the shell. `release` suggests it when a diff touches rule, check, policy or guard code.

### Gate runner
`verify` runs the gate through `skills/verify/gate.mjs` from the plugin (ESP-44; it isn't copied into the repo; Node built-ins only) when `.claude/engineering.json` has a `verify` list. Run it by hand from anywhere in the repo with `node <plugin>/skills/verify/gate.mjs`.
- **What it runs:** the fake-pass check first (ESP-158: it only reads the changed files, so its findings come before any long suite), then the `verify` steps and the `verifyConditional` steps a changed file selects. A step with `"slow": true` runs after every selected non-slow step; inside each group the config order holds. It stops at the first failing step (a parallel batch finishes first), and lists the steps in run order.
- **Parallel steps (ESP-178):** consecutive steps with `"parallel": true` run together, up to the CPU count (one at a time on a one-CPU machine); unmarked steps run one at a time. A batch also ends where the slow steps begin. Lines keep the run order, whichever step finishes first. When a step in a batch fails, the others still finish (their passes count for `--resume`) and nothing after the batch starts; an interrupt stops every running step. Each `timeoutMs` starts when its step starts, and steps sharing the CPU can run slower, so a tight one may need raising. Mark only independent steps: the gate can't see two steps sharing a port, a database or build output. `parallel` can't be combined with `expectNoDiff`. The CI runner ignores the mark and runs the steps one at a time.
- **`unless` (ESP-160):** a `verifyConditional` or `verifyIterate` step may list globs relative to the repo root, `"unless": ["apps/web/src/**/*.live.tsx"]`. The step is selected when a changed file matches a `when` prefix and none of its `unless` globs; when every matching file is excluded it shows `SKIPPED  <name> (every changed file under <when> matches unless <globs>)`. `*` stays inside one folder, `**/` spans folders, and the match is exact, case included. The CI runner (`run-verify.mjs`) selects with the same module, `templates/github/scripts/verify-select.mjs`, so re-copy `templates/github/scripts/` when you upgrade.
- **Run record and `--resume` (ESP-162):** each full run prints `Gate tree: <hash>`, the hash of the working tree it checked (tracked files as they are, plus untracked files git doesn't ignore), and records it with the hash of `.claude/engineering.json` and each step that passed in `$(git rev-parse --git-path usiatech-gate)/last-run.json`, never in the working tree. `gate.mjs --resume` with the same tree, config and base reuses those steps, shows each as `PASSED EARLIER  <name> (<UTC time>)`, and runs from the failed step; otherwise it says why and runs every step. Use it after an infrastructure failure with no code change. `gate.mjs --tree-hash` prints the current hash and runs nothing. The hash is built with `git add -A` into a temporary index, so each run stores the changed and untracked files as git objects (removed by `git gc` later); ignore large local files. A step that writes files git doesn't ignore leaves a different tree, and the gate says so after the run. The record is plain JSON, so anything that can write to the git folder (a Bash command, for example) could fake earlier passes for `--resume`; it shares that trust with the gate output itself, which the agent runs and reports (accepted, security review 2026-11-13).
- **`--rerun-fix` (ESP-161, opt-in):** with `"verifyRerun": "fix-diff"` in `.claude/engineering.json`, a review fix after a full pass can rerun only the `verify` steps, the fake-pass check and the conditional steps the fix's diff (since the last full pass, `last-full-pass.json`) selects. It prints `Rerun after full gate at tree <hash> (<time>)`. Without the option, without a recorded full pass, or after a config change it exits 2 and runs nothing. A narrowed rerun never becomes the full pass the next one compares with. A repo whose task runner caches its suites should keep the full rerun.
- **Changed files (ESP-55):** the diff against the merge-base of `HEAD` and `git.baseBranch` (default `develop`), plus uncommitted and untracked files. It takes the newer of the merge-bases with the local branch and `origin/<baseBranch>`, so a local branch that is behind doesn't widen the diff. So with everything committed on a feature branch, conditional steps still run and the fake-pass check still scans the branch's files. The gate prints `Base: merge-base with develop (<sha>)`. When neither branch can be found it says so and compares with `HEAD`, as before. `--base <ref>` picks another base, and one that can't be found exits 2; `--base HEAD` gives the old result.
- **Timeout:** a step that runs past its timeout is stopped, with every process it started (the whole process tree on Windows, the process group elsewhere), and fails the gate. The timeout is the step's own `"timeoutMs"` in `.claude/engineering.json`, or 10 minutes; the fake-pass check gets 10 minutes. An interrupt (Ctrl+C, or the terminal closing) stops every running step the same way, shows the steps that never started as `NOT RUN` and exits 130. When stopping the tree fails for a process (on Windows, `taskkill` runs by its full path under `%SystemRoot%\System32`), the step's result says part of the process tree may still be running and names the process (ESP-58). The CI gate (`run-verify.mjs`) does not read `timeoutMs`.
- **What it prints:** one line per step, `PASS  <name> (exit 0, 12 s)`, `FAIL  <name> (exit 3, 2 s)`, `FAIL  <name> (timed out after 600000 ms, 600 s)`, `NOT RUN  <name>`, or `SKIPPED  <name> (no changed file under src/)` for a conditional step that wasn't selected; the last 40 lines of a failing step; the fake-pass line with its scan count (`fake-pass check (exit 0, …, scanned 12 files)`) and every finding; then `Log:`, `Gate run:` with a UTC timestamp, and `Gate: PASS` or `Gate: FAIL`. A fake-pass check that passes but prints no scan count fails the gate, since it may have checked nothing. The last line and the exit code are the verdict; a step's own output can't change them. Don't pipe or filter it: the output is already short.
- **Exit codes:** 0 when the gate passed; 1 when a step or the fake-pass check failed (a fake-pass check that couldn't run counts as failed); 2 when the gate could not start or finish: no usable `verify` list, a step it can't accept, git can't list the changed files, or the log can't be written; 130 when interrupted.
- **Steps it rejects (exit 2):** a step without a `name` and `run` string; a `name` with control characters or the name `fake-pass check`; a `run` with a line break or another control character (`cmd.exe` would run only its first line); a `run` that chains commands with a `;` outside quotes, or a single `&`, `||` or a pipe `|` outside double quotes (`cmd.exe` treats `'` as an ordinary character), which would hide an earlier failure (use one command per step, or join them with `&&`; redirects such as `2>&1` are fine) (ESP-53); a `timeoutMs` that is not a whole number from 1 to 2147483647; a conditional step whose `when` is missing, empty, or holds a prefix with a backslash, a leading `./` or `/`, a `..` segment, a control character, or a space at either end; an `unless` that is empty or holds such an entry, or an `unless` on a `verify` step; a `slow` or `parallel` that isn't `true` or `false`; `parallel` together with a non-empty `expectNoDiff`; a `verifyRerun` other than `"fix-diff"`. Prefixes are relative to the repo root with forward slashes, such as `src/`, and match exactly, case included.
- **Misspelt keys (ESP-53):** a top-level key within two edits of `verify`, `verifyConditional` or `verifyIterate` (such as `verifyConditonal`) is a config error (exit 2), so a typo can't run nothing and pass.
- **`expectNoDiff` (ESP-54):** a step may list paths, `"expectNoDiff": ["src/generated/"]`, in the same shape the CI gate reads. A step that exits 0 but changed a listed path fails with `exit 0, but it changed <path>, listed in expectNoDiff`. A listed file that was already changed before the step ran counts only if the step changed it again. An empty list checks nothing.
- **Log (ESP-56):** `gate.log` in a new folder `<OS temp folder>/usiatech-gate-<random>` is the index, and each step writes its full output to its own `step-NN.log` there, never into the repo. The folder is private to the user (step output can hold secrets). A failing step's last lines are read from the end of its log, not the whole file. At start the runner removes its own log folders older than 7 days: only folders whose name matches `usiatech-gate-` plus six letters or digits, owned by the user, never through a link. A folder it can't remove is named in a note and doesn't fail the gate.
- **Limits:** it has no timeout for the gate as a whole and no way to change the 10-minute default, and doesn't read test counts out of a step's output. A repo with no `verify` list keeps the `AGENTS.md` path, where `verify` runs the commands one at a time.
- **Partial run while building (`--iterate`, ESP-69):** `verify --iterate`, or `gate.mjs --iterate` by hand, runs only the `verifyIterate` steps whose `when` prefix matches a changed file, and prints `NOT COVERED  <path>` for each changed file no step covers. It reads no `verify` or `verifyConditional` step and skips the fake-pass check. It writes no AC evidence and makes no Jira move. Its last line is `Partial run: PASS. This is not the done gate.`, the same with `FAIL`, or `Partial run: nothing ran. This is not the done gate.` when no step ran, and the runner writes no `Gate:` verdict; text a failing step printed is only that step's output. Exit codes: 0 when the selected steps passed or there was nothing to run (it says so), 1 when a step failed, 2 when it could not start (a bad map, no usable config, git can't list the changed files). `verifyIterate` steps are checked like conditional steps. A mapped command gets no file names, and a misspelt `verifyIterate` runs nothing. CI ignores the key.
- **One full gate per PR:** use `--iterate` while building, and run the full gate once, alongside the `release` review round (ESP-159); the AC evidence check follows the last gate run. Any code change after a full gate, tests-only included, needs the full gate again before the commit, or `--rerun-fix` where the repo opts in.
- **Arguments:** `--iterate`, `--tree-hash`, or `--base <ref>` for the full gate, optionally after `--check`, `--resume` or `--rerun-fix`. `--iterate` always compares with `HEAD`. `--check` (optionally with `--base <ref>`) loads the full gate and runs nothing: exit 0 when it can start, 2 when it can't; `verify` uses it before it moves any Jira ticket. Anything else exits 2 and runs nothing.

## Per-repo configuration: `.claude/engineering.json`
Start from `templates/engineering.json` (or run the `setup-engineering` skill).

| Key | Purpose |
|---|---|
| `verify` | Commands always run by `verify`, in order. A step may carry `"timeoutMs"` (default 10 minutes), `"expectNoDiff"` (paths the step must not change) and `"parallel"`; see "Gate runner" |
| `verifyConditional` | Extra commands run only when changed files start with a `when` prefix and match no `unless` glob; any step may set `"slow": true` or `"parallel": true` (see "Gate runner") |
| `verifyRerun` | `"fix-diff"` lets `verify --rerun-fix` rerun only what a fix selects after a full pass (ESP-161); off when absent |
| `fullGate` | `"session"` (default) or `"pr"`: the full gate runs on the PR, the session runs `verify --iterate`, and criteria needing the full suite wait as `pending: PR gate`. `"pr"` needs `governance.mergeStatus`, and the repo's PR gate must post that status. Read from the base branch ([ADR-0006](../../docs/adr/0006-merge-needs-gate-status.md)) |
| `ci` | `cachePaths`: build folders the CI kit caches between runs (default `.next/cache`; `[]` turns it off). `.turbo` is left out on purpose: Turbo replays stored results, so a commit could leave a "pass" for a later commit of the same PR. When upgrading an installed kit, commit the new scripts and workflow to the base branch first. CI runs each selected `verifyConditional` suite as its own job; see [GUARD.md](GUARD.md) |
| `verifyIterate` | Commands for a partial run while building (`verify --iterate`), selected by `when` prefixes; never the done gate (see "Gate runner") |
| `git` | Base/release branch, tag format (`tagFormat`), commit style, and the semver bump keys `versionFiles` and `changelogFile` (see "Semver bump") |
| `docVersions` | Docs sets whose version the release assigns (ESP-153; see "Docs-set version"): a list of `{ "changelog", "format", "unreleased", "versionFiles": [{ "path", "pattern" }], "after" }`. Read from the base branch by `scripts/doc-versions.mjs`; a bad value stops the release with a message |
| `protectedPaths` | Globs the agent may never edit |
| `immutableWhenCommitted` | Globs editable only until committed (e.g. migrations) |
| `allowEnvExample` | Allow edits to `.env.example` (default `true`) |
| `userGuide` | Guide folder, changelog file, optional manifest |
| `reviewers` | Agents `release` runs before committing, in two stages: `governance-reviewer` first, then the rest in parallel, or both stages together on a small diff inside the plan (default adds `convention-reviewer`, `silent-failure-reviewer`, `security-reviewer`; repo-specific ones allowed). `scripts/select-reviewers.mjs` picks them from the diff: `silent-failure-reviewer` is skipped only when no changed file holds error handling, before or after the change, `workflow-reviewer` and `supply-chain-reviewer` are added for their files, and everything else on the list always runs. Each PR gets one full review round, and a docs-only diff gets no reviewer round and no gate commands, only the user's docs review (rules in the `release` skill) |
| `reviewerModels` | Optional model per reviewer, keyed by agent name: `sonnet`, `opus`, `haiku` or `inherit`, read from the base branch. With no entry a reviewer runs on its agent file's model: `sonnet` for `convention-reviewer`, `silent-failure-reviewer`, `supply-chain-reviewer` and `workflow-reviewer`, `opus` for `governance-reviewer` and `security-reviewer`. With no entry, `governance-reviewer` runs on `sonnet` for a pre-flight of a plan with 5 files or fewer, counting every file. Every reviewer writes its full report to the session scratchpad and replies with at most 30 lines (verdict, one line per finding, report path) |
| `session` | `contextAdvisoryTokens` (default `300000`), read from the base branch. `release` and `approve-plan` start with `scripts/session-check.mjs`, which warns when the session runs an older plugin version than the newest one in the plugin cache, and, once per session, recommends compacting or a fresh session when the last call's context is above this number. Advice only: it never blocks. The same number drives the handoff note (see "Keeping sessions cheap"); a 200k-context model never reaches the default, so lower it there |
| `decisions` | How `clarify`, `approve-plan`, `to-tickets` (which also covers the spec) and `release` ask for decisions. `batch` (default `true`) puts every open decision at pre-flight and at release review into one question with a recommended default; when a step has two or more decisions or shows file content (an ADR, spec, plan or design), that question is a review page (`templates/review-page.md`, ESP-154): one HTML page in the session scratchpad, grouped by theme, each file shown once, each decision with an id and a recommended default, accepted in one answer. `false` asks about each one on its own, with no page. `nitsNeedDecision` (default `false`) means nits listed in the PR need no decision; `true` asks about each nit. A non-boolean value is reported once as an advisory config problem (see "Config problems" in [GUARD.md](GUARD.md)) and counts as the default. Older guards ignore the `decisions` key |
| `planning` | How `approve-plan` plans. `preflightReviewers` (default none) is a list of `{ "agent": "<name>", "when": ["<prefix>", …] }` entries: extra agents that `approve-plan` runs on the draft plan in design mode, in parallel with `governance-reviewer`. An entry with `when` runs only when a prefix matches the start of a path in the plan's **Files** section (same prefix rules as `verifyConditional.when`); one without `when` always runs. Their `BLOCK`s must be fixed, and their `FLAG`s join the one batched pre-flight question, each labelled with the reviewer that raised it. A reviewer that fails or isn't installed is reported by name and doesn't count as a pass. A bad value is reported once as an advisory config problem (see "Config problems" in [GUARD.md](GUARD.md)), and `approve-plan` skips an invalid entry and names it by its index, never by its `agent` value. A pre-flight reviewer receives only the draft plan. `sensitivePaths` (ESP-152, default none) is a list of path prefixes (same rules as `when`). When it is set, a small-route plan whose **Files** has no entry under a sensitive path, an ask path or the governance rules file gets a light `governance-reviewer` pre-flight on `sonnet`; any other plan gets the full pre-flight on the agent file's model, and the plain 5-path rule no longer applies. Without it, nothing changes. Older guards ignore the `planning` key |
| `governance` | `protectedBranches`, `askPaths`, `requirePlan`, extra `denyCommands` / `askCommands` (regex + reason), `allowlist` (see [GUARD.md](GUARD.md)), `trustedWritePaths`, `trustedDeletePaths` and `planEdits` (`"allow"`, `"ask"` or `"all"`; see "Trusted writes" in [GUARD.md](GUARD.md)), `rulesFile`; one setting per restriction (`agentsFiles` … `uncheckable`, `commands.*`), `adrPaths` and `bypass` (see "Guard settings" in [GUARD.md](GUARD.md)); `mergeStatus` (a commit status a PR head needs before an agent can merge it; see "Merge status" in [GUARD.md](GUARD.md)) |
| `tickets` | Ticket tracker for `to-tickets`, `approve-plan` and `release`. `tracker` is `"github"` (default when the section is missing) or `"jira"`; see "Jira tracker" below |
| `output` | `level`: how much progress detail Claude shows, `low` (default), `medium` or `high`; see "Output level" below. A bad value is reported once as an advisory config problem and counts as `low`. Older guards ignore the `output` key |

### Output level
`output.level` sets how much Claude shows for each step (ESP-167):

| Level | Each step shows |
|---|---|
| `low` (default) | One line that describes the step |
| `medium` | That line, plus at most two lines of the command it ran, when there is one |
| `high` | Normal output |

- **Always in full detail, whatever the level:** specs, plans, approval and decision questions to the user, and the HTML review pages (`templates/review-page.md`). The level never shortens them.
- **How it works:** the SessionStart hook `hooks/scripts/output-level.mjs` reads the level from the base-branch `.claude/engineering.json` (the working copy when the base branch has none). At `low` and `medium` it adds the rule to the session context, at start-up and again after a compaction. At `high` it adds nothing. A change to the level takes effect once it is on the base branch, at the next session start, resume, `/clear` or compaction.
- **Enforcement:** the rule is model context. A hook can't check or rewrite Claude's chat text, so nothing checks the output mechanically.
- **Problems:** a missing or unreadable config means `low`. An invalid value also means `low`: the rule then names the config problem, and the guard reports it once as an advisory config problem. The hook never fails a session start.
- **Scope:** reports that reviewer agents and forked skills (`verify`, `release-steps`) send back to the main agent are not shortened. The main agent applies the level when it relays them.

### Jira tracker
With `tickets.tracker` set to `"jira"`, the skills file and move tickets in Jira through the Atlassian connector or `scripts/jira-tracker.mjs` (no dependencies; the decision is [ADR 0003](../../docs/adr/0003-jira-ticket-tracker.md)):

```json
"tickets": {
  "tracker": "jira",
  "jira": {
    "site": "https://example.atlassian.net",
    "project": "ESP",
    "issueType": "Subtask",
    "parent": "ESP-27",
    "statuses": { "started": "In Progress", "testingComplete": "In Testing", "merged": "Ready for Release", "released": "Released" },
    "cloudId": "00000000-0000-0000-0000-000000000000",
    "transitions": { "started": "21", "testingComplete": "31", "merged": "41", "released": "51" },
    "transport": "connector"
  }
}
```

- **Keys.** `site` (https, host only: no path, port, user name, password, query or fragment), `project` (upper-case key), `issueType` are required; `parent` is optional. Each `statuses` event is optional, and an event with no status is skipped. An invalid value for a known key makes the whole section unusable, and `node <plugin>/scripts/jira-tracker.mjs check`, run from the repo root, names it (it reads the config only and sends nothing). Unknown keys (other than `$comment`) in `tickets`, `tickets.jira` and `statuses` are reported the same way, so a misspelled `statuses` or `tracker` is caught.
- **Events (ESP-116).** `statuses` and `transitions` take six events, in workflow order: `started`, `devComplete`, `testingStarted`, `testingComplete`, `merged` and `released`. `verified` still works as another name for `testingComplete`, and `check` prints it as `testingComplete`; setting both is a config error. Status names match in any letter case.
- **Transport (ESP-104).** `transport` is `"connector"` (the default when it's missing) or `"api"`; any other value is a config error, and `check` prints the resolved value.
  - `"connector"`: every move, comment, ticket and link goes through the Atlassian connector (MCP tools) with `cloudId`, so no `JIRA_*` variables are needed. The script's `create`, `link`, `comment`, `find-transition` and `transition` commands refuse to run (exit 2), and the skills never fall back to them: a key the connector can't move is reported by key.
  - `"api"`: the skills use the script only, even when the connector is available.
  - `cloudId` is the site's Atlassian cloud ID (a UUID); `transitions` maps an event to a transition ID in digits, each optional. Without one, the connector path looks the transition up. `check` validates and prints both.
- **Forward-only moves (ESP-116).** A move never takes a ticket backwards: a ticket at the event's status, or at a later one in the `statuses` order, is left alone with the reason. So is a ticket in a status the config doesn't list whose Jira category is Done, so a closed ticket is never reopened. A move more than one status ahead walks each configured status in between, in order, and reports each step; a failed step stops the walk for that key. `jira-tracker.mjs transition --event <e>` does this for the api path, and `jira-tracker.mjs steps --event <e> --from "<status>" --from-category <key>` (sends nothing) gives the connector path the same order. `--status` still makes one direct move.
- **Per-ticket type and parent (ESP-65).** A ticket in a spec may name its own issue type and parent; `issueType` and `parent` are the defaults. `jira-tracker.mjs create --type <name> --parent <KEY>` sends them, and an invalid type or parent key exits 2 before anything is sent.
- **Environment.** For the script (`"api"`), `JIRA_EMAIL` and `JIRA_API_TOKEN` (an Atlassian API token) are required and read only from the environment, never from config or files. The token is sent only to a site ending in `.atlassian.net`, or to the host of `JIRA_SITE` when that is set. Set `JIRA_SITE` to your own site to pin the host: without it, any Atlassian tenant named in the config is accepted. `check` reads no environment, so for a site outside `.atlassian.net` it prints a warning on stderr (exit 0) that Jira commands will refuse it unless `JIRA_SITE` is set to it. A token of 16 characters or more is replaced by `***` if it appears in the output, and so is the Basic credential built from it. Body and messages files must be UTF-8; a UTF-16 file (from a PowerShell 5.1 redirect) is refused with exit 2.
- **What the skills do.** Every Jira write follows one procedure, `scripts/jira-moves.md`.
  - `clarify`, `to-spec` and `approve-plan` (before the draft) fire `started` for existing tickets the work picks up; `approve-plan` fires it again at approval for the keys the plan's tasks name.
  - `to-tickets` files each ticket in blocker order, with its own type and parent, links Blocks between them and writes each key to the spec's Tickets section. For tickets that already exist, it fires `started` instead.
  - `verify` (full gate only, not `--iterate`) checks that the gate can start (`gate.mjs --check`), then fires `devComplete` and `testingStarted` before the gate runs. It reports which keys are ready for `testingComplete`: the gate passed and every acceptance criterion is shown.
  - `release` fires `testingComplete` for those keys after its review round, once no blocking finding is open.
  - `release` fires `merged` with a PR-link comment when the PR merges, and `released` for every key in the commit messages since the previous tag after showing you the list.
  - **Docs-only tickets:** `approve-plan` marks a task `(docs-only)` when it changes only docs. A ticket whose tasks are all marked stops at `devComplete` (Ready to Test) for your review; `testingStarted`, `testingComplete`, `merged` and `released` wait until the plan's Change log has `<date>: <KEY> docs review approved by <name>`.
  - `clarify` and `approve-plan` accept a Jira key (e.g. `ESP-24`) as a requirement reference, and so does the CI reference check, for keys of the configured project (ESP-61).
  - `setup-engineering` warns when a config has no `tickets` section: the Jira steps won't run.
- **Failures.** Nothing is retried. A missing credential, network error, timeout, 4xx/5xx response or a status with no matching transition exits non-zero with the issue and cause; a config or argument problem exits 2. `to-tickets` stops on the first failure and reports what was and wasn't created (a timed-out create is "unknown, may exist"). In `release`, git steps are never undone by a Jira failure; each failed transition is reported for you to fix in Jira.

## Guard and governance
The governance layers and the guard's rules are in [GUARD.md](GUARD.md).

## Design records
Every change traces to a requirement. These are the records behind the plugin, with paths from the marketplace root:

| Record | Status | What it decides |
|---|---|---|
| [Roadmap](../../docs/roadmap.md) | Living | Steps 1–6 with item IDs (A1–A12, B1–B28) that plans cite; the next work is step 5 (B12 first) |
| [Spec: security and supply chain](../../docs/specs/2026-09-28-security-supply-chain.md) | Approved; shipped v0.8.0 | B9 `sc-*` dependency checks and B10 `wf-*` workflow checks (R1–R19, AC1–AC16) |
| [ADR 0001: guard network lookups](../../docs/adr/0001-guard-network-lookups.md) | Accepted | The guard calls `registry.npmjs.org`; lookups fail open (logged) in the guard and fail closed in CI |
| [Spec: fake-pass checks and mutation testing](../../docs/specs/2026-09-30-fake-pass-and-mutation-test.md) | Approved; shipped v0.9.0 | A6 `fp-*` test-content checks in `verify` and CI (R1–R11), B26 `mutation-test` skill and runner (R12–R17) |
| [ADR 0002: fake-pass checks fail the gate](../../docs/adr/0002-fake-pass-checks-fail-the-gate.md) | Accepted | The CI gate fails on heuristic test-content findings; the allowlist is the way through |
| [Spec: workflow checks hardening](../../docs/specs/2026-10-02-workflow-checks-hardening.md) | Approved; shipped v0.10.0 | Step 4.3: the #13 workflow-check gaps. New detections (R1–R3), YAML escapes and flow forms (R4–R5), the after-Bash check (R6), Windows path variants (R7), the literal-path allowlist rule (R8), renames and unreadable old versions in CI (R9–R10), one quote rule and linear-time patterns (R11–R12) |
| [Spec: Jira as the ticket tracker](../../docs/specs/2026-10-09-jira-ticket-tracker.md) | Approved; shipped v0.16.0 | ESP-27: the `tickets` config, the Jira script, filing and transitions in `to-tickets`, `approve-plan` and `release` (R1–R11, AC1–AC12) |
| [ADR 0003: Jira ticket tracker](../../docs/adr/0003-jira-ticket-tracker.md) | Accepted | Jira is opt-in; the user's API token comes only from the environment and goes only to a trusted host; Jira failures are loud and never undo git steps |
| [ADR 0004: database-drop deny scope](../../docs/adr/0004-guard-drop-deny-scope.md) | Accepted | The guard's database-drop deny skips only commands on a fixed read-only list; anything else, or anything it can't read, keeps the deny |

Decisions recorded in the step 4.2 spec (D1–D12), made while clarifying on 2026-09-30. Shipped in 0.9.0 (A6 #20/#21, B26 #22).
- **Where it runs (D1):** both local `verify` and the CI gate, from one shared rule module. CI loads the base-branch copy.
- **Scope (D2):** every changed JS/TS test file is scanned in full. Unchanged files are never scanned.
- **Tiers (D3, D5):**
  - Fail: `.only`, skipped/pending tests, empty test bodies, tests with no recognised assertion, unreadable test files.
  - Warning: `TODO`/`FIXME`/`XXX`/"not implemented".
  - `governance.allowlist` (rule, path glob, reason) suppresses a finding but still reports it.
- **Frameworks (D4, D6, D7):**
  - JS/TS only: node:test, Jest, Vitest, Mocha, Playwright.
  - Recognised assertions: `assert`, `t.assert`, `expect(`, `.should`, `t.plan(`.
  - Pattern based with comments and strings stripped. No parser, no dependencies.
- **Rule IDs (D8):** `fp-only`, `fp-skip`, `fp-empty-test`, `fp-no-assert`, `fp-placeholder`, `fp-unreadable`.
- **Mutation testing (D9–D11):**
  - Claude picks the fix points and writes a list of exact find → replace edits.
  - A zero-dependency runner in the plugin checks a baseline first, then reports each mutation as CAUGHT, SURVIVED, NOT-FOUND, TIMEOUT or ERROR, and restores every file byte for byte.
  - It runs on demand, and survivors are reported as missing tests, never blocking.
  - `release` suggests it when rule, check, policy or guard files change.
- **Approval label (D12):** the `governance-approved` label overrides a fake-pass failure in CI, as it does for B9/B10. The finding is still reported.

Approved plans are archived in `.claude/plans/archive/` with their final status, acceptance-criteria evidence and deviations.

## Keeping sessions cheap

Most of a long session's cost is text that tools put into the conversation: test output, logs, API responses. Three habits keep it down:
- Send large command output to a file and print only a summary (the counts, the failing lines). The gate runner already works this way: one line per step, with the full output in a log file.
- Ask Jira, or any API, for only the fields you need. A Jira search with the default fields can return tens of thousands of characters; `summary`, `status`, `priority` and `labels` are usually enough.
- Use the context-mode plugin to process output when it is installed: the raw output stays in its sandbox and only the derived answer comes back. The plugin doesn't depend on it; without it, a small script that reads the saved file does the same job.

Two things the plugin does itself:
- **Handoff note (ESP-177):** when the context passes `session.contextAdvisoryTokens`, the plugin asks Claude to write `.claude/plans/active.state.md` (progress, next step, plan forward) and to suggest a new session that starts with "resume from .claude/plans/active.state.md". `approve-plan` deletes it when the plan closes.
- **Unattended runs:** ask for one in words ("run this unattended", "nightly run") or with `/usiatech-engineering:unattended`. Claude then asks no questions about context, suggests no new session and carries on, and the note is put back into context after each compaction. A request in words turns the mode on only when your message says unattended, nightly or overnight. The plugin says when the mode turns on. Any later message of yours ends it, except the typed command, and the plugin says so. A note older than the run is not restored. The mode approves nothing: merges, releases, deletes and guard asks still wait for you. It needs the `auto` permission mode, because Claude Code treats `.claude/` as sensitive and `default` or `acceptEdits` refuse or prompt for the note. The plugin never runs `/compact`.

## Checking for duplicate installs
Two installs of this plugin can be active in one repo, for example an old project-scope install next to a newer user-scope one. It is then unclear which guard runs. After an upgrade, run `claude plugin list` in each repo that uses the plugin and look at the `usiatech-engineering` entries:
- **More than one `usiatech-engineering@usiatech` entry:** one is usually an older version with `Scope: project`. Remove it from that repo with `claude plugin uninstall usiatech-engineering@usiatech --scope project`, run in the repo's folder. This edits the repo's `.claude/settings.json`, so commit that change. That file is shared: once the entry is gone, the repo no longer enables the plugin for other people who work in it, so check first that each of them has a user-scope install, or they lose the guard without any warning. Keep the project-scope install only if the repo is meant to pin its own version.
- **A `usiatech-engineering@synced` warning:** a copy synced from claude.ai has the same name. The local install takes precedence and the synced copy is not loaded. Remove the synced copy in claude.ai to clear the warning.

## Development
Tests use Node's built-in runner and have no dependencies. From the marketplace root run `npm test`. They cover the shared rules, the guard (as a function and as a hook subprocess), and each CI script against temporary git repos and a local GitHub API stub. `.github/workflows/test.yml` runs them on Ubuntu and Windows with Node 20 and 22.

## What stays in each repo
- `AGENTS.md` (canonical rules) + `CLAUDE.md` (`@AGENTS.md` + Claude-only notes) + folder `AGENTS.md` files.
- Project-specific skills and agents. Examples:
  - WaypointCareer: `add-ai-provider`, `change-subscription-tier`, `new-api-route`, `prisma-migration`
  - HEI: `new-api-endpoint`, `db-change`, `new-background-job`, `new-adr`, `security-tenancy-auditor`, `docs-sync`

## Requirements
Node ≥ 20 on the machine running Claude Code (used by the hook). Git.

## Semver bump
A repo opts in by listing its version files in `.claude/engineering.json`, on the base branch. Repos that don't list them keep their tag format and get no bump.

- `git.versionFiles`: the files that hold the version. Each must contain the last tag's version, so don't list a file whose history keeps old versions.
- `git.changelogFile` (optional): the file that gets a new row for each release.
- `git.tagFormat`: must be `vX.Y.Z` when `git.versionFiles` is set.

Every release bumps the version once, by the largest change since the last `vX.Y.Z` tag:

| Level | Change | Commits |
|---|---|---|
| Patch | third number | fixes, docs, chores, and any subject that isn't conventional |
| Minor | second number, patch reset | at least one `feat` |
| Major | first number, minor and patch reset | `!` after the type, or a `BREAKING CHANGE:` or `BREAKING-CHANGE:` footer |

`scripts/next-version.mjs` computes the level and next version, and `--level` overrides the level. The `release` skill shows the result, waits for you to confirm or override it, opens a `chore(release)` PR into the base branch, then promotes and tags. An override is recorded in that PR's commit body.

The script finds the last tag with `git tag -l`, not `git describe`, because tags sit on promotion merges the base branch may not contain. A `chore(release): X.Y.Z` commit since the tag, with a newer version, means the bump has merged: the script reports `"bumpMerged":true` and the skill goes on to promote. When `commitsAfterBump` is above zero, the skill shows those commits and asks first, because the bumped version doesn't account for them. It exits 2 when a listed file doesn't hold the expected version, when there are no commits since the tag, when there is no `vX.Y.Z` tag, or when the config is bad or found only in the working copy. A repo moving from date tags needs its first `vX.Y.Z` tag made by hand.

## Docs-set version
A docs set (an intent or spec folder with its own version and a table changelog) can get its version from the release instead of from each PR, so parallel PRs stop renumbering (ESP-153). List it in `.claude/engineering.json` → `docVersions`, on the base branch:

```json
"docVersions": [{
  "changelog": "intent/CHANGELOG.md",
  "format": "major.minor",
  "unreleased": "Unreleased",
  "versionFiles": [{ "path": "intent/README.md", "pattern": "Draft v(\\d+\\.\\d+)" }],
  "after": "python3 tools/build_intent_html.py"
}]
```

- The changelog is a Markdown table with a `Date` and a `Version` column. A feature PR adds its row with the `unreleased` marker (default `Unreleased`) and leaves the version files alone.
- `format` is `major.minor` (the only one so far). `pattern` is a regex with one capture group around the version.
- At release, `scripts/doc-versions.mjs` gives each marked row the next minor version after the highest released one, in table order (two rows after 0.78 become 0.79 and 0.80), sets their Date to the release date (`--date` overrides it) and sets each version file to the last one. The `release` skill then runs `after` and puts it all in the bump PR, which runs `verify` with no reviewer round.
- It exits 2 and writes nothing when the config is bad or only in the working copy, the table has no Date or Version column or no released version, or a version file doesn't match its pattern or doesn't hold the last released version.
- `governance-reviewer` flags any other PR that changes a released row's version or a version file's version.

## Versioning
Semver. Changes are recorded in [CHANGELOG.md](CHANGELOG.md).

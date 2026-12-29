# ADR 0006: A merge needs a passing gate status

Status: Accepted (Francis, 2026-12-29) · Date: 2026-12-29 · Author: Francis

References: spec `docs/specs/2026-12-28-release-lead-time.md` (R2, R6), ESP-183, ESP-184, [ADR-0001](0001-guard-network-lookups.md).

## Context

On a private repo without GitHub Pro, GitHub enforces no required check, so nothing stops an agent from merging a PR that never passed the gate. Separately, running the full gate both in the session and on the PR made releases slow.

## Decision

- A repo may name a commit status in `governance.mergeStatus`. The guard then refuses an agent's `gh pr merge` unless the PR head has that status with state `success`.
- `fullGate: "pr"` moves the full gate to the PR, which posts the status itself. It applies only with `mergeStatus`. In `session` mode (the default), `scripts/post-gate-status.mjs` posts the status after the push, only when the commit holds what the last full pass checked, apart from the plan's own files, or the branch is docs-only.
- Both keys are read from the **base branch**, so a PR can't switch off its own check. The base branch's name comes from the working copy, so the guard reads `origin/HEAD` too: a status that either names is required (the base branch's name wins when they differ). A status that only the configured base branch names, not yet on `origin/HEAD`, can still be dropped that way.
- **The check fails closed**, unlike the dependency lookups of ADR-0001: a missing or failed status, a lookup error or timeout, `--auto`, a merge or status write through `gh api`, a connector merge tool, a command the guard can't read, and an invalid value all refuse the merge. `governance.bypass` doesn't lift it.
- Both lookups share one 7 s deadline, inside the hook's 10 s timeout.

## Consequences

- **It stops mistakes, not a determined agent.** A script, a variable-built command or another HTTP client can still call the API. Merges on the GitHub website or outside an agent session are not checked.
- Only `gh pr merge` can merge in such a repo, and it needs `gh` installed and signed in.
- Other commands may share the line (Francis, 2026-12-29). The status is read for the head **before the line runs**, so `git push && gh pr merge` or `gh pr checkout 8 && gh pr merge` can merge a head that was never checked.
- A `cd` before the merge must be a plain `cd <dir>`. A target only known at run time (`cd "$DIR"`, `cd -`) refuses the merge in any repo, since the guard can't tell whose policy applies.
- Forms that hide the command from the guard get through: `echo … | bash`, `git rebase --exec`, a quoted or escaped `gh`, and a connector tool named unlike the common merge tools.
- A review fix needs the full gate again: a narrowed `--rerun-fix` pass posts no status.
- A clone with neither the base branch nor a `mergeStatus` in its working copy isn't held back: the guard can't tell it from a repo that never used the setting.
- The policy is that of the folder the command runs in: `gh pr merge -R owner/repo` from outside a gated repo isn't checked.
- One network lookup per merge. Other commands are unaffected.

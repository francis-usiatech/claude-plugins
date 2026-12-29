# Release: Jira steps (`tickets.tracker` is `"jira"`)

## Commit (`SKILL.md` step 4)
- **Jira tracker only, after the review round and the final evidence check:** fire `testingComplete` for the keys the last `verify` report (`SKILL.md` step 3) named as ready, following `${CLAUDE_PLUGIN_ROOT}/scripts/jira-moves.md`, once no blocking finding is open and every decision is settled. A docs-only ticket without its approval line in the plan's Change log stays at `devComplete`; say so. A failed move is reported and doesn't stop the commit.

- **`full gate: pr`:** no gate has passed yet, so fire only `devComplete` and `testingStarted` here, for the keys the plan's tasks name. `release-steps` fires `testingComplete` in its `merge` phase, once the PR head's status is `success`.

## Release (`SKILL.md` section 3)
- When `release-steps` (`SKILL.md` section 3) returns the Jira keys found in the commits, it does so as an open decision. Ask the user once to confirm the list, then run phase `release-jira` with the confirmed keys and the feature branch name so it marks them released and cleans up the branch, with no second merge or tag.

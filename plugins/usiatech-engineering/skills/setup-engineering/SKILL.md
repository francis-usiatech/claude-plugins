---
name: setup-engineering
description: Sets up a repository for the usiatech-engineering plugin by creating .claude/engineering.json from the template and checking AGENTS.md/CLAUDE.md structure. Use when the user says "set up the engineering plugin", "configure verify for this repo" or when .claude/engineering.json is missing.
---

# Set up the plugin in a repo

1. Read `${CLAUDE_PLUGIN_ROOT}/templates/engineering.json`.
2. Inspect the repo:
   - package manager and scripts (`package.json`)
   - `AGENTS.md` "Definition of done", git workflow and generated/immutable paths
   - user guide location
   - integration branch: run `git ls-remote --heads origin dev develop`. Use whichever exists for `git.baseBranch`. If both or neither exist, ask the user; don't assume the template's `develop`.
   - release branch: run `git ls-remote --heads origin main master` (or `git remote show origin` for the default branch). Use whichever exists for `git.releaseBranch`. If both or neither exist, ask the user; don't assume `main`.
3. Draft `.claude/engineering.json` with the repo's real commands, paths and branches. Show it and write it after approval.
   - When the config has no `tickets` section, tell the user the Jira steps won't run: tickets go to GitHub issues and no skill moves a Jira ticket. To use Jira, add `tickets.tracker: "jira"` and `tickets.jira` from the template.
4. Governance:
   - Copy `${CLAUDE_PLUGIN_ROOT}/templates/governance.md` to `.claude/governance.md` and ask the user for repo-specific rules. Leave sections empty rather than invent rules.
   - Add `.claude/plans/active.md`, `.claude/plans/active.state.md` and `.claude/governance-log.jsonl` to `.gitignore`. Archived plans stay committed.
   - Add `Edit(/.claude/plans/active.md)` and `Edit(/.claude/plans/archive/**)` to `permissions.allow` in the project `.claude/settings.json` (create the file or merge into it; keep every existing rule). The leading `/` makes the path relative to the project root, so the rule still matches when the shell is in a subfolder. The plan is the pointer to the approved work: with these rules and the default `governance.planEdits: "all"`, plan writes need no prompt from Claude Code or the guard (ESP-156).
   - Confirm `reviewers` starts with `governance-reviewer` (stage 1) and includes `silent-failure-reviewer` and `security-reviewer`. For an existing config, propose adding any that are missing; don't add them silently.
5. **PR governance (CI):**
   - Copy `${CLAUDE_PLUGIN_ROOT}/templates/github/` into `.github/` (workflow, scripts, PR template, CODEOWNERS). Copy the whole `scripts/` folder: the scripts import `governance-rules.mjs`. When upgrading an installed kit, commit the new scripts and workflow to the base branch before the next PR.
   - Set `ci.cachePaths` in `engineering.json` to the repo's build cache folders when they are not `.next/cache`. Don't add `.turbo` without telling the user that a commit of a PR can leave a task result that a later commit replays as a pass.
   - In `.github/workflows/pr-governance.yml`, set `on.pull_request.branches` to `[<git.baseBranch>, <git.releaseBranch>]`.
   - Draft a short repo `REVIEW.md` (see `templates/REVIEW.example-hei.md`).
   - Tell the user the manual steps: add the `ANTHROPIC_API_KEY` secret, install the Claude GitHub App, create the `governance-approved` label, and make `governance-gate` a required status check on the base and release branches.
   - Offer the branch ruleset in `templates/ruleset-governance.json` and apply it only after the user approves. Replace `@OWNER` in `.github/CODEOWNERS` with the owner, and `<baseBranch>` and `<releaseBranch>` with `git.baseBranch` and `git.releaseBranch` (one entry if they are the same branch). Check that no `@OWNER`, `<baseBranch>` or `<releaseBranch>` is left before the POST: GitHub ignores an unresolved owner and a branch that doesn't exist, so the ruleset would look applied and protect nothing. Show the result, then run `gh api repos/{owner}/{repo}/rulesets --method POST --input <file>`. It requires `governance-gate` from GitHub Actions, blocks force-push and deletion, and requires Code Owner review, which is what stops a PR editing `pr-governance.yml` to pass its own gate. A solo owner can't approve their own PR, so keep the review rule and use the repo admin bypass (`bypass_mode: pull_request`) to merge on purpose, one PR at a time, on the record. Turning the review rule off leaves the workflow file unprotected: the label is checked inside that workflow, which the PR can edit. Only an org "Require workflows to pass" rule replaces it.
   - **Upgrading an existing install:** re-copy `templates/github/scripts/` so `.github/scripts/` has the same files as the plugin version, and show the diff for approval.
   - Commit the workflow directly to the base branch first (bootstrap), so later PRs are judged by base-branch rules.
6. Check the instruction layout and report gaps. Don't rewrite files without approval.
   - `AGENTS.md` is canonical.
   - `CLAUDE.md` imports it with `@AGENTS.md` and holds only Claude-specific notes.
   - There's no duplicated copy of AGENTS.md inside CLAUDE.md.
7. **Repo-local duplicates:** if the repo has its own `release` skill, `convention-reviewer` agent or path-protection hook, recommend removing them in favour of the plugin. Keep repo-specific skills and agents.

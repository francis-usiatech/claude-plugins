# UsiaTech plugin marketplace

Public Claude Code plugin marketplace from UsiaTech.

| Plugin               | Version | Install ID                      |
| -------------------- | ------- | ------------------------------- |
| UsiaTech Engineering | 0.31.2  | `usiatech-engineering@usiatech` |
| UsiaTech Usage Band  | 0.3.3   | `usiatech-usage-band@usiatech`  |

## Install

```
/plugin marketplace add francis-usiatech/claude-plugins
/plugin install usiatech-engineering@usiatech
/plugin install usiatech-usage-band@usiatech
```

## How it works

New here? Read **[How the plugins work](docs/ARCHITECTURE.md)**: a plain-language guide with architecture, component and step-by-step flow diagrams, plus suggested improvements.

```mermaid
flowchart LR
    you(["👤 You"]) <--> cc["💬 Claude Code"]
    subgraph eng["🧩 UsiaTech Engineering"]
        direction TB
        skills["📘 Skills<br/>the procedures"]
        agents["🔍 Reviewers<br/>the inspectors"]
        hooks["🛡️ Guard<br/>the safety rails"]
    end
    subgraph repo["📁 Your repository"]
        direction TB
        rules["📜 Rules and settings"]
        plan["✅ Approved plan"]
        code["💻 Code and tests"]
    end
    cc --> skills --> agents
    hooks -. "checks commands and edits" .-> cc
    rules --> skills
    rules --> hooks
    skills <--> plan
    skills --> code
    skills --> gh["☁️ GitHub and Jira"]
    band["📊 Usage Band"] -. "shows usage" .-> you
    class skills,cc step
    class agents agent
    class hooks guard
    class band data
    class rules,plan,code file
    class gh ext
    class you person
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef agent fill:#ede9fe,stroke:#7c3aed,color:#3b0764,stroke-width:1.5px
    classDef guard fill:#ffe4e6,stroke:#e11d48,color:#881337,stroke-width:1.5px
    classDef data fill:#f1f5f9,stroke:#64748b,color:#0f172a,stroke-width:1.5px
    classDef file fill:#ecfccb,stroke:#65a30d,color:#1a2e05,stroke-width:1.5px
    classDef ext fill:#ccfbf1,stroke:#0d9488,color:#134e4a,stroke-width:1.5px
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
```

From idea to release:

```mermaid
flowchart LR
    idea(["💡 Idea"]) --> plan["Clarify and plan"]
    plan --> ok{"👤 Approve?"}
    ok -- "No" --> plan
    ok -- "Yes" --> build["Build, tests first"]
    build --> check["Verify and review"]
    check -- "Problems" --> build
    check -- "Passed" --> pr["Pull request<br/>and CI checks"]
    pr --> merge{"👤 Merge?"}
    merge -- "Yes" --> rel(["✅ Release"])
    class idea term
    class plan,build,check,pr step
    class ok,merge person
    class rel good
    classDef term fill:#075985,stroke:#0c4a6e,color:#ffffff,stroke-width:1.5px
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
    classDef good fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:1.5px
```

## What UsiaTech Usage Band does

A UsiaTech-branded band above the prompt with ring gauges for the 5-hour and weekly limits (with reset times) and context fill, plus the model, the session cost and the last turn's cost. It works in the CLI, the desktop app and the VS Code extension. `/usage-band show`, `/usage-band hide` or `/usage-band` alone shows, hides or toggles it. See its [README](plugins/usiatech-usage-band/README.md).

## What UsiaTech Engineering does

A shared engineering workflow and governance layer for Claude Code. Project rules stay in each repo's `AGENTS.md`; the plugin supplies the procedures, reviewers and guard.

- **Planning:** `clarify`, `to-spec`, `to-tickets` and `approve-plan` turn a request into a spec, tickets and an approved plan with measurable acceptance criteria. The plan sets the edit scope.
- **Building:** `tdd` (red, green, refactor with evidence), `debug` (root cause before fix) and `mutation-test` (proves the tests catch a broken fix).
- **Verifying:** `verify` runs the repo's gate (typecheck, tests, build, conditional suites) and checks the plan's acceptance criteria. Gate steps marked `"parallel": true` run together.
- **Long and unattended runs:** above a context size the plugin has Claude write a handoff note, so a new session can resume. Ask for an unattended or nightly run and it carries on without asking (needs `auto` permission mode); approvals still wait for you, and your next message ends the mode.
- **Releasing:** `release` and `release-steps` do scoped staging, reviews, a conventional commit, PR, merge, tag, semver bump and branch clean-up, with optional Jira updates.
- **Reviewers:** read-only agents for governance, conventions, security, silent failures, GitHub workflows and npm supply chain, picked from the diff.
- **CI kit:** checks each pull request on GitHub, runs each conditional suite as its own job, caches packages and build output, and a new session warns when a repo's copied CI scripts differ from the plugin's.
- **Governance guard:** a hook on every shell command and file edit. It denies destructive actions and secret writes, asks before risky commands, edits to governance, CI or dependency files and edits outside the plan, and logs every decision to `.claude/governance-log.jsonl`.
- **Docs:** `user-guide-update` keeps an end-user guide and its changelog current.

## Options

Each repo configures the plugin in `.claude/engineering.json`; run the `setup-engineering` skill or start from [templates/engineering.json](plugins/usiatech-engineering/templates/engineering.json). The main keys:

- `verify`, `verifyConditional`, `verifyIterate`, `verifyRerun`: the gate's commands, when each runs and how reruns work.
- `git`, `docVersions`: branches, tag format, version files and changelog.
- `governance`: the guard's protected branches, ask paths, extra deny and ask command rules, trusted write and delete paths, plan-edit trust and workflow or dependency finding allowlist.
- `protectedPaths`, `immutableWhenCommitted`, `allowEnvExample`: files the guard never lets Claude edit, or only until committed.
- `reviewers`, `reviewerModels`, `planning`, `decisions`, `session`: which reviewers run, on which model, and how decisions are batched.
- `ci`: the build folders the CI kit caches (`ci.cachePaths`).
- `tickets`: GitHub issues (default) or Jira.
- `userGuide`: where the end-user guide lives.

The plugin README's [configuration section](plugins/usiatech-engineering/README.md#per-repo-configuration-claudeengineeringjson) describes every key.

## Design records

- [Roadmap](docs/roadmap.md): steps, item IDs (A1–A12, B1–B28) and the agreed order of the next work.
- Specs in [docs/specs/](docs/specs/):
  - [security and supply chain](docs/specs/2026-09-28-security-supply-chain.md) (approved, shipped 0.8.0)
  - [fake-pass checks and mutation testing](docs/specs/2026-09-30-fake-pass-and-mutation-test.md) (approved, shipped 0.9.0)
  - [workflow checks hardening](docs/specs/2026-10-02-workflow-checks-hardening.md) (approved, shipped 0.10.0)
- ADRs in [docs/adr/](docs/adr/):
  - [0001 guard network lookups](docs/adr/0001-guard-network-lookups.md) (accepted)
  - [0002 fake-pass checks fail the gate](docs/adr/0002-fake-pass-checks-fail-the-gate.md) (accepted)
- The plugin README's [Design records](plugins/usiatech-engineering/README.md#design-records) section summarises each record and the step 4.2 decisions (D1–D12).

## Releasing a new plugin version

1. Change the plugin under `plugins/usiatech-engineering/`.
2. Run `npm test` from this folder and make sure it passes.
3. Bump `version` in **both** `plugins/usiatech-engineering/.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`, update the version in the table above, and add a row to [the plugin changelog](plugins/usiatech-engineering/CHANGELOG.md).
4. Run `claude plugin validate .`, then commit and push to `main`.
5. Users get it automatically (background auto-update), or right away with `/plugin marketplace update usiatech`.



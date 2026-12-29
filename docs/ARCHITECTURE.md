# UsiaTech plugins: how they work

A complete guide to the two plugins in this marketplace: what they do, how the parts fit together, and every step they take.

It describes `usiatech-engineering` 0.33.0 and `usiatech-usage-band` 0.3.3.

## Contents

1. [How to read this guide](#1-how-to-read-this-guide)
2. [The plugins in plain words](#2-the-plugins-in-plain-words)
3. [Glossary](#3-glossary)
4. [Getting started](#4-getting-started)
5. [System architecture](#5-system-architecture)
6. [Components](#6-components)
7. [The full journey of one piece of work](#7-the-full-journey-of-one-piece-of-work)
8. [Flowcharts, step by step](#8-flowcharts-step-by-step)
9. [The governance guard](#9-the-governance-guard)
10. [Checks on pull requests (CI)](#10-checks-on-pull-requests-ci)
11. [Jira ticket tracking](#11-jira-ticket-tracking)
12. [The usage band](#12-the-usage-band)
13. [Files and settings in your repository](#13-files-and-settings-in-your-repository)
14. [Questions and troubleshooting](#14-questions-and-troubleshooting)
15. [Developer guide](#15-developer-guide)
16. [Bottlenecks and suggested improvements](#16-bottlenecks-and-suggested-improvements)

---

## 1. How to read this guide

| You are | Read |
|---|---|
| Not a developer (product owner, manager, reviewer) | Sections 2, 3, 7 and 14 |
| Someone about to use the plugin | Sections 2, 4, 7, 8 and 13 |
| A developer changing the plugin | All of it, then section 15 |
| Deciding what to improve next | Section 16 |

**Colour code in the diagrams:** 🟦 a step or skill · 🟨 a question or decision · 👤 you (amber) · 🟧 asks you · 🟩 success · 🟥 stop or the guard · 🟪 a reviewer.

---

## 2. The plugins in plain words

**Claude Code** is an AI assistant that writes and changes software. It is fast, and it can also do the wrong thing fast: change files nobody asked for, skip the tests, or delete something.

**UsiaTech Engineering** gives Claude a working method and a set of safety rails. Think of a building site:

| On a building site | In this plugin |
|---|---|
| The client explains what they want | **Clarify**: Claude asks one question at a time |
| An architect draws the blueprint | **Spec** and **plan**: written down, with a checklist of what "done" means |
| The client signs the blueprint | **You approve** the plan |
| Builders follow the blueprint | Claude builds, writing tests as it goes |
| A guard stops anyone knocking down a load-bearing wall | **Governance guard**: blocks or asks before risky actions |
| Inspectors check the work | **Verify gate** and **reviewers** |
| The handover | **Release**: commit, pull request, merge, version tag |
| The site logbook | **Governance log** and archived plans |

The main promise: **nothing is built that you did not ask for, nothing is called done without proof, and risky actions need your yes.**

**UsiaTech Usage Band** is separate and much smaller. It is a dashboard strip above the prompt that shows how much of your Claude usage is left, how full the conversation is and what it has cost.

### Who decides what

| Decision | Who |
|---|---|
| What to build, and what "done" means | **You** |
| Approving the plan and any change of scope | **You** |
| How to write the code | Claude |
| Whether tests pass | The computer (the verify gate) |
| Whether a risky command runs | The guard, then **you** if it asks |
| Accepting a reviewer's warning | **You** |
| Merging and releasing | **You** |

---

## 3. Glossary

| Word | Meaning |
|---|---|
| **Plugin** | An add-on for Claude Code |
| **Marketplace** | A catalogue of plugins. This repository is one |
| **Skill** | A written procedure Claude follows, such as "how to release" |
| **Agent / reviewer** | A second Claude with one job. It reads and reports, and does not edit your project |
| **Hook** | A small program that runs automatically when Claude is about to do, or has just done, something |
| **Repository (repo)** | A project's folder of files with its history |
| **Branch** | A separate line of work, so unfinished changes stay apart from finished ones |
| **Commit** | A saved snapshot of changes |
| **Pull request (PR)** | A request to merge a branch, where it gets reviewed |
| **CI** | Automatic checks that run on GitHub for each pull request |
| **Gate** | A check that must pass before work moves on |
| **Acceptance criterion (AC)** | A testable statement of "done", for example "typing a wrong password shows an error" |
| **Spec** | A written description of what to build and why |
| **ADR** | Architecture Decision Record: a note of an important design choice |
| **Scope** | The set of things the approved plan allows |

---

## 4. Getting started

**You need:** Claude Code, Git, and Node.js 20 or newer. The GitHub CLI (`gh`) is needed for pull requests and GitHub tickets.

### Install

```
/plugin marketplace add francis-usiatech/claude-plugins
/plugin install usiatech-engineering@usiatech
/plugin install usiatech-usage-band@usiatech
```

### Set up a repository (once)

Say to Claude: **"set up the engineering plugin"**.

### Everyday phrases

| You say | What runs | What you get |
|---|---|---|
| "help me think this through" | `clarify` | Questions, then a short understanding note |
| "write a spec" | `to-spec` | A spec file in `docs/specs/` |
| "make tickets" | `to-tickets` | GitHub issues or Jira tickets |
| "plan this" / "approved" | `approve-plan` | A recorded plan |
| "write the test first" | `tdd` | Test-first changes with evidence |
| "this is broken" | `debug` | The root cause, then a fix you approve |
| "is it done?" / "verify" | `verify` | PASS or FAIL with evidence |
| "do the tests catch this?" | `mutation-test` | Gaps in the tests |
| "commit" / "open a PR" / "release" | `release` | Reviews, commit, PR, merge, tag |
| "update the user guide" | `user-guide-update` | Changed help pages and changelog |
| "run this unattended" / "nightly run" | `unattended` | The work carries on without asking; approves nothing |

---

## 5. System architecture

### 5.1 The big picture

```mermaid
flowchart TB
    you(["👤 You"]) <--> cc["💬 Claude Code"]
    band["📊 Usage band plugin<br/>shows usage and cost"] -.-> cc
    cc <==> eng
    subgraph eng["🧩 UsiaTech Engineering plugin: the method"]
        direction LR
        skills["📘 Skills<br/>the procedures"] ~~~ agents["🔍 Reviewers<br/>the inspectors"] ~~~ hooks["🛡️ Guard<br/>checks commands and edits"] ~~~ scripts["⚙️ Scripts<br/>gate, tracker, versions"]
    end
    eng <-- "reads rules, writes plan, code and log" --> repo
    eng -- "pushes, tracks, looks up" --> online
    subgraph repo["📁 Your repository: your rules"]
        direction LR
        rules["📜 Rules and<br/>settings"] ~~~ plan["✅ Approved<br/>plan"] ~~~ code["💻 Code and<br/>tests"] ~~~ log["🧾 Governance<br/>log"]
    end
    subgraph online["☁️ Online services"]
        direction LR
        gh["GitHub<br/>issues, PRs, CI"] ~~~ jira["Jira<br/>optional"] ~~~ npm["npm registry<br/>package safety"]
    end
    class cc,skills step
    class agents agent
    class hooks guard
    class scripts,band,log data
    class rules,plan,code file
    class gh,jira,npm ext
    class you person
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef agent fill:#ede9fe,stroke:#7c3aed,color:#3b0764,stroke-width:1.5px
    classDef guard fill:#ffe4e6,stroke:#e11d48,color:#881337,stroke-width:1.5px
    classDef data fill:#f1f5f9,stroke:#64748b,color:#0f172a,stroke-width:1.5px
    classDef file fill:#ecfccb,stroke:#65a30d,color:#1a2e05,stroke-width:1.5px
    classDef ext fill:#ccfbf1,stroke:#0d9488,color:#134e4a,stroke-width:1.5px
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
```

**The key design idea:** the plugin holds the *method*, which is the same everywhere. Your repository holds the *rules*, which are yours.

### 5.2 Layers of protection

A mistake has to get past all of these.

```mermaid
flowchart LR
    w["A piece of work"] --> l1["1. Before<br/>plan approval and<br/>pre-flight review"]
    l1 --> l2["2. During<br/>governance guard"]
    l2 --> l3["3. Before commit<br/>verify gate and<br/>reviewers"]
    l3 --> l4["4. Pull request<br/>automatic CI checks"]
    l4 --> l5["5. After<br/>logs, archived plans,<br/>PR verdicts"]
    class w,l1,l2,l3,l4,l5 step
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
```

| Layer | Stops | Example |
|---|---|---|
| Before | Building the wrong thing | A plan with no requirement behind it |
| During | Damage and drift | Deleting the project; editing outside the plan |
| Before commit | Broken or unsafe code | A failing test; a password in the code |
| Pull request | Anything skipped locally | A change made without the plugin |
| After | Loss of history | "Who approved this, and when?" |

---

## 6. Components

### 6.1 Component map

```mermaid
flowchart TB
    subgraph plan["Step 1 · Planning"]
        direction LR
        setup["setup-engineering"] ~~~ clarify["clarify"] --> spec["to-spec"] --> tickets["to-tickets"] --> approve["approve-plan"]
    end
    subgraph build["Step 2 · Building"]
        direction LR
        debug["debug"] --> tdd["tdd"] ~~~ mutate["mutation-test"] ~~~ unatt["unattended"]
    end
    subgraph ship["Step 3 · Checking and shipping"]
        direction LR
        verify["verify"] ~~~ release["release"] --> steps["release-steps"] ~~~ guide["user-guide-update"]
    end
    subgraph rev["🔍 Reviewers"]
        direction LR
        gov["governance"] ~~~ conv["convention"] ~~~ sec["security"] ~~~ silent["silent-failure"] ~~~ wf["workflow"] ~~~ supply["supply-chain"]
    end
    plan --> build --> ship
    ship -- "release calls the reviewers" --> rev
    plan -- "pre-flight" --> rev
    class setup,clarify,spec,tickets,approve,debug,tdd,mutate,unatt,verify,release,steps,guide step
    class gov,conv,sec,silent,wf,supply agent
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef agent fill:#ede9fe,stroke:#7c3aed,color:#3b0764,stroke-width:1.5px
```

### 6.2 Skills

| Skill | Purpose | Writes | Asks you |
|---|---|---|---|
| `setup-engineering` | Configure a repository | `.claude/engineering.json`, rules file, CI files | Before writing |
| `clarify` | Turn a vague wish into clear needs | Nothing | One question at a time |
| `to-spec` | Write requirements and ACs | `docs/specs/…md` | Approval, together with the tickets |
| `to-tickets` | Split a spec into small pieces | Issues or tickets | Before filing |
| `approve-plan` | Record, update and close the plan | `.claude/plans/` | Plan approval and scope changes |
| `tdd` | Red, green, refactor | Code and tests | If the test command is unclear |
| `debug` | Find the root cause, then fix | Code and tests | Before fixing |
| `mutation-test` | Break code on purpose to test the tests | Nothing permanent | Before running commands |
| `verify` | The "is it done?" gate | AC evidence in the plan | Returns open decisions |
| `release` | Run the whole shipping flow | Commit and PR text | Findings, merge, version |
| `release-steps` | Mechanical git and Jira steps | Commits, merges, tags | Never asks; returns decisions |
| `user-guide-update` | Keep help pages current | Guide and changelog | Before applying |
| `unattended` | Carry on without you, only when you ask | The handoff note | Asks nothing; leaves approvals waiting for you |

`verify` and `release-steps` run **forked**: in a separate conversation that returns only a short summary, which keeps the main conversation small and cheaper. `release-steps` runs in its own `release-runner` agent, which has only the tools those steps need. `release` reads its Jira, version and docs-version instructions only when the repo's settings use them.

### 6.3 Reviewer agents

| Agent | Question it answers | Default model | When |
|---|---|---|---|
| `governance-reviewer` | Was this asked for and approved? Did anything dangerous happen? | Opus (Sonnet for small cases) | Plan pre-flight and every release |
| `convention-reviewer` | Does it follow the repo's `AGENTS.md`? | Sonnet | Release |
| `security-reviewer` | Can it be attacked or leak secrets? | Opus | Release |
| `silent-failure-reviewer` | Could an error be hidden? | Sonnet | When a changed file holds error handling, or it can't tell |
| `workflow-reviewer` | Are the GitHub workflows safe? | Sonnet | When workflows change |
| `supply-chain-reviewer` | Are new packages safe? | Sonnet | When dependencies change |

The governance reviewer answers **PASS**, **FLAG** (you decide) or **BLOCK** (must be fixed). Reviewers report only findings they are at least 80% sure of.

`release` runs `scripts/select-reviewers.mjs` to pick the reviewers from the diff. The other reviewers your list names always run on code. A docs-only change gets none.

### 6.4 Hooks

```mermaid
flowchart LR
    s["Session starts, resumes,<br/>clears or compacts"] --> h1["output-level.mjs<br/>sets how chatty Claude is"]
    a["Before a command<br/>or a file edit"] --> h2["governance-guard.mjs<br/>allow, ask or deny"]
    b["After a command,<br/>successful or not"] --> h3["bash-workflow-check.mjs<br/>checks changed workflows"]
    s --> h4["handoff.mjs<br/>asks for and restores<br/>the handoff note"]
    t["After a batch of tools,<br/>or your message"] --> h4
    s --> h5["ci-drift.mjs<br/>warns of old CI scripts"]
    class s,h1,a,h2,b,h3,t,h4,h5 step
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
```

`handoff.mjs` asks for the handoff note above `session.contextAdvisoryTokens` and, in an unattended run, puts it back after a compaction. `ci-drift.mjs` warns when your copied CI scripts differ from the plugin's. Both only advise.

### 6.5 Code modules (developers)

Paths are relative to `plugins/usiatech-engineering/`.

```mermaid
flowchart TB
    hooks["🛡️ hooks/scripts<br/>guard modules, tokenizer,<br/>after-Bash check, handoff,<br/>CI drift, state, log, output level"]
    gate["✅ skills/verify<br/>gate, steps, record, docs-only"]
    util["⚙️ scripts<br/>session check, Jira, versions,<br/>reviewer selection, release git"]
    ci["☁️ CI entry points<br/>governance-checks, ci-plan, run-verify,<br/>post-verdict, governance-gate"]
    runner["🧪 mutation-runner"]
    shared["📚 templates/github/scripts: the shared rules<br/>governance, workflow, supply-chain,<br/>fake-pass and step selection"]
    hooks --> shared
    hooks --> util
    gate --> shared
    gate --> runner
    util --> shared
    ci --> shared
    class hooks guard
    class gate good
    class util,runner data
    class ci ext
    class shared file
    classDef guard fill:#ffe4e6,stroke:#e11d48,color:#881337,stroke-width:1.5px
    classDef good fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:1.5px
    classDef data fill:#f1f5f9,stroke:#64748b,color:#0f172a,stroke-width:1.5px
    classDef ext fill:#ccfbf1,stroke:#0d9488,color:#134e4a,stroke-width:1.5px
    classDef file fill:#ecfccb,stroke:#65a30d,color:#1a2e05,stroke-width:1.5px
```

| Folder | Files |
|---|---|
| `hooks/scripts` | `governance-guard` (entry), `governance-policy` (public entry of the guard's decisions), `guard-config`, `guard-edit`, `guard-command`, `merge-status`, `shell-tokens`, `bash-workflow-check`, `governance-state`, `governance-log`, `output-level`, `handoff`, `ci-drift` |
| `skills/verify` | `gate` (entry), `gate-steps`, `gate-record`, `docs-only`, `changed-files` |
| `skills/mutation-test` | `mutation-runner` |
| `scripts` | `session-check`, `jira-tracker`, `next-version`, `doc-versions`, `select-reviewers`, `release-git`, `post-gate-status` |
| `templates/github/scripts` | `governance-rules`, `workflow-rules`, `supply-chain-rules` and `-lookups`, `fake-pass-rules` and `-check`, `verify-select`, the CI entry points (with `ci-plan`), `main-module` |

**Why the rules live under `templates/`:** the same rule files are used by the local guard and copied into your repository for CI, so both judge by the same rules.

---

## 7. The full journey of one piece of work

### 7.1 Overview

```mermaid
flowchart TD
    idea(["💡 An idea or a bug"]) --> size{"Small or large?"}
    size -- "Large" --> c["Clarify<br/>answer questions"]
    c --> s["Write spec"]
    s --> t["Split into tickets"]
    t --> p["Make the plan"]
    size -- "Small" --> p
    p --> pre["Governance pre-flight"]
    pre --> ok{"👤 You approve?"}
    ok -- "Change it" --> p
    ok -- "Yes" --> b["Build, tests first"]
    b --> drift{"Needs something<br/>outside the plan?"}
    drift -- "Yes" --> upd["👤 Approve the change"]
    upd --> b
    drift -- "No" --> v["Verify gate"]
    v --> r["Reviewers"]
    r --> good{"Passed?"}
    good -- "No" --> b
    good -- "Yes" --> pr["Commit and open PR"]
    pr --> ci["CI checks"]
    ci --> green{"Green?"}
    green -- "No" --> b
    green -- "Yes" --> m["👤 Approve merge"]
    m --> rel["👤 Ask for release:<br/>version and tag"]
    rel --> done(["✅ Released"])
    class idea term
    class size,drift,good,green decision
    class c,s,t,p,pre,b,v,r,pr,ci step
    class ok,upd,m,rel person
    class done good
    classDef term fill:#075985,stroke:#0c4a6e,color:#ffffff,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
    classDef good fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:1.5px
```

### 7.2 Who talks to whom

```mermaid
sequenceDiagram
    actor You
    participant Claude
    participant Guard
    participant Reviewers
    participant GitHub

    You->>Claude: I want feature X
    Claude->>You: Questions, then a plan
    Claude->>Reviewers: Pre-flight the plan
    Reviewers-->>Claude: PASS, FLAG or BLOCK
    You->>Claude: Approved
    loop Building
        Claude->>Guard: About to run or edit
        Guard-->>Claude: Allow, ask or deny
        Guard-->>You: Please confirm (only when asking)
    end
    You->>Claude: Commit
    par Checks
        Claude->>Claude: Verify gate
    and
        Claude->>Reviewers: Review the change
    end
    Reviewers-->>Claude: Findings
    Claude->>You: Open decisions
    You->>Claude: Decisions
    Claude->>GitHub: Push and open PR
    GitHub->>GitHub: CI checks
    You->>Claude: Merge
    Claude->>GitHub: Merge
```

---

## 8. Flowcharts, step by step

### 8.1 Setting up a repository

```mermaid
flowchart TD
    a["Read the settings template"] --> b["Inspect the repo: scripts,<br/>AGENTS.md, guide, branches"]
    b --> c{"Branches clear?"}
    c -- "No" --> ask["👤 Ask you"]
    ask --> d
    c -- "Yes" --> d["Draft engineering.json"]
    d --> e{"👤 Approve?"}
    e -- "No" --> d
    e -- "Yes" --> f["Write settings and governance.md,<br/>update .gitignore and permissions"]
    f --> g["Copy CI workflow and scripts<br/>into .github/"]
    g --> h["👤 Manual steps: API key, GitHub App,<br/>label, required check"]
    h --> i{"👤 Apply branch rules?"}
    i -- "Yes" --> j["Create the GitHub ruleset"]
    i -- "No" --> k
    j --> k["Report instruction-file gaps<br/>and duplicate tools"]
    class a,b,d,f,g,j,k step
    class c decision
    class ask,e,h,i person
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
```

### 8.2 Planning: small or large

```mermaid
flowchart TD
    start(["Request"]) --> sc["Session check:<br/>old plugin or very long chat?"]
    sc --> un{"Unfinished plan exists?"}
    un -- "Yes" --> close["👤 Close or replace it"]
    close --> route
    un -- "No" --> route{"All true?<br/>has a requirement reference,<br/>5 production files or fewer,<br/>no new skill, module,<br/>service or public interface"}
    route -- "Yes: small" --> draft
    route -- "No: large" --> cl["clarify"] --> sp["to-spec"] --> tk["to-tickets"] --> draft["Draft the plan"]
    draft --> chk["Pre-plan checklist:<br/>callers searched, spike done,<br/>docs and ADRs listed"]
    chk --> pf["Pre-flight: governance-reviewer<br/>plus any configured reviewers"]
    pf --> bl{"BLOCK?"}
    bl -- "Yes" --> fix["Fix the plan"] --> pf
    bl -- "No" --> show["Show plan and open decisions<br/>in one question"]
    show --> appr{"👤 Approve?"}
    appr -- "No" --> draft
    appr -- "Yes" --> write["Write .claude/plans/active.md"]
    class start term
    class sc,cl,sp,tk,draft,chk,pf,fix,show,write step
    class un,route,bl decision
    class close,appr person
    classDef term fill:#075985,stroke:#0c4a6e,color:#ffffff,stroke-width:1.5px
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
```

You can override the route by saying "treat as small" or "treat as large". A plan always needs a requirement reference.

**What a plan contains:** goal, requirement references, pre-plan checklist, acceptance criteria, tasks, files it may change, risky commands it needs, what is out of scope, approval and a change log.

### 8.3 Clarify, spec and tickets (large work)

```mermaid
flowchart TD
    r["Read the request, rules,<br/>ADRs and issues"] --> q["Ask ONE question"]
    q --> more{"Would another answer<br/>change the spec?"}
    more -- "Yes" --> q
    more -- "No" --> note["Understanding note"]
    note --> c{"👤 Correct?"}
    c -- "Fix it" --> note
    c -- "Yes" --> spec["Write spec: requirements,<br/>acceptance criteria, open questions"]
    spec --> split["Split into tickets, each about one PR,<br/>blockers first"]
    split --> ap{"👤 Approve spec<br/>and tickets together?"}
    ap -- "No" --> spec
    ap -- "Yes" --> tr{"Tracker?"}
    tr -- "GitHub" --> gi["Create issues"]
    tr -- "Jira" --> ji["Create tickets and Blocks links"]
    tr -- "None available" --> in["List them inside the spec"]
    class r,q,note,spec,split,gi,ji,in step
    class more,tr decision
    class c,ap person
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
```

Questions are covered in this order: purpose, success, constraints, scope edges.

### 8.4 Building: test-first

```mermaid
flowchart LR
    red["🔴 RED<br/>write one test,<br/>see it fail for the<br/>right reason"] --> green["🟢 GREEN<br/>smallest change<br/>that passes"]
    green --> ref["🔵 REFACTOR<br/>tidy up,<br/>tests stay green"]
    ref --> nx{"More behaviour?"}
    nx -- "Yes" --> red
    nx -- "No" --> v["verify"]
    class red,green,ref,v step
    class nx decision
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
```

### 8.5 Fixing a bug

```mermaid
flowchart TD
    rep["Reproduce"] --> can{"Reproduced?"}
    can -- "No" --> info["👤 Ask for the missing detail"] --> rep
    can -- "Yes" --> hyp["Write 2 to 4 hypotheses,<br/>test the cheapest first"]
    hyp --> found{"Cause found?"}
    found -- "No, 3 ruled out" --> replan["👤 Re-plan together"] --> hyp
    found -- "Yes" --> red["Shrink to the smallest<br/>failing case"]
    red --> prop["State root cause and<br/>propose a fix"]
    prop --> ok{"👤 Approve?"}
    ok -- "No" --> prop
    ok -- "Yes" --> tdd["Fix test-first"]
    tdd --> guard["Keep the guard test,<br/>remove debug code,<br/>list other occurrences"]
    class rep,hyp,red,prop,tdd,guard step
    class can,found decision
    class info,replan,ok person
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
```

### 8.6 Mutation testing: testing the tests

```mermaid
flowchart TD
    pick["Pick 3 to 10 lines<br/>the tests should protect"] --> list["Write a mutation list"]
    list --> conf{"👤 Confirm commands?"}
    conf -- "Yes" --> base{"Tests pass<br/>unchanged?"}
    base -- "No" --> stop["Stop: fix tests first"]
    base -- "Yes" --> mut["Break one line"]
    mut --> run["Run the tests"]
    run --> res{"Did a test fail?"}
    res -- "Yes" --> c["CAUGHT: good"]
    res -- "No" --> s["SURVIVED: a test is missing"]
    c --> rest["Restore the file exactly"]
    s --> rest
    rest --> nxt{"More mutations?"}
    nxt -- "Yes" --> mut
    nxt -- "No" --> rep["Report. Never blocks a release"]
    class pick,list,mut,run,rest,rep step
    class conf person
    class base,res,nxt decision
    class stop,s bad
    class c good
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef bad fill:#fee2e2,stroke:#dc2626,color:#7f1d1d,stroke-width:1.5px
    classDef good fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:1.5px
```

### 8.7 The verify gate

```mermaid
flowchart TD
    start(["verify"]) --> mode{"Mode?"}
    mode -- "--iterate<br/>while building" --> it["Run only the suites matching<br/>changed files. Never counts as done"]
    mode -- "Full gate" --> jr["Jira: devComplete,<br/>testingStarted"]
    jr --> docs{"Only plain<br/>documents changed?"}
    docs -- "Yes" --> skip["Gate: SKIPPED"] --> acs
    docs -- "No" --> fp["Fake-pass check:<br/>skipped, focused, empty or<br/>assertion-free tests"]
    fp --> fpok{"Clean?"}
    fpok -- "No" --> fail["Gate: FAIL<br/>propose a fix"]
    fpok -- "Yes" --> steps["Run steps: quick ones first,<br/>slow ones last. Marked<br/>parallel steps run together"]
    steps --> ok{"Step passed?"}
    ok -- "No" --> fail
    ok -- "Yes" --> more{"More steps?"}
    more -- "Yes" --> steps
    more -- "No" --> pass["Gate: PASS"]
    pass --> acs["Match each acceptance criterion<br/>to evidence"]
    acs --> rep["Report table and verdict"]
    class start term
    class mode,docs,fpok,ok,more decision
    class it,jr,skip,fp,steps,acs,rep step
    class fail bad
    class pass good
    classDef term fill:#075985,stroke:#0c4a6e,color:#ffffff,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef bad fill:#fee2e2,stroke:#dc2626,color:#7f1d1d,stroke-width:1.5px
    classDef good fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:1.5px
```

**Rescue options:** `--resume` restarts from the failed step if nothing changed. `--rerun-fix` (opt-in) reruns only what a fix affects.

**Parallel steps:** steps next to each other that are marked `"parallel": true` run together, up to the CPU count. Results still print in config order. If one fails, the others in its batch finish and nothing after them starts. Mark only steps that do not share a port, database or build output.

A criterion without evidence is reported as **not shown**. That is a warning, not a gate failure.

**Gate runner exit codes:** 0 passed, 1 failed, 2 could not run (also a failure), 130 interrupted.

### 8.8 Release: commit and pull request

```mermaid
flowchart TD
    start(["commit"]) --> br{"On a feature branch?"}
    br -- "No" --> stop["Stop"]
    br -- "Yes" --> pick["Choose only files of this change.<br/>Never .env or credentials"]
    pick --> par["Start together"]
    par --> gate["Full verify gate"]
    par --> gov["Stage 1:<br/>governance-reviewer"]
    gov --> g{"Verdict?"}
    g -- "BLOCK" --> fix["Fix"]
    g -- "FLAG" --> dec["👤 Decide"] --> s2
    g -- "PASS" --> s2["Stage 2 in parallel:<br/>reviewers picked<br/>from the diff"]
    gate --> final
    s2 --> find{"Blocking findings?"}
    find -- "Yes" --> fix
    fix --> again["Rerun the gate;<br/>re-review only a security fix, a file<br/>outside the plan or a risky file"] --> final
    find -- "No" --> final["Evidence matches the current files?"]
    final --> q["👤 All open decisions<br/>in one question"]
    q --> jt["Jira: testingComplete"]
    jt --> arch["Archive the plan"]
    arch --> msg["Write commit message and PR text"]
    msg --> push["release-steps: commit, push, open PR"]
    class start term
    class br,g,find decision
    class stop bad
    class pick,par,gate,gov,fix,s2,again,final,jt,arch,msg,push step
    class dec,q person
    classDef term fill:#075985,stroke:#0c4a6e,color:#ffffff,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef bad fill:#fee2e2,stroke:#dc2626,color:#7f1d1d,stroke-width:1.5px
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
```

On a small change (5 files or fewer, all in the plan), stages 1 and 2 run at the same time. A docs-only change skips the gate and the reviewers; your own reading of the documents replaces them. Which reviewers run is decided from the diff (section 6.3).

### 8.9 Merge, version bump and release

```mermaid
flowchart TD
    m{"👤 Approve merge?"} -- "Yes" --> mg["Merge PR into develop"]
    mg --> j1["Jira: merged, plus PR link"]
    j1 --> ask{"👤 Release now?"}
    ask -- "No" --> wait(["Stops here"])
    ask -- "Yes" --> sem{"Repo lists version files?"}
    sem -- "Yes" --> calc["Work out the next version<br/>from commit messages"]
    calc --> conf["👤 Confirm or override"]
    conf --> bump["Version bump PR, merged"]
    sem -- "No" --> promo
    bump --> promo["Script merges develop<br/>into main, after CI is green"]
    promo --> tag["Script creates the tag;<br/>each push runs on its own"]
    tag --> keys{"Jira keys in commits?"}
    keys -- "Yes" --> confk["👤 Confirm the list"] --> j2["Jira: released"] --> clean
    keys -- "No" --> clean["Script deletes the<br/>finished branch"]
    class m,ask,conf,confk person
    class mg,j1,calc,bump,promo,tag,j2,clean step
    class wait bad
    class sem,keys decision
    classDef person fill:#fde68a,stroke:#d97706,color:#451a03,stroke-width:1.5px
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef bad fill:#fee2e2,stroke:#dc2626,color:#7f1d1d,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
```

Branch names and tag format are settings. The defaults are `develop`, `main` and a date tag such as `12JAN2027-01`.

A script, `release-git.mjs`, does the merge, the tag and the branch clean-up. It never pushes: each push runs as its own command, so the guard checks it.

| Version change | When |
|---|---|
| Patch (1.2.**3**) | Fixes, docs, chores |
| Minor (1.**3**.0) | At least one new feature (`feat`) |
| Major (**2**.0.0) | A breaking change |

---

## 9. The governance guard

The guard runs **before** every shell command (Bash or PowerShell) and every file edit. It has three answers:

- ✅ **Allow** (or no opinion, so Claude Code's usual rules apply)
- ✋ **Ask** you
- ⛔ **Deny**

### 9.1 Commands

```mermaid
flowchart TD
    c(["A command"]) --> big{"Over 1 MB?"}
    big -- "Yes" --> deny["⛔ Deny"]
    big -- "No" --> norm["Ignore text that never runs,<br/>decode hidden forms"]
    norm --> d{"Matches a deny rule?"}
    d -- "Yes" --> deny
    d -- "No" --> unread{"Too long or cannot<br/>be decoded?"}
    unread -- "Yes" --> ask["✋ Ask"]
    unread -- "No" --> prot{"Commit, merge or push<br/>on a protected branch?"}
    prot -- "Yes" --> ask
    prot -- "No" --> risky{"Matches an ask rule?"}
    risky -- "Yes, not a trusted delete" --> ask
    risky -- "No, or trusted" --> pass["✅ Pass"]
    pass --> snap["Snapshot workflow files"]
    ask --> snap
    snap --> aft["After it runs: check any<br/>changed workflow"]
    class c term
    class big,d,unread,prot,risky decision
    class deny bad
    class norm,snap,aft step
    class pass good
    classDef term fill:#075985,stroke:#0c4a6e,color:#ffffff,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef bad fill:#fee2e2,stroke:#dc2626,color:#7f1d1d,stroke-width:1.5px
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef good fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:1.5px
    class ask ask
    classDef ask fill:#ffedd5,stroke:#ea580c,color:#7c2d12,stroke-width:1.5px
```

This shows the default answers. A repository can set several of them to deny or allow.

| Denied | Asked |
|---|---|
| Deleting the whole project, home or system | Force push, history rewrite, discarding work |
| Downloading a script and running it | Deleting branches or folders |
| Skipping git's safety hooks | Destructive database statements |
| Dropping a database | Adding or publishing packages |
| Shutting the machine down | Remote servers and infrastructure |
| Making everything writable by anyone | Reading secret files, `sudo` |

### 9.2 File edits

```mermaid
flowchart TD
    e(["An edit"]) --> out{"Outside the project?"}
    out -- "Yes" --> wt{"Trusted folder or<br/>linked worktree?"}
    wt -- "Trusted" --> content2{"Secret or env file?"}
    wt -- "Worktree" --> inside
    wt -- "Neither" --> ask["✋ Ask"]
    content2 -- "No" --> allow["✅ Allow<br/>trusted writes are logged"]
    content2 -- "Yes" --> deny["⛔ Deny or ask"]
    out -- "No" --> inside{"Env file, real key,<br/>protected or frozen file?"}
    inside -- "Yes" --> deny
    inside -- "No" --> risk{"Likely password, or risky<br/>workflow or package?"}
    risk -- "Yes" --> ask
    risk -- "No" --> sens{"Guard settings, git internals,<br/>rules, CI or package.json?"}
    sens -- "Yes" --> ask
    sens -- "No" --> plan{"Active plan?"}
    plan -- "No" --> none["No opinion<br/>(asks if requirePlan)"]
    plan -- "Yes" --> inplan{"File in the plan?"}
    inplan -- "Yes" --> allow
    inplan -- "No" --> adr{"Decision record?"}
    adr -- "Yes" --> allow
    adr -- "No" --> ask
    class e term
    class out,wt,content2,inside,risk,sens,plan,inplan,adr decision
    class none step
    class allow good
    class deny bad
    classDef term fill:#075985,stroke:#0c4a6e,color:#ffffff,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef good fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:1.5px
    classDef bad fill:#fee2e2,stroke:#dc2626,color:#7f1d1d,stroke-width:1.5px
    class ask ask
    classDef ask fill:#ffedd5,stroke:#ea580c,color:#7c2d12,stroke-width:1.5px
```

Edits to the plan file itself have their own rule, set by `governance.planEdits`. Archived plans and the governance log are exempt from the path questions.

### 9.3 Safety behaviour

| Situation | What happens |
|---|---|
| A settings file is broken in a way that could weaken the guard | Everything not denied becomes a question |
| The guard itself crashes | The action is **allowed** ("fails open") and the error is logged. The reviewer reports it |
| A package lookup times out | Allowed locally and logged. CI blocks instead |
| The guard is stopped at its 10 second timeout, or cannot start | The action goes through and **nothing is logged** |
| A deny, a question, a finding, an error, or a write let through by a setting or a trusted path | Recorded in `.claude/governance-log.jsonl` |
| A plain allow, including an edit the plan covers | Not logged |

**Limits, stated plainly:** the guard matches the text of commands, so a command assembled while running can get past it. Tools from other connectors that write files or push code are not guarded. It is a strong safety net, not a sandbox.

---

## 10. Checks on pull requests (CI)

These run on GitHub for repositories that installed the workflow during setup.

```mermaid
flowchart TD
    pr(["Pull request"]) --> a["governance-checks<br/>fixed rules, no AI"]
    pr --> p["ci-plan<br/>picks the suites"]
    p --> b["verify-gate<br/>the verify steps"]
    p --> s["conditional-suite<br/>one job per suite"]
    pr --> c["ai-governance-review<br/>Claude reads the diff"]
    a --> g{"governance-gate<br/>required check"}
    p --> g
    b --> g
    s --> g
    c --> g
    g -- "all good" --> ok["✅ Can merge"]
    g -- "problem" --> no["❌ Blocked"]
    class pr term
    class a,p,b,s,c step
    class g decision
    class ok good
    class no bad
    classDef term fill:#075985,stroke:#0c4a6e,color:#ffffff,stroke-width:1.5px
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
    classDef good fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:1.5px
    classDef bad fill:#fee2e2,stroke:#dc2626,color:#7f1d1d,stroke-width:1.5px
```

`governance-checks` looks for:

- a requirement reference in the PR description
- the correct branch flow
- `.env` files, and changes to frozen files
- the approval label on governance, CI or dependency changes
- unsafe workflow content and unsafe dependencies
- fake-passing tests

The same job then runs a secrets scan (gitleaks).

**Jobs and caching:** `ci-plan` picks the `verifyConditional` suites the changed files select, and each runs as its own `conditional-suite` job. CI caches the package store and the build folders in `ci.cachePaths` (default `.next/cache`). `.turbo` is left out on purpose, because Turbo can replay an earlier "pass". CI runs steps one at a time, even those marked `parallel`.

**The gate fails when:** a check, the verify gate, the CI plan or a suite job fails, the AI says BLOCK or errors, the AI says FLAG without the approval label, or there is no verdict for the latest commit. A skipped AI review is accepted only when it is turned off, or the PR is a draft or from a fork.

**Tamper resistance:** scripts and rules are read from the base branch, so a PR cannot rewrite its own checks. The workflow file itself is the exception, so protect `.github/**` with Code Owner review.

**Upgrading:** commit the new scripts and workflow to the base branch first, because CI reads them from there. At session start the plugin warns when a repo's `.github/scripts` differ from its own templates. It does not compare the workflow file.

---

## 11. Jira ticket tracking

Optional. GitHub issues are the default.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Backlog
    Backlog --> Started : planning picks it up
    Started --> DevComplete : full verify begins
    DevComplete --> TestingStarted : gate running
    TestingStarted --> TestingComplete : gate and reviews passed
    TestingComplete --> Merged : PR merged
    Merged --> Released : tag pushed
    Released --> [*]
```

- Your settings map each event to your own Jira status name. Unmapped events are skipped.
- Tickets **never move backwards**, and closed tickets are not reopened.
- **Documentation-only tickets** wait at *DevComplete* until you approve them.
- A Jira failure is reported and **never undoes** a commit, merge or tag.

---

## 12. The usage band

```mermaid
flowchart LR
    ev["Claude Code events:<br/>session start, usage measured,<br/>prompt sent, turn finished"] --> reg["register.tsx"]
    reg --> store["Session memory:<br/>snapshot, last turn cost, hidden"]
    store --> draw{"Where are you?"}
    draw -- "Desktop or VS Code" --> svg["Logo and ring gauges"]
    draw -- "Terminal" --> txt["Coloured text and pie symbols"]
    cmd["/usage-band show or hide"] --> store
    class ev,reg,store,svg,txt,cmd step
    class draw decision
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
    classDef decision fill:#fef9c3,stroke:#ca8a04,color:#422006,stroke-width:1.5px
```

| It shows | Meaning |
|---|---|
| Model | The AI model in use |
| 5h | Short-term usage limit used, and when it resets |
| wk | Weekly limit used, and when it resets |
| ctx | How full the conversation memory is |
| Cost | Session total and the last turn |

Ring colours: blue under 60%, amber from 60%, red from 85%. A dash means "no reading yet", not zero. More in the [plugin README](../plugins/usiatech-usage-band/README.md).

---

## 13. Files and settings in your repository

| File | Purpose | Committed? |
|---|---|---|
| `AGENTS.md` | Your project rules | Yes |
| `CLAUDE.md` | Imports `AGENTS.md`, plus Claude-only notes | Yes |
| `REVIEW.md` | How CI reviews should judge | Yes |
| `.claude/engineering.json` | Plugin settings | Yes |
| `.claude/governance.md` | Extra rules and standing decisions | Yes |
| `.claude/plans/active.md` | The current approved plan | No |
| `.claude/plans/active.state.md` | The handoff note: progress and next step | No |
| `.claude/plans/archive/` | Finished plans | Yes |
| `.claude/governance-log.jsonl` | What the guard did | No |
| `docs/specs/`, `docs/adr/` | Specs and decisions | Yes |
| `.github/` | CI workflow and scripts | Yes |

| Setting | Controls |
|---|---|
| `verify`, `verifyConditional`, `verifyIterate`, `verifyRerun` | What the gate runs |
| `git`, `docVersions` | Branches, tags, version numbers |
| `governance` | What the guard denies, asks or allows |
| `protectedPaths`, `immutableWhenCommitted` | Files that must not be edited |
| `reviewers`, `reviewerModels`, `planning` | Who reviews, and on which model |
| `decisions`, `output`, `session` | How questions and progress are shown; when the handoff note is written |
| `ci` | What CI caches between runs |
| `tickets`, `userGuide` | Tracker and help pages |

Start from the [template](../plugins/usiatech-engineering/templates/engineering.json). Every key is described in the [plugin README](../plugins/usiatech-engineering/README.md#per-repo-configuration-claudeengineeringjson).

---

## 14. Questions and troubleshooting

| Question | Answer |
|---|---|
| Do I need to be a developer? | No to ask, approve and read results. Yes to set up CI |
| Why is Claude asking permission? | The action is risky, sensitive or outside the plan. The message says which |
| Why was something blocked? | It is on the deny list. Claude should explain and ask how to proceed |
| The gate fails but I think the code is fine | Read the named failing step and its log. For a passing problem such as a stopped service, use `verify --resume` |
| Claude shows very little detail | That is `output.level: low`. Set `high` for normal output |
| A change to settings did nothing | Several settings are read from the base branch, so merge it first |
| CI behaves differently from my machine | Re-copy `templates/github/` after upgrading. A new session warns when the copied scripts differ |
| Two copies of the plugin seem active | Run `claude plugin list` and remove the older project-scope one |
| Can it run overnight? | Yes. Ask for an unattended run, in `auto` permission mode. Your next message ends the mode, and approvals still wait for you |
| How do I update? | `/plugin marketplace update usiatech` |

---

## 15. Developer guide

### Repository layout

```
.claude-plugin/marketplace.json   the catalogue of plugins
plugins/usiatech-engineering/
  skills/      procedures (SKILL.md) and the gate and mutation runners
  agents/      reviewer definitions
  hooks/       hooks.json, guard and other hook code
  scripts/     Jira, version, session, reviewer and release tools
  templates/   files copied into your repo, including the shared rules
  tests/       Node built-in test runner
  CHANGELOG.md, GUARD.md          version history and guard rules
plugins/usiatech-usage-band/      a single hooks module
docs/                             specs, ADRs, audits, roadmap
```

### Test and check

```
npm test
claude plugin validate .
claude plugin validate plugins/usiatech-engineering
claude plugin validate plugins/usiatech-usage-band
claude plugin test plugins/usiatech-usage-band
```

There are no dependencies to install. GitHub runs the tests on Ubuntu and Windows with Node 20 and 22. `npm test` also fails when the version strings of any marketplace plugin disagree.

### Rules that came from real bugs

From [`AGENTS.md`](../AGENTS.md):

- Read git paths with `-z` and `core.quotePath=false`.
- Read settings from the base-branch `engineering.json`, never hard-code them.
- Import shared helpers, do not copy them.
- Build git command patterns on `GIT_PREFIX`.
- Use `isMainModule` for entry scripts.
- Export only what another file imports.

### Design choices

| Choice | Reason |
|---|---|
| No third-party dependencies | A safety tool should not add supply-chain risk |
| Guard fails open locally | A bug must not freeze your session. It is logged |
| CI fails closed | The last line of defence must not guess |
| Rules read from the base branch | A change cannot weaken its own judge |

Decisions are recorded in [docs/adr/](adr/), specs in [docs/specs/](specs/), and next work in the [roadmap](roadmap.md).

---

## 16. Bottlenecks and suggested improvements

Rows of 16.3 marked **Shipped** are built. The others are **proposals**: not built or approved. Each would go through the normal plan and approval flow.

### 16.1 What has been measured

The [usage audit](audits/2026-10-24-usage-audit/baseline.md) compared two weeks across two projects. "Plugin share" is the part of total usage spent on the plugin's release, verify and review machinery.

| Finding | Figure |
|---|---|
| Plugin share, without fixing work | 25.3% before, 22.8% after; the target was under 15% |
| Release flow overhead | About 8% of all usage |
| Share of main-conversation cost from calls above 200k context (first week) | 80% to 86% |
| First-call size of the `release-steps` fork | 60k to 88k, against 25k to 29k for reviewers |

These figures come from older plugin versions (0.19 era). Versions since then made further speed and cost changes that have not been re-measured here.

### 16.2 Where work waits

```mermaid
flowchart LR
    a["Plan<br/>⏳ waits for you"] --> b["Build<br/>⏳ guard questions"]
    b --> c["Gate<br/>⏳ slow suites"]
    c --> d["Review<br/>⏳ several agents"]
    d --> e["CI<br/>⏳ repeats the gate"]
    e --> f["Release<br/>⏳ extra bump PR"]
    class a,b,c,d,e,f step
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
```

### 16.3 Suggestions, highest value first

Effort: **S** hours, **M** days, **L** weeks. Effort and benefit are judgements, not measurements.

| # | Bottleneck | Suggested improvement | Benefit | Effort | Trade-off |
|---|---|---|---|---|---|
| 1 | No current measurement of speed or cost | Re-run the usage audit on the current version, and add gate, review and CI times. Set one target for each | Stops guesswork on everything below | S | None significant |
| 2 | Long conversations dominate cost | **Shipped in 0.32.0:** above `session.contextAdvisoryTokens` the plugin asks for a handoff note and suggests a new session; a requested unattended run carries on instead | High | M | A note can go stale |
| 3 | Every release reviews with up to six agents | **Shipped in 0.32.0:** `select-reviewers.mjs` picks reviewers from the diff and skips silent-failure review only when no changed file holds error handling | High on small changes | M | A wrong choice misses a finding. Keep governance and security always on for code |
| 4 | Large `release-steps` starting context | **Shipped in 0.32.0:** the release steps run in a slim `release-runner` agent, and `release-git.mjs` does the merge, tag and clean-up | Medium to high | M | Scripts handle surprises less gracefully |
| 5 | Long skill files are loaded in full | **Shipped in 0.32.0:** Jira, version and docs-version steps are read only when the config uses them, and the review rules have their own file | Medium | M | More files to keep consistent |
| 6 | The gate runs steps one at a time | **Shipped in 0.32.0:** gate steps marked `"parallel": true` run together, up to the CPU count | Medium where suites are slow | M | Interleaved logs and shared-resource clashes |
| 7 | CI repeats the whole gate | **Shipped in 0.32.0:** CI caches the package store and `ci.cachePaths`, and runs each selected conditional suite as its own job | Medium | S to M | Caches can hide stale results |
| 8 | Two PRs per release (work, then version bump) | Offer an opt-in to bump the version inside the work PR for single-stream repos | Medium | M | Parallel PRs would clash on the version |
| 9 | Copied CI scripts drift after upgrades | **Shipped in 0.32.0:** a new session warns when the copied scripts differ from the plugin's; there is no version stamp or reusable workflow | Medium, fewer "works locally" surprises | M | A reusable workflow adds a remote dependency to pin |
| 10 | The guard's policy is one 1,500-line file matching command text | **Shipped in 0.32.0:** the guard is split into command, edit and config modules, and its two command readers share one tokenizer; the rule patterns are unchanged | Easier changes, fewer bypass fixes | L | High regression risk. The existing tests must guard it |
| 11 | A single approver can stall work | Name a backup approver and document which decisions can be standing decisions | Less waiting | S | Wider approval rights |
| 12 | The plugin README is very long, mostly version history | **Shipped in 0.32.0:** the version table is in `CHANGELOG.md` and the guard rules are in `GUARD.md` | Easier to learn | S | The release settings must point at the new changelog |
| 13 | Version numbers are edited in several places | **Shipped in 0.32.0:** the tests fail when the version strings of any marketplace plugin disagree | Fewer release mistakes | S | None |
| 14 | No tests that skills behave as written | Roadmap item B20: scripted skill evaluations | Catches silent drift | L | Running them costs usage |

### 16.4 Suggested order

```mermaid
flowchart LR
    p1["First<br/>1 measure"] --> p2["Then<br/>8 one PR per release"]
    p2 --> p3["Later<br/>14 skill evaluations"]
    class p1,p2,p3 step
    classDef step fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:1.5px
```

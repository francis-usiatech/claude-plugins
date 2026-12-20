---
name: unattended
description: Runs the current work without stopping to ask, keeping a handoff note so it survives compaction. Use only when the user asks for an unattended or nightly run ("run this unattended", "nightly run", "work through this overnight"); never because a task is long.
---

# Unattended run

The user asked for this run to carry on without them. The mode needs the typed command, or a message of theirs saying unattended, nightly or overnight; if the plugin says it is not on, tell the user to type `/usiatech-engineering:unattended`. Their next message ends it.

While it is on: above the context threshold the plugin suggests no new session, and after a compaction it puts the handoff note back into context.

The note is `.claude/plans/active.state.md`. Claude Code treats `.claude/` as sensitive, so writing it needs the `auto` permission mode. In `default` or `acceptEdits` the write is refused, or waits for the user.

1. **Write the note now,** with `## Progress`, `## Next step` and `## Plan forward`. Compaction can happen before the threshold is reached, so don't wait for it. If the write is refused, say so once, with the mode it needs, and carry on without the note.
2. **Update it after each task,** so it always names the real next step.
3. **Carry on without asking.** Where a choice has a safe default, take it and record it in the note under Progress. Never run `/compact`; Claude Code compacts on its own.
4. **Stop, don't work around, when only the user can decide:** an action that needs their approval (a merge, a release, a delete, a change outside the approved plan), a guard block or ask, or a failure you can't fix. Do any other work that doesn't depend on it, then end with what is waiting for them.

Unattended mode approves nothing. Every approval the other skills need is still needed.

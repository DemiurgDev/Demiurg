---
name: milestone
description: Implement one Demiurg roadmap milestone end to end (brief, build, independent verification, status update). Use when the owner asks for a milestone by id, for example "/milestone M3" or "mach M3".
argument-hint: "[milestone id, e.g. M3]"
---

Implement milestone $ARGUMENTS of the Demiurg roadmap.

1. **Brief.** Read `docs/milestones/$ARGUMENTS.md`, and only that milestone file, plus the
   block for $ARGUMENTS in `docs/OPEN.md` (those items are part of the work). In the
   table of `docs/ROADMAP.md` check that its dependencies are `done`. If its notes say
   "NEEDS OWNER APPROVAL" and the owner has not given that approval in this conversation,
   ask and stop.
2. **Scout cheaply.** `npm run -s map -- <path fragments>` for the modules the brief
   names. Open source files only for the ranges you will change.
3. **Build.** Small steps, `npm run -s check -- --fast` after each. Stay inside the
   brief; note anything else under "Notes" in the milestone file instead of doing it.
   If the owner has turned on workflows for this session (ultracode, or they asked for a
   workflow), run the saved workflow `milestone` with args `{"id":"$ARGUMENTS"}` instead
   of steps 3 and 4.
4. **Verify independently.** Spawn the `verifier` agent with the brief path and nothing
   about your own impression. Fix what it finds and re-run it on real defects.
5. **Close.** `npm run -s check -- --full` is green. Regenerate the code map
   (`npm run -s map`). Set the status to `done` in the milestone file and in the
   roadmap table, and write what the next milestone must know under "Notes". In
   `docs/OPEN.md` delete the lines you finished and add one line for everything left open.
6. **Report** to the owner in German: what works now, how it was proven, what is open.
   Commit only if the owner asked for it; never push.

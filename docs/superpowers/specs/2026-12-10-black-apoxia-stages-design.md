# Black Apoxia: conditions, fatigue lock and stage 4 death (#1666)

Refs #1666, stays open as the tracker. Follow-up to #1103 (`docs/superpowers/specs/2026-10-10-affliction-save-abilities-design.md`).

**Builds on:** #1103 (`scripts/afflictions.mjs`, `data/npc-afflictions.json`).

**Depends on:** #1663 (`docs/superpowers/specs/2026-12-10-flash-web-sickened-lock-design.md`) for the generalized condition lock (`isConditionLocked`). The conditions and stage 4 do not depend on it and can ship first.

## Scope

Black Apoxia (disease, level 6, Fortitude DC 24): stage 1 is a carrier with no ill effect (1 day); stage 2 is Drained 1 and Fatigued (1 day); stage 3 is Drained 2 and Fatigued (1 day); stage 4 is dead. At stages 2 and 3 the target "can't recover from the fatigued condition caused by black apoxia until the disease is cured". The entry is `manualStages`, so `enterStage` posts each stage's text and applies nothing: the conditions, the lock and the death are all by hand. The lock and the death are why the flag was set.

## Approaches

1. **Drop `manualStages` and model all three stages: conditions, the generalized lock, a `death` stage outcome (chosen).**
2. Keep `manualStages` and add only the lock and stage 4 as notes. The Drained and Fatigued conditions stay by hand, keeping the main reason for the exception. Rejected.

## Design

1. **Drop `manualStages`.** The entry in `data/npc-afflictions.json` loses the flag, so `enterStage` applies each stage's conditions normally and replaces the previous stage's recorded conditions: Drained 1 and Fatigued at stage 2, Drained 2 and Fatigued at stage 3. The "(apply by hand)" suffix goes for this entry. Other `manualStages` entries behave as before.
2. **Fatigue lock.** While the affliction marker lives at stage 2 or 3 it carries `lockedCondition: "fatigued"`, read by #1663's `isConditionLocked`. Curing the disease deletes the marker and ends the lock. The module's own stage changes run as the GM and are never blocked. Recorded limitation: Fatigued from another source is also locked while the disease lives, because one condition cannot be told apart from another of the same slug.
3. **Stage 4.** `enterStage` gains a `death` outcome for a stage that names one. An NPC target is defeated through the module's normal defeat path and the stage text is posted. A player character is marked dying and the GM is whispered that the disease has killed it, matching the existing precedent for outright kills; killing a player character stays the GM's call.
4. **Review pin and audit.** The entry's `reviewed.textHash` and `sourceText` stay, since the compendium text has not changed. The affliction audit fixture shows Black Apoxia as fully modeled.

## Testing

Stage 2 and stage 3 apply and replace Drained and Fatigued; a recovery attempt on Fatigued is blocked for a non-GM user while the marker lives, the module's own stage change is not blocked, and curing ends the lock; stage 4 defeats an NPC, marks a player character dying and whispers the GM, and an unknown outcome is ignored with a warning; other `manualStages` entries behave as before; the review pin and audit fixture pass.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

None.

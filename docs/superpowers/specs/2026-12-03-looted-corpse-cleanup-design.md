# Clean Up Emptied Loot Corpses

**Issue:** #902 — clean up loot tokens from defeated enemies once they've been looted. Related: #172 (defeated hostiles become lootable loot actors), #204 (world actor accumulation), #109 (GM-less relay), #611 (chest and treasure props).

**Builds on:** #982 / #1062 / #1065 (the `corpse` token-flag record and the corpse abilities that read it), `scripts/corpses.mjs` (`readCorpseRecord`, `corpsesNear`, `isConsumedBy`), `sweepLooseNpcActors` in `scripts/dungeon-scene.mjs`.

**Status:** Approved by the owner on 2026-12-03 (design reviewed in the foreground session). Owner picked approach B (keep a corpse while it is still usable).

## Summary

A defeated hostile becomes a lootable loot actor and token (#172) that stays in the scene as designed. Once the loot is taken, the empty token stays as clutter until the run ends. This change removes an emptied corpse automatically, unless a creature still on the scene could use that corpse, and keeps the run-end sweep as the safety net.

## Intent and why

Players finish looting and the scene should tidy itself. The owner rescoped the issue from "not a bug" to "clean up once looted". The cleanup must not break the corpse-based NPC abilities, which read the same tokens.

## Goals, non-goals, anti-goals

- **Goals:** remove the token and its empty loot actor once the loot actor holds no items and no coins; keep corpses a scene creature could still use; work in GM-less mode.
- **Non-goals:** changes to loot conversion (#172); the Collect Brain, Consume Flesh and Feed abilities themselves; chest and treasure props (#611); dead party members' corpses (#1065).
- **Anti-goals:** removing a token that still holds anything; yanking a corpse mid-interaction; leaving the corpse abilities unable to find a corpse they could use.

## Findings

- Every defeated hostile's token carries `flags.pf2e-dungeon-crawl.corpse`, written before the loot conversion repoints the token (`writeCorpseRecord`, `dungeon-combat.mjs`). The record survives the conversion because it lives on the token, not the actor.
- Corpse abilities read it with per-ability age windows: Collect Brain 60 seconds, Consume Flesh and Feed 3600 seconds, the corpse-targeting abilities 86400 seconds (`npc-self-parse.mjs`, `npc-brain-collect.mjs`, `npc-corpse-targeting-parse.mjs`).
- A fixed "usable for the longest window" rule would almost never expire (a day of game time), so it would not clear the clutter. Usability is therefore tied to who is actually on the scene.
- Today's cleanup is `sweepLooseNpcActors` at Abandon and goal-room completion only.

## Approaches

- **A. Always remove after a delay.** Simplest, but an emptied corpse can no longer be eaten or harvested.
- **B. Remove once emptied and no longer usable (chosen).** Keeps the corpse abilities working at the cost of one usability check.
- **C. Sweep only on room advance or run end.** Least change, but does not clear clutter during a long scene.

## Design

1. **Emptiness.** A loot actor is empty when it has no item of a lootable type (`LOOTABLE_ITEM_TYPES`) and every coin total is zero, using the same reads as the loot conversion.
2. **Trigger.** Hooks on a loot actor's item deletion or transfer and on its currency update schedule a re-check. After a short delay (5 seconds; my call, one constant), the check runs again and removes the corpse only if it is still empty, so a half-finished loot, or loot added back during the delay, cancels the removal. A scene sweep with the same check runs on room advance and at run end, ahead of the existing `sweepLooseNpcActors`, which stays as the safety net.
3. **Usability.** A corpse is kept while it is usable: its record is not consumed by every ability that could still use it, and a living, non-party creature on the same scene carries a corpse ability whose age window still covers the corpse's age. The check reuses `corpsesNear` and the record's age against each such creature's own window. With no such creature present, the corpse is removable.
4. **Removal.** Delete the token and then the loot actor. In GM-less mode the deletion runs through the GM client, as other run actions do (#109). Only the active GM acts, so it happens once.
5. **Never removed.** A token holding an item or coin; chest and treasure props (anything without the defeated-hostile corpse record, including #611's `room-feature-tokens`); dead party characters' corpses (#1065).
6. **Consumed corpses.** A corpse an ability has consumed, once empty, no longer counts as usable by that ability and becomes removable.

## Error handling and edge cases

- A failed deletion logs and leaves the token for the run-end sweep; it never throws into the item or currency hook.
- A token whose actor is already gone is skipped.
- The delay timer is keyed by token so several rapid updates schedule one removal, and a combat or scene change cancels pending ones.

## Testing

- An emptied corpse is removed after the delay; a partly emptied one is kept.
- Loot added back during the delay cancels the removal.
- A usable corpse is kept while a corpse-ability creature is on the scene and removed once it is gone; a consumed corpse is removable once empty.
- A party corpse and a chest or treasure prop are never removed.
- The GM-less path relays the deletion through the GM client, and only the active GM deletes.
- The room-advance and run-end sweeps use the same check; the existing run-end sweep tests still pass.

## Architecture impact

None expected. If the work adds a new `scripts/` file or import edge, run the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

Where the emptiness check and the usability check live (a small pure module over token snapshots, like `corpses.mjs`, is suggested); the exact hook names for item deletion and currency update; how the scene's living corpse-ability creatures are enumerated.

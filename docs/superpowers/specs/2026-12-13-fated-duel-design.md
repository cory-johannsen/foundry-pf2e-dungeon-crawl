# Fated Duel (#2175)

Refs #2175, stays open as the tracker. Left out of #1859 (`docs/superpowers/specs/2026-12-11-coordinated-charge-and-fated-duel-design.md`).

**Builds on:** the Cover Fire duck decision (#1878: `askCoverFireDuck`, `resolveReactions`, `requestPlayerReactionDecision` in `scripts/dungeon-combat.mjs`), Mythic Points (`scripts/mythic-points.mjs`: `canSpendMythic`, `gainMythic`, `spendMythic`), damage-source noting (`noteDamageSource`, the death seam), the `preUpdateActor` HP hook pattern (Ostovite chariot), and world-time records (#1817).

## Problem

Fated Duel (Prophesied Monarch dedication feat, level 18, mythic, 1 action, once per week): spend a Mythic Point and choose one opponent within 30 feet. If the opponent accepts, neither can move more than 30 feet from the other, neither can be harmed by anyone but the other, and neither can harm anyone but the other. If neither has defeated the other after 1 minute both become Doomed 1, rising by 1 each further minute until one or both die. If the opponent refuses, the duelist regains the Mythic Point and can immediately attempt an Intimidation check at mythic proficiency to Demoralize them. #1859 left it out because it needs the opponent's decision, a 30-foot movement cap, mutual immunity and a doom clock.

## Approaches

1. **All four pieces, the guards holding for player characters as well as the AI, through hooks (chosen).**
2. AI side only. A player's attack or move could break the duel. Rejected.
3. Everything except the doom clock. The duel would never end by exhaustion. Rejected.

## Design

1. **Who and when.** Characters with the feat, through the character feat path (an allowlist plus `FEAT_STATE_META`; the plan confirms which path applies). A reviewed entry pinned by name and description hash. The cost comes from the item's `system.actions.value` (1).
2. **Declaring.** The duelist spends a Mythic Point through `mythic-points.mjs` and chooses one opponent within 30 feet. The once-per-week limit is a world-time record on the actor.
3. **Accepting.** The opponent decides first, through the Cover Fire duck plumbing: an AI opponent by the hybrid decision, a player-character opponent by the Use/Decline card; a timeout or no answer counts as refusing.
4. **Refusing.** The duelist regains the Mythic Point and immediately attempts Demoralize on the opponent at mythic proficiency. The once-per-week limit is still spent.
5. **The duel record.** An accepted duel is a record on the combat naming both duelists, the start in world time and the Doomed level reached. It ends when one duelist dies, the doom clock kills one, or the combat ends.
6. **Movement cap.** A `preUpdateToken` guard cancels any move that would leave a duelist more than 30 feet from the other, including forced movement and teleports, with a chat note.
7. **Mutual immunity.** A guard on HP changes, using the noted damage source, blocks damage to a duelist from anyone except the other duelist. A duelist's attacks and spells against anyone else are filtered out of the AI's targets in the candidate vocabulary, and a player's attempt posts a chat note and is refused where the module can see it.
8. **Doom clock.** At 1 minute of world time with no winner both gain Doomed 1, and each further minute raises it by 1 until one or both die.
9. **Left out.** Duels between more than two creatures, a prompt for a player duelist to pick an opponent (the player chooses by targeting), and the other Prophesied Monarch feats; filed by the reporter if the owner wants them.

## Owner-review points

The guards also hold for player characters, so a GM-run effect that moves or hurts a duelist is blocked too; the GM can end the duel by deleting the record. The HP guard depends on every damage path noting its source, which the plan checks.

## Testing

Declaring spends a Mythic Point and the weekly use; an accepting opponent starts a duel record, a refusal (including a timeout) returns the point and triggers the Demoralize check. A move that would exceed 30 feet is cancelled, including a teleport; damage from a third party is blocked, damage from the opponent is not; the AI's vocabulary for a duelist holds only the opponent; Doomed 1 at one minute and +1 per minute after; death of either ends the record. Fixtures carry the live shape of the actor flags, combat flag, damage-source note and tokens as well as the compendium shape.

## Architecture impact

New hooks and a duel record; the plan checks whether `docs/architecture.md` needs a refresh.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.

# Post-save immunity that outlasts the combat (#1817)

Refs #1817, stays open as the tracker. Follow-up from #1210 (`docs/superpowers/specs/2026-12-08-immunity-effect-list-design.md`).

**Depends on:** #1210 (the display mirror, closed), `scripts/dungeon-combat.mjs` (`setNpcAbilityImmunityUntil`, `getNpcAbilityImmunityUntil`, the five gates), `scripts/immunity-effect.mjs`, and #1056's `abilityImmunity` actor flag.

## Scope

World-time post-save windows are stored only as the `npcAbilityImmunity` flag on the Combat document, so a 1-minute or 1-day immunity is forgotten when the combat is deleted. The world-time windows move to an actor-level record, so a long immunity survives into the next fight and can be checked without a combat. Round-and-turn windows stay as they are.

## Approaches

1. **An actor flag on the target is the record; the #1210 effect stays a display mirror (chosen).**
2. Make the effect the record. It shows in the UI for free, but a GM or player can delete an effect by hand and the immunity would silently end, and every gate would have to scan the target's effects. Rejected.

## Design

1. **The record.** A new actor flag `npcAbilityImmunity` on the target, keyed by source then ability slug, holding the world-time expiry: `{ "<source key>": { "<ability slug>": <expiry> } }`. The source key is the source's token document UUID when it has one, otherwise its actor UUID, so two copies of the same creature get separate immunities (as #1210 requires for the effect). The ability slug is the existing `actionItemSlug`, not the item id, because item ids on synthetic actors do not carry across combats.
2. **Writing.** `setNpcAbilityImmunityUntil` writes the actor flag and keeps writing the Combat flag, so a combat already running keeps working. It prunes the target's expired entries on each write. The #1210 effect mirror is unchanged and is not the record.
3. **Reading.** One helper replaces the five direct reads (`dungeon-combat.mjs` around lines 3500, 16957, 18220, 24182 and 25460). It takes the target and source, returns the later of the actor flag and the old Combat flag, and needs no combat for the actor-flag read. The five gates change in no other way.
4. **What stays.** Round-and-turn windows (`npcAbilityTurnImmunity`) stay on the Combat flag, since they end inside the encounter. #1056's `abilityImmunity` flag is unchanged.
5. **Cleanup.** Combat deletion does not touch the actor flag. Expired entries are pruned on the next write and ignored by the reader.

## Error handling and edge cases

- A target with no actor falls back to the Combat flag only.
- A failed actor-flag write is logged and never blocks the Combat flag.
- World time moving backwards extends an entry, as it does for #1056.

## Testing

An immunity recorded in one combat is honoured after that combat is deleted and with no combat at all, and a second copy of the creature is not covered; each of the five gates blocks a target inside the window and allows it after the expiry; an old Combat-flag immunity is still honoured and the later expiry wins; turn windows are unchanged; a failed flag write does not block the Combat flag; expired entries are pruned.

## Architecture impact

None expected.

## Deployment impact

A runtime change to a combat helper in `scripts/`; the plan confirms whether a world reload is needed.

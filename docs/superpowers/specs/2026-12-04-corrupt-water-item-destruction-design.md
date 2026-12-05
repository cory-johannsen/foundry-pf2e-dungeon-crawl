# NPC Save Abilities: Item Destruction Protected by a Save (Corrupt Water)

**Issue:** #1610 — Corrupt Water (Black Dragon, Adult and Ancient; also Scarhorn and Ilthuliak): the ability destroys liquid magic and alchemical items of lower level than the dragon, and the Will save only lets a creature protect liquids in its possession. Capability follow-up from #1352 (batch of #988); umbrella #1613.

**Builds on:** #935 golden audit (`tests/fixtures/npc-save-ability-audit.json`), `scripts/npc-ability-overrides.mjs` (`verifiedText`), the NPC save-ability descriptor and apply path in `scripts/dungeon-combat.mjs`, the module's frequency tracking and GM confirmation dialogs (`scripts/force-hostility-dialog.mjs` as a pattern).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; GM confirmation before any item is destroyed).

## Summary

Corrupt Water (once per day): "The dragon permanently befouls 10 cubic feet of liquid within 90 feet. The liquid becomes undrinkable and unable to support water-breathing life. This destroys liquid magic or alchemical items if they're of a lower level than the dragon (a creature can attempt a Will save [DC 28 or 35] to protect liquids in its possession). This doesn't affect liquids in a creature's body." The four audit rows are `reportOnly` (`unparsedInline`). The outcome is destroying items, which no existing outcome type models.

## Goals, non-goals, anti-goals

- **Goals:** automate the save and the item selection; destroy only what the GM confirms.
- **Non-goals:** modeling environmental liquid; destroying anything without confirmation.
- **Anti-goals:** an unrecoverable loss of a player's item caused by a misjudged "liquid" classification.

## Approaches

- **A. GM confirmation before deletion (chosen).** A dialog lists what failed saves put at risk; only ticked items are deleted.
- **B. Automatic destruction on a failed save, with a card.** Faster and literal, but a misclassified item is lost permanently. Rejected by the owner.

## Design

1. **Overrides.** The four Black Dragon rows, plus Scarhorn and Ilthuliak, resolve to an override entry with `verifiedText`, replacing `reportOnly`. The Will DC comes from each creature's own text (28, 31, 35 or 41).
2. **Frequency.** Once per day, through the existing frequency tracking.
3. **Targets.** Each enemy creature of the dragon within 90 feet that carries at least one at-risk item: a liquid magic or alchemical item whose level is lower than the dragon's. A creature with none is skipped and makes no save. Liquids inside a creature's body are untouched.
4. **Liquid items.** Consumables with the potion or oil category, or the elixir, potion or oil traits, kept as a small table beside the override.
5. **The save.** One Will save per creature at the dragon's DC. Success protects all of its liquids. Failure or critical failure queues every at-risk item that creature carries.
6. **GM confirmation.** After the saves, the GM sees a dialog listing each failed creature's at-risk items (name, quantity, level), each pre-checked. The GM can untick items, then confirms; only the ticked items are deleted. Cancelling deletes nothing.
7. **After confirmation.** The owning players are whispered what was destroyed, and a result card records it.
8. **Flavor.** The card notes that 10 cubic feet of liquid within 90 feet is permanently befouled, as a GM note.

## Specifier's calls (marked for owner review)

- Only the dragon's enemies are targeted; the GM can add others by hand.
- A whole stack is destroyed, not one unit.
- Items in containers a creature carries count as in its possession.
- The liquid table is the builder's to maintain; the GM's untick covers misclassification.

## Testing

- The four rows and the two named creatures resolve to the override, each with its own DC; the #935 audit fixture changes only for these rows (regenerated).
- Item selection: level below the dragon's only; liquids only; equal level excluded.
- A creature with no at-risk items makes no save.
- Success protects everything; failure queues every at-risk item.
- Confirming deletes only the ticked items; cancelling deletes nothing; the whisper names what was destroyed.

## Architecture impact

A new GM confirmation dialog file imported from the combat code: the plan runs `update-architecture-docs` in the same PR if it adds an import edge.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

The exact liquid-item table; dialog layout and wording; how the per-creature saves are rolled and reported.

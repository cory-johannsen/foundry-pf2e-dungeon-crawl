# Vool's Wooden Stake Pick: Break and Repair (#1249)

**Issue:** #1249 — Vool's Instinctual Tinker can also repair a broken wooden stake pick with a Crafting DC 20 check. Deferred from #1176.

**Builds on:** `docs/superpowers/specs/2026-10-10-check-then-heal-design.md` (#1176), `scripts/npc-check-heal.mjs` (the recognizer that skips the stake-pick tail), `strikeUsable` in `scripts/dungeon-combat.mjs` (#1051), and Vool's compendium entry (Shades of Blood, Book 2, "+1 Wooden Stake Pick" and its "Wooden Stake Pick" action).

**Status:** Approved by the owner on 2026-12-09 (design reviewed in the foreground session). Owner chose: model both the break and the repair.

## Summary

Vool's pick "breaks and becomes useless until he repairs it" on a critical failure, and Instinctual Tinker can repair it with a Crafting DC 20 check. The module models neither. This adds the break (a flag and effect that make the AI skip the Strike) and the repair (a second Tinker mode).

## Intent and why

The repair sentence is part of Vool's own ability and #1176 skips it. The repair has nothing to act on unless the break is modeled, because PF2e does not break the pick by itself: the weapon has 0/0 HP and the break is prose.

## Goals, non-goals, anti-goals

- **Goals:** a reviewed, text-pinned break on a critical failure; a Tinker repair mode offered only while broken; the pick unusable meanwhile.
- **Non-goals:** generic broken-item handling for other NPCs, repair by player characters, the vampire-staking save on a critical hit.
- **Anti-goals:** a repair that is offered with nothing broken; a broken pick the AI still swings.

## Findings

The pick is a weapon item with HP 0/0 and hardness 0, plus an action whose text states the break and the vampire-staking save. `strikeUsable` already skips Strikes whose item is broken or destroyed. The Instinctual Tinker recognizer matches the closed "Vool can also use this to repair a broken wooden stake pick with a Crafting DC 20 check" tail and skips it.

## Approaches

1. **Break and repair together (chosen).**
2. Repair only. It would almost never fire because the AI never breaks the pick. Rejected.
3. Not modeled. The data and check text are both present. Rejected.

## Design

1. **Reviewed entry.** Vool's "+1 Wooden Stake Pick", pinned to the item name and the action's text ("critically fails a Strike with the janky weapon, it breaks and becomes useless until he repairs it"). A changed text disables the entry. No other creature's weapon is touched.
2. **Break.** A critical-failure Strike with that pick sets a `pickBroken` flag on the item and creates an agent-tagged descriptive effect, "Wooden stake pick: broken", on Vool. Detection is one helper called from the Strike-resolution path (the NPC strike executor, and the chat-message outcome for manual rolls).
3. **Strikes.** `strikeUsable` also skips an item with `pickBroken`, so the AI stops using the pick and its Jaws Strike remains.
4. **Repair mode.** The recognizer parses the trailing sentence as a closed second mode. Candidate: "Tinker: repair wooden stake pick (Crafting DC 20)", offered only while `pickBroken` is set and Vool has the action. It is a flat Crafting DC 20 check with the standard degrees. Success or critical success clears the flag and effect. Failure or critical failure leaves it broken with no damage, because the text gives none. The #1176 construct and hazard repair is unchanged, and both modes share the action's normal cost.
5. **Lifecycle.** The break persists past the encounter ("until he repairs it"); the flag is not cleared at combat end. A GM can clear it by deleting the effect.

## Error handling and edge cases

- A missing pick item or a failed flag write is logged; the Strike result still stands.
- A repair when the pick is not broken is never offered.
- Drifted text disables both the break and the repair mode.

## Testing

The reviewed entry against the fixture text, including a drifted-text rejection; a critical failure sets the flag and effect and no other degree does; `strikeUsable` skips a broken pick; repair offered only while broken and success clearing it; a failure leaves it broken; the #1176 construct repair is unchanged.

## Architecture impact

None.

## Deployment impact

None.

## Left to the builder

The exact Strike-resolution seam for detecting the critical failure, and the effect's icon and wording.

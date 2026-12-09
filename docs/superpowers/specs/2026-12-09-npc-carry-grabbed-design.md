# Carrying a Grabbed Creature (#1385)

**Issue:** #1385 — Predatory Grab and carrying a grabbed creature. Deferred from #1038.

**Builds on:** `docs/superpowers/specs/2026-10-08-ai-npc-movement-abilities-design.md` and #1038's movement work, the grab record in `scripts/dungeon-strike-riders.mjs` (`recordGrab`, `grabRecordOf`, `releaseGrab`), `scripts/npc-move-trailing.mjs` (`applyGrabOnHit`, `releaseExpiredGrab`), and the NPC move executors in `scripts/dungeon-combat.mjs` that call `releaseGrab` before moving.

**Status:** Approved by the owner on 2026-12-09 (design reviewed in the foreground session). Owner chose: one general carry mechanism with a reviewed table, covering the fly-carry and stride-carry shapes and Predatory Grab; the damage and impale variants are separate tickets.

## Summary

Today any NPC move releases the mover's grab. About 28 compendium abilities instead carry a grabbed creature along. This adds one carry mechanism and a reviewed table of the abilities that use it.

## Intent and why

A roc that snatches a character and flies off, or an ant that hauls one away, should take the creature with it. Without a carry mechanism these abilities are not offered and the grab simply ends when the monster moves.

## Goals, non-goals, anti-goals

- **Goals:** a grab that survives the carrier's move when an ability allows it; the carried token moves with it; per-ability limits (Speed fraction, size, Encumbered, "can't Fly unless the creature can").
- **Non-goals:** damage while dragging, impale states, carry-then-drop, armies, player carriers (ticketed below).
- **Anti-goals:** a carried token left behind with the grab still live; carrying a creature the ability's text excludes.

## Findings

About 28 abilities carry or drag a grabbed creature, in three shapes: fly while holding (Roc Carry, Snatch, Clutches, Writhing Clutches, the dragonflies, giant eagle and others, each with its own Speed fraction and size limit); Stride with the creature (Haul Away on the ants, Encumbered at a size); and drag on a Stride (Grasping Tail on the giant opossum and khravgodon). Predatory Grab (jungle drake) is "as Grab, but the Grab doesn't end if they move away. Instead, they carry the Grabbed creature with them. A jungle drake can't Fly while grabbing a creature unless that creature can also Fly." The executors release the grab before every NPC move, and nothing moves the grabbed creature.

## Approaches

1. **General mechanism plus reviewed table (chosen).**
2. Predatory Grab only. Leaves the mechanism unproven for the other abilities. Rejected.
3. The whole family including damage and impale variants. Several specs of work in one. Rejected.

## Design

1. **Reviewed table.** `data/npc-carry-abilities.json`, entries keyed by item name and pinned to the compendium text (a changed text disables the entry). Each entry has `mode` (`fly` or `stride`), `speedFraction`, an optional size limit, an optional `encumberedAtSize`, `flyOnlyIfCarriedCanFly`, and which conditions count (Grabbed, or Grabbed or Restrained).
2. **Rule hook.** A pure `carryAllowance(actor, grabRecord, mode)` in a new `scripts/npc-carry.mjs` answers whether this grabber may keep the grab through this kind of move and with what limits.
3. **Movement.** The executors keep the grab instead of calling `releaseGrab` when `carryAllowance` permits. A Fly move is capped at the entry's speed fraction while carrying. At the end of the move the carried token is placed in an open square adjacent to the carrier, as Haul Away's text says; with none available the grab is released at the move's end. Intermediate squares are not animated, and the placement uses the teleport option from #141.
4. **Size gate and Encumbered.** A creature over the size limit is not carried and the grab releases as today. Where the entry says so (the ants), a native Encumbered effect is applied to the carrier while carrying and removed when the carry ends.
5. **Predatory Grab.** A passive entry with `flyOnlyIfCarriedCanFly`: the grab survives movement and the drake cannot Fly with a creature that cannot. Nothing new is offered as an action; the test pinning it as "not offered" stays true and gains a positive carry test.
6. **Model-facing vocabulary.** A move entry for a carrier with a live grab is labelled "carrying X". Haul Away appears as its own Stride-and-carry entry.
7. **Ending.** The grab ends by the existing rules (escape, expiry, condition removal, defeat). A defeated or released carrier drops the creature where it stands.

## Error handling and edge cases

- A drifted entry text, an unreadable size or a missing grab record means no carry; the grab releases as it does today.
- A failed token placement releases the grab and logs.
- Restrained counts only for entries that say so.

## Testing

`carryAllowance` per entry with size gates and drifted-text rejection; a move with and without carry keeps or releases the grab; the Fly cap, adjacent placement and the no-open-square fallback; Encumbered applied and removed; Predatory Grab's Fly restriction; the existing grab-release tests unchanged for non-carriers.

## Not included (ticketed)

- Drag-with-damage, Sorvuth-ka's Rough Rampage: #1862.
- The Impaling Charge carry variants: #1863.
- Punishing Momentum and the Arboreal Copse push-and-carry: #1864.
- The giant ant army's Haul Away: #1865.
- Player carriers: not ticketed; no AI-actor scope.

## Architecture impact

A new `scripts/npc-carry.mjs` and `data/npc-carry-abilities.json`, so `docs/architecture.md` is refreshed in the same plan.

## Deployment impact

None.

## Left to the builder

The entry list from the compendium sweep, the exact adjacent-square search order, and the Encumbered effect's source.

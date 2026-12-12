# Rough Rampage: damage and Clumsy on a carry (#1862)

Refs #1862, stays open as the tracker. Deferred from #1385 (carry mechanism): "#1385 models carrying only, not the damage."

**Builds on:** #1385's carry mechanism (`scripts/npc-carry.mjs`, `data/npc-carry-abilities.json`, the carry block on the grab record, `settleCarry` in `scripts/dungeon-strike-riders.mjs`).

## The ability (pf2e 8.7.2, Sorvuth-ka, the only creature with it; 1 action)

"Requirements Sorvuth-ka has at least one creature Grabbed or Restrained. Effect Sorvuth-ka Strides, dragging any creatures it's grabbed or restrained along with it. Each grabbed or restrained creature takes 11d6 bludgeoning damage (basic Fortitude save, DC 48). On a failure, the creature is also Clumsy 2 (or Clumsy 3 on a critical failure) until it Escapes."

## Finding

The carry table (45 entries) already moves a grabbed creature along with a Stride or Fly. The movement half of Rough Rampage is what it does: a Stride at full Speed with no size cap. Missing: the damage, the basic Fortitude save and the Clumsy condition that lasts until the creature Escapes, not for a fixed time. Rough Rampage was left out of the table, listed as an excluded candidate for its damage.

## Approaches

1. **A rider block on the carry table (chosen).** Rough Rampage becomes one reviewed table row, and #1863 and #1864, which also need damage on a carry, reuse the block.
2. A bespoke handler for Sorvuth-ka only. Less general, and it ignores that the next carry tickets need the same rider. Rejected.

## Design

1. **The table row.** One reviewed entry pinned by `descriptionHash`: `kind: "action"`, mode `stride`, full Speed (no `speedFraction`, no size cap), `conditions: ["grabbed", "restrained"]`, the "has a grabbed or restrained creature" requirement through the existing grab gate. It leaves the fixture's excluded list.
2. **The rider block.** An optional `dragRider` on a carry entry, validated by `validateCarryTable`: damage dice and type, a save (Fortitude, with its DC), and the failure and critical-failure conditions with their values. The row carries `{ dice: "11d6", type: "bludgeoning", save: "fortitude", dc: 48, onFailure: clumsy 2, onCriticalFailure: clumsy 3 }`.
3. **Resolution.** After the Stride resolves, every creature that was carried takes the damage once (not per square) through the module's existing basic-save damage path. The rider runs only when the creature actually moved with the carrier; one that Escaped or was released mid-move is not hit.
4. **Clumsy.** A failure applies Clumsy 2 and a critical failure Clumsy 3, with no duration. The condition is tied to the grab record and removed when the creature Escapes or the grab is cleared, using the hook that already settles carry blocks (`settleCarry`, called from `clearGrab` and `clearGrabsInvolving`).
5. **Several creatures.** The text drags every grabbed or restrained creature. The plan checks whether the module can store more than one grab per carrier (#1385 noted that `storeGrab` replaces a record for a different target). If it can store only one, the rider applies to that one, the limit is recorded, and a follow-up ticket covers multi-grab. This spec assumes neither.
6. **Reuse.** #1863 and #1864 need a damage rider on a carry too; their rows reuse the block. This spec does not model them.

## Testing

The table validates with a rider and rejects a malformed one; a changed text disables the entry; the entry is offered only with a grabbed or restrained creature; the Stride carries the creatures at full Speed; each carried creature takes one basic-save damage roll, with Clumsy 2 on a failure and Clumsy 3 on a critical failure and nothing on a success; a creature that Escaped mid-move takes nothing; Clumsy is removed on Escape and on `clearGrab`; the existing carry tests and the carry-slice fixture still pass. After merge the ticket goes to `verification`: a live Sorvuth-ka with a grabbed PC and a Rough Rampage Stride.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.

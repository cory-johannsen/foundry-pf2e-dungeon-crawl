# Automate an aura's own save and flag its condition (#2145)

Refs #2145, stays open as the tracker. Refs #1795, #1784, #1785, PR #2085 (held, auto-merge off). Owner decision (relayed by the dispatcher, 2026-12-11): automate the aura saves before shipping #1795.

**Builds on:** #979's Erosion Aura turn-start save (`applyErosionAuraTurnStart`, `rollNpcAbilitySave`, `applyBasicSaveDamage` in `scripts/dungeon-combat.mjs`), the aura-linked table and flag readers (`scripts/aura-linked-save.mjs`, `scripts/npc-aura-linked-abilities.mjs`: `sourceFamilyOf`, `sourceActorOf`, #1784), #1078's displaced aura source (`scripts/aura-source.mjs`, `auraCenterOf`).

## Problem

The module does not automate an aura's own save. Solar Flare (DC 33 basic Fortitude, 2d6 fire, Dazzled until the end of its next turn), Death-Stealing Gaze (Fortitude DC 38, Drained 1) and Paralyzing Gaze (Fortitude DC 31, Slowed 1 for 1 round, Paralyzed for 1 round on a critical failure) are applied by hand, so the condition is unflagged. That forces #1784's guess that an unflagged Drained 1 is the gaze's, leaves #1785's Focused Gaze blind to the aura's Slowed, and keeps #1795's Blinded branch from firing. All three auras' text says the effect happens "when a creature ends its turn in the aura".

## Approaches

1. **A reviewed table of the three named auras, plus rows added later for any aura of the same "ends its turn, attempt a save" shape (chosen).**
2. Every aura with a save: about the whole pack, most with no consumer. Rejected.
3. Only the three named auras, no table: leaves similar auras unautomated with no way to add them. Rejected.

## Design

1. **Rows.** A reviewed table matched by item name and description hash, as the aura-linked table does. A row holds the save and DC, damage (if any), the condition with its value or duration per degree, the timing (`endTurn`), the creature filter (such as "non-demon") and the critical-failure consequence. A row is added by review, never guessed from text at run time.
2. **Timing.** When a creature ends its turn inside a living bearer's aura radius, the save runs. The aura must be on: the bearer's toggle roll option (such as `solar-flare`) is honoured. The bearer is never affected, a defeated bearer has no aura, and a displaced aura follows its source point (#1078).
3. **Once per turn.** One save per bearer, per creature, per turn end, guarded by a combat flag keyed by round, turn and bearer.
4. **Result.** The save runs through the same path as other NPC ability saves, then the module applies the damage, the condition and its duration. Solar Flare: Dazzled until the end of its next turn. Death-Stealing Gaze: Drained 1. Paralyzing Gaze: Slowed 1 for 1 round, Paralyzed for 1 round on a critical failure. The result is announced; a missing save result falls back to a GM note.
5. **Flagging.** The applied condition carries `sourceFamily` and `sourceActorId` (#1784), so Focused Gaze and #1795's Blinded branch read it.
6. **Fallbacks removed.** The unflagged Drained 1 guess (#1784) and the #1785 Slowed limit are removed: an unflagged condition is no longer treated as the gaze's.
7. **Left out.** Auras that apply on entering, and every other aura with a save, filed by the reporter if wanted. A hand-applied condition stays unflagged.
8. **Verification.** After merge #1795 and PR #2085 can ship; this ticket goes to `verification`.

## Owner-review points

The "non-demon" filter reads the creature's traits, so a creature with the demon trait is skipped. Combat only: out of combat nothing runs.

## Testing

Each of the three auras: the save runs at the end of the turn of a creature inside the radius, not outside; each degree applies its damage and condition; the condition carries the source flags. The bearer, a defeated bearer and a toggled-off aura do not run it; a demon skips the non-demon auras. A second turn end in the same turn does not roll twice. Removing the guess: an unflagged Drained 1 is no longer raised, and Focused Gaze reads the flagged Slowed. Fixtures carry the live shape of tokens, condition items and flags as well as the compendium shape.

## Architecture impact

A new file for the table and its executor, importing from the combat file; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.

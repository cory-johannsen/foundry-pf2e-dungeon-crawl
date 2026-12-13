# Giant Ant Army: Grasping Mandibles and Overwhelm (#2229)

Refs #2229, stays open as the tracker. Left out of #1865 (`docs/superpowers/specs/2026-12-12-multi-target-grab-and-army-haul-away-design.md`). Texts are from pf2e 8.7.2 (`packs/battlecry-bestiary/giant-ant-army.json`).

**Builds on:** #1865's list-of-targets grab store (`readGrabs` returns `{ targets: [...] }`, `clearGrab`, `settleCarry` in `scripts/dungeon-strike-riders.mjs`) and its Haul Away, the module's affliction path (`scripts/afflictions.mjs`), and the turn-start hook pattern of #979 Erosion Aura.

## Problem

The Giant Ant Army (level 7, Gargantuan troop, 120 HP in 4 segments, thresholds 80 (3 segments) and 40 (2 segments)) has two abilities #1865 left out:

- **Grasping Mandibles (1 action):** "Requirements: the army's last action was a Mandible Frenzy that at least one creature failed their save against, or it has at least one creature Grabbed or Restrained. If used after Mandible Frenzy, the army can attempt an Athletics check to Grapple, comparing the result to the Fortitude DC of each creature who failed its saving throw, up to as many creatures as the army has remaining segments. The army can instead choose one creature it's grabbing or restraining to automatically extend that condition to the end of the army's next turn."
- **Overwhelm (2 actions):** "The army swarms over a Large or larger creature that it has Grabbed, pinning the creature in place and causing it to become Restrained until the start of the army's next turn or until it Escapes. A creature that begins its turn restrained by the army is repeatedly stung, automatically taking 2d6 piercing damage and suffering the effects of giant ant venom." (Giant Ant Venom: Fortitude DC 24, maximum duration 6 rounds, stages 2d8 / 3d6 / 2d10 poison and Enfeebled 1 / 2 / 3.)

The module does not model troop segments, and #1865's store now holds several targets per grabber.

## Approaches

1. **Read segments from the army's HP against the stat block's thresholds (chosen).** The text is the source of truth and stays correct as damage lands.
2. A GM-set segment flag. Goes stale as the army is damaged. Rejected.
3. Always the full 4 segments. Ignores "remaining". Rejected.

## Design

1. **The entries.** Reviewed entries pinned by name and description hash; a changed text disables them. Costs read from `system.actions.value`: Grasping Mandibles 1, Overwhelm 2.
2. **Segments.** 4 at full HP, 3 at or below 80, 2 at or below 40, parsed from the Troop Defenses text pinned by hash. If unreadable the abilities are not offered and the audit says why.
3. **Grapple mode.** Offered after a Mandible Frenzy that a creature failed the save against. One Athletics check to Grapple against the Fortitude DC of each failing creature, up to as many creatures as remaining segments. Each success adds a Grabbed entry to the army's record. The plan reads how Mandible Frenzy resolves today and records the failed creatures on the army's turn state when it does.
4. **Extend mode.** The army chooses one creature it is grabbing or restraining; that condition lasts to the end of the army's next turn by setting the entry's expiry, with no roll. The model picks which one.
5. **Requirement.** The Mandible Frenzy failures, or at least one creature Grabbed or Restrained in the record; not offered otherwise.
6. **Overwhelm.** A Large or larger creature the army has Grabbed becomes Restrained until the start of the army's next turn or until it Escapes. A creature that begins its turn Restrained by the army automatically takes 2d6 piercing and is exposed to Giant Ant Venom through the affliction path. The turn-start rider is keyed on the grab record.
7. **Cleanup.** Escape, defeat or release clear the entries through `clearGrab` and `settleCarry`. Haul Away is unchanged.
8. **Left out.** Troop segment loss visuals and the other troop rules (Troop Defenses, Troop Movement); filed by the reporter if the owner wants them.

## Owner-review points

The segment thresholds are read from stat block text, so another troop would need its own entry. The Mandible Frenzy failure record is new turn state.

## Testing

Segments read 4, 3 and 2 at the right HP values and the abilities are not offered when the text is unreadable. Grapple mode checks each failing creature's Fortitude DC, caps at remaining segments and adds an entry per success. Extend mode sets one expiry and rolls nothing. Requirements gate both modes. Overwhelm only affects Large or larger Grabbed creatures; the turn-start sting applies once per turn with the venom exposure; Escape, defeat and release clear it. A changed text disables the entries. Fixtures carry the live shape of the grab record (list form and the old flat form), HP and the affliction as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.

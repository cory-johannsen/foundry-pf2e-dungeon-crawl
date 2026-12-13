# Meteoric Spellstrike (#2225)

Refs #2225, stays open as the tracker. Left out of #1871 (`docs/superpowers/specs/2026-12-12-devastating-and-overwhelming-spellstrike-design.md`). Texts are from pf2e 8.7.2.

**Builds on:** #1389's Spellstrike (`scripts/spellstrike.mjs`, its reviewed feat table pinned by text hash) and the Arcane Cascade bonus reader `arcaneCascadeBonus` (#1871).

## Problem

Meteoric Spellstrike (Magus, level 10, 2 actions, arcane): "Requirements: you're wielding a ranged or thrown weapon, or have a ranged unarmed attack. A trail of energy flows from your target back to you. Make a Spellstrike with a ranged weapon or ranged unarmed attack against a target within the first range increment. The spell can't be a cantrip or focus spell. Each creature in a line between you and the target, excluding you and the target, takes damage equal to double the spell's rank. Determine the damage type as described in Arcane Cascade." Arcane Cascade deals force by default, or any one damage type the spell could deal if the Magus Cast a Spell and then entered the stance on the same turn. The module's Spellstrike entries all assume a melee Strike and nothing reads range increments.

## Approaches

1. **Ranged Spellstrike for this entry only, force by default with the stance's chosen type (chosen).**
2. Always the spell's type. Ignores the stance rule. Rejected.
3. Always force. Ignores the stance's choice. Rejected.

## Design

1. **The entry.** A reviewed entry in the Spellstrike feat table pinned by `descriptionHash`; a changed text disables it. The cost is read from `system.actions.value`.
2. **Requirements.** A ranged or thrown weapon, or a ranged unarmed attack; a charged Spellstrike; a legal target inside the weapon's first range increment.
3. **The cast.** A Spellstrike with the ranged Strike through the existing executor, so the charge, MAP and the slot are handled as today. The spell cannot be a cantrip or a focus spell. The melee-only checks are widened to accept a ranged Strike for this entry only.
4. **The line.** Each creature on the line between the Magus and the target, excluding both, takes damage equal to double the spell's rank, with no save and no attack roll. Allies are hit too, as the text says "each creature". The line is the cells on the straight path between the two tokens, using the module's line helper for line of effect.
5. **The damage type.** Force by default. If the Magus Cast a Spell and then entered Arcane Cascade the same turn, the type the stance carries, which the module records when the stance is entered after a cast (a new small record). If it cannot be read, force is used and a GM note says so.
6. **Display.** The card names the spell, the creatures on the line and the damage each took.
7. **Left out.** Thrown weapons that need retrieval and ranged versions of the other Spellstrike feats; filed by the reporter if the owner wants them.

## Owner-review points

Allies on the line take the damage, as the text reads. The chosen stance type needs the new record, so a stance entered before this change defaults to force.

## Testing

Offered only with a ranged weapon or ranged unarmed attack, a charged Spellstrike, a non-cantrip non-focus spell and a target inside the first range increment. Creatures on the line (not the Magus or the target) take double the spell's rank, allies included. Force by default; the stance's chosen type after a cast-then-stance turn; force with a GM note when unreadable. A changed text disables the entry. Fixtures carry the live shape of the stance effect, weapon range and roll options as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

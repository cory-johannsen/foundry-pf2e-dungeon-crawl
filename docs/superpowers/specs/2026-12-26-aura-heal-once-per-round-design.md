# An aura heal with a per-creature, per-round gate (#3815)

Refs #3815, #3729. Date 2026-12-26.

## Rules text

Tide Giant, Cloak of High Tide (`pathfinder-monster-core-2/tide-giant.json`, tag pf2e-8.7.2; aura, primal, water; 10 feet): "Any creature other than a tide giant that enters or starts its turn in the aura while it's active regains 5 HP (healing, vitality); this is a healing vitality effect, and a creature can benefit from it only once per round."

## What exists today

`scripts/npc-aura-enter.mjs` runs reviewed auras (name plus `descriptionHash`) on enter and on turn start, with `auraOn` (a roll-option toggle), `creatureAllowed` (`excludeTrait`), `inAura`, `auraCenterOf` and an inside record (`auraEnterInside`). It only rolls saves. `cloakActive` (#3729, `scripts/cloak-of-high-tide.mjs`) reads the cloak state. `applyHealing` is in `scripts/npc-regeneration.mjs`. Nothing applies an aura heal or limits an effect to once per round.

## Design

1. **A reviewed row** in a new `data/npc-aura-heals.json`: the Cloak of High Tide, matched by name and `descriptionHash` (whole-or-nothing), radius 10 ft, toggle `cloak-of-high-tide`, `heal: 5`, damage type `vitality`, and a creature exclusion for tide giants. Plan Task 1 reads which trait or slug the pack uses for "tide giant"; the `giant` trait is too wide.
2. **A new leaf `scripts/aura-heal.mjs`**, importing no combat core (#2388). It reuses `auraOn`, `creatureAllowed`, `inAura` and `auraCenterOf`, and runs on two events through one-line call-throughs: the existing `updateToken` aura-entry path (enter) and the existing turn-event path (turn start).
3. **The per-round gate** is a combat flag `auraHealStamps`, a map of `"<bearerId>:<creatureId>"` to a round number. A creature heals only when its stored round is lower than the current round. The stamp is written before the heal, so a part-way failure never heals twice. It is cleared on `deleteCombat`.
4. **The heal** goes through `applyHealing`, capped at max HP, with one chat line ("Tide Giant's Cloak of High Tide heals Goblin 5 HP"). The HP write is classified as a heal in `tests/damage-taken-direct-writes.test.mjs`, like corpselight.
5. **Player characters** are healed the same way; the rule names any creature and the active GM client does the write.

## My calls (flagged for the owner)

- "Only once per round" is per cloak: the text's "it" is the cloak, so the stamp key includes the bearer and two tide giants' cloaks can each heal the same creature once per round.
- A creature that leaves and re-enters the aura in the same round gets nothing more.

## Plan Task 1

Check how `applyHealing` treats vitality healing for a creature with void healing (undead). If it does not handle it, the row ships with a GM whisper for that case.

## Left out

Other healing auras; a second one adds a row to the table.

## Tests (live-shaped)

An unlinked tide giant with its real item: an active aura heals an entering creature 5; a turn start heals 5; a second event in the same round heals nothing; a new round heals again; a tide giant is skipped; an inactive cloak heals nothing; a creature at full HP is a no-op; a changed text keeps the row off.

## Architecture impact

New leaf `scripts/aura-heal.mjs` with two call-throughs. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`, `data/`).

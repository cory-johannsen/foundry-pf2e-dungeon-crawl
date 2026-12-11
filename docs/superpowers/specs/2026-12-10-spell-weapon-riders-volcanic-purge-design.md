# Weapon riders after casting, and Volcanic Purge (#1700)

Refs #1700, stays open as the tracker. Capability ticket from the #1587 screen (`docs/superpowers/specs/2026-12-07-conditional-rider-screen-design.md`, group C).

**Depends on:** #1688's event log (`docs/superpowers/specs/2026-12-10-creature-event-log-design.md`), #1699's `ownSpellCast` trigger (`docs/superpowers/specs/2026-12-10-trigger-abilities-reaction-framework-design.md`), #1672's per-combat store (`docs/superpowers/specs/2026-12-10-stitch-skin-use-memory-design.md`), the breath weapon executor in `scripts/dungeon-combat.mjs`.

## Scope

Built (ten rows): Breach the Pit, Breach the Outer Rifts and Breach the Abyss (4 rows), Brimstone Blessing (2), Demon-Touched Weapon (2), Divine Weapon (4 texts) and Volcanic Purge (4). Left out and listed: Shackling Cold and Necrotic Infusion.

## Approaches

1. **Weapon riders from the event log as module effects, plus a pending-modifier flag for Volcanic Purge (chosen).**
2. Weapon riders only, Volcanic Purge ticketed. The Magma Dragon rows are the largest group here and the breath executor is a single place to change. Rejected.

## Design

1. **Weapon riders.** A new `data/npc-spell-weapon-riders.json`, pinned by `descriptionHash` and `verifiedText`, one entry per text: damage dice, damage type or type table, added traits, other grants and duration.
   - Breach the Pit, Outer Rifts and Abyss: a free action offered when the last action was casting a non-cantrip spell; an extra 2d6 damage with the weapon until the end of the turn. The type is rolled once at use on a d20 with the entry's table (Pit: cold 1-4, fire 5-12, poison 13-16, void 17-20; Outer Rifts and Abyss: acid 1-7, cold 8-9, electricity 10-11, fire 12-18, void 19-20) using the module's seeded dice, reproducible per combat, round and creature.
   - Brimstone Blessing: the same trigger, fixed extra 2d6 fire, the unholy trait and the effects of a returning rune. The plan confirms the existing rune handling carries the returning effect; otherwise the entry is left out.
   - Demon-Touched Weapon: 1 action, once per turn, same requirement; melee Strikes deal an extra 1d6 bleed (1d6+2 for the captain) until the end of its next turn.
   - Divine Weapon: a free action, once per turn, triggered by finishing a divine-slot spell on its turn; Strikes gain the unholy trait and +1d4 spirit damage, or 2d4 against holy creatures, until the end of the turn. Eteleon's "if you are holy or unholy" uses the creature's own traits.
2. **How the rider lasts.** Each entry builds a module effect on the creature with a damage-dice rule element (and a trait rule element where needed), a predicate limiting it to the weapon's Strikes, and the stated expiry. The d20 result is stored in the effect and a chat line names the rolled type; the effect is removed when its duration ends.
3. **Volcanic Purge.** A pending-modifier flag in #1672's per-combat store, set by the ability. Veshumirix and the Magma Dragons have different breath names (Breath Weapon, Pyroclastic Breath), so each entry names its breath ability. The next action the creature uses consumes it: the breath executor reads the flag, and creatures that fail the save take 4d6 persistent fire damage (5d6 for the dragons) and a -10 ft status penalty to Speeds for as long as they have that persistent damage; any other next action clears the flag. It is offered only when the named breath is available (not on recharge) with a legal target. The plan confirms how persistent fire ends today so the penalty effect is removed with it.
4. **Left out and listed.** Shackling Cold (the text does not define which creatures are "affected" by a spell, and its two texts differ in duration) and Necrotic Infusion (an ally effect when Harm restores HP to one undead creature).
5. **Audit.** Modeled rows move to modeled; Shackling Cold and Necrotic Infusion stay listed against #1700.

## Testing

Each rider is offered only after a non-cantrip cast and not after a cantrip or a Strike; the d20 table boundaries map to the right types and the roll is reproducible; the effect expires at the right time; Divine Weapon triggers only on a divine-slot spell finished on its own turn and the holy bonus applies only against holy creatures; once per turn holds; Volcanic Purge is offered only with the breath available and a target, applies persistent fire and the Speed penalty only to creatures that fail, and the flag clears after any other action; the hash pins and audit fixture pass.

## Architecture impact

None expected: edits to existing files and one data table.

## Deployment impact

None.

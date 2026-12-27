# NPC battle forms: translating the battle-form spells for NPC casters (#4013)

Refs #4013, #3958, #3316, #1077, #1931. Date 2026-12-27. Follows `docs/superpowers/specs/2026-12-26-battle-form-spells-design.md`.

## What was found (pf2e 8.7.2 and the local pack data)

- The spell text has no NPC exception. Animal Form: "AC = 16 + your level. ... 5 temporary Hit Points. ... One or more unarmed melee attacks ... the only attacks you can Strike with. ... Your attack modifier is +9, and your damage bonus is +1 ... If your unarmed attack bonus is higher, you can use it instead. Athletics modifier of +9, unless your own modifier is higher." An NPC that casts it gets the same statistics as a character.
- The system skips NPCs by actor type only: `BattleFormRuleElement` returns unless the actor is a `character` (`pf2e.mjs:43990`).
- #3958 already computed the per-form facts: `data/battle-form-spells.json` holds, for 17 spells and 71 forms, each form's Speeds, `usable` flag and, per cast-rank tier, the size, AC formula (`"16 + @actor.level"`), temporary HP and each Strike's modifier, damage and traits, all computed from the pack by a script. No per-spell hand mapping is needed: one generic translator suffices.
- The module machinery exists: `assumeForm` records (#1077), `replacesStrikes: "all"`, `formSpeedRules` and form-built Strikes (#1931), `restricts`, `originalFootprint` (#1972) and `hugeFootprintFits` (#3316).
- Who casts them (local pack data): 23 creatures (34 spell entries) carry 7 of the spells: Elemental Form 12, Insect Form 8, Aerial Form 6, Animal Form 3, Sacred Form 2, Plant Form 2, Dinosaur Form 1. The ticket's Pest Form (15) and Dragon Form (7) were not found on NPCs by those names (Dragon Form is recorded never offered); the plan re-counts.

## Design (owner approved 2026-12-27)

1. One translator, `scripts/npc-battle-form.mjs`: `battleFormRecord(row, form, castRank, actor)` builds an `assumeForm` record from the #3958 row, using the highest tier whose `from` is at or below the NPC's cast rank. A form with `usable: false` or an unreadable tier is never offered, with the reason.
2. What the NPC gets, each from the spell text: the form's size and Speeds (forced where it drops its own, as `formSpeedRules` does); AC = the form's formula with the NPC's level; the form's temporary HP; the form's Strikes (the form's attack modifier, or the NPC's own best melee Strike modifier if higher; the same for Athletics); the senses and resistances the effect lists.
3. What it keeps and loses: its own HP, saves, other skills and non-attack abilities stay. Its own Strikes are hidden (`replacesStrikes: "all"`) and, unless the form says `canCast`, spellcasting and item activation are blocked (`restricts`).
4. Ending: on duration expiry or Dismiss (cost 1); the form record restores everything. A Huge form is offered only when the footprint fits, as in #3316.
5. Offer policy: #3958's (no ready spell candidate this turn, no form already active, the form's best Strike beats the NPC's own). The slot or use is spent through the NPC's own spellcasting entry.
6. Ratchet `tests/fixtures/npc-battle-form-review.json`: each of the 17 spells recorded as translated or never offered with a reason; it fails on a new pack spell or a changed hash.

My calls, flagged for the owner: "your unarmed attack bonus is higher" has no NPC equivalent, so it is read as the NPC's own best melee Strike modifier; the form ends if the NPC is knocked unconscious (the Fold Form precedent; the spell text read does not say); AC is applied as an override of the NPC's base AC if the live data allows, otherwise as a computed difference modifier (Plan Task 1).

## Left out

Pest Form and Dragon Form on NPCs (not found; Dragon Form is group B); the ten spells the AI never casts.

## Plan Task 1 (live)

Read an NPC's real shape for what the translator writes: its AC base (`system.attributes.ac`), whether temporary HP can be set through a rule element on an NPC, its Speeds and size (Set vs Array, derived vs source), its spellcasting entries and the melee items its Strikes come from.

## Tests (live-shaped)

A live NPC caster at three ranks and a live NPC with its own melee Strikes:

- an NPC casting Elemental Form gets the form's size, Speeds, AC, temporary HP and Strikes;
- its own Strikes are hidden in form, and it returns to its own statistics on Dismiss and on expiry;
- spellcasting is blocked in form;
- a form with `usable: false` is refused;
- the higher own modifier wins;
- the ratchet fails on an unlisted spell.

## Architecture impact

A new leaf `scripts/npc-battle-form.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).

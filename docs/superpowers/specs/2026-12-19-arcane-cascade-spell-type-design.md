# Offer Arcane Cascade's spell-type damage choice to an AI Magus (#3146)

Refs #3146, #3134, #2225, #2240. Builds on PR #3145 (#3134: `scripts/feat-effect-choices.mjs` `CHOICE_EFFECT_ALLOWLIST`, not merged when this was written), `scripts/arcane-cascade-type.mjs` (#2225), `scripts/spellstrike.mjs` (`spellFirstDamageType`) and `scripts/meteoric-spellstrike.mjs`.

## Problem

PR #3145 offers Arcane Cascade to an AI Magus with `allowedChoices: ["force"]`, so the AI always takes force. The rule (pf2e 8.7.2, the Arcane Cascade action and its effect): the stance's melee Strikes deal 1 extra force damage (2 with Weapon Specialization, 3 with Greater Weapon Specialization), and "If you Cast a Spell and then enter Arcane Cascade on the same turn, you can change the damage from the stance to any one damage type that spell could deal instead of force." The effect's own `ChoiceSet` lists force, the physical types, the energy types, mental, poison, spirit, vitality, void and weapon damage.

## What exists

- #2225's stamp records `lastSpellCast: { round, turn, type }` when a chat message casts a spell, with only the spell's first damage type. Enough for the Spellstrike trail, too little here: "any one damage type that spell could deal" can name several.
- `recordStanceType` copies the stamp's first type into `arcaneCascadeType` when the stance is created on the same round and turn. If the AI (or a player) chose a different type, the trail still uses the stamp's first type, not the type the stance carries.

## Design

1. **The stamp records all the spell's damage types.** `scripts/arcane-cascade-type.mjs` stamps `types: [...]` (every damage type the spell's damage parts name) next to the existing `type` (kept for the trail), using a small `spellDamageTypes(spell)` beside `spellFirstDamageType` in `scripts/spellstrike.mjs`. A spell with no damage type records no types.
2. **The allowed choices become dynamic.** The `arcane-cascade` entry in `CHOICE_EFFECT_ALLOWLIST` changes from `allowedChoices: ["force"]` to `choicesFrom: "lastSpellCast"`: the AI's options are force plus each type in a stamp from this very round and turn that is also a legal option of the effect's `ChoiceSet`. No fresh stamp, or no types, gives force only, as now.
3. **The vocabulary offers each type.** `buildFeatVocabulary` already turns a choice list into one entry per option (cap 8, as for Hunt Runelord): "Arcane Cascade (fire)", "Arcane Cascade (cold)", "Arcane Cascade (force)". The model picks; the pick is baked into the effect's `ChoiceSet` selection as for the other choice feats.
4. **The trail follows the chosen type.** `recordStanceType` reads the effect's own selection first (`flags.pf2e.rulesSelections.stanceArcaneCascade`, the system's record of it) and falls back to the stamp's first type. So `arcaneCascadeType` matches the type the stance carries whoever chose it. This also corrects the same mismatch for a player who picked a non-first type in the dialog (owner-approved).
5. New code goes in `scripts/arcane-cascade-type.mjs`, `scripts/spellstrike.mjs` and `scripts/feat-effect-choices.mjs`, never in `scripts/dungeon-combat.mjs` (#2388).

## Left out

"Weapon damage" as an AI option (not a type a spell deals); choosing a type by the AI's own foe weaknesses (the vocabulary lists the options and the model chooses); a Magus entering the stance with no Cast a Spell beforehand (force only, as now).

## Owner-review points

None open. Point 4 changes what a player's Spellstrike trail uses when they chose a non-first type; the owner approved it (2026-12-20).

## Testing

A Magus who cast a fire-and-cold spell this turn is offered force, fire and cold; one who cast it last turn, or no spell, is offered force only; a spell with no damage type offers force only; an offered type outside the `ChoiceSet`'s options is dropped; the chosen selection is baked into the effect and recorded in `arcaneCascadeType`; the stamp still holds the first type. Fixtures use the live shape of a Magus actor, the `lastSpellCast` flag, a spell's damage parts as the live item carries them and the effect's `rulesSelections`, next to the compendium shape. `arcane-cascade-type.mjs` notes the cast-card shape is unverified live; the plan checks it on a live Magus before relying on it.

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes: a world reload after the update. The plan waits for PR #3145 (#3134) to merge.

# Bespoke review of the 13 Magus and Gunslinger Strike-sequence feats (#3163)

Refs #3163, #3148, #2240, #1118. Date 2026-12-26.

## Scope

The 13 feats routed `strike-sequence` in `tests/fixtures/magus-gunslinger-review.json` (#3148): Bullet Split, Rebounding Assault, Drifter's Juke, Two-Weapon Fusillade, Finish the Job, Stab and Blast, Triggerbrand Salvo, Triggerbrand Blitz, Break Them Down, Wind Them Up, Touch and Go, Dance of Thunder, Drifter's Wake. Texts read in pf2e 8.7.2 (the feats pack for eight; the Gunslinger deeds in `actions/class/gunslinger` for Finish the Job, Break Them Down, Wind Them Up, Touch and Go and Drifter's Wake).

## What the machinery has

The `sequence` override shape (`scripts/feat-action-sequences.mjs`, #1118) is a closed set of steps (stride toward the target, skillCheck, strike, save, applyEffect). Its `strike` step has only `weaponRequirement`, `mapIncrement`, `extraDice` and `onHit`. It has no weapon choice, no "only if the previous Strike hit", no bonus to the next attack roll and no "MAP waits until the group is done".

## Design (owner approved 2026-12-26): model five, record eight as never offered

### Modelled (5), through new optional `strike` step fields

| Feat | Text (8.7.2) | Reading |
|---|---|---|
| Triggerbrand Salvo (1 action) | combination weapon: melee Strike; if it hits, an immediate ranged Strike on the same target at +2 circumstance; two attacks, MAP applied after both | `strike` (melee), then `strike` (ranged, `onlyIfPreviousHit`, `attackBonus: 2`), `mapDeferred` |
| Stab and Blast (1 action) | the same with a firearm with a bayonet or reinforced stock, a fire lance, or a combination weapon | the same two steps; weapon requirement widened to those weapons |
| Break Them Down (2 actions) | combination weapon: melee then ranged on the same enemy, no mode change; +1 circumstance to the ranged roll if the melee hit; MAP does not increase until both are made; if both hit, an additional 2d6 bleed and Dazzled until the bleed ends | two strikes, `attackBonus: 1` on the second if the first hit, `mapDeferred`, and a both-hit rider |
| Two-Weapon Fusillade (1 action) | two weapons in different hands, at least one a loaded firearm or crossbow: Strike twice, once with each | two strikes, `hand: "main"` then `"off"`; normal MAP |
| Finish the Job (1 action) | last action was a failed (not critically failed) Strike with a one-handed firearm or crossbow, other hand a melee weapon or empty: a one-handed melee or unarmed Strike at the same MAP as the failed Strike | requirement predicate `lastStrikeFailed` (with a firearm) plus one melee strike with `mapFromLast: true` |

New optional fields on `strike`: `hand`, `onlyIfPreviousHit`, `attackBonus` (circumstance), `mapDeferred` (a group flag: the runner holds the MAP at its starting value until the group ends) and `mapFromLast`. Each is validated at load (an invalid row is rejected and never offered), summarised in the vocabulary text and pinned by `feat-action-sequences` tests. The loaded-firearm requirement uses `firearmFacts` / `loadedRounds` in `scripts/firearm-state.mjs`; a ranged step with no loaded round aborts the sequence as any aborting step does today.

### Recorded never offered (8), with reasons

- **Bullet Split:** needs a pair of targets adjacent to each other within range, -2 on each, counting as one attack for MAP. The module has no pair-target selection for a sequence step.
- **Rebounding Assault:** hurls the melee weapon (gaining thrown 10), combines both Strikes' damage using the thrown weapon's damage type, and retrieves the weapon on a double hit. Needs weapon state the module does not track.
- **Drifter's Juke:** Step, Strike, Step, Strike. The sequence has no Step kind. Dropping the optional Steps would be legal but would change the feat, so it stays off.
- **Triggerbrand Blitz, Drifter's Wake:** a Stride with up to three Strikes at any points during the movement, each at a different target, no reactions triggered. The runner cannot interleave Strikes within a move.
- **Dance of Thunder:** three Step, Strike and Interact-to-reload actions in any order, repeated while Strikes succeed, then fatigued for a minute: a branching loop.
- **Wind Them Up:** a melee Strike, then a Thievery Steal at -5 with no free hand needed, a conditional off-guard against ranged attacks and reaction suppression: state the module lacks.
- **Touch and Go:** Step, Interact to switch modes and Interact to reload, with no Strike: a reload composition (in the terms of #3164).

## My readings (flagged for the owner)

1. Break Them Down's "additional 2d6 bleed damage" and "until this persistent bleed damage ends" are read as 2d6 persistent bleed with Dazzled for as long as it lasts.
2. Two-Weapon Fusillade says only "Strike twice", so the second Strike takes the normal MAP increase.
3. The AI chooses the Steps of no feat, so none is modelled.

## The review record

`tests/fixtures/magus-gunslinger-review.json` gains, for each of the 13, an outcome (`modelled` or `not offered`) and the reason above, and the ratchet test checks every one has an outcome and a reason.

## Tests (live-shaped)

A live actor (`system.traits.value` an Array), a real loaded and unloaded firearm item, a combination weapon and an off-hand melee weapon, through the real `runSequence` path:

- each modelled feat resolves its steps in order against a target;
- the second Strike is skipped when the first misses (Salvo, Stab and Blast);
- the +2 and +1 bonuses apply only to the right roll;
- MAP holds while the group is open and increases afterwards;
- an unloaded firearm aborts the sequence;
- Finish the Job is offered only after a failed Strike with a firearm, and a critical failure does not satisfy it.

## Left out

#3164 and #3165 (their own reviews); modelling the eight never-offered feats.

## Architecture impact

None beyond the new fields in `scripts/feat-action-sequences.mjs` and the override data.

## Deployment impact

World reload (module code and data).

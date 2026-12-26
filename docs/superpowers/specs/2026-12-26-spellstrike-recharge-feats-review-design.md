# Bespoke review of the 5 Magus Spellstrike-recharge feats (#3165)

Refs #3165, #3148, #2240, #1389. Date 2026-12-26.

## Scope

The five feats in #3165, routed `magus-recharge-or-special` in `tests/fixtures/magus-gunslinger-review.json` (#3148): Recharging Flurry, Spell Crash, Unsheathing the Sword-Light, Running Recharge, Whirlpool's Pull. Texts read in pf2e 8.7.2.

## What the machinery has

`MAGUS_FEATS` in `scripts/spellstrike.mjs` holds the reviewed Magus feat kinds (Rapid Recharge, kind `rapidRecharge`, recharges through `recordSpellstrikeCharge(combat, id, true)` in `scripts/agent-feature-state.mjs`). The executors and the Spellstrike variants (Meteoric, Shattering, Distracting, Overwhelming and the rest) are in `scripts/dungeon-combat.mjs`; the area builders and the movement executor exist.

## Design (owner approved 2026-12-26): model four, record one as never offered

### Modelled (4), as new `MAGUS_FEATS` kinds

| Feat | Text (8.7.2) | Reading |
|---|---|---|
| Running Recharge (1 action) | recharge your Spellstrike, and either Stride up to half your Speed or Step | kind `runningRecharge`: `recordSpellstrikeCharge(true)` plus the existing stride executor capped at half Speed; offered only when the Stride is possible |
| Recharging Flurry (2 actions) | wielding two melee weapons in different hands: one Strike with each, then recharge your Spellstrike whether or not they hit; MAP increases after each Strike as normal | kind `rechargingFlurry`: two Strikes through the existing Strike executor (main hand, then off hand), then the recharge |
| Spell Crash (2 actions) | requires a charged Spellstrike and a prepared spell slot: expend a prepared spell; the magic explodes in a 20-foot emanation, a 30-foot cone or a 60-foot line; each creature takes 1d10 force damage per spell rank (basic Reflex against your spell DC); a weapon with shove pushes a failure 10 feet; with trip a failure falls prone; Spellstrike is no longer charged; the damage type may change to another type the spell could deal | kind `spellCrash`: the area builders for the shape, the expended slot through the Spellstrike slot spend, the push through `pushTokenAway`, prone through the condition path |
| Unsheathing the Sword-Light (2 actions) | requires a charged Spellstrike and a one-handed sword-group weapon: a melee Spellstrike with a spell that is not a cantrip or focus spell, then every creature within a 10-foot emanation of the target (excluding you and the target) takes damage equal to double the spell's rank, of the Strike's damage type, treated as cold iron and silver | kind `swordLight`: the existing melee Spellstrike path, then a 10-foot emanation damage rider (no save, per the text) |

### Recorded never offered (1)

- **Whirlpool's Pull:** needs an unattended object within 15 feet that could serve as an improvised weapon. The module has no model for loose objects on the map.

## My readings (flagged for the owner)

1. Running Recharge strides only (half Speed); the Step option is skipped, so the feat is offered only when the Stride is possible.
2. Recharging Flurry aims both Strikes at the same target. The text's special MAP for a second Strike on a creature not yet attacked this turn (-4, or -3 agile, if it is the second attack; -8, or -6 agile, if third or further) is a benefit for a different target and is not modelled; it never makes the second Strike worse than RAW.
3. Spell Crash's damage type uses the spell's own first damage type unless the existing Spellstrike damage-type choice picks another; Plan Task 1 reads how Spellstrike already chooses it.
4. Spell Crash's slot comes from the module's existing Spellstrike slot logic (including Double Spellstrike's shared pool); the feat is offered only when a prepared slot exists and the Spellstrike is charged.

## Plan Task 1

Confirm the area builders support the 60-foot line and an emanation centred on the actor (if the line is not supported, model emanation and cone only and say so in the record); confirm the shove and trip weapon traits are readable live (`system.traits.value` an Array).

## The review record

`tests/fixtures/magus-gunslinger-review.json` gains, for each of the five, an outcome (`modelled` or `not offered`), the reason and, for the four modelled, its `MAGUS_FEATS` kind; the ratchet test checks them.

## Tests (live-shaped)

A live Magus actor with a charged and an uncharged Spellstrike, a prepared slot, a real one-handed sword and a shove-trait weapon, through the real executor:

- each modelled feat is refused without its requirements and spends nothing;
- Running Recharge recharges and strides at most half Speed;
- Recharging Flurry strikes with each weapon, then recharges even when both miss;
- Spell Crash deals 1d10 per rank by the basic save, pushes with a shove weapon, knocks prone with a trip weapon, spends the slot and uncharges;
- Sword-Light excludes the caster and the target from the emanation and doubles the rank.

## Left out

Modelling Whirlpool's Pull and the Step option.

## Architecture impact

None beyond the new table rows and branches.

## Deployment impact

World reload (module code and data).

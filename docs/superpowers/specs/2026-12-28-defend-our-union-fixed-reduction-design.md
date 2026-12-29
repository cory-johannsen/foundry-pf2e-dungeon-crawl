# Defend Our Union: a fixed total reduction (#4159)

Refs #4159, #4089. Stays open as the tracker.

## Problem

#4089 (PR #4128) merges Defend Our Union's reduction into `protection.resistance` in `interceptDamage` (`reaction-intercept.mjs`, `Math.max(protection.resistance ?? 0, union.reduction)`). `applyDamageWithAllyResistance` turns that into one temporary effect with `Resistance all-damage N`, which pf2e applies per damage instance. Reduction 16 on 20 fire + 5 cold removes 21, not 16.

Pack text (pf2e 8.7.2, `defend-our-union.json`, no rule elements): "reduce the damage to your companion by your level, or twice your level if the Strike was a critical success". A single amount, not a resistance.

## What pf2e 8.7.2 offers (read from `pf2e.mjs`)

- `damage-received` modifiers are ignored for damage (they apply only to healing), so no flat-modifier effect works.
- A numeric `damage`, or `final: true`, skips IWR; `applyIWR` is internal and not exposed, so a post-IWR total cannot be computed by the module.
- `DamageRoll.alter(1, -N)` edits only the first instance and cannot spread a total.
- Healing back afterwards breaks dying/unconscious handling and double-counts in `recordAppliedDamage` (#3317).

## Design

1. `protection` (`{ resistance, negate, after }`) gains `reduction` (a fixed total, default 0). `protection.resistance` is untouched.
2. New pure leaf `scripts/damage-reduction-allocation.mjs`: `allocateReduction(total, amounts)` takes the reduction and the per-type amounts (`damageAmountsOf`, #3336) and returns `{ [type]: share }`. Largest amount first (ties in the order given), each share capped at its amount, total share = `min(total, sum of amounts)`. 20 fire + 5 cold at 16 gives `{ fire: 16 }`; at 30 gives `{ fire: 20, cold: 5 }` (the hit goes to 0). Imports no combat module (#2388).
3. `allyResistanceEffectSource(resistance, label, typed)` gains an optional `typed` map and writes one `Resistance` rule per type next to the existing `all-damage` rule. `applyDamageWithAllyResistance` / `Inner` take the `reduction`, allocate it against the damage's amounts, and pass the map. With no `all-damage` value and an empty map it stays a plain `applyDamage`. If the effect cannot be created the damage is applied unreduced (unchanged behaviour).
4. `interceptDamage` sets `protection.reduction = union.reduction` instead of the `Math.max` into `resistance`. `applyDamageWithProtection` passes `protection.reduction` through. The `adjusted` check includes `reduction`.
5. Other users of the slot, each checked against its own text, are unchanged: Retributive Strike, Glimpse of Redemption (refuse result) and Liberating Step say "resistance to all damage against the triggering damage", which is per instance by RAW; NPC protectors read "resistance N" from their own item text (`readTextResistance`, #1887). Callers of `resolveAllyProtection` (`combat-strike-executors`, `combat-spell-executors`, `combat-three-ranged-strikes`, `paired-shots`, `combat-ability-reactions`) need no change, as they only forward the result.
6. The `defend-our-union.mjs` header drops the "per instance" named limit and states the remaining one below.

## Named limit (my call, flagged for the owner)

pf2e uses the highest applicable resistance of a type and does not add them. If the companion already has a larger resistance to the same type, the reduction adds nothing for that type; a champion's all-damage resistance and the typed shares likewise take the highest, not the sum. The pack text does not say whether the reduction comes before or after IWR; this treats it as resistance-equivalent. Exactness against the target's own overlapping resistance would need a post-IWR hook the system does not expose.

## Tests

Allocation: the ticket's 20 fire + 5 cold at 16; one instance; a reduction above the total; critical double; ties; zero and non-finite input. Effect source: typed rules written, `all-damage` kept. Seam: a hit with Defend Our Union only, a champion reaction only, and both (highest per type). Live-shape fixture: `roll.instances` is a getter returning DamageInstances with `.type` and `.total`, plus the compendium-shaped plain object. Existing #4089 and #962/#1030 tests stay green.

## Approaches considered

(a) Per-type temporary resistances allocating the total (chosen: reuses the proven effect path, exact without overlap). (b) Edit the `DamageRoll` instances (rejected: `alter` handles only the first instance). (c) Heal back after the damage (rejected: dying state, double counting). (d) Flat modifier on `damage-received` (rejected: ignored for damage).

## Architecture impact

One new leaf, `damage-reduction-allocation.mjs`, imported by `combat-leaves.mjs`; the plan runs `update-architecture-docs`.

## Deployment impact

World reload (module scripts only).

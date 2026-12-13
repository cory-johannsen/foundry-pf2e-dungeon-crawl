# Two-Element Infusion (#2169)

Refs #2169, stays open as the tracker. Left out of #1857 (`docs/superpowers/specs/2026-12-11-kineticist-impulse-state-audit-design.md`).

**Depends on:** the base "Elemental Blast as an AI action" ticket (filed by the reporter on this spec's request): the AI must be able to run an Elemental Blast candidate before an infusion can modify one.

**Builds on:** the kinetic state (`scripts/kinetic-state.mjs`: `kineticState`, the elements), the pending-state pattern of spellshapes (`pendingSpellshape` in `scripts/agent-candidates.mjs`), and the multi-instance damage syntax confirmed live (`"(NdM)[type1],(PdQ)[type2]"`, as used by `castTierScalingAreaSpellAndApplySaves`).

## Problem

Two-Element Infusion (kineticist level 6, free, infusion): "If the next action you use is an Elemental Blast, choose two of your kinetic elements instead of one. The blast gains the traits of both elements and uses the highest range and damage die among the two elements. Half the blast's damage is the damage type of one element, and the other half is the damage type of the other element. If the total damage is an odd number, you choose which element deals the higher damage. Determine the damage amounts before altering the amount due to halving, doubling, resistances, weaknesses, and other calculations. If either element can deal more than one type of damage, you can still choose which damage type to use. You gain any added effects of both elements, such as their critical blast junction effects." Nothing models it, and the AI cannot run an Elemental Blast yet.

## Approaches

1. **A free action that sets a pending state the next Elemental Blast consumes, the combined blast built from both elements, the model choosing pair, types and odd-total (chosen).**
2. Fold the base Elemental Blast into this spec. Mixes a new basic action with a modifier. Rejected.
3. Skip the infusion. It stays an audit reason. Rejected.

## Design

1. **Who and when.** Kineticist NPCs with the feat and at least two kinetic elements. A reviewed table entry pinned by name and description hash, so a changed text disables it.
2. **How it works.** A free action that sets a pending state for the turn, as spellshape feats do. The next action, if an Elemental Blast, consumes it. If the next action is anything else the pending state is dropped and nothing is gained ("if the next action you use is an Elemental Blast").
3. **Choosing the elements.** Two of the kineticist's kinetic elements, one option per pair; the model chooses the pair.
4. **The combined blast.** The blast gains the traits of both elements and uses the highest range and the highest damage die among them. Half the damage is one element's damage type and half the other's: the module rolls the blast's total once, splits it into two parts and builds one multi-instance damage roll with a type per part. If the total is odd the model chooses which element deals the higher part; amounts are fixed before halving, doubling, resistances and weaknesses. If an element can deal more than one damage type the model chooses the type. The blast gains both elements' added effects, including their critical blast junction effects.
5. **Audit fixture.** The `two-element-infusion` `impulse-state` reason is replaced by the real entry.
6. **Left out.** The base blast itself (its own ticket), a player-character version of the feat, and other infusions; filed by the reporter if the owner wants them.

## Owner-review points

The model alone decides to use the infusion and the odd-total choice. A combined blast against a target resistant to only one of the two types takes the resistance against that type's half of the damage.

## Testing

The pending state is set by the infusion and consumed by the next Elemental Blast; a different next action drops it. A pair of elements gives the union of traits, the highest range and die, and a damage roll with two typed parts; an even total splits equally and an odd total gives the higher part to the chosen element; a multi-type element uses the chosen type. Resistance and weakness apply per part. A kineticist with one element is not offered the infusion. A changed text disables the entry. Fixtures carry the live shape of the actor's elements, flags and blast data as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and one table entry.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.

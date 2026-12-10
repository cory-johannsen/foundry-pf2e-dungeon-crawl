# NPC fire abilities: Manipulate Flames (ravener) and Brilliance of Flame (#1591)

Refs #1591, stays open as the tracker. Follow-up to #1078 (deferred; none fit the fire and aura primitives whole).

**Builds on:** the reviewed-table pattern (`scripts/npc-area-move-abilities.mjs`), the movement family (#932, #972, #1037) and its trailing effects (`scripts/npc-move-trailing.mjs`, #1038), the requirement predicates (#1858).

## Scope

The ticket names Manipulate Flames, Brilliance of Flame and Claim Wealth. Manipulate Flames is two different abilities under one name:

- **Ravener, 1 action:** "Every foe within 60 feet taking persistent fire damage takes 5d6 fire damage." No save. Listed in neither audit.
- **Red Dragon (Ancient, both variants), 1 action:** a counteract check (rank 10, +32) to take control of a magical fire or fire spell within 100 feet; the dragon counts as Sustaining the Spell.
- **Brilliance of Flame (Totum Font, 2 actions, requires attunement to fire):** "flies 30 feet and explodes in a fiery Elemental Eruption", a separate font ability (20-ft emanation, 9d6, basic Reflex DC 36, damage type from the attunement).
- **Claim Wealth (Nalfeshnee):** steals all unattended items glowing with its Light of Avarice into an extradimensional space.

Built here: the ravener's Manipulate Flames and Brilliance of Flame. Ticketed separately: the red dragon's Manipulate Flames (a counteract plus control of a spell in play, pairing with #1956 and needing a model of active spells), Claim Wealth (item theft and an extradimensional space), and the Totum Font's other attunement-gated abilities (Briar's Hold, Overflowing Tide, Entomb, Serrated Flurry, Tempest Charge, and switching attunement).

## Approaches

1. **A reviewed table with a `foeAreaDamage` family and a `moveThenUse` entry (chosen).**
2. One spec for all four abilities. Holds two ticket-sized problems hostage to two that can ship now. Rejected.
3. Brilliance of Flame as a plain move, skipping the explosion. Drops the half of the text that does damage; breaks the completeness rule. Rejected.

## Design

1. **Table.** `data/npc-fire-abilities.json`, keyed by ability and pinned by `descriptionHash` (a changed description disables the entry). The audit fixture fails on a new unreviewed variant; the completeness rule applies.
2. **Ravener's Manipulate Flames.** A new `foeAreaDamage` family. The entry names the range (60 ft from the ravener), the target filter (foes taking persistent fire damage), the damage (5d6 fire) and no save. Damage goes through the existing damage path, so resistances and immunities apply. If no foe qualifies the ability is not offered. The plan confirms that persistent fire damage can be read from a target.
3. **Brilliance of Flame.** A `moveThenUse` entry in the movement family. Requirement: the actor's roll options include `elemental-attunement:fire` (the Totum Font's Elemental Attunement item is a suboptioned RollOption); if roll options cannot be read, the ability is not offered. Move: a 30-ft fly through the existing movement code. Then: the font uses its own Elemental Eruption at no action cost through the executor Elemental Eruption already uses, so the save, damage and fire type come from the item. If Elemental Eruption is not modeled yet, the plan confirms that first and the entry waits for it. Switching attunement is out of scope; the font keeps its current attunement.
4. **Audit.** The rows in `tests/fixtures/npc-prose-audit.json`, `tests/fixtures/npc-prose-long-tail-audit.json` and `tests/fixtures/npc-move-ability-slice.json` move from unmodeled to modeled; the dragon's Manipulate Flames and Claim Wealth stay listed with their missing mechanics.

## Testing

The ravener's filter (a foe with persistent fire is hit, one without is skipped, a foe outside 60 ft is skipped), damage and resistance, no offer when no foe qualifies, the attunement requirement for each element, the move then the free Elemental Eruption, the hash pin and the audit fixture.

## Architecture impact

A new `scripts/` file for the family; the plan refreshes `docs/architecture.md`.

## Deployment impact

None.

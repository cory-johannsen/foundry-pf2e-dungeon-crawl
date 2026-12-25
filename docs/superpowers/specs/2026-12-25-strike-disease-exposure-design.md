# Strike-delivered disease exposure for the filth fever carriers (#3665)

Refs #3665, #3562, #3377, #3606. Date 2026-12-25.

## Count reconciled

After #3670 took Vargouille's Kiss, 10 creatures remain: Sarcovalt plus nine filth fever carriers (Enormous Rat, Giant Rat PFS 3-98, Vulture Rat, Zombie Snake, Carrion Golem, Otyugh, Meat Guardian, Injured Weak Otyugh, Otari Ilvashti). The Perilous Flash Flood is a hazard, #3606 (already specced).

## How each creature delivers the disease (pf2e 8.7.2)

- **Eight creatures deliver it through a Strike's attack effect:** `attackEffects: ["filth-fever"]`, the stat block's "plus filth fever". These are the Enormous Rat's Jaws, the Giant Rat's Jaws, the Vulture Rat's Jaws, the Zombie Snake's Fangs, the Carrion Golem's Jaws and Claw, the Otyugh's Jaws, the Meat Guardian's Jaws and Claw, and the Injured Weak Otyugh's Jaws (11 Strikes). Each creature holds a passive `Filth Fever` item with its own DC (14, 19, 20, or 20 with the day-length stage 1).
- **Otari Ilvashti** has no Strike effect. His `Infested Shadow` action: "The creature whose shadow Otari infests is exposed to filth fever." It also teleports him to a creature's shadow, makes a Strike against another target and returns him; the module has no row for any of it.
- **Sarcovalt** has a passive `Befouled Body`: "Any water the sarcovalt touches becomes diseased with filth fever." Its Beak carries no disease effect, and the module has no model of water or of what a creature drinks or touches.

## What the module has

`applyExposure` and `resolveAfflictionForItem` pick the DC variant from the creature's own item; #3562's rows include `filth-fever-dc14`, `-dc19`, `-dc20`, `-dc20-day`, `-dc25`. A landed-Strike hook exists in `scripts/dungeon-strike-riders.mjs` (it reads `attackEffects.value` and finds the matching item on the attacker; Drain Blood #2369 and Attach #2738 run from the same place). Nothing connects a disease attack effect to `applyExposure`.

## Design (owner approved 2026-12-25)

1. **A Strike attack effect exposes the target to a reviewed affliction.** A new module, `scripts/strike-exposure-rider.mjs`, is called from the landed-Strike rider path. For each slug in the Strike's `attackEffects` it finds the attacker's item of that name and resolves it with `resolveAfflictionForItem`. If the item matches a reviewed row by hash it exposes the target through `applyExposure`, so the DC and stage track come from the creature's own text. Anything unreviewed stays a GM reminder, as today. There is no new data table: #3562's hash-pinned rows are the review, so the same path serves any future disease or poison row on a Strike.
2. **When it fires (specifier call).** On a hit that deals damage. A miss does not expose, nor does a hit whose damage is fully negated by resistance or immunity. Targets immune to the affliction (`isImmuneToAffliction`) are skipped with a note; an already-infected target is handled by `applyExposure`'s existing check. A critical hit exposes once, with no change to the DC.
3. **Eight creatures covered, 11 Strikes.** Other attack effects on the same Strikes (grab, knockdown, gnaw-bones) stay GM reminders.
4. **The plan's first task** runs `resolveAfflictionForItem` over each of the eight creatures' real `Filth Fever` items. The Zombie Snake's text differs ("can't end or be reduced", `[[/r 1d4 #Stage 1]]`); if a variant's hash is not in the table, the plan adds it to the matching row, with the reviewer's note, before wiring.
5. **Left as GM cards (explicit decisions):** Sarcovalt's diseased water (an environment effect with nothing to attach to), and Otari Ilvashti's Infested Shadow (a separate ability needing its own capability; the reporter is asked to ticket it).

## Tests (live-shaped)

Unlinked Otyugh, Enormous Rat, Zombie Snake and Injured Weak Otyugh from the real pack items:

- A hit that deals damage exposes the target once, with the right DC, including the day variant for the Injured Weak Otyugh.
- A miss, a hit absorbed by immunity, and an immune target expose nobody.
- An unreviewed item text exposes nobody and posts the GM reminder.
- Both Strikes of a Carrion Golem expose independently.

## Architecture impact

New `scripts/strike-exposure-rider.mjs` importing `scripts/afflictions.mjs`, called from the rider path. Run `update-architecture-docs` in the implementing PR. `dungeon-combat.mjs` gets only a one-line call-through if the rider path needs it (#2388).

## Deployment impact

World reload.

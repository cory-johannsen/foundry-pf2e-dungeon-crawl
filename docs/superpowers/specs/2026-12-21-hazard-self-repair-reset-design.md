# Hazard capability I: self-repair, deactivate and reset (#3452)

Refs #3452, #3251, #3061, #3385. Builds on capability B (#3390). Date 2026-12-21.

## What the pack says (pf2e 8.7.2, Aethusa's Prison, level 16, 106 HP, hardness 25)

The prison is in the Revenge of the Runelords bestiary pack, not `pf2e.hazards`, so the module never spawns it; a GM-placed complex hazard joins the combat (#3061).

- **Routine (2 actions):** "The prison uses its first action to Self-Repair. If the hazard has less than its maximum Hit Points, it then uses its Chromatic Eruption action."
- **Self-Repair:** regains 30 HP. "Then, if the prison is at maximum Hit Points, the hazard deactivates and immediately resets." Reset text: it "resets automatically when it repairs to its maximum Hit Points".
- **Chromatic Eruption:** Requirements: less than maximum HP. A 20-foot emanation, 10d6 damage tagged `area-damage` (Reflex DC 37 basic), "of a randomly determined type: 1d4, 1 acid, 2 cold, 3 electricity, 4 fire". The mapping is stated in the text.
- **Lockdown Protocol (reaction):** trigger, the prison takes any damage. It uses Chromatic Eruption as part of the reaction, gains immunity to the triggering damage type until the hazard resets, then rolls initiative.
- **Energy Immunity (reaction):** trigger, the prison takes acid, cold, electricity or fire damage; it takes the damage, then gains immunity to that type until the hazard resets.

What the module has: a routine step runs a modelled strike or save with capability B's degrees; `hazard-reactions.json` has an `attackNotDestroyed` trigger but no "the hazard took damage of type X" trigger; `healApplyArgs` can heal; a hazard actor accepts effect items, so an `Immunity` rule on an effect can hold a type immunity; #3385's `areaDamageOptionsFor` supplies the `area-damage` option.

## Design (owner approved 2026-12-21)

1. **Self-Repair step `{ action: "heal", amount: 30, thenResetAtMax: true }`.** It heals the hazard (capped at its maximum, hardness ignored). If the hazard is at maximum HP afterwards it resets and the routine's second step is skipped.
2. **Reset.** New `scripts/hazard-reset.mjs`: the hazard leaves the combat (`leaveHazard`), deletes its module immunity effects and keeps its maximum HP. It stays ready to trigger again from its reactions.
3. **Chromatic Eruption step** `{ action: "save", ... }` over a 20-foot emanation, 10d6, `typeRoll: "1d4"` mapping to acid, cold, electricity, fire. It reuses capability B's `degrees` for the basic save, passes the `area-damage` option (#3385), and is entered only when the hazard is below maximum HP, as the Requirements say. The module rolls the 1d4 and shows it on the card.
4. **Reactions.** A new `takesDamage` trigger kind in `data/hazard-reactions.json`, the damage type read from the `applyDamage` seam, resolving Lockdown Protocol (runs the eruption step, adds the immunity effect, rolls initiative) and Energy Immunity (adds the immunity effect for acid, cold, electricity or fire only). Both entries are hash-pinned.
5. **Matching.** The row is keyed by actor name and hash, so a GM-placed hazard from that pack matches.
6. **Audit and #3061.** The Aethusa's Prison audit row changes from "never offered" to modelled; the `npc-self-ability-audit.json` golden keeps its reason updated to point at the hazard routine.

## Tests (live-shaped)

A live hazard actor (`type: "hazard"`, `isComplex`, HP 106) at partial and full HP:

- Self-Repair adds 30 and caps at maximum.
- At maximum HP the hazard resets and skips the eruption.
- Below maximum the eruption rolls the 1d4 and shows its type.
- Fire damage adds a fire immunity effect and the next fire damage is immune.
- The reset clears the immunities.
- Lockdown Protocol runs the eruption.
- A changed text disables the row.

## Architecture impact

New `scripts/hazard-reset.mjs`, imported by `scripts/hazard-turn.mjs` and the reaction runtime. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.

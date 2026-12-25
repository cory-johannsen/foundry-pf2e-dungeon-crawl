# Basic-save bursts whose damage is not plain dice of one type (#3652)

Refs #3652, #3481, #3651, #3649. Date 2026-12-25.

## The three texts (pf2e 8.7.2)

| Text | Carrier | What is unusual |
|---|---|---|
| Bombing Barrage | Dwarf Battalion | The burst deals `3d6[@item.flags.system.rulesSelections.bombingBarrage]`: "either acid, fire, or electricity damage, depending on which type of bombs the battalion used". Reflex DC 21, 10-ft burst within 60 ft. |
| Kestros Volley | Speiroikos | 1d8 piercing (Reflex DC 17 basic) "plus 1[bleed] damage": a flat 1 bleed, not dice. |
| Rain of Fire | Oprak Firestorm Battalion | `3d8[fire]` plus `1d4[persistent,fire]` in one basic Reflex DC 22 save, plus "Creatures adjacent to the burst take 1d4 splash fire damage." |

## Rules (Archives of Nethys, read through the research agent; a source, not an approval)

- Persistent damage "can be doubled or halved based on the results of an attack roll or saving throw" (Persistent Damage; Damage Rolls). Under a basic save the persistent part is halved on a success, full on a failure and doubled on a critical failure; a critical success is "no damage from the effect".
- Halving rounds down, but "1 damage halved remains at a minimum of 1" (Doubling and Halving).
- The Splash trait text speaks of creatures within 5 feet of the target and gives no save; Rain of Fire's own wording, "adjacent to the burst", governs.

## Code facts

- The system ignores a persistent instance inside a damage roll; it adds persistent damage only through a persistent-only roll (pf2e.mjs ~17793), so the module applies it as a persistent-damage condition (`addPersistentDamage`, `scripts/hazard-routine-save.mjs`).
- The validator's `DAMAGE_RE` requires dice, so a flat `1` fails.

## Design (owner approved 2026-12-25)

1. **A damage type chosen at use (Bombing Barrage).** A damage line may carry `typeChoices: ["acid", "fire", "electricity"]` and `choiceFlag: "bombingBarrage"`. If the item's own selection is set (the pf2e rules selection flag), that type is used; if unset, the offer emits one candidate per type and the AI chooses (specifier call: the text does not say who decides). The plan checks the live shape of the selection flag first.
2. **A flat damage line.** The validator accepts a whole number as well as dice. Kestros Volley's `1 bleed` is a second line under the same basic save (the text reads as one effect) and relies on #3651's single damage application. Expected: 1 on a success (the "minimum of 1" rule), 2 on a critical failure, 0 on a critical success. The plan checks what pf2e's `alter(0.5)` gives; if the system rounds a halved 1 to 0, the plan reports it and it goes to the owner, with no house rule.
3. **A persistent part of a basic save (Rain of Fire).** A line flagged `persistent: true` is not part of the immediate roll. Per creature, per degree, the module adds a persistent-damage condition: none on a critical success, halved on a success (as the system's own `alter` does), full on a failure, doubled on a critical failure. The plan reads exactly how the system scales a persistent instance and reproduces it.
4. **A splash ring.** Row field `splash: [{ formula, type, feet: 5 }]`: rolled once and applied to each creature within 5 ft of the burst's area but not in it, allies included. No save, no scaling; the splash category if the system supports it. This reads "adjacent to the burst" as the ring just outside the area (specifier call).
5. **Rows now (3 texts):** Bombing Barrage, Kestros Volley, Rain of Fire. Kestros Volley's row lands after #3651's change (planner sequencing).
6. **Audit:** the three texts get their own covered reasons; "a damage line that is not plain dice and one plain type, or is persistent" is retired.

## Tests (live-shaped)

An unlinked Dwarf Battalion, Speiroikos and Oprak Firestorm Battalion from the pack items:

- The Bombing Barrage type follows the item's selection; an unset selection offers three candidates.
- Kestros Volley gives 1 on a success, 2 on a critical failure and 0 on a critical success.
- Rain of Fire's persistent condition is full on a failure, halved on a success, doubled on a critical failure and absent on a critical success.
- The splash hits only creatures just outside the burst, once each.
- A changed pack text disables the row.

## Architecture impact

`scripts/npc-basic-burst.mjs`, its executor and the audit tool, importing the persistent helper from `scripts/hazard-routine-save.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.

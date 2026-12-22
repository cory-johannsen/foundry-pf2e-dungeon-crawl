# Threatening Dance: a module-built Off-Guard outcome in the check family (#3627)

Refs #3627, #3599, #3610, #1761, #3267. Date 2026-12-22.

## What the pack and code say (pf2e 8.7.2)

- **Threatening Dance** (Amihan and Maalya, level 15, identical text, 1 action): "The battle dancer either Steps and then Performs, or Performs and then Steps. Compare the Performance result to the Will DC of one creature in the battle dancer's reach. Critical Success: The creature is Off-Guard to all attacks until the start of the battle dancer's next turn. Success: The creature is off-guard to the next attack by a creature other than the battle dancer before the start of the battle dancer's next turn."
- Both are Medium with a Scimitar (no reach trait), so their reach is 5 ft.
- **The module already has the family:** `data/npc-check-abilities.json` / `scripts/npc-check-abilities.mjs` (`checkVsDc`, #1761), with Goblin Song as a close model: a Performance check against the Will DC, `targets: { mode: "one", rangeFeet }`, per-degree outcomes, and a `step` outcome kind (#3267, one 5-ft Step, "run after the degree's other outcomes").
- **Three gaps in that family:** its `condition` outcome allows only frightened, paralyzed and stupefied with a fixed number of seconds (Threatening Dance needs Off-Guard until the start of the dancer's next turn); its `grantEffect` outcome needs a pack effect UUID (this ability has none); and it cannot end an effect on the next attack by anyone but the source (#3599 supplies the end-on-next-attack lifecycle and a `notSource` filter, and its table row for this ability is inert until an effect is applied).

## Design (owner approved 2026-12-22)

1. **One new outcome kind, `moduleEffect`,** in the check family's `OUTCOME_KINDS`: `{ kind: "moduleEffect", id: "off-guard-until-source-turn", endsOnIncomingAttack?: { attacker: "any" | "notSource" } }`. It builds a module-owned Off-Guard effect on the target, using the builder #3610's plan introduces (a `GrantItem` of pf2e's Off-Guard condition, expiring at the start of the source's next turn, optionally stamped for #3599). The plan reconciles the builder's name with #3610's plan. `data/schema/npc-check-abilities.schema.json` gains the kind.
2. **The row, hash-pinned to the shared text:**
   - Check `{ kind: "skill", skill: "performance", dc: "will" }`, targets `{ mode: "one", rangeFeet: 5 }`, cost 1, `effectOnTarget: true`.
   - Critical success: `moduleEffect` Off-Guard until the source's next turn, with no next-attack end.
   - Success: the same effect stamped `{ attacker: "notSource" }`, so an attack by the dancer does not use it up and does not benefit from it.
   - Failure and critical failure: no effect.
   - Every degree also carries a `step` outcome, so the dancer Steps after Performing.
3. **Order of Step and Perform (a specifier call).** The text allows either order. The family runs `step` after the check, so the module takes Perform-then-Step, and the ability is offered only when a legal foe is within 5 ft now. Step-then-Perform would extend the usable foes and needs a movement preview in the offer; it is left out as a refinement, not a rules change.
4. **No immunity window.** The text has no once-a-day or immunity clause, so no `immunity` is set.
5. **The plan's first task is a live check.** The pack data lists no Performance skill for either dancer (only a `skills.base` of 32), so the plan reads the live modifier the check would use and records how the family handles an NPC with no listed Performance.
6. **Left out.** Other Off-Guard checks in the same family can reuse `moduleEffect`; the plan's scan lists them.

## Tests (live-shaped)

Unlinked Amihan with the real action item, a foe in reach and a foe out of reach:

- It is offered only with a foe within 5 ft.
- A critical success applies Off-Guard to all attackers until the start of Amihan's next turn and nothing ends it earlier.
- A success applies Off-Guard that Amihan's own attack leaves in place; another creature's attack ends it after the roll.
- A failure applies nothing, and the Step still happens in every case.
- A changed pack text disables the row.
- Maalya resolves to the same row.

## Architecture impact

`scripts/npc-check-abilities.mjs` gains the outcome kind, with its executor in the combat-leaves check path; the schema file and a data row. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.

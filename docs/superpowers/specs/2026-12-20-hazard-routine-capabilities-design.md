# Hazard routines: the capabilities that unlock them, the first rows, and Self-Repair (#3251, #3028, #3061)

Refs #3251, #3028 and #3061, which stay open as trackers. Follows #2664 (complex hazards join the combat). On the #1574 list.

## Where things stand

- The module spawns hazards only from `pf2e.hazards` (`HAZARD_PACKS` in `foundry-api.mjs`). The audit's 16 complex hazards (`tests/fixtures/hazard-routine-audit.json`) are that pack's whole complex population.
- `data/hazard-routines.json` is empty: every routine falls back to a GM card. A routine step (`hazard-turn.mjs`, `runRoutine`) runs the hazard's own modelled action, a Strike or a basic save plus damage, at its targets.

#3251 (which capabilities unlock which hazards) and #3028 (the reviewed rows) are not duplicates: #3251 ranks the capabilities, #3028 is the rows they allow. They are specced together and both stay open.

## Ranked capabilities (pf2e 8.7.2 routine texts)

| # | Capability | Unlocks |
|---|---|---|
| A | The hazard's area: the module room the hazard's token stands in (a scene without that room stays a GM card) | Confounding Betrayal, Gravehall Trap, Poisoned Dart Gallery (with C), Eternal Flame (blocked, below) |
| B | A routine step's own save with degrees: a reviewed per-degree table (damage multiplier, conditions with durations, temporary immunity) applied through the existing NPC degree applier | Confounding Betrayal (Will DC 26: confused 1 round / 1 minute, 1 minute immunity on a critical success), Gravehall Trap (Reflex DC 21, 4d6 bludgeoning, Speeds -10 ft or Immobilized for 1 round) |
| C | A free action at the start of each creature's turn | Poisoned Dart Gallery's Continuous Barrage |
| D | Hazard movement and a random direction (`1d4`) | Spinning Blade Pillar, Flensing Blades, Telekinetic Swarm Trap |
| E | Room state (depth, submersion, hardening lava across rounds) | Drowning Pit, Lava Flume Tube, Quicksand, Perilous Flash Flood |
| F | A hazard casting a spell, with a d6 spell table | Wheel of Misery, Banshee's Symphony |
| G | Forced actions | Dance of Death |
| H | Several actors in one hazard | Malevolent Mannequins, Telekinetic Swarm Trap |
| I | A hazard healing itself and deactivating-and-resetting | Aethusa's Prison (outside the pool, below) |

Stay GM cards, with reasons: Eternal Flame (the undead fire infusion has no model, and
whole-or-nothing means the row cannot be entered without it); Summoning Rune (the pack's routine
text is empty).

## First target: A plus B

Unlocks Confounding Betrayal and Gravehall Trap: 2 of 16 (0 today). C then adds Poisoned Dart
Gallery; it is specced when A and B have landed.

- **A.** A pure `hazardAreaFor(scene, token)` returns the creatures in the module room the
  token stands in, or null when the scene has no such room (the step then stays a GM card).
- **B.** A routine step may carry `degrees`: `{ criticalSuccess, success, failure, criticalFailure }`,
  each `{ damageMultiplier, conditions: [{slug, value, rounds|minutes}], immuneSeconds }`,
  hash-pinned with the routine like the other reviewed tables, applied through
  `applyNpcAbilityDegree`. The table is whole-or-nothing: a step whose text the table does not
  fully cover is not entered.
- The two rows' numbers are written in the plan from the pack text, each pinned to its routine
  `descriptionHash`.
- New code goes in `scripts/hazard-*.mjs`, never `dungeon-combat.mjs` (#2388).

## #3061: Self-Repair on Aethusa's Prison

Recorded as correctly never offered. The prison is in the Revenge of the Runelords pack, not
`pf2e.hazards`, so the module never spawns it; a GM-placed one joins the combat (`isComplex`) and
gets a GM card. Its routine is Self-Repair (regains 30 HP, then deactivates and resets at maximum
HP) followed, below maximum HP, by Chromatic Eruption (a 20-foot emanation of 10d6 area damage of
a type chosen by `1d4`). That needs capability I (self-heal, deactivate and reset) and a random
damage type, neither in the first target. The `tests/fixtures/npc-self-ability-audit.json`
golden keeps its "never offered" row with this reason attached.

## Approaches

1. One bespoke executor per hazard. Rejected: 16 hazards share five capabilities.
2. Build every capability. Rejected: E to H each need a model of their own.
3. Rank, and build A plus B first. **Chosen.**

## Live data shape

A live hazard actor has `type: "hazard"`, `system.details.isComplex` true and
`system.details.routine` as an HTML string; its token is a scene token, and the room comes from
the module's own dungeon data. Tests use a live-shaped hazard actor and token inside a module
room, a token on a scene with no room, and the pack shape, plus the extended audit so each of the
16 rows keeps its decision.

## Left to the builder

The `degrees` schema's file placement; how the room lookup reads the module's room data.

## Architecture impact

None expected (new `scripts/hazard-*.mjs` code behind the existing deps bag); the plan refreshes
`docs/architecture.md` if an import edge changes.

## Deployment impact

World reload; no containers or hosts.

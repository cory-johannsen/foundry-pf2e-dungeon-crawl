# Timed self-states and teleports with extras (#1743)

Refs #1743, stays open as the tracker. Capability ticket from the #1588 screen (multiStep gap), extended by #1589 and #1590.

## Scope

#1743 bundled three capabilities. This spec covers **A (teleport plus extras)** and **B (timed coupled self-state)**. **C (form swaps and cycles: Change Shape, Fold Form, Change Characters, Metabolize Mutagen)** is split to #1931. Suspending and resuming existing conditions for Death Gasp is #1932.

## Findings

Ready-made compendium effects already carry the rules: `Effect: Death Gasp` (undead trait, immunities), `Effect: Death Gasp (Etioling)` (incorporeal, fly 25, resistance 10, 8 rounds), `Effect: Ectoplasmic Form (Physical)` (loses incorporeal, AC and temp HP read from actor flags `ectoplasmicFormAC` and `ectoplasmicFormTempHP`, damage types swapped). No effect exists for Shed Armor, Ride the Moonbeams' fly Speed, Forest Step or Shadow Step. The missing capability is mostly sequencing: apply, duration, early end, recharge or lockout.

## Approaches

1. **A reviewed table plus a timed self-state executor (chosen).** Same style as the carry and swallow tables.
2. A generic prose parser. The abilities share too little wording, and a parser could miss clauses such as "can't cast spells during this time". Rejected.

## Design

1. **Table** `data/npc-timed-self-states.json`, keyed by ability and pinned by `descriptionHash` (a changed description disables the entry). Each entry has the effect to apply (the compendium effect, or a module-authored one), the duration (dice, fixed, or a breath rule), an optional early-end action, a recharge or lockout, set-up values (the actor flags), and for teleports an optional terrain precondition, a heal, and a timed granted Speed.
2. **Executor.** A new self-ability family `timedSelfState` (the `checkHeal` pattern) applies the effect, sets its duration, records the recharge or lockout in the existing `abilityRecharge` store, and expires the effect at the end of the duration. The combat-end sweep must not remove it early (the #1249 lesson).
3. **Group B.**
   - Ectoplasmic Form (Wyrmwraith, Elder Wyrmwraith): applies `Effect: Ectoplasmic Form (Physical)` for 1d4 rounds after setting the two flags from the creature's own values (43 and 100; 52 and 125). A free-action early end; a 1d4-round recharge starts when it ends.
   - Death Gasp (9 rows): the compendium effect, or the Etioling variant for that creature. Duration is the stated cap, or the creature's `maxAirRounds` (`scripts/breath-math.mjs`, 5 + Con modifier) when none is stated. No early-end action; it also ends if the creature is dropped or reduced to 0. Suspension of existing conditions is #1932.
   - Shed Armor (Troll Warleader): a module-authored effect setting AC to 26 and granting all-around vision, plus a 60 heal and a 1-hour lockout. Putting the armor back on is not modeled; the lockout covers it.
4. **Group A.**
   - Ride the Moonbeams: the existing teleport plan, 30 ft (60 ft in moonlight), then a module-authored fly Speed 25 until the end of its next turn; airborne at the end, it floats down with no fall damage.
   - Forest Step (Zomok): Translocate-style teleport starting and ending in forest terrain, 10d10 heal, 1d6+1 recharge; swallowed creatures are left behind.
   - Shadow Step (Avathrael): Translocate-style teleport from dim light or darkness to dim light or darkness; offered at 1 action, and at 2 actions with an 8d10 heal; 1d4 recharge.
5. **Terrain and light.** Forest and dim-light preconditions read the terrain Region kinds and the scene light level; the builder confirms the sources, and an unreadable condition means the entry is not offered.
6. **Vocabulary and audit.** Each entry is described to the model with its duration and early-end option. The rows move from `multiStep` and `selfEffectOutsideGrammar` to modeled, and the table's audit fixture fails on a new unreviewed variant.

## Testing

Each entry's apply, expiry and recharge; the Death Gasp duration rule with and without a stated cap; the flags Ectoplasmic Form reads; the early end; the teleport preconditions; the fixture change.

## Not included (ticketed)

Group C: #1931. Suspend and resume of existing conditions: #1932. The other Shadow Step variants (Shadow Yai, Svartalfar Killer, Betobeto-San) have different text and are not covered.

## Architecture impact

New `scripts/npc-timed-self-state.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

None.

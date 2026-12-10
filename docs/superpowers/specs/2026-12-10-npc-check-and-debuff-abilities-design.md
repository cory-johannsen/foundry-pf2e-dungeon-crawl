# NPC skill-check and debuff abilities (#1761)

Refs #1761, stays open as the tracker. Capability ticket from the #1590 screen (unmodeledTarget gap, group D).

**Builds on:** #987 (`scripts/save-outcome-effects.mjs`, `applyOutcomeEffects`), #922 (target pick), #1056 (`abilityImmunity` window), the existing Demoralize code (`MANEUVER_DEFS.demoralize`, `getDemoralizeImmunityUntil`).

**Depends on:** #1760 (`docs/superpowers/specs/2026-12-10-npc-marked-target-abilities-design.md`) for the four check-first marks only. Every other entry is independent of it.

## Scope

The ticket's twelve abilities: Call to Halt, Goblin Song, Fiery Rhetoric, Hunted Fear, Pyre's Mercy, Remember, You're Under Oath, Cite Precedent, Fickle Prophecy, Kharnas's Blessing, Hypnotic Stare, Arcane Consumption, Inhale Light. Plus the four check-first marks split off from #1760: Conduct the Experiment, Medical Malpractice, Sage's Analysis, Accelerating Inquest.

- **Shape A:** the NPC rolls its own skill check against a target's DC and gets a result per degree.
- **Shape B:** a debuff applied to foes with no roll.

Not here: Arcane Consumption, Inhale Light and Drain Light are counteracts, tracked as #1956.

## Approaches

1. **A reviewed table with a new `checkVsDc` family, outcomes in #987's vocabulary (chosen).**
2. Extend the save-outcome parser (`npc-save-outcome-parse.mjs`) to read an NPC's own check. That parser reads a saving-throw block; these texts are too varied to parse safely. Rejected.
3. A separate `enemyDebuff` family and table for shape B. Repeats target selection, immunity and apply logic, and the tables can drift. Rejected.
4. Re-express Demoralize inside the table for Hunted Fear and Pyre's Mercy. Duplicates Demoralize's rules. Rejected.

## Design

1. **Table** `data/npc-check-abilities.json`, keyed by ability and pinned by `descriptionHash` (a changed description disables the entry). The audit fixture fails on a new unreviewed variant. Completeness rule: an entry is accepted only when its outcomes plus its own fields cover every benefit in the text; otherwise it is left out and listed in the audit with the missing part.
2. **Entry shape.**
   - `check`: `{kind, skill, dc}`. `kind` is `"skill"` or `"demoralize"`; `dc` is a target defence such as Will. `check: null` is shape B.
   - `targets`: one foe (the #922 pick), up to two foes, or all foes in an area.
   - `outcomes`: per degree, in #987's outcome vocabulary. Shape B has a single `onUse` outcome.
   - `immunity`: `{trigger: "always" | "critFailure", duration}` through the #1056 `abilityImmunity` window. Call to Halt is 10 minutes always, Goblin Song is on a critical failure, Remember, You're Under Oath is 24 hours always.
3. **Family `checkVsDc`** in a new `scripts/npc-check-abilities.mjs`, next to the other self-ability families. The NPC rolls its skill modifier once and the result is compared to each target's DC. Outcomes go through `applyOutcomeEffects`. With `check: null` the roll is skipped and `onUse` applies to every selected target. Targets already immune are skipped.
4. **Demoralize-kind entries** (Hunted Fear, Pyre's Mercy). The existing Demoralize roll, frightened result and 10-minute immunity run unchanged; the entry adds only the rider as an extra outcome on success and critical success. Plain NPC Demoralize is untouched.
5. **Check-first marks.** Four `checkVsDc` entries whose success outcome is a #1760 mark. The mark and its lifecycle (removed on defeat, re-designation or combat end) belong to #1760's family. What the mark does later is #1760's job; a payoff it cannot express leaves the ability out. The plan task for these four depends on #1760's family; the rest can ship first.
6. **Effects that outlive combat** carry their own flag rather than the `agentSelfEffect` tag, which is swept at combat end (the #1249 lesson). Remember, You're Under Oath's 10-minute Deception penalty uses the system's own effect (a `ChoiceSet` of -2 or -4 on Lie).
7. **Vocabulary and audit.** Entries name their targets. Rows move from `unmodeledTarget` to modeled; aura-style debuffs are left out and listed for the aura machinery.

## Testing

Per-degree outcomes; per-target DC comparison with one roll; each immunity trigger; immune targets skipped; the null-check path; the Demoralize-kind rider on success only; the completeness rule leaves out an uncovered benefit; the hash pin disables a changed description; the audit fixture.

## Architecture impact

New `scripts/npc-check-abilities.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

None.

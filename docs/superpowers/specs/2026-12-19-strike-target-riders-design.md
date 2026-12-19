# Strike riders that depend on the target's condition (#2790)

Refs #2790, #2369, #2368, #1574. Builds on `scripts/agent-candidates.mjs` (`buildCandidateList`, the `strike` candidates, the `preferred` flag), the Drain Blood executor (#2369) and `tools/agent-service/candidate-generator.mjs`.

## Problem

The Anophilex's Drain Blood (pf2e 8.7.2): "When the anophilex uses a jaws Strike against a creature that's taking persistent bleed damage, they drink the blood. The creature must succeed at a Fortitude save or become Enfeebled 1 (Enfeebled 2 on a critical failure). The anophilex becomes Quickened on the following round, and can use the extra action to Stride or Strike." The rider executes (#2369), but the AI is a language-model agent that picks from the candidate list, and a plain jaws Strike candidate carries no sign that it is worth more against a bleeding creature.

## Design

1. **Seam.** `buildCandidateList` builds plain `strike` candidates from the ready Strike actions and the opponents; each carries a `summary`, and candidates already have a `preferred` flag.
2. **Reviewed rider table.** A new data table `data/strike-target-riders.json`, one row per ability, pinned by the ability's `descriptionHash` (a changed text disables the row; unknown predicates are rejected by the validator). A row names the Strike (a limb or weapon match, such as the jaws), a target predicate (here "is taking persistent bleed damage", read from the target's `persistent-damage` conditions with a bleed type), the note to show, and whether the candidate is marked preferred.
3. **Evaluation.** Where a Strike candidate is built against a target, the matching rows are evaluated for that target. A matching Strike gets the note appended to its summary (for example "jaws Strike: target is bleeding, so Drain Blood applies (Enfeebled 1 on a failed Fortitude DC 30)") and `preferred: true`. The predicate reads the same condition data the executor reads, so the AI and the rider agree.
4. **Prompt.** One short sentence is added to the candidate-generator prompt: a Strike whose summary names a rider that applies is worth preferring over a plain Strike. The preference stays generic.
5. **Other abilities.** The same shape ("a Strike gains an effect against a target in a state") applies to Anophilex Drain Blood (this ticket) and Blood Feast (Ileosa's Shell: its extra action is for fangs Strikes against a creature taking persistent bleed damage). The plan audits the pack for further texts of this shape and records them as rows, each added only after its text is read.
6. **Left out.** Spell and ability candidates that already carry their own preference, and Strike riders keyed to anything other than a condition on the target (a trait, a size, a position).
7. **Display.** The decision card shows the note in the Strike's summary, so the GM sees why it was preferred.

## Owner-review points

The preference is advice in the candidate text, so the model can still choose otherwise. The row table is hand-reviewed like the other reviewed tables.

## Testing

A jaws Strike against a target with persistent bleed gets the note and `preferred`, and against a target without it does not; a non-jaws Strike or other limb does not match; a changed ability text disables its row; a row with an unknown predicate is rejected; the prompt sentence appears once. Fixtures carry the live shape of a persistent-damage condition item (`system.persistent.damageType`) as well as the compendium shape.

## Architecture impact

One new data table and a small change to `agent-candidates.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/`, `data/` and `tools/agent-service/` change: a world reload and an agent-service rebuild after the update.

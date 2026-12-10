# NPC abilities that mark a foe (#1760)

Refs #1760, stays open as the tracker. Capability ticket from the #1590 screen (unmodeledTarget gap, group C). Builds on the Mark Target model (#1624 to #1628).

**Builds on:** #922 (`docs/superpowers/specs/2026-10-08-ai-actor-targeted-feat-actions-design.md`; `targetedSelfEffect`, one entry per legal target, the `TokenMark` rule pre-filled), #946 (`docs/superpowers/specs/2026-10-08-ai-actor-marked-target-widening-design.md`; the mark lifecycle), and #1102's sustained-effect and Mark Target controls.

**Depends on:** #1758 (`docs/superpowers/specs/2026-12-10-ally-area-buffs-and-heals-design.md`) for the `hears` filter and the shared ally-effect application.

## Scope

Twelve abilities whose linked effect carries a `TokenMark`: Hunt Prey (54 rows), Hunt Will, Lawbringer, Challenge Foe, Engaging Duel, Sight Prey, Hunter's Onslaught, Denounce, Guiding Words, Davai!, Magnificent...! and Pinpoint Weakness.

Not here:
- Conduct the Experiment, Medical Malpractice, Sage's Analysis and Accelerating Inquest start with a skill check against the target's DC: pointer comment on #1761.
- Evoke Fault has no `TokenMark` (a next-Strike bonus, then Clumsy): judged by the completeness rule at build time.

## Findings

The feat side already has this model: `targetedSelfEffect` offers one entry per legal target and pre-fills the effect's `TokenMark` rule with that target's token. On the NPC side `selfEffectAction` applies the linked effect to the actor with no target to bind, so these abilities are never offered. The compendium effects for the twelve carry `TokenMark` rules (Guiding Words has a second effect for allies).

## Approaches

1. **An NPC-side marked-target family reusing #922's flow, with the #1758 completeness rule (chosen).**
2. Build the skill-check step here too. Duplicates #1761. Rejected.
3. Apply only the caster's half for the ally-sharing abilities. Leaves the main benefit missing. Rejected.

## Design

1. **Table** `data/npc-marked-target-abilities.json`, keyed by ability and pinned by `descriptionHash` (a changed description disables the entry). Each entry has the target constraint (range, can see, can see and hear, or Hunt Will's "living creature with the highest Will modifier"), the caster effect, an optional ally effect with its audience (those who hear or see), riders and the lifecycle.
2. **Family** `markedTargetEffect` in `scripts/npc-marked-target.mjs`. One vocabulary entry per legal foe, ranked like Strike candidates; the `TokenMark` rule's `uuid` is pre-filled with the chosen foe's token; a prior mark from the same ability is deleted first.
3. **Ally marks** (Denounce, Guiding Words, Pinpoint Weakness, Davai!, Magnificent...!). The caster's effect is created first; the ally effect is then applied to each ally who can hear or see the caster (#1758's `hears` filter plus a sight check), with the same foe bound, through the shared ally-effect application.
4. **Lifecycle** (#946). The module removes a mark when the foe is defeated or leaves, when the caster re-designates, and at combat end; allied marks are cleaned up with the caster's. Challenge Foe's "until it's defeated, it flees, or the encounter ends" uses the same handling.
5. **Completeness rule.** An entry is accepted only when its effects plus its own fields cover every benefit in the text. Challenge Foe's Demoralize attempt and Sight Prey's per-hit rider are carried as entry fields if the existing machinery can run them. Hunter's Onslaught (aura, granted item, temp HP) and Hunt Prey rows with no linked effect go through the same rule; anything not covered is left out and listed with the missing part.
6. **Requirements** are evaluated through the closed predicate set as in #946; an unreadable requirement means the ability is not offered.
7. **Vocabulary and audit.** Each entry names its foe and any allies receiving the bonus. The rows move from `unmodeledTarget` to modeled, and the table's fixture fails on a new unreviewed variant.

## Testing

One entry per legal foe with the target constraint; the `TokenMark` is pre-filled; re-designation replaces the old mark; ally marks bind to the same foe and an ally who cannot hear or see is skipped; lifecycle removal on defeat, leaving and combat end; the completeness rule leaves out a rider the module cannot run; the fixture.

## Architecture impact

New `scripts/npc-marked-target.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

None.

# Called Shot (#2281)

Refs #2281, stays open as the tracker. Left out of #1879 (`docs/superpowers/specs/2026-12-12-gunslinger-shot-modifier-feats-design.md`). Texts are from pf2e 8.7.2 (Gunslinger feats; the pack's `Effect: Called Shot` in feat-effects).

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`: `GUNSLINGER_FEATS`, `isHeadless`), the Strike executor and the module's forced-fall code (`scripts/area-move.mjs`).

## Problem

Called Shot (Gunslinger, level 10, 2 actions; flourish): "Declare a part of your foe's anatomy to target and make a ranged weapon Strike. If you hit and deal damage, the target takes one of the following effects, based on the body part you targeted. The GM should use the stated effects as a guideline when attacking creatures with stranger anatomy." **Arms:** Enfeebled 2 until the end of your next turn; on a critical hit, it's also Enfeebled 1 for 1 minute. **Head:** Stupefied 2 until the end of your next turn; on a critical hit, it's also Stupefied 1 for 1 minute. **Legs:** a -10-foot status penalty to its Speeds until the end of your next turn; on a critical hit, it also takes a -5-foot penalty for 1 minute. **Wings:** if the target is flying using its wings, it immediately falls 20 feet, or 40 feet on a critical hit; the fall is gradual, so it takes no fall damage. (The ticket said the critical hit replaces the effect; the text adds a second, longer one.) The module has no declared-part choice and no per-part effects.

## Approaches

1. **The AI scores the part against what the target does (chosen).**
2. Always arms. Ignores casters and fliers. Rejected.
3. Let the model name any part. It cannot tell whether a creature has the part. Rejected.

## Design

1. **The entry.** A reviewed entry in `GUNSLINGER_FEATS`, text-pinned with `verifiedText`; a changed text disables it. The cost is read from `system.actions.value`. The flourish trait means one flourish per turn; the plan checks the module enforces that for this entry as for the other flourishes.
2. **The Strike.** A ranged weapon Strike with a loaded firearm or crossbow through the existing Strike executor, so MAP, ammunition and misfire are handled as today. The Gunslinger declares one part before the Strike.
3. **The effect.** If the Strike hits and deals damage the target takes the declared part's effect; a Strike that deals no damage applies nothing. The effects use the pack's `Effect: Called Shot`, with one rule element per part, so the system applies the conditions and the Speed penalty. Wings uses the module's existing forced-fall code, 20 feet (40 on a critical hit), no fall damage.
4. **Choosing the part.** Head against a creature with a spellcasting entry or spell-like action (skipped for a headless creature through `isHeadless`); arms against a creature whose best Strike is melee; legs against a creature closing distance by land when nothing better applies; wings only against a creature currently flying with a fly Speed above 0. Ties go to arms, then head, then legs. A player Gunslinger gets the part as a prompt.
5. **Strange anatomy.** Where a creature plainly lacks a part it is not offered; otherwise a card note says the GM may adjudicate by analogy.
6. **Display.** The card names the declared part, the Strike's result and the effect applied.
7. **Left out.** Per-creature anatomy data, which the module does not have; filed by the reporter if the owner wants it.

## Owner-review points

The part-choice scoring is this spec's call. The pack effect has to carry all four parts; the plan confirms its rule elements and falls back to hand-built effects for any it lacks.

## Testing

Offered only with a loaded ranged weapon and a target in range. A hit that deals damage applies the declared part's effect: Enfeebled 2 or Stupefied 2 until the end of the Gunslinger's next turn, a -10 ft Speed penalty, or a 20 ft fall for a flying target; a critical hit adds the longer second effect (Enfeebled 1 or Stupefied 1 for a minute, -5 ft, or a 40 ft fall). A miss or a no-damage hit applies nothing. The AI picks head for a caster, arms for a melee creature, legs by default and wings only for a flier; head is skipped for a headless creature. One flourish per turn. A changed text disables the entry. Fixtures carry the live shape of conditions, Speed penalties and the pack effect as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.

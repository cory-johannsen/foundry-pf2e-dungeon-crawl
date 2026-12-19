# Derghodaemon's Stare as a single-target save override (#2885)

Refs #2885, #2450, #1613, #1574. Builds on the save-override table (`data/npc-save-overrides.json`, `scripts/npc-save-overrides-table.mjs`, #915's engine, whose `targetFilter` already carries `excludeTraits` and `excludeNames`) and the candidate builder's line-of-sight check (`scripts/agent-candidates.mjs`, #91). Left out of `docs/superpowers/specs/2026-12-18-burst-no-range-design.md`, which found the text states no range.

## Problem

Derghodaemon's Stare (Derghodaemon, item `0c65360b1386db`, 1 action; traits divine, emotion, incapacitation, mental, visual; pf2e 8.7.2): "A non-evil target must succeed at a Will save (DC 32) or become Confused for 1 round, or 1 minute on a critical failure. It is temporarily immune for 10 minutes." The text states no range and no template. The ticket said the item has no visual trait; it does carry `visual`.

## Owner ruling (2026-12-19)

The Stare reaches **line of sight, with no distance cap**. The visual trait requires only that the target can see the derghodaemon; the text states no distance, and no number is invented. A GM can change it with a house rule.

## Design

1. **Reviewed entry.** One row in `data/npc-save-overrides.json` pinned by the item's `descriptionHash` (a changed text disables it): `save: "will"`, DC 32 from the text's own check, `immuneSeconds: 600`, `targetFilter.excludeTraits: ["evil"]`. No engine change.
2. **Degrees, as written.** Failure: Confused for 1 round. Critical failure: Confused for 1 minute. Success and critical success: nothing, because the text states no effect for them. The 10-minute temporary immunity is recorded once the save is attempted.
3. **Targeting.** One non-evil enemy in line of sight of the derghodaemon, at any distance, using the candidate builder's `hasLineOfSight`. Because the ability is visual, a target that cannot see the derghodaemon (Blinded, or line of sight blocked) is not offered; the target's condition is read from its actor, not guessed.
4. **Incapacitation.** The item carries the trait, so a target of higher level than the derghodaemon (12) improves its save result by one degree, through the engine's existing incapacitation handling (#915). If single-target overrides lack it, the plan adds it from the system's own implementation rather than reimplementing the rule.
5. **The AI.** The Stare is offered when at least one eligible non-evil enemy is in line of sight and not immune, preferring one not already Confused.
6. **Display.** The card names the target, the DC and the result, and notes "reach: line of sight, owner ruling".
7. **Left out.** A distance cap (ruled out) and the other save-remainder rows.

## Owner-review points

None beyond the ruling above, which the spec records as the rule used.

## Testing

A non-evil enemy in line of sight is offered at any distance; an evil enemy is never offered; a target behind a wall or unable to see the derghodaemon is not offered; an immune target is skipped. Failure gives Confused for 1 round, critical failure Confused for 1 minute, success nothing, with 10 minutes of immunity recorded. A higher-level target improves its result by one degree. A changed text disables the entry. Fixtures carry the live shape of the actor's traits (a Set) and condition slugs as well as the compendium shape.

## Architecture impact

None.

## Deployment impact

`data/` changes: a world reload after the update.

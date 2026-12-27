# A driver for the `first-attack` roll option (#3352)

Refs #3352, #3233, #3268, #1046, #1760. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-mark-for-death-entries-design.md`.

## Sizing (every pf2e 8.7.2 item whose rules carry `first-attack`)

| Item | Where | Mark source | Also hangs on |
|---|---|---|---|
| Mark for Death (1d12 precision) | Hryngar Skull Collector, Executioner (2 creatures) | `effect-mark-for-death` `TokenMark` | the rule is disabled unless `self:effect:mark-for-death` |
| Effect: Hunt Will (1d8) | 1 steed | `TokenMark` `hunt-will` | `target:mark:hunt-will` (+2 Seek and Track) |
| Hunt Prey (1d8) | 28 creatures carry `first-attack` (the left-out table counts 40 distinct texts, 45 rows) | none: the text designates a creature, with no effect or TokenMark | `hunted-prey` (+2 Seek/Track, ignored range penalty) |
| On the Hunt | 3 | none | `hunted-prey` |
| Precision Edge | 6 | "their hunted prey" | none |
| Hunter's Edge | 1 | "his hunted prey" | none |
| Precision | 1 | "their hunted prey" | none |

Seven distinct items on about 41 creatures plus one effect; the ticket's list was incomplete. Stalk Prey (Strix Hunter) is left out for the same first-hit reason but uses a different option name; Plan Task 1 sizes it separately.

## What exists

`MARKED_TOGGLE_EFFECTS` and `withMarkedToggle` (`scripts/combat-leaves-2.mjs`, #1046) flip a toggleable roll option around one Strike, with a `firstPerRound` scope and a per-round used flag. They are keyed to an effect item with a `markTargetTokenUuid`; these rules sit on the creature's own ability item, and the Hunt Prey family has no mark record at all.

## Design (owner approved 2026-12-26)

1. A reviewed table `data/npc-first-attack-toggles.json`, one row per reviewed text, hash-pinned (`descriptionHash`, whole-or-nothing). A row names the carrier item, the options to flip (`first-attack`, and where present `hunted-prey` or `target:mark:hunt-will`), the domain, the scope (`firstPerRound`; `perAction` for Seek/Track/range options) and the mark source.
2. A new leaf `scripts/first-attack-toggle.mjs` with `withFirstAttackToggle(combat, combatant, target, action, run)`: find the actor's matching rows, check `target` is a marked target, flip the options with `actor.toggleRollOption(domain, option, itemId, true)` on the carrier item's id, run the Strike, clear them in `finally`. The Strike path takes it with a one-line call-through (`scripts/dungeon-combat.mjs` is frozen, #2388).
3. One function `markedTargetsOf(actor)` for mark sources: the marks the family already records (effects with `markTargetTokenUuid`: Mark for Death, Hunt Will), and a new designation flag `designatedPrey { tokenUuid, source }` for the Hunt Prey family, written when the creature uses its designate ability (so the Hunt Prey texts need a `designate` entry in the marked-target family). A text whose designation rules or other benefits the table cannot carry stays left out with its reason.
4. Row classes are decided per text and recorded in a ratchet `tests/fixtures/first-attack-review.json` (every item text as `row` or `left out + reason`; fails on a new unlisted text or a changed hash). The audit is `tools/audit-first-attack-rows.mjs`.
5. `LEFT_OUT` in `scripts/npc-marked-target.mjs`: the Mark for Death, Hunt Will and Hunt Prey entries lose the "nothing flips the option" reason for each text that becomes a row.

The texts say "the first time ... hits" (a hit, not a Strike). The toggle is set before the attack roll and the damage rider only rolls on a hit, so a miss must not consume it. My call, flagged for the owner: the per-round used flag is written only when the Strike hits (the existing `withMarkedToggle` writes it whenever the roll resolves, which would wrongly spend it on a miss, so this driver takes the outcome back).

## Left out

Stalk Prey (sized, not driven here), Lawbringer's speed toggle, and any Hunt Prey text whose other benefits the table cannot carry.

## Plan Task 1

Confirm `toggleRollOption` takes the carrier item's id for an item-sourced `RollOption` (live shape, not the effect case), the live shape of the `disabledIf` on Mark for Death's toggle, and size Stalk Prey's option.

## Tests (live-shaped)

A live NPC with the real ability item, real marks and a live combat:

- the first hit in a round against the mark gets the precision damage and a second does not; a miss does not spend it;
- a different target does not;
- the toggle is cleared after the Strike;
- the Seek/Track and range-penalty options flip only for the designated prey;
- Mark for Death's rule stays disabled without the effect;
- a changed description drops only its row;
- the ratchet fails on an unlisted text.

## Architecture impact

A new leaf `scripts/first-attack-toggle.mjs` and a table; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/` and `data/`).

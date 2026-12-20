# The 12 unmodeled-target abilities of capability #1760 (#3043)

Refs #3043, #1760, #1590, #1574. Builds on `docs/superpowers/specs/2026-12-10-npc-marked-target-abilities-design.md`, `data/npc-marked-target-abilities.json`, `scripts/npc-marked-target.mjs` (`LEFT_OUT`, `RIDERS`, the table validator) and the golden `tests/fixtures/npc-self-ability-audit.json`.

## Problem

Twelve abilities (14 creature rows) are listed as still never reaching the AI although capability #1760's machinery shipped. Each text is reviewed (pf2e 8.7.2) and either modeled or recorded as correctly never-offered with its reason. Whole-or-nothing applies.

## Finding: the golden over-reports

The list comes from the self-parse audit golden, which classifies an ability as `unmodeledTarget` whatever a later family does. **Challenge Foe is already modeled.** Both creature texts (Einherji `0823660797c04e`, Svaryr Soldier `19cf7df128455f`) match reviewed entries in `data/npc-marked-target-abilities.json` by `descriptionHash`, and #1760's live check passed ("the mark plus a Demoralize attempt on the foe"). Its two rows were never unoffered. The plan notes the golden's stale rows.

## Review of the other ten

**To model with one new rider (two abilities):**

- **Sage's Analysis** (Sage): a check against the creature's Recall Knowledge DC, and "on a success" +2 circumstance to attack rolls and AC against it and +2d6 damage with weapon attacks for 1 minute or until used again. The linked effect (a `TokenMark` plus the AC, attack and `DamageDice` rules, unarmed excluded) carries everything after the check, and the family already re-designates on reuse.
- **Accelerating Inquest** (Raw Nerve): an Occultism check against the creature's Will DC and "on a success, the raw nerve can Step, and gains a +2 circumstance bonus to AC against that creature until the start of the raw nerve's next turn". The effect carries the AC and the mark; the Step is the one extra.

The table's riders are limited to Demoralize, which has no check gate, so both need a **check-gate rider**: the user rolls the named skill (the best of the listed ones) against the named DC, and the mark, effect and Step apply only on a success. Each entry carries `check: { skills, dc }` and optionally `onSuccess: ["step"]`; a failed check applies nothing and still spends the action. The plan confirms with the pack that the Recall Knowledge DC is readable on the target.

**Correctly never-offered (eight abilities):**

- **Conduct the Experiment** (Fleshwarper): the bonus ends "or until the fleshwarper critically hits that creature", and "a fleshwarper can target an individual no more than once per day". The linked effect carries neither, so offering it would give a bonus that outlasts the text.
- **Medical Malpractice** (Surgeon): the same two limits, no linked effect at all, and damage that depends on the check's degree (1d6, 2d6 on a critical success).
- **Hunt Prey** (Commander Arsiella Dei) and **Hunt Will** (Moldering Steed): the Seek and Track bonuses, the first-hit precision damage and Arsiella's ignored range penalty hang on a toggleable roll option (`hunted-prey`) nothing flips.
- **Lawbringer** (Gunmarshal, Corrupt Shieldmarshal): the +10-foot Speed "when moving toward that creature" hangs on a toggleable roll option nothing flips.
- **Engaging Duel** (Exthenios): the +2 uplift when the foe affects anyone else is a separate effect no rule applies, and the penalty covers "all checks and DCs".
- **Sight Prey** (Warmonger): each ranged hit takes the foe's Speeds -10 feet for 1 minute and drops a flying foe 20 feet, which the table cannot apply on a hit.
- **Pinpoint Weakness** (Tsimaan): its linked effect has no `TokenMark` and its +1 is unconditional with unlimited duration, where the text ends at the start of her next turn.
- **Evoke Fault** (Brakknap): applies to the next Strike only, then makes the caster Clumsy 1 stacking to 3.

The reasons are those already recorded in `scripts/npc-marked-target.mjs` (`LEFT_OUT`), re-read against the real texts; Conduct the Experiment and Medical Malpractice are added.

## Design

1. A check-gate rider in the marked-target family (`check`, `onSuccess`), validated by the table validator, then the two entries (Sage's Analysis, Accelerating Inquest), hash-pinned.
2. `LEFT_OUT` gains Conduct the Experiment and Medical Malpractice with their reasons, and the golden's rows are updated.
3. Left out: a crit-hit end condition and a per-creature daily limit for marks (they would unlock the two never-offered abilities and can be ticketed later).

## Owner-review points

The check-gate rider serves only two creatures (one each). The alternative is recording both as never-offered and building nothing; building it follows the rule to model what the text and machinery can express.

## Testing

A successful check applies the mark, effect and (for Accelerating Inquest) a Step; a failed one applies nothing and spends the action; the best of the listed skills is used; reuse re-designates; a changed description disables an entry; Challenge Foe's two texts still match. Fixtures carry the live shape of the target's DC data and the user's skills as well as compendium-shaped ones.

## Architecture impact

None expected.

## Deployment impact

`data/` and `scripts/` changes: a world reload after the update.

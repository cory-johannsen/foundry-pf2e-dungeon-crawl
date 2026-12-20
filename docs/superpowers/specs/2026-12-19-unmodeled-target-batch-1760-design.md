# The 12 unmodeled-target abilities of capability #1760 (#3043)

Refs #3043, #1760, #1590, #1574. Builds on `docs/superpowers/specs/2026-12-10-npc-marked-target-abilities-design.md`, `data/npc-marked-target-abilities.json`, `scripts/npc-marked-target.mjs` (`LEFT_OUT`, `RIDERS`, the table validator) and the golden `tests/fixtures/npc-self-ability-audit.json`.

## Problem

Twelve abilities (14 creature rows) are listed as still never reaching the AI although capability #1760's machinery shipped. Each text is reviewed (pf2e 8.7.2) and either modeled or recorded as correctly never-offered with its reason. Whole-or-nothing applies.

## Finding: the golden over-reports

The list comes from the self-parse audit golden, which classifies an ability as `unmodeledTarget` whatever a later family does. **Challenge Foe is already modeled.** Both creature texts (Einherji `0823660797c04e`, Svaryr Soldier `19cf7df128455f`) match reviewed entries in `data/npc-marked-target-abilities.json` by `descriptionHash`, and #1760's live check passed ("the mark plus a Demoralize attempt on the foe"). Its two rows were never unoffered. The plan notes the golden's stale rows.

## Review of the other ten

**Amendment (2026-12-19, same day): no code change.** The first version of this spec proposed a check-gate rider in the marked-target table for Sage's Analysis and Accelerating Inquest. That was wrong. #1761's `checkVsDc` family (`scripts/npc-check-abilities.mjs`, `data/npc-check-abilities.json`) already has a check-then-`mark` outcome, and the check-first marks were assigned to it; its `LEFT_OUT` already records why both stay unoffered, and both reasons hold against the real texts:

- **Sage's Analysis** (Sage): a check against the creature's Recall Knowledge DC with a choice of five skills, then +2 circumstance to attack rolls and AC and +2d6 damage for 1 minute. The module can already roll the system's Recall Knowledge action with the DC taken from the target's `identificationDCs` (`runRecallKnowledge`, `scripts/combat-leaves.mjs`, #1874), but the `checkVsDc` family cannot use that roll as its check (it rolls a skill against a defence DC). Gap that would unlock it: a check kind in the family that runs `runRecallKnowledge` and reads its degree, feeding an entry whose success outcome is the linked effect's mark.
- **Accelerating Inquest** (Raw Nerve): an Occultism check against the creature's Will DC, and on a success "the raw nerve can Step" and gains +2 circumstance to AC against the creature. The agent has no Step action to run from an ability, so applying only the AC mark would cover half of the success text. Gap that would unlock it: a Step outcome kind in the check family.

Both stay never-offered; neither gap is built here.

**Correctly never-offered (the other eight abilities):**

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

No code change.

1. `LEFT_OUT` in `scripts/npc-marked-target.mjs` keeps its entries; the audit rows for these abilities (the golden's `unmodeledTarget` rows for Challenge Foe, Conduct the Experiment, Medical Malpractice, Sage's Analysis and Accelerating Inquest) are re-pointed to their real state: modeled (Challenge Foe) or never-offered with the reason.
2. Left out: a Recall Knowledge check kind for the family, a Step outcome for the check family, a crit-hit end condition and a per-creature daily limit for marks. Each would unlock one or more of the never-offered abilities and can be ticketed later.

## Owner-review points

None.

## Testing

The audit golden reflects the re-pointed rows; Challenge Foe's two texts still match their reviewed entries; no entry is added, so no new behavior is offered.

## Architecture impact

None expected.

## Deployment impact

None: audit fixture rows only.

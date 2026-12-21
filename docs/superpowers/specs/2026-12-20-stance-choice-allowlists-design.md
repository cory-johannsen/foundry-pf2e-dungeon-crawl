# Stance choice allow-lists: five reviewed stances (#3205 to #3209)

Refs #3205, #3206, #3207, #3208 and #3209, which stay open as trackers. From worker-1's #3147 audit (PR #3204). On the #1574 list.

## Intent

Five stances have a linked effect whose ChoiceSet `isUnsafeSelfEffect` drops, so the AI
never offers them. A reviewed entry in `CHOICE_EFFECT_ALLOWLIST`
(`scripts/feat-effect-choices.mjs`) admits a stance. `legalChoices` already filters each
option by the actor's roll options, and `allowedChoices` narrows further. The AI agent
picks among the remaining options, so an entry needs no picker function.

## Goals

- Admit the stances that are rules-correct for an AI creature, with the reason per feat.
- Record the one that stays off, with its reason.

## Non-goals

- No picker function. No change to how the agent chooses.

## Per-feat rules review (pf2e 8.7.2 pack text)

- **#3207 Masquerade of Seasons Stance** (`stance-masquerade-of-seasons-stance`): ChoiceSet
  values water, fire, void, cold; Resistance `max(5, floor(@actor.level/2))` to the chosen
  trait; no downside. Entry with no `allowedChoices` (all four legal). The agent picks
  against the enemies' damage.
- **#3208 Thermal Nimbus** (`stance-thermal-nimbus`): values cold, fire; the effect works
  through the kinetic aura (`self:effect:kinetic-aura`), so for a creature without that
  aura it does nothing, a harmless offer. Entry, both values allowed.
- **#3209 Twinned Defense** (`stance-twinned-defense`, Fighter and Swashbuckler): values 1
  (No) and 2 (Yes) feed a circumstance AC FlatModifier. Twin Parry gives +1, or +2 if
  either weapon has the parry trait, so 2 is only correct with a parry weapon. Entry with
  `allowedChoices: [1]` (number, as the pack stores it), always rules-correct. Choosing 2
  for a wielded parry weapon is a follow-up through the reporter. The stance's Requirements
  ("You are wielding two melee weapons, one in each hand") need a #3124 row in
  `data/stance-requirements.json` so entering without them is refused.
- **#3205 Assume Earth's Mantle** (`stance-assume-earths-mantle`): three options chosen
  by size predicates (`self:size:tiny`, medium or small, `{"gte": ["self:size", 3]}`), so
  exactly one is legal for any actor and no `allowedChoices` is needed. The blocker is that
  `testPredicate` throws on `gte`, so the ChoiceSet is still dropped. Fix: support a numeric
  comparison (`gte`, `gt`, `lte`, `lt`) for the single atom `self:size` against the actor's
  size rank. The plan's first step confirms with a read-only live query that
  `actor.getRollOptions()` exposes the size rank; if it does not, Mantle stays off the list
  with that reason recorded in the review record.
- **#3206 Fane's Fourberie** (`stance-fanes-fourberie`): stays OFF the list. The effect has
  no rules beyond the dagger-or-dart choice and matters only for a creature holding playing
  cards; for any other NPC the stance would waste an action. Reason recorded.

## Approaches

1. One spec per ticket. Rejected: the shape is shared.
2. One spec, one reviewed record. **Chosen.**
3. Admit all five unreviewed. Rejected: Twinned Defense 2 would grant an unearned bonus.

## Design

- Four allow-list entries (Masquerade, Thermal Nimbus, Twinned Defense, Mantle) with the
  fields above, notes citing the pack text.
- A new reviewed record `tests/fixtures/stance-choice-review.json` (per feat: route,
  allowed values, reason; Fane's Fourberie off) and a ratchet test that fails when the
  allow-list and the record disagree.
- `testPredicate` gains numeric comparison for `self:size` only; any other numeric atom
  still throws (uninterpretable stays safe).
- One `data/stance-requirements.json` row for Twinned Defense.

## Live data shape

Actor roll options are an Array from `getRollOptions()`; effect choice `value` is a number
for Twinned Defense and a string elsewhere; effects carry `flags.pf2e.rulesSelections`.
Fixtures give a live actor and live effect item alongside the compendium shape, with
number and string values.

## Left to the builder

Note wording; the exact size-rank source once the live query settles it.

## Architecture impact

None (data, a predicate extension and a fixture; no new imports).

## Deployment impact

World reload; no containers or hosts.

# Action feat choice allow-lists: lists A, B and C (#3210, #3211, #3212)

Refs #3210, #3211 and #3212, which stay open as trackers. From worker-1's #3147 audit (PR #3204). On the #1574 list. Sibling of the stance spec (`2026-12-20-stance-choice-allowlists-design.md`, #3205 to #3209), whose review record and predicate extension this spec reuses.

## Intent

Twenty action-feat rows each have one interpretable list ChoiceSet that
`isUnsafeSelfEffect` drops, so the AI never offers them. The audit classifies from pack data
only; this spec is the per-feat rules review that decides which are admitted and with which
`allowedChoices`.

## Admission rule

A feat is admitted when it is rules-correct for an AI creature using only what the module
can read today. The AI agent picks among the legal options, so an entry sets
`allowedChoices` only to remove a choice the module cannot verify. Usage limits
(frequency, once per rage) stay with the existing feat-action gating; an entry only admits
the choice. Entry fields come from the existing schema (`allowDays`, `requiresRaging`,
`endsWithCombat`, `allowedChoices`, `note`).

## Admitted (10 feats)

- **Animalistic Brutality** (barbarian 8, rage): all five traits (backswing, forceful,
  parry, razing, sweep); `requiresRaging: true`.
- **Crash Against Me** (exemplar): resistance equal to level to the chosen physical type;
  options already filtered by the actor's `skin-hard-as-horn:*` roll options.
- **Elemental Assault** (suli, once per day): all four elements; the Dualborn predicate
  already filters.
- **Extravagant Parry** (swashbuckler 1): `allowedChoices: [1]` (number). The +2 needs a
  free hand or a parry weapon; +1 is always correct.
- **Fulminating Shot** (spellshot 6): acid, cold, electricity, fire.
- **Dueling Parry and Twin Parry**: the audit row is the shared `Effect: Parry`
  (`equipment-effects`), whose ChoiceSet is `no`/`yes` behind a `weapon-parry` predicate.
  `allowedChoices: ["no"]` (the always-correct +1). The plan first confirms which effect
  each feat's `selfEffect` actually links to; a feat whose own effect has no ChoiceSet
  (`feat-effects/effect-dueling-parry` is a fixed +2) is already admitted and is dropped
  from this entry.
- **Precious Ammunition** (eldritch archer 8): cold iron, silver, and adamantine from level
  14 (the pack's `self:level` predicate).
- **Renewed Vigor** (barbarian 8, rage): `allowedChoices: [2]` (the value is the divisor,
  so 2 is half level plus Con, always correct; 1 needs an attack action this turn);
  `requiresRaging: true`.
- **Turn Aside Ambient Magic** (Ostilli host): acid, cold, electricity, fire, sonic;
  resistance half level until the next turn.

## Stay off the list (11 feats), reason recorded per feat

- **Blade of the Heart**: needs a willing adjacent ally and a Starlit Sentinel weapon; the
  GM adjudicates the first use per ally.
- **Furious Finish**: the choice is the rounds left in Rage (module does not track it), and
  the feat ends Rage and fatigues, so the floor of 1 is pointless.
- **Guided by the Stars, Living Fortification, Recall Under Pressure**: trigger-bound
  (about to roll, you roll initiative, Recall Knowledge in combat); nothing to offer
  proactively. Recall Under Pressure also needs a harrow draw.
- **Invoke Defense, Invoke Movement**: require Enter Spirit Trance; the #3124 requirement
  vocabulary has no "has this effect" predicate.
- **Kinetic Aura (Channel Elements)**: needs the kinetic gate state and the free impulse.
- **Null Field**: needs the energy types the creature took in the last minute, which is
  not recorded.
- **Spirit Guide Form, Worm Form**: replace the creature's statistics with fixed ones
  (+29/+25 attack, AC 20 + level, temp HP); the module has no battle-form support.

## Approaches

1. One spec per list. Rejected: one review record and one predicate extension serve all.
2. One spec for the three lists. **Chosen.**
3. Admit every row with `allowedChoices` unset. Rejected: Parry +2, Renewed Vigor 1 and
   Extravagant Parry 2 would grant unearned bonuses.

## Design

- Ten allow-list entries (nine keys; Dueling Parry and Twin Parry may share one effect
  entry) in `scripts/feat-effect-choices.mjs` with notes citing the pack text.
- The numeric-comparison support that the stance spec adds to `testPredicate` for
  `self:size` is widened to `self:level` (actor level) for Precious Ammunition's and
  Kinetic Aura's predicates; any other numeric atom still marks the ChoiceSet
  uninterpretable.
- The reviewed record `tests/fixtures/stance-choice-review.json` gains one row per feat
  (route, allowed values, reason; 11 off) and the same ratchet test keeps the allow-list
  and the record in step.
- Follow-ups, ticketed through the reporter after this merges: a "has this effect"
  requirement predicate (Invoke Defense and Movement); battle-form support (Spirit Guide
  Form, Worm Form); a record of damage types taken (Null Field); rounds remaining in Rage
  (Furious Finish); trigger-timed self effects (Guided by the Stars, Living Fortification,
  Recall Under Pressure); choosing the +2 parry bonus from weapon facts (Extravagant Parry,
  Parry, Twinned Defense).

## Live data shape

Choice `value` is a number for Extravagant Parry and Renewed Vigor and a string elsewhere;
a live actor's roll options are an Array from `getRollOptions()`; effects carry
`flags.pf2e.rulesSelections`. Fixtures give each case the live shape alongside the
compendium shape, including a number-versus-string `allowedChoices` case.

## Left to the builder

Note wording; the Parry effect resolution; entry key spelling per feat slug.

## Architecture impact

None (data, a predicate extension and a fixture; no new imports).

## Deployment impact

World reload; no containers or hosts.

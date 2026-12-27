# The Religion check result as a derived choice value: Sacred Defense (#3338)

Refs #3338, #3214, #991, #3359. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-choice-effect-code-groups-design.md` (group 3).

## Text (pf2e 8.7.2)

Sacred Defense (skill feat 7, 1 action, once per hour): "Attempt a Religion check [DC 30]. If you have legendary proficiency in Religion, you can instead attempt a DC 40 check to increase the temporary Hit Points you gain on a successful check to 15 (25 on a critical success). Critical Success: 10 temporary Hit Points, lost after 1 minute. Success: 5, lost after 1 minute. Critical Failure: Your deity withholds their blessing. You cannot attempt to call to your deity again for 1 day."

The effect (`effect-sacred-defense`) has two ChoiceSets plus a `TempHP` rule `ceil(dc * degree) * 5`: `dc` is `1` (DC 30) or `3` (DC 40, Religion rank 4 only); `degree` is `1` (success) or `1.5` (critical success). That gives 5 and 10 at DC 30 and 15 and 25 at DC 40, matching the text. A failure applies nothing. Both values derive from the roll, so a free pick would grant unearned temporary HP.

## The code today

`scripts/feat-action-sequences.mjs` has closed step kinds `skillCheck`, `applyEffect` and others; the effect route bakes picks into an effect before creation (#991, `applyChoice` with an ordered pick list, #3359). Sacred Defense is an `off` row in `tests/fixtures/stance-choice-review.json`.

## Design (owner approved 2026-12-26)

A one-action, two-step sequence:

1. Step 1, `skillCheck`: Religion against the chosen DC, returning the degree of success.
2. Step 2, `applyEffect` with a `fromDegree` mapping: success gives `{dc, degree: 1}`, critical success `{dc, degree: 1.5}`, failure applies nothing. The `dc` pick is the one chosen for step 1; the effect is created with those picks baked in.
3. A critical failure locks the feat for a day on its frequency record (the module's `frequencySpendUpdate` machinery), so it is not offered again until then.
4. The DC choice is a pure `sacredDefenseDc(religionMod, rank)` in a new leaf `scripts/sacred-defense.mjs`: below legendary (rank under 4) DC 30; at legendary, the DC with the higher expected temporary HP over the d20 distribution (5 and 10 at DC 30; 15 and 25 at DC 40).

My calls, flagged for the owner: DC 40 is picked only for expected temporary HP, not risk (a critical failure locks the feat for a day at either DC and is not weighed); the effect also ends with the combat (`endsWithCombat`), besides its 1-minute duration.

## Left out

Other feats whose effect takes a check result (none known; the reporter can be asked if more turn up).

## Plan Task 1

Confirm the `skillCheck` step returns the degree to the next step, how a one-day lock is recorded on a frequency, and the Religion rank read in the live shape (`actor.skills.religion.rank`).

## Tests (live-shaped)

A live character with a real Religion skill (trained and legendary) and a real effect item:

- a success at DC 30 yields 5 temporary HP, a critical success 10, a failure none;
- a legendary character at DC 40 yields 15 and 25;
- a critical failure leaves the feat locked for a day and it is not offered next turn;
- the DC choice flips with the modifier;
- the row moves from `off` in the ratchet record.

## Architecture impact

A new leaf `scripts/sacred-defense.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).

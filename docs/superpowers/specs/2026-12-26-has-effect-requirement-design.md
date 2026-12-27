# A "has this effect" requirement predicate (#3315)

Refs #3315, #3210, #3211, #3212, #3124. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-action-feat-choice-allowlists-design.md`.

## Texts (pf2e 8.7.2)

Invoke Defense and Invoke Movement both read "Requirements: You're under the effects of Enter Spirit Trance." Enter Spirit Trance's effect item (`feat-effects/effect-enter-spirit-trance`) carries temporary HP, a +1 status bonus to Fortitude and Will and +1 spirit damage on melee Strikes; the action says "Other abilities may require you to be in a spirit trance."

## The code today

`parseFeatRequirements` (`scripts/marked-target-requirements.mjs`) turns each clause into a closed predicate; an unmatched clause makes the whole requirement `null` and the feat is not offered. Sheet predicates such as `nimbusActive` are evaluated in `scripts/combat-leaves-3.mjs` and listed in `SHEET_REQUIREMENT_TYPES` (`scripts/feat-action-shapes.mjs`). Invoke Defense and Invoke Movement are `off` rows in `tests/fixtures/stance-choice-review.json` ("no has-this-effect predicate").

## Design (owner approved 2026-12-26)

1. **New predicate `{ type: "hasEffect", effectSlug }`.** Parsed from the closed pattern "you're / you are under the effects of <Name>". An unknown name still returns `null`.
2. **Evaluation:** true when the actor has an effect item with that slug (`actor.itemTypes.effect`, by `system.slug`). It joins the sheet predicates beside `nimbusActive` and `SHEET_REQUIREMENT_TYPES`. Closed-world: no actor or no such effect is false.
3. **Rows:** Invoke Defense (allow-list bludgeoning, piercing, slashing) and Invoke Movement (burrow, climb, fly, swim) leave the `off` list; each ratchet row in `tests/fixtures/stance-choice-review.json` is updated. Each is offered only while the trance effect is on the actor.
4. **Reviewed names:** `hasEffect` accepts only effect slugs on a short reviewed list, seeded with `enter-spirit-trance`; any other effect name stays never offered until reviewed.

My call, flagged for the owner: the allow-lists come from the feat texts; the speed value ("half your Speed if burrow") is the system's own rule element, and the module only gates the offer.

## Left out

Modelling Enter Spirit Trance itself as an offered action (it is an effect item a player or the GM applies); the reporter is asked whether to file it.

## Plan Task 1

Confirm Enter Spirit Trance's live effect slug (the pack file has no `system.slug`, so it derives from the name) and that both feats' ChoiceSets are readable by the allow-list.

## Tests (live-shaped)

A live character with a real effect item in `itemTypes.effect` (and one without), through `parseFeatRequirements` and the evaluator:

- the clause parses to `hasEffect`;
- it holds with the effect and fails without;
- an unlisted effect name returns `null`;
- both feats are offered under the effect and not otherwise;
- the ratchet fails when the allow-list and the record disagree.

## Architecture impact

None (one predicate in existing files).

## Deployment impact

World reload (module code under `scripts/`).

# Consolidating the private fly-Speed readers (#3775)

Refs #3775, #3696, #3694, #3668, #3669. Date 2026-12-26.

## What exists today (`origin/main`)

#3696 landed `scripts/fly-speed.mjs` (`hasFlySpeed`: prepared `movement.speeds.fly.value` first; the source `attributes.speed.otherSpeeds` only when no prepared `movement.speeds` exists). #3668/#3669 removed the lava reader. The ticket's list is stale in two places: `lava-surface.mjs` no longer has a private reader, and `terrain-modes.mjs` never had one (it holds a mode table).

Remaining readers:

- `scripts/npc-carry.mjs:245`: a private prepared-only `hasFlySpeed`.
- `scripts/called-shot.mjs:86`: `(actorSpeedsOf(actor).fly ?? 0) > 0`, combined with token elevation; the fly-Speed half is another copy.
- `moverSpeedsOf` (`scripts/combat-leaves.mjs`; used by `flyer-fall`, `flyer-takeoff`, `dungeon-combat.mjs:10411`) answers a different question: the per-mode Speeds the creature's current form allows (#1972). Not a copy.
- `mount.mjs` and `npc-summon.mjs` write fly Speeds; `form-strikes.mjs` reads `otherSpeeds` for every Speed. Not fly-Speed reads.

## Design (owner approved 2026-12-26)

1. **`fly-speed.mjs` is the one reader.** It gains `flySpeedOf(actor)` (the number, 0 when none, the same prepared-first rule, never throws), and `hasFlySpeed` becomes `flySpeedOf(actor) > 0` with unchanged behaviour.
2. **Two call sites move onto it.**
   - `npc-carry.mjs` drops its private `hasFlySpeed` and imports the shared one. A compendium-shaped actor (no prepared `movement.speeds`) now counts from its source `otherSpeeds`, matching the live read and the #3694 fix. The plan checks the carry tests' fixtures and gives them a live-shape case.
   - `called-shot.mjs` uses `hasFlySpeed(actor)` in place of its `actorSpeedsOf(actor).fly > 0`; the elevation half stays. The plan checks that `actorSpeedsOf` has no other use of its fly entry before changing anything there.
3. **A whole-`scripts/` scan guard** (a new test in the style of the existing source-scan guards) fails when any file other than `fly-speed.mjs` reads a fly Speed directly (`movement?.speeds?.fly`, `speeds.fly`, or `type === "fly"` beside `otherSpeeds`). A short allow-list names the legitimate non-readers: `mount.mjs` and `npc-summon.mjs` (writers), `form-strikes.mjs` (all Speeds) and the `moverSpeedsOf` loop. A new private copy fails with a message pointing at the shared reader.
4. **Left out:** `moverSpeedsOf` and its callers (form-aware per-mode Speeds), and the lava and terrain-modes files (no private reader remains).

## Tests (live-shaped)

A prepared flying actor (`movement.speeds.fly.value`) and a compendium-shaped one (source `otherSpeeds`).

- `flySpeedOf` returns the number for both shapes and 0 for neither; a rule-granted fly Speed counts.
- `npc-carry`'s fly-only-if-carried-can-fly rule answers as before on live data.
- Called Shot's `flying` fact is unchanged: true only with a fly Speed and elevation above 0.
- The scan guard fails on a planted private copy and passes on the repository.

## Architecture impact

`scripts/npc-carry.mjs` and `scripts/called-shot.mjs` gain an import of the leaf `scripts/fly-speed.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.

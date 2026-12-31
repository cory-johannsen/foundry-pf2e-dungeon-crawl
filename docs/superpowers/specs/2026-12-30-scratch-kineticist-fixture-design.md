# Scratch kineticist fixture for the Conflagration route (#4420)

Refs #4420, #4393, #2530, #4306, #4380, #4417. Stays open as the tracker.

## Intent

#4393 / #2530 cannot be verified for Walk Through the Conflagration against a troop: the route needs a kineticist with the feat, its aura and a lit fire source, and the verifier cannot set one up. Owner rule: a step the verifier cannot complete is a bug. This adds a scratch-only fixture.

## Goals / non-goals

- Goals: a documented GM-only way to build a `zz` character kineticist and a lit fire source on a scratch scene, so the verifier can run the Conflagration route against a 2-segment troop from a script.
- Non-goals: other elements or classes, any change to the route, writing to a real actor or scene, settings, or the agent service.

## What the route needs (read from `conflagration-walk-feat.mjs`)

- `computeConflagrationEntries` returns nothing unless `actor.type === "character"`. A feat granted onto a `zz` NPC clone is never offered, so extending `grantFixtureItem` (#4191) cannot work.
- The feat item must match the reviewed description hash (a real pack copy does; hand-written data would not).
- `kineticState` must report a kineticist: the `kinetic-gate` item and an element gate (`fire-gate`), with the aura active (`effect-kinetic-aura` item or the `self:effect:kinetic-aura` roll option) so the feat's `requires` rows hold.
- `classDcOf(actor)` must be finite; no overflow impulse may have run this round (`overflowAvailable`).
- `fireSourcesOnScene` must list a lit source; the destination must be a free cell in sight within 120 feet next to it.
- The packs hold no kineticist actor and no iconic is one, so there is nothing to clone.

## Design

New leaf `scripts/scratch-kineticist.mjs` in the style of `fixture-items.mjs`, spread into `extraApi` with one call-through line in `module.mjs`.

### `testing.buildScratchKineticist(sceneId, { name, level = 14, cell? })`

- Creates a NEW `character` actor named `zz...` flagged `zzScratch` (the clone kind `startScratchCombat` and `isScratchPlayerActor` already accept, #4380).
- Items are copies of the real pack documents, each flagged as a fixture, never hand-written: the Kineticist class, `kinetic-gate`, `fire-gate`, `kinetic-aura`, `effect-kinetic-aura` (aura on) and Walk Through the Conflagration.
- With `cell`, also places the token there. Returns `{ actorId, tokenId }`.

### `testing.placeScratchFire(sceneId, { cell })`

Registers a lit spell-fire source on the scratch scene with the existing `registerSpellFire`. It lives in a scene flag, so deleting the scratch dungeon removes it.

### Guards (both hooks)

GM only; the scene has the scratch flag AND the `zz-scratch` name prefix; the actor name starts with `zz`; no Party member's token on the scene; `level` 14 to 20; a name that already exists is refused; the `cell` is inside the scene; a per-scene cap on builds. Never touches an existing actor, a real scene, settings or the agent service. A refusal throws and nothing is created.

### Cleanup

The built actor and its token are recorded per scene and removed with `deleteScratchDungeon` (an `afterDelete` cleanup beside `removeFixtureItemsOnScene`). The builder checks how a verifier's `zz` clone is removed today and follows that.

### Open item for the builder

Not confirmed: that a bare Kineticist class plus these features gives a class DC in pf2e 8.7.2 (`system.proficiencies.classDCs`, `classDcOf`). The builder checks this read-only against the live system before relying on it. If a rule is missing, grant the pack class feature that carries it, never hand-written data.

## Approaches

1. Chosen: a build hook plus a fire hook in a new leaf.
2. Rejected: extend `grantFixtureItem` to NPC clones. The route needs a character-type actor.
3. Rejected: a generic "build any class" fixture. Nothing needs it and its guards would be harder to pin.

## Acceptance

On a scratch scene with a 2-segment troop, the verifier builds a kineticist and a fire source, starts the scratch combat, and gets two Conflagration entries (whorl before and after); `runCandidate` (#4380 scratch player path) then runs it.

## Tests

- Every refusal pinned: not GM, non-scratch scene, no prefix, bad name, existing name, Party token present, level out of range, bad cell, cap.
- The built actor passes the route's own gates: `kineticState` kineticist with aura on, finite `classDcOf`, `parseTargetedFeat` shape `conflagration`, `fireSourcesOnScene` lists the lit source.
- Fixtures use live shapes (`rollOptions`, the prepared `kineticist.elements` flag, `classDCs`) beside the compendium shapes.

## Calls of mine (for the owner to check)

- Fire element only; other elements need their own feat checks.
- The aura is switched on at build, since the route only reads that state.
- The fire source is a registered spell fire, not a torch token: no token needed and it cleans up with the scene.
- The optional `cell` places the token in the same call.

## Architecture impact

New leaf `scripts/scratch-kineticist.mjs`; refresh `docs/architecture.md` prose and `GROUPS` in the same merge (the generated graph and clusters doc are never edited by the PR).

## Deployment impact

Code module only: the release job bumps the version; a Foundry reload picks it up. No container or host change.

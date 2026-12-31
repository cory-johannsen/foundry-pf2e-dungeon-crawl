# Scratch magus and gunslinger builders for live checks (#4473, #4474)

Refs #4473, #4474, #4441, #4420. Stay open as the trackers.

## Intent

The split/whirlwind Spellstrike reach gate (`resolveSpellstrikePick`) and the gunslinger feat target sites (`executeGunslingerFeat`) of #4441 cannot be driven live: no hook builds a CHARACTER magus or gunslinger, and `grantFixtureItem` takes only a feat, action or spell. Owner rule: a step the verifier cannot complete is a bug. This adds scratch-only builders following #4420's `buildScratchKineticist`, over a shared core.

## Goals / non-goals

- Goals: GM-only scratch builders for a `zz` character magus (#4473) and gunslinger (#4474), plus a reload-state setter, so the verifier can run both feat families from a script.
- Non-goals: other classes, changing real actors, a Spellstrike recharge hook (the game's own Recharge exists), any production behaviour change.

## Current state

- `scratch-kineticist.mjs` (#4420, shipped) already holds the generic machinery: scratch-scene, GM and Party guards; pack lookup and copy; one `Actor.create` that runs no grants and opens no dialog ("strategy B", the verifier's live probe); preset `rulesSelections`; the `zzScratch` flag; undo on a dropped item or failed token; a per-scene record and cleanup.
- A magus's Spellstrike starts charged: `agent-feature-state.mjs` reads "no record" as charged once the combat has started. The builder does not need to charge it.
- A firearm's loaded state in pf2e 8.7.2 is the weapon's `subitems` (ammo items with a quantity), not a flag (`firearm-state.mjs`); a compendium weapon is never loaded.

## Design

1. Shared core: new leaf `scripts/scratch-class-builder.mjs` takes the common code out of `scratch-kineticist.mjs`. Each class module supplies data (item list, presets, level range, extras). `scratch-kineticist.mjs` is refactored onto the core with no behaviour change; its existing tests pin that. The per-scene record and cleanup are shared, so `deleteScratchDungeon` has one hook (the old export name stays as a re-export).
2. New classes read their class features from the class document's own `system.items` map (uuid and level), filtered to level at or below the build level, not from a hand list. The kineticist keeps its tested hand list.
3. `testing.buildScratchMagus(sceneId, { name, level?, cell?, weapons, spells, feats })` (#4473):
   - `weapons`: one or two pack melee weapons, held in different hands (Split Spellstrike needs two).
   - `spells`: `[{ slug, rank? }]`; the builder creates a prepared arcane `spellcastingEntry` and prepares each spell in a slot, so each is a real prepared spell.
   - `feats`: magus class feats from the pack (Split Spellstrike is 10, Whirlwind Spell 20).
   - The Hybrid Study choice is preset. Spellstrike is charged by default.
4. `testing.buildScratchGunslinger(sceneId, { name, level?, cell?, way?, firearms, ammo, feats })` (#4474):
   - `firearms`: `[{ slug, loaded }]`; `ammo`: `{ slug, quantity }`; the firearm is equipped, with the rounds as its subitems when `loaded` is true.
   - The Gunslinger's Way choice is preset by `way` (default `pistolero`, my call).
   - `feats`: gunslinger class feats from the pack.
5. `testing.setScratchFirearmLoaded(actorId, weaponId, loaded)` sets or clears a built firearm's rounds. It accepts only an actor and weapon this family built, recorded and flagged `testFixture`. The mechanism for changing `subitems` is the builder's to check live.
6. Level: omitted `level` defaults to the highest requested feat's level, minimum 1; a feat above the build level is refused. A feat must be a real class feat of that class. Levels 1 to 20.
7. Guards (all builders, as #4420): GM only; `isScratchScene` (flag AND `zz-scratch` prefix); name starts with `zz` and is not taken; no Party member's token on the scene; a per-class per-scene cap; every pack item resolved BEFORE anything is created. An unknown weapon, spell, feat or way is refused with the allowed list in the message. Nothing existing is touched; a refusal throws and creates nothing.
8. Tickets: one spec for both. The core extraction ships with #4473; #4474 depends on it (the reporter marks it `blocked`, as for #4404 to #4407).

## Approaches

1. Chosen: shared core plus per-class entries.
2. Rejected: copy the kineticist file twice (three near-identical builders that drift).
3. Rejected: one generic `buildScratchCharacter(class, ...)`: each class needs its own presets, allowed items and checks, so it becomes a table of special cases with one weak guard.

## Builder probes first (read-only)

As on #4420, a plan's first task is a read-only ops-verifier probe: does one `Actor.create` with these items run no grants and open no dialog for the magus and gunslinger classes; what do the prepared-slot and weapon `subitems` shapes look like in 8.7.2; how does the system itself load and unload a firearm.

## Tests (written first, live-shape fixtures beside the compendium shapes)

- Core: every refusal pinned; the existing #4420 tests pass unchanged.
- Magus: a prepared spell sits in a slot; `readyMeleeStrikeActions` lists both weapons; the picked feats resolve through `findMagusFeat`; a feat above the level is refused.
- Gunslinger: `isLoadable` and `loadedRounds` read the built firearm; `setScratchFirearmLoaded` flips it; `gunslingerFeatNow` finds the feat; the setter refuses a weapon this family did not build.

## Calls of mine (for the owner to check)

- Class features come from the class document, not a hand list.
- The default way is `pistolero`.
- Spellstrike recharge is out of scope; a hook would be a new ticket via the reporter if the verifier needs it.

## Architecture impact

New leaves `scratch-class-builder.mjs`, `scratch-magus.mjs` and `scratch-gunslinger.mjs`; `scratch-kineticist.mjs` now imports the core. Refresh `docs/architecture.md` prose and `GROUPS` in the same merge (the generated graph and clusters doc are never edited by the PR).

## Deployment impact

Code module only: the release job bumps the version; a Foundry reload picks it up. No container or host change.

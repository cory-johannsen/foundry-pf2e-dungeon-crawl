# Id-based spell uuids at the two remaining call sites (#2268)

Refs #2268, #2088, #1105. Date 2026-12-26.

## What exists today

- `scripts/npc-spell-outcome.mjs:439` (`loadSpellOutcomeSupport`) builds `Compendium.pf2e.spells-srd.Item.${e.name}` from each row of `data/npc-spell-equivalents.json`.
- `scripts/npc-random-table.mjs:67` (`parseSpellEffectEntry`) builds the same from the link text in an NPC ability. That text is a 16-character id (the link is already right, and the code marks it unresolvable by name) or a readable spell name (a name-style uuid).
- Foundry resolves `Compendium.<pack>.Item.<id>` by document id only (#2088), so both resolve through the module's slug-index fallback: wasteful, not broken.
- `tests/compendium-uuid-resolve.test.mjs` checks every whole-string `Compendium.pf2e.…` in `data/*.json` is an id that exists in the pack. A uuid built in code is invisible to it.

## Design

1. **`data/npc-spell-equivalents.json` stores the id-based uuid.** Each row gains a whole-string `spellUuid` (`Compendium.pf2e.spells-srd.Item.<id>`). The loader validates its shape, `loadSpellOutcomeSupport` uses it instead of building from the name, and the existing data test then covers it with no change for that part. The plan reads each id from the pinned pf2e 8.7.2 pack.
2. **A new leaf `scripts/spell-uuid.mjs`** exports `spellUuidFor(nameOrSlug)`: an id-based uuid from a name-to-id map built once at `ready` from the `pf2e.spells-srd` index. `loadSpellOutcomeSupport` already runs there and reads the compendium, so the map costs one index read. A name with no match returns null and the existing path (unresolvable) applies, which is today's behaviour for an unknown spell.
3. **`parseSpellEffectEntry`** passes a 16-character id through unchanged and turns a readable name into an id with `spellUuidFor`. An unknown name keeps `resolvable: false`.
4. **No other behaviour change.** The slug-index fallback stays as the safety net for any other caller.

## Tests (data-dependent, skipped when the pf2e checkout is missing, like the existing ones)

- Every equivalents row has an id-based `spellUuid` that exists in the pack.
- `parseSpellEffectEntry` on a name-style link and an id-style link both give an id-based `spellUuid`.
- `spellUuidFor` with a known name, an unknown name and a differently-cased name.
- The whole-scripts scan guards (the `strike-damage-guard` family) run for the new leaf.

## Left out

Other code-built uuids. A grep found only these two spell sites; the plan re-runs it.

## Architecture impact

New leaf `scripts/spell-uuid.mjs` imported by `scripts/npc-random-table.mjs` and `scripts/npc-spell-outcome.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`, `data/`).

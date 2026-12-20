# A data-dependent hash check for every hash-pinned table (#2197)

Refs #2197, #1668, #1909, #2081, #2082. Builds on the Rage table's check (`tests/npc-rage-table.test.mjs`, "every row matches a real pf2e item"), `scripts/npc-prose-table.mjs` (`descriptionHash`) and `tools/lib/pf2e-data-dir.mjs`.

## Problem

#1668 added a data-dependent check to the Rage table: every row's name and hash must be found on a real item in the pinned pf2e packs, so a row whose text pf2e changed fails the tests. The other hash-pinned tables have no such check, so a stale row goes unnoticed (the #1909 drift was found only by regenerating fixtures by hand).

## What was measured (pf2e 8.7.2 packs against `data/`)

56 files carry `descriptionHash` rows: 1,077 rows. 1,067 match a real item of the same name. Of the other 10:

- 9 rows have no `name` field: seven hazard-reaction rows (their `reaction` field names the item), the Vool stake row (`actionName`), and a nested `fixture` copy of a row. Each hash exists on a real item.
- 1 row is genuinely stale: Goblin Song's second entry in `data/npc-check-abilities.json` (`1c98fb1a00239a`). It deliberately pins the pf2e 8.5.0 text (the shared self-ability slice), whose words match the 8.7.2 text (`098abc6aaace61`, Goblin War Chanter) but whose `@Check` markup differs. The ticket said no stale rows exist; this is the one exception, and it is intentional.

## Design

1. **Shared helper** `tools/lib/pf2e-description-hashes.mjs`: reads the pinned packs once (the same `PF2E_DATA_PACKS_DIR` or `~/pf2e-data` resolution and version check as the other tests, `tools/lib/pf2e-data-dir.mjs`) and returns, over every document's and every embedded item's `system.description.value`, a `name -> Set(hash)` map and a set of all hashes.
2. **One test** `tests/hash-pins-match-pf2e.test.mjs` finds every `descriptionHash` row in every `data/*.json` generically (so a new table is covered without being listed), skips nested `fixture` copies, and requires each row to match a real item of its name by hash. The name comes from `name`, else `reaction`, else `actionName`; a row with none of them must match some real item.
3. **`KNOWN_LEGACY_PINS`** (file, hash, reason) for pins that deliberately keep an older text, starting with Goblin Song's 8.5.0 row. The test also fails if an allowlisted pin now matches a real item (so the list cannot rot) or no longer exists.
4. **CI cannot skip silently.** Without a pf2e checkout the test skips locally, as the Rage test does; with `CI` set it fails.
5. **Failure message** names the file, the row (key and name) and the hash, and says what to do: pf2e changed or renamed that item, so re-read its current text, re-review the row against it (the completeness rule), and update `descriptionHash` and the reviewer note; or, for a deliberate older-text pin, add it to `KNOWN_LEGACY_PINS` with its reason.
6. The Rage test keeps its own, tighter per-name check; migrating it onto the helper is a later cleanup.

## Left out

Pins whose hash is not in `data/` JSON (constants in `scripts/`), and re-reviewing the legacy Goblin Song row (a separate decision about the shared fixture slice).

## Owner-review points

The legacy allowlist is the one addition to the ticket's brief. The alternative, deleting the Goblin Song 8.5.0 row, would break fixture tests that still use that text, so the allowlist is chosen with no behavior change.

## Testing

Green on today's data; a doctored hash fails with the message above; an allowlisted pin that now matches fails; a missing checkout skips locally and fails under `CI`. The helper's unit tests use real item shapes (`system.description.value` on both actor-embedded items and top-level documents), not only the compendium shape. The check reads the packs once, adding a few seconds.

## Architecture impact

None.

## Deployment impact

None (tests and tools only).

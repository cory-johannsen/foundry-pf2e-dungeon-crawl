# The transformation audit knows the four modelled Change Shape rows (#2180)

Refs #2180, #1931, #1909, #1077, #2082. Date 2026-12-26.

## Finding

`tests/npc-transformation-coverage.test.mjs:31` tolerates four keys as `PENDING_REGENERATION` (Quasit, Barrow Quasit, Greater Barghest, Kinzaruk) on the premise that regenerating `tests/fixtures/npc-transformation-audit.json` turns them table-clean. That premise is wrong. Regenerating from fresh main against pf2e 8.7.2 in a throwaway worktree gave a byte-identical fixture: 612 groups, none added or removed, no class changes. The four groups stay:

- Quasit: `needs-battleform` (change-shape-stat-block)
- Barrow Quasit: `unsupported` (change-shape-appearance)
- Greater Barghest: `unsupported` (change-shape-appearance)
- Kinzaruk (Fold Form): `needs-battleform` (battle-form-stat-block)

`classifyTransformation` (`tools/audit-transformations.mjs`) returns those classes for any "Change Shape" by name, or any battle-form text, before it reaches `NAMED_CLEAN`, which matches by item name only. The four modelled `assumeForm` entries (#1931) live in `data/npc-prose-abilities.json`, and the audit does not know them, so the test can never pass without the tolerance.

## Design

1. **A hash-keyed reviewed list in the tool**, `NAMED_CLEAN_BY_GROUP`: `"<name>|<descriptionHash>"` to a one-line note. It is checked before the Change Shape and battle-form early returns, so exactly the four reviewed groups become `table-clean` (reason `named-entry`) and every other Change Shape stays unsupported. Each key is the real name and hash from the table's fixture; the plan reads the four hashes.
2. **Regenerate once, in the same PR.** The diff must move only those four rows (counts: `table-clean` 13 to 17, `needs-battleform` 39 to 37, `unsupported` 560 to 558) and the Markdown report; anything else moving fails review.
3. **Remove `PENDING_REGENERATION`** and its branch from `tests/npc-transformation-coverage.test.mjs`, so each of the four keys must be `table-clean` like the rest.
4. **Tool tests:** the four groups classify `table-clean`; a different Change Shape (a different hash) stays `unsupported`; a changed text for one of the four falls back to its old class, so a text change cannot stay silently clean.
5. **#2082 (Turn to Mist drift):** handled by its own ticket; the regeneration showed no drift, which this spec cites.

## Left out

The audits outside the six fixture tools (#2182).

## Architecture impact

None.

## Deployment impact

None (tools, tests and fixtures only).

# Trap placement schema: list the fields #756 added, and test it (#4167)

Refs #4167, #756, #4138, #4140. Stays open as the tracker. Owner-approved design (2026-12-29). A chore: no behaviour change.

## Problem

`data/schema/trap-placement.schema.json` has `entry.additionalProperties: false` and lists `tag`, `minCells`, `trigger`, `textHash` and `reviewer`. It does not list `pack`, `name`, `status` and `reason`, which #756 added to `data/trap-placement.json`. The shipped table has 122 rows: 24 originals with none of them, 90 `off` rows (each with `pack`, `name`, `reason`) and 8 `on` rows (`pack`, `name`, no `reason`). The 98 adventure rows would fail the schema if anything validated them, and nothing does: no test reads the schema.

The runtime validator (`scripts/trap-placement.mjs`, ~55-63) already enforces: `pack` and `name` together with key `rowKey(pack, name)`; `status` on/off; an `off` row has a `reason` over 5 characters; an `on` row (or no `status`) has no `reason`.

## Design

1. Add `pack` and `name` (non-empty strings), `status` (enum `on`/`off`) and `reason` (string, `minLength` 6) to `entry`. `trigger` and `textHash` stay as they are.
2. Mirror the runtime rules: `dependencies` (`pack` requires `name`, `name` requires `pack`); `if status is off then required [reason]`, else `reason` is not allowed (a missing `status` means no `reason`, as the loader treats it).
3. Answer to the ticket's question: `reason` is required when `status` is `off` (matches all 90 rows and the loader).
4. The key format (`<pack>/<name>` for adventure rows, bare name for the base 24) is not in the schema (JSON Schema cannot compare a key to its row); the runtime validator keeps that check and the test runs it.
5. New test `tests/trap-placement-schema.test.mjs`: validates the shipped table against the schema with Ajv (`new Ajv({ allErrors: true, strict: false })`, the repo pattern); runs the runtime validator over every row and asserts both pass; negative cases Ajv must reject (an `off` row without `reason`, an `on` row with `reason`, `pack` without `name`, an unknown field, a bad `status`); a parity case asserts the schema's field list equals the runtime validator's list, so a field added in one place fails.
6. Only `data/schema/trap-placement.schema.json` and the new test change; the data and loader are untouched.

## Architecture impact

None.

## Deployment impact

`data/` and `tests/` change; no behaviour change, a world reload on the next update picks up nothing different.

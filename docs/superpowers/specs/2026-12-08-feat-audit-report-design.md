# Published Feat Audit Report (#1229)

**Issue:** #1229 — publish the ranked audit report of archetype and mythic feats as a docs file. Deferred from #1118.

**Builds on:** `docs/superpowers/specs/2026-10-10-archetype-feat-overrides-design.md` (#1118), `tools/audit-archetype-feats.mjs` (#998, #999), and the `tests/fixtures/*-feat-audit.json` fixtures it writes.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: publish the ranking the tool really computes, with no invented "likely AI value" score.

## Summary

The audit tool classifies action and free-action feats against #947's shapes and writes a JSON fixture per group. Reviewers have to read a 650 KB fixture to see what was skipped and why. This generates a readable Markdown report per group next to the fixture and keeps it from going stale.

## Intent and why

#1118's override authoring draws from this audit. A reviewer approving the override list should be able to see, in `docs/`, which feats were skipped and the reason, without opening a JSON fixture.

## Goals, non-goals, anti-goals

- **Goals:** a committed, readable report per audit group; deterministic output; a test that fails when the report is stale.
- **Non-goals:** a "likely AI value" score; feat description text in the report; changes to how rows are classified or ranked.
- **Anti-goals:** a report that drifts from the fixture; a value column that reads as fact when it is a guess.

## Findings

The tool runs for five groups (archetype-mythic from #998; kineticist, caster, ancestry-skill and magus-gunslinger from #999), writing one fixture per group. Each row already carries the name, slug, cost, Mythic Point cost, outcome and the reason it was skipped. The tool ranks rows by outcome, then cost (cheap first), then slug. The #1118 spec says the audit ranks "by cost, range and likely AI value", but no value field exists; the real ranking is outcome then cost.

## Approaches

1. **Publish the real ranking (chosen).** Outcome, then cost, as the tool computes it.
2. Add a derived value score. Looks closer to the ticket but is a guess presented as data. Rejected by the owner.

## Design

1. **Generator.** `tools/audit-archetype-feats.mjs` gains a pure `renderAuditReport(fixture, group)` returning Markdown. When the tool writes each group's fixture it also writes the report beside it under `docs/audits/`, for all five groups through the same code path.
2. **Contents.** A header with the source line and counts, then one section per outcome in the tool's rank order (override and parses first, then partial, unsupported, and the excluded groups). Each section is a table: feat name, slug, cost, Mythic Point cost, and the reason skipped. No description text and no value column.
3. **Deterministic.** No timestamps and a stable order, so an unchanged fixture renders identical text.
4. **Staleness test.** A test renders each group's report from its committed fixture and compares it to the committed file, failing with the regenerate command if they differ.
5. **Running.** Regeneration still needs `PF2E_SYSTEM_PACKS_DIR` as today; the test needs only committed files.

## Error handling and edge cases

- An empty group renders its header and "no rows".
- Table cells escape pipes and newlines in names and reasons.
- A fixture missing a field renders an empty cell rather than failing.

## Testing

The renderer on a small synthetic fixture (sections, ordering, cell escaping, an empty group); the staleness test over the five real fixtures; a determinism check that two renders match.

## Architecture impact

None. This is a tool and docs, not a `scripts/` file.

## Deployment impact

None.

## Left to the builder

The report file names and the table column order; whether the staleness test lives beside the existing audit tests.

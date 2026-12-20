# Stable feat audit goldens (#2700)

Refs #2700, #1922, #2676, #2180, #2182, #2276, #2251, #1574. Builds on `tools/audit-archetype-feats.mjs` (`toEntry`, `GROUPS`, `renderAuditReport`), `tools/lib/pf2e-data-dir.mjs`, `tools/lib/pf2e-pack-docs.mjs`, `tests/feat-audit-report.test.mjs` and the fixtures under `tests/fixtures/*-feat-audit.json` with their reports in `docs/audits/`.

## Problem

Workers had to hand-edit the magus-gunslinger audit fixture and doc for their one row, because regenerating with the local pf2e data (tag 8.7.2) changes unrelated rows (Magus's Analysis, Sniper's Aim, Drifter's Juke and about 36 others).

## Findings

All five groups were regenerated against the pinned 8.7.2 data in a throwaway worktree and compared row by row with the committed fixtures.

- **Seven rows get renamed slugs.** `toEntry` falls back to a name-derived slug when the document has no `system.slug`, and the checkout's JSON files have none. The fallback turns "Magus's Analysis" into `magus-s-analysis`, while pf2e's own `sluggify` (and the live compiled packs the committed fixtures came from) drops the apostrophe: `maguss-analysis`. The module's code uses the apostrophe-less slugs (`MAGUS_ANALYSIS_SLUG`, `snipers-aim`). The seven rows are Magus's Analysis, Sniper's Aim, Drifter's Juke, Drifter's Wake, Pistolero's Challenge, Raconteur's Reload and Whirlpool's Pull. They reclassify two rows from override to unsupported, so the counts change for no real reason. With the fallback fixed to pf2e's rule the Magus/Gunslinger regeneration is identical to the committed one except for descriptions.
- **Descriptions differ only in link form.** The checkout stores `@UUID[...Item.d5I6018Mci2SWokk]{Leap}` where the committed text has `...Item.Leap`: 35 Magus/Gunslinger rows differ in text with the same meaning. `descriptionHash` hashes the rendered plain text, so reviewed-entry pins are unaffected (the plan confirms it with a hash comparison).
- **Kineticist and Caster:** no outcome change and no field change beyond descriptions.
- **Real 8.7.2 changes:** Archetype/Mythic has 21 new feats (for example Foeseeker Stance, Condemn Soul, Abrasive Drag, Call Hellfire), one outcome change (`cut-the-bonds` unsupported to partial) and three `spendsMythicPoints` changes. Ancestry/Skill has three new feats (Spit Take, Distracting Pratfall, Fey Prankster).

## Design

1. **Fix the slug fallback** to pf2e's `sluggify` rule (remove `'` and `’`, then slug), in the one place the audit tools share (`toEntry`).
2. **Regenerate the goldens in one dedicated PR** against the pinned 8.7.2 data: all five groups, the fixtures and the `docs/audits/*.md` reports. The PR description lists the one-time description churn, the 24 new rows and the changed fields, each classified.
3. **Review the real changes.** The 24 new feats and the changed `cut-the-bonds` row get their audit outcome read once. An outcome that offers a new automated feat (override or parses) goes through the reporter as its own ticket, so the regeneration PR changes no behaviour.
4. **Make hand edits unnecessary.** A new test regenerates each group in memory from the pinned data directory and compares it to the committed fixture, skipped when the data is missing like the other pf2e-data tests (CI fetches the same tag). A worker whose row changed regenerates with the tool, and drift fails CI naming the row's slug.
5. **Left out.** The other audit tool families' fixtures (#2180, #2182) and the 37 allowlisted test readers (#2676).

## Owner-review points

The regeneration PR carries a one-time diff of about 1,100 changed fixture lines, kept as one PR as the ticket asks. The new test makes CI read the whole feats and actions packs, a few seconds more per run.

## Testing

The slug fallback matches pf2e's `sluggify` on apostrophes, curly apostrophes and punctuation (the seven names as cases); a document with `system.slug` keeps it; the regeneration test passes on the regenerated fixtures and fails on a fixture with an edited row. Fixtures carry checkout-shaped docs (no `system.slug`) and live-shaped docs (with it).

## Architecture impact

None.

## Deployment impact

`tools/` and `tests/` changes only; no restart.

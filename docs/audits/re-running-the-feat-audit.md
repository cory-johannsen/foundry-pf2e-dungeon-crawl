# Re-running the feat audit

The owner invokes this procedure at a level-up or when a character joins Monday Night Abominations. The published table is `docs/audits/monday-night-abominations-feat-audit.md`; the method is in its spec, `docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md` (#2569).

1. Read the world's actors read-only, through the `foundry-rest` skill's read-only queries or an owner-supplied export. Never write to the world.
2. List the distinct feat-type items across the characters.
3. Classify each in the spec's order: System, Module, Note only, Not combat, Gap. For Module, search `scripts/` and `data/` for the module's handling and name the file.
4. Diff the result against the published table. For each new gap, send the reporter a File request that cites the pack text and the row; the reporter files the ticket.
5. Add the new rows, with their ticket numbers, to the published table, update the Result counts, and rerun `npx vitest run tests/monday-night-feat-audit.test.mjs`. The test's expected counts are literals; update them with the table.

Both human-controlled and AI-controlled automation are checked: for a human player the feat must be prompted and rolled, for an AI-controlled player it must be offered as a candidate.

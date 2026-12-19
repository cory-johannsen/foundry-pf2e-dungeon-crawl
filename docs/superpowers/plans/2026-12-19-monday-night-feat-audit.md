# Monday Night Abominations Feat Audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish the feat audit for the five Monday Night Abominations characters as a committed document with the gap tickets linked, plus the documented procedure for re-running it.

**Architecture:** Docs and one doc-consistency test. The audit itself and its classification are already done and written in the spec; the gap tickets already exist and are shipped or at `verification` (so this plan files none). No `scripts/`, `data/` or `module.json` change.

**Tech Stack:** Markdown, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md` (#2569)

## Global Constraints

- The spec's table is the authority: 51 distinct entries; statuses 28 System, 10 Module, 6 Not combat, 7 Gap (Mountain Stance counts as System).
- A row is never reclassified in this plan; a Gap row links its ticket and keeps the status it had at audit time (the ticket carries the live state).
- The roster read was read-only; the plan reads no world and writes no world data.
- No version edits; docs and tests only. This is a docs-and-tests PR: `tests/` is a non-docs path, so the merge-time job versions it as a runtime/tooling change, per CLAUDE.md.

## Gap tickets (already filed; the plan links, never files)

| Feat | Ticket |
|---|---|
| Devoted Guardian | #2586 |
| Mountain Stance (module-side additions) | #2587 |
| Battle Medicine | #2588 |
| No Cause for Alarm | #2589 |
| Panic the Dead | #2590 |
| Remorseless Lash | #2591 |
| Cat Fall | #2592 |
| Monster Hunter | #2593 |

## Live data shape (per field)

None: this plan reads no actor, item or spell data. The roster and feat shapes were read by the specifier from the world database (spec, Roster); each gap ticket's own plan checked its live shapes.

## Review Focus

- A table row that loses a column when the Ticket column is added (a note containing `|`): the test counts cells per row. Task 2.
- A Gap row with no ticket link. Task 2.
- The counts in the doc drifting from the table. Task 2.

---

### Task 1: The audit document

**Files:**
- Create: `docs/audits/monday-night-abominations-feat-audit.md`

- [x] **Step 1:** Create the document with: a title, a one-paragraph scope (the five characters and levels as in the spec's Roster, the owner's request date 2026-12-12, the pf2e 8.7.2 source), the spec's Method section condensed to the five statuses, the spec's audit table copied verbatim with one added last column `Ticket` (the Gap-ticket table above for the eight rows named there, empty elsewhere), the Result paragraph (the spec's, without the arithmetic-slip history sentence), and a link to the spec. State in the document that ticket states live on the tickets.
- [x] **Step 2:** Follow the `docs/audits/` house style (see an existing report such as `docs/audits/kineticist-feat-audit.md`: headings, no timestamps, trailing newline).
- [x] **Step 3: Commit** `docs(#2569): publish the Monday Night Abominations feat audit`.

### Task 2: A consistency test

**Files:**
- Test: `tests/monday-night-feat-audit.test.mjs` (create)

**Interfaces:**
- Reads `docs/audits/monday-night-abominations-feat-audit.md`; parses the Markdown table whose header row begins `| Feat |`.

- [x] **Step 1: Write the test** (red until Task 1's file exists, so write it first): the table has 51 rows and every row has 8 cells; the Status column tallies to `{ System: 28, Module: 10, "Not combat": 6, Gap: 7 }`; every Gap row, and the Mountain Stance row, has a `#\d{4}` ticket in its last cell; every other row's ticket cell is empty; the Result paragraph in the document states the same four counts; no feat name appears twice.
- [x] **Step 2: Run:** `npx vitest run tests/monday-night-feat-audit.test.mjs`, expect FAIL before Task 1's document exists, PASS after.
- [x] **Step 3: Commit** `test(#2569): keep the feat audit table consistent`.

### Task 3: The re-run procedure

**Files:**
- Create: `docs/audits/re-running-the-feat-audit.md`

- [x] **Step 1:** Write the procedure the spec describes for the owner to invoke at a level-up or when a character joins: (1) read the world's actors read-only (via the `foundry-rest` skill's read-only queries or an owner-supplied export; never write); (2) list the distinct feat-type items across the characters; (3) classify each in the spec's order (System, Module, Note only, Not combat, Gap), searching `scripts/` and `data/` for module handling; (4) diff against the published table and send the reporter a File request for each new gap, citing the pack text and row; (5) add the new rows to the published table and rerun the consistency test. Link the spec and note that human-controlled and AI-controlled automation are both checked (prompted and rolled for a human, offered as a candidate for an AI).
- [x] **Step 2: Commit** `docs(#2569): how to re-run the feat audit`.

### Task 4: Gate and PR

- [x] **Step 1:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/monday-night-feat-audit.test.mjs` expect green (no `scripts/` change, so the scan guards are unaffected).
- [x] **Step 2:** Open the PR, `Refs #2569, stays open` (no closing keyword), automerge with explicit `--subject/--body`, ticket to `in review`. Deployment impact: none. #2569 stays open as the tracker until the gap tickets #2586 to #2593 are verified; the verifier closes it then. (skipped: no push or PR in this run, left to the dispatcher)

## Self-review

Spec Method and table: Task 1; Result and Gap tickets: Tasks 1 and 2; Re-running: Task 3; deployment none. Spec item "a script that reads the roster may be committed under `tools/` if the owner wants it" has no task (see review notes).

## Review notes

- A roster-reading script under `tools/` is not in this plan. The spec leaves it to the owner; if wanted, the reporter files it as its own ticket.
- Every gap ticket was already filed and built before this plan, so the audit's Gap statuses are historical. The document records that.

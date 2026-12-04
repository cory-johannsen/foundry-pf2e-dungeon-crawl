# NPC Self-Parse Full Audit and Widening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the 711-row self-parse snapshot test into a golden-audit ratchet with classified remainder, widen `scripts/npc-self-parse.mjs` for a capped batch of real gaps, and ticket every remaining gap shape.

**Architecture:** A pure audit module `tools/npc-self-audit.mjs` (row builder, ordered remainder classifier, audit builder, ratchet check) is imported by `tests/npc-self-parse-coverage.test.mjs`, which regenerates `tests/fixtures/npc-self-ability-audit.json` under `UPDATE_NPC_SELF_AUDIT=1` (mirrors #935's `tests/npc-ability-parse-coverage.test.mjs`). The classifier reuses the other NPC parsers and `matchProseEntry` exactly as `tools/audit-prose-abilities.mjs` does. Widenings are hand-verified additions to the closed grammar in `scripts/npc-self-parse.mjs`.

**Tech Stack:** Node ESM (`.mjs`), vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-npc-self-parse-full-audit-design.md`

## Global Constraints

- PF2e rules as written (Player Core / GM Core / Monster Core / Bestiary) are the source of truth for every widened ability; no house rules.
- Parsing stays all-or-nothing: never offer an ability the grammar models only partly.
- The slice stays the 711 rows of `tests/fixtures/npc-self-ability-slice.json`; do not change which creatures or packs are in it.
- Widening batch is capped at 8 ability names (the planner-chosen cap is kept at 8; fewer is fine).
- Golden file is deterministic: no timestamps, ordering by slice order; ranked remainder by `creatureCount` desc then name.
- Patch bump of `module.json` `version` (currently 0.131.5; take the next unused patch at merge time, never reuse). Minor bump only if a widening changes the parser's public vocabulary.
- Architecture impact: none unless a widening adds an import edge to `scripts/npc-self-parse.mjs`; if so run `update-architecture-docs` in the same PR. Deployment impact: none (no `tools/agent-service/` change).
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`. Regeneration needs no pf2e install (the slice fixture is committed).

## Review Focus

- A parser that throws on a row during classification: treated as "not matched", never a test crash (Task 1 test).
- A row claimed by two handlers (e.g. a Save parser and the prose table): `handledElsewhere` lists every handler, order-independent (Task 1 test).
- A new gap shape appearing after a parser change: coverage test fails until it has a `ticket` (Task 3 test).
- An offered row whose `describeNpcSelfAbility` summary silently changes: ratchet reports `changed:` (Task 2 test).
- Two rows with the same ability name but different text: separate audit rows, one remainder group (Task 2 test).

---

### Task 1: Remainder classifier

**Files:**
- Create: `tools/npc-self-audit.mjs`
- Test: `tests/npc-self-audit.test.mjs`

**Interfaces:**
- Produces:
  - `handlersFor(item: object, proseEntries: object[]): string[]` — sorted names of other parsers that claim `item`: any of `summon`, `save`, `movement`, `trample`, `strikePlus` (via `parseSummonAbility`, `parseSaveAbility`, `parseMovementAbility`, `parseTrample`, `parseStrikePlusAbility`, each wrapped in try/catch → not matched) plus `prose` when `matchProseEntry(proseEntries, item).entry` is non-null.
  - `classifyRemainder(item: object, proseEntries: object[]): { shape: string, blockedBy: string | null, handlers?: string[] }` — for a row `parseSelfAbility` does not offer. Ordered: `handledElsewhere` (handlers non-empty; `blockedBy: null`, `handlers` set) → `strikeRider` → `notSelfBuff` → gap shapes → `unclassified` (`blockedBy: null`).
  - `GAP_SHAPES: readonly string[]` — the gap shape names (those needing a ticket); `NON_GAP_SHAPES = ['handledElsewhere','strikeRider','notSelfBuff']`.

- [x] **Step 1: Pull the real remainder to design the pattern table.** Write a throwaway script in the scratchpad (not committed) that loads the slice, keeps rows where `parseSelfAbility(entry.item) === null`, drops those with `handlersFor` non-empty, and prints name + rendered text (`renderPlain`) grouped by name with counts. Read the top ~40 groups and the glossary-stub shape (Grab, Improved Grab, Knockdown, Rend, Throw Rock) to decide the ordered pattern table. Expected gap shapes (spec examples; settle from data): `requirementPredicate`, `conditionalRider`, `statefulResource`, `multiStep`, `characterLinkedEffect`, `unmodeledTarget`.
- [x] **Step 2: Write failing tests** in `tests/npc-self-audit.test.mjs` using real slice rows looked up by `entry.actor`/`entry.name` (from `tests/fixtures/npc-self-ability-slice.json`):
  - one real row per shape asserting `classifyRemainder(row.item, prose).shape` equals it (rows chosen in Step 1; include Rage on the ragewight → `characterLinkedEffect`, Grab or Knockdown → `strikeRider`);
  - `handledElsewhere`: a row that `parseSaveAbility` claims returns `{ shape: 'handledElsewhere', handlers: ['save'] }`;
  - ordering: a synthetic item claimed by both a parser and a prose entry returns both handlers sorted, same result with the prose list reversed;
  - a handler that throws (monkeypatch via a malformed item `{ type: 'action', system: null }`) yields no handler and no exception;
  - no real not-offered slice row classifies as `unclassified` (this is the guard; it fails until the table is complete).
- [x] **Step 3: Run** `npx vitest run tests/npc-self-audit.test.mjs` — Expected: FAIL (module missing).
- [x] **Step 4: Implement** `handlersFor`, `classifyRemainder`, `GAP_SHAPES` in `tools/npc-self-audit.mjs`. Pattern table is an ordered array of `{ shape, test(text, item) , blockedBy }` over `renderPlain(item.system.description.value)` plus traits; first match wins. Iterate against Step 1's data until no row is `unclassified`. Each `blockedBy` is a one-line capability name.
- [x] **Step 5: Run the test** — Expected: PASS.
- [x] **Step 6: Commit** `git add tools/npc-self-audit.mjs tests/npc-self-audit.test.mjs && git commit -m "#1024: self-parse remainder classifier"`

### Task 2: Audit builder and ratchet

**Files:**
- Modify: `tools/npc-self-audit.mjs`
- Test: `tests/npc-self-audit.test.mjs`

**Interfaces:**
- Consumes: `classifyRemainder`, `GAP_SHAPES` (Task 1); `parseSelfAbility`, `describeNpcSelfAbility` from `scripts/npc-self-parse.mjs`.
- Produces:
  - `auditRow(entry, proseEntries): { creature, ability, family: string|null, summary: string|null, shape?: string, blockedBy?: string|null, handlers?: string[] }` — offered rows: `family` + `summary` (`describeNpcSelfAbility(descriptor)`), no `shape`; not-offered rows: `family: null`, `summary: null`, plus `classifyRemainder` fields.
  - `buildAudit(rows, tickets: Record<string,number> = {}): { offeredCount, notOfferedCount, familyCounts, shapeCounts, remainder: { ranked: {ability, creatureCount, shape, blockedBy, ticket?}[] }, shapeTickets: Record<string,number>, rows }`. `ranked` groups not-offered rows by ability name (first row's shape), sorted by `creatureCount` desc then name; `shapeCounts` and `familyCounts` have sorted keys; `shapeTickets` echoes `tickets` for shapes present.
  - `ratchetViolations(liveRows, goldenRows, floor): string[]` — `lost: <creature>: <ability>` (golden offered, live not), `changed: ...` (summary differs), `offered count N < floor`.

- [x] **Step 1: Write failing tests**: (a) `auditRow` on a real offered selfHeal row has `family`, non-null `summary`, no `shape`; on a not-offered row has `shape`; (b) two rows with the same ability name, different creatures, make one `ranked` group with `creatureCount: 2`; (c) `buildAudit(rows)` called twice gives byte-identical `JSON.stringify` (determinism); (d) ratchet: dropping an offered row yields `lost:` and (when it crosses the floor) `offered count`; altering a summary yields exactly `changed: ...`.
- [x] **Step 2: Run** the test file — Expected: FAIL.
- [x] **Step 3: Implement** the three functions in `tools/npc-self-audit.mjs` (same structure as `auditRow`/`buildRemainder`/`buildAudit`/`ratchetViolations` in `tests/npc-ability-parse-coverage.test.mjs`).
- [x] **Step 4: Run** — Expected: PASS.
- [x] **Step 5: Commit** `git commit -am "#1024: self-parse audit builder and ratchet"`

### Task 3: Wire the coverage test, golden file, floor

**Files:**
- Modify: `tests/npc-self-parse-coverage.test.mjs`
- Create: `tests/fixtures/npc-self-ability-audit.json` (generated)

**Interfaces:**
- Consumes: Task 2 exports; prose entries via `validateProseTable(JSON.parse(readFileSync('data/npc-prose-abilities.json'))).entries` from `scripts/npc-prose-table.mjs` (sync; do not call `loadProseAbilityTable`, which uses `fetch`).
- Produces: `MIN_OFFERED_COUNT = 93` constant; env flag `UPDATE_NPC_SELF_AUDIT`; golden file.

- [x] **Step 1: Extend the test file** (keep the existing 711 / family-count / snapshot tests): add the header comment describing the regenerate command (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`) and `MIN_OFFERED_COUNT`; build `liveRows`; regenerate branch writes `buildAudit(liveRows, existingTickets)` where `existingTickets` comes from the current golden's `shapeTickets` (empty object if the file is missing); add tests:
  - golden matches live row-for-row and `buildAudit(liveRows, golden.shapeTickets)` deep-equals golden (freshness);
  - `golden.offeredCount >= MIN_OFFERED_COUNT` and `ratchetViolations(liveRows, golden.rows, MIN_OFFERED_COUNT)` is `[]`;
  - no row has `shape: 'unclassified'`;
  - every shape in `GAP_SHAPES` with `shapeCounts[shape] > 0` has a numeric `golden.shapeTickets[shape]`;
  - `offeredCount + notOfferedCount === 711`.
- [x] **Step 2: Generate** `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`. The ticket-guard test fails by design until Task 5; all others must pass. Review the golden: `offeredCount` 93, `familyCounts` matches the existing 26/6/44/7/5/4/1 assertions.
- [x] **Step 3: Commit** `git add -A tests tools && git commit -m "#1024: golden audit, ratchet floor 93"` (the ticket-guard test is expected red at this commit only; do not push before Task 5).

### Task 4: Widening batch (up to 8 ability names)

**Files:**
- Modify: `scripts/npc-self-parse.mjs`
- Test: `tests/npc-self-parse.test.mjs` (or the existing parser test file for this module; locate with `ls tests | grep self-parse`), `tests/npc-self-parse-coverage.test.mjs`

**Interfaces:**
- Consumes: golden `remainder.ranked` (gap shapes only).
- Produces: widened grammar (a new requirement predicate or recognized phrase per ability, whole or not at all); higher `offeredCount`.

Repeat Steps 1-6 for each candidate, taken in `ranked` order (gap shapes only), stopping at 8 offered ability names or when no further candidate fits. Candidates that need new state, tracking, or a new subsystem are skipped (they stay ticketed in Task 5), not partly implemented. Likely top names (Drink Blood, Consume Flesh, Rage, Wicked Bite, Drink Essence, Death Gasp) are expected to mostly fail the fit test; do not force them.

- [x] **Step 1: Fit check.** Read the ability's real compendium text (all slice rows with that name) and its PF2e rule (Monster Core / Bestiary). Decide fit: closed grammar + predicate set or a small self-contained extension, whole. If not, skip and note the reason for Task 5.
- [x] **Step 2: Write failing tests** naming the reviewer and source book in a comment: positive test parsing the real slice item and asserting `family` and key `params`; near-miss negative test (a one-word-different text → `null`); a rules citation comment.
- [x] **Step 3: Run** them — Expected: FAIL.
- [x] **Step 4: Implement** the extension in `scripts/npc-self-parse.mjs` (signatures of existing helpers such as `parseRequirementClause` unchanged unless needed; add, don't rewrite).
- [x] **Step 5: Regenerate** `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`; confirm only the widened rows moved from not-offered to offered and no existing row's `summary` changed. Update the family-count assertion and the "711 / N offered" test title to the new numbers, and raise `MIN_OFFERED_COUNT` to the new `offeredCount`.
- [x] **Step 6: Run** the full parser tests `npx vitest run tests/npc-self-parse*.test.mjs tests/npc-self-audit.test.mjs` — Expected: PASS apart from the Task 3 ticket guard. Commit `#1024: offer <ability name>`.

**Outcome (worker-3):** zero widenings. Fit check over the golden `ranked` gap rows and a probe (re-parse each not-offered row with its Requirements/Trigger/Frequency block removed) found no ability the closed grammar can take whole: every near-miss needs state or evaluator support the module lacks (action history, regeneration/form state, held-weapon hands, corpse/grab target state, a character-formula effect, an unlimited-duration effect), or is a deliberate #934 exclusion (Hobgoblin Phalanx "protects their allies", pinned by an existing test; Close Ranks' effect item is absent from the local pf2e data, so its numbers are unverifiable). Skipped candidates are named in the shape tickets (Task 5). `MIN_OFFERED_COUNT` stays 97.

If any widening adds an import to `scripts/npc-self-parse.mjs`, run the `update-architecture-docs` skill in this task.

### Task 5: Ticket every remaining gap shape, final regenerate

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` (regenerated), `tools/npc-self-audit.mjs` only if the regenerate must read tickets from a map

**Interfaces:**
- Consumes: final golden `shapeCounts`/`ranked` for gap shapes.
- Produces: `shapeTickets` filled in the golden file.

- [x] **Step 1:** For each gap shape with `shapeCounts > 0`, file one GitHub issue (`gh issue create`): list the abilities and creature counts in that shape, name the missing capability, link `tests/fixtures/npc-self-ability-audit.json`, label `enhancement`. Include any widening candidate skipped in Task 4 under its shape with the reason. Record the issue number per shape.
- [x] **Step 2:** Make the regenerate take tickets: add the shape→issue map to the existing golden's `shapeTickets` (edit the JSON by hand to add them, then run the regenerate so `ranked[].ticket` and `shapeTickets` are rewritten consistently; the regenerate preserves `shapeTickets` per Task 3).
- [x] **Step 3: Run** `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`, then plain `npx vitest run tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs` — Expected: all PASS including the ticket guard.
- [x] **Step 4:** Run the whole suite `npm test`; Expected: PASS.
- [x] **Step 5: Commit** `git commit -am "#1024: ticket remaining gap shapes in the golden audit"`.

### Task 6: Version bump and PR

**Files:**
- Modify: `module.json`

- [x] **Step 1:** Bump `version` by one patch above the highest on `origin/main` (re-fetch first; never reuse).
- [x] **Step 2:** Open the PR with `gh pr create`, automerge per project rules; merge with the project's usual squash. Per the issue-status rules, apply `in progress` only for the worker; no `verification` label is needed (no live behaviour beyond tests) unless a widened ability changes in-game AI choices, in which case keep the issue open at `verification` with an explicit `--subject/--body` merge.
- [x] **Step 3:** Comment the PR number, final `offeredCount`, and filed shape tickets on #1024.

## Self-review notes

- Spec coverage: audit file (Tasks 2-3), classifier shapes incl. `unclassified` guard (Task 1/3), ratchet floor and lost/changed (Task 2/3), capped batch with citations (Task 4), per-shape tickets and ticket guard (Task 5), determinism test (Task 2), handler-order and throwing-parser edge cases (Task 1), tickets filed before final regenerate (Task 5). Spec's "classifier location" left to builder: chosen `tools/npc-self-audit.mjs`.
- Deployment impact: none. Architecture impact: none unless Task 4 adds an import edge.

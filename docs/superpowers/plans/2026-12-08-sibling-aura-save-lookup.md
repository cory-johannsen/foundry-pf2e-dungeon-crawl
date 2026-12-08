# Sibling-Aura Save and DC Lookup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a reviewed aura-linked entry opt in (`siblingSave`) to reading its save type and DC from the creature's same-named sibling item when the ability text has no inline `@Check`, so #1773's entries become reachable. No entry opts in here.

**Architecture:** Pure helpers in `scripts/npc-aura-linked-abilities.mjs` find the opted-in entry and resolve the sibling's first inline check; `parseSaveAbility` in `scripts/npc-ability-parse.mjs` calls them only when the ability has zero inline `@Check`s and substitutes a synthetic check (save type and DC only) for the one it would have read. Everything after that point is unchanged, so the entry's hand-written outcomes build the descriptor exactly as for an inline check.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-sibling-aura-save-lookup-design.md` (#1788)

## Global Constraints

- Opt-in only: `siblingSave: true` (optional `siblingName`, which overrides the name read from the text) on an `AURA_LINKED_ABILITIES` entry. The existing four entries and the Petrifying Gaze entry do not change; no #1773 entry is added.
- Runs only when the ability has no inline `@Check` at all. An ability with any inline check behaves exactly as before.
- Takes the sibling's save type and DC only; never its outcome text, traits, or options. The sibling's save type must equal the entry's `save`; a basic save is refused; a missing sibling, no inline check, a check with no DC, or a save-type mismatch returns null (the ability is not offered). Never a guessed DC.
- Several same-named siblings: the first with an inline check wins. A shared text with different sibling DCs resolves per creature.
- `parseSaveAbility(item, { siblings } = {})`: `siblings` defaults to `item.actor?.items`, else `item.parent?.items`; the ~11 existing callers pass nothing.
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code and tools only; no `tools/agent-service/` change, no `ops` ticket. No live playtest (no entry ships, so nothing changes in play until #1773); the worker closes #1788 by hand after merge ("Refs #1788" only in the PR body).

## Architecture impact

None. No file gains or loses an import (`npc-ability-parse.mjs` already imports `npc-aura-linked-abilities.mjs`; the helper receives `parseCheck` as an argument so no cycle is added), so `update-architecture-docs` is not needed.

## Planner decisions

- **Helper shape:** `resolveSiblingCheck(item, plainText, siblings, { parseCheck, entries })` returns `{ ok: true, check, entry } | { ok: false, reason }`; `parseCheck` is passed in from `npc-ability-parse.mjs` (it is not exported there) to avoid a circular import. `entries` defaults to `AURA_LINKED_ABILITIES` and exists so tests can inject a synthetic opted-in entry.
- **Test injection in the parser:** `parseSaveAbility(item, { siblings, auraEntries })`; `auraEntries` is test-only dependency injection (the repo's existing `deps` idiom), threaded to both the sibling lookup and `findReviewedEntry` (`findAuraLinkedAbility` gains an optional fourth `entries` parameter). Production callers never pass it.
- **Sibling name:** `siblingName` if the entry has one; otherwise the phrase after "save against" in the plain text, up to the next `.`, `,` or `;`, lowercased and trimmed, and if it contains a possessive ("the bandersnatch's confusing gaze") only the part after the last `'s `. Matching a sibling item is case-insensitive on `item.name`. Anguished Flame's text says "solar fare" while the item is "Solar Flare": it needs `siblingName` in its #1773 entry.
- **Synthetic check:** `{ type, dc, basic: false, traits: [], overrideTraits: false, options: [] }`, so `rollOptions` is `[]` and the descriptor's traits are the item's own (the sibling's `area-effect` and `inflicts:` options are not copied).
- **Audit reasons:** `resolveSiblingCheck` reasons are exactly `"siblingNameUnreadable"`, `"siblingMissing"`, `"siblingNoCheck"`, `"siblingNoDc"`, `"siblingSaveMismatch"`, `"siblingBasic"`. `parseSaveAbility` still returns null for them (no new descriptor field); the audit tool can call `resolveSiblingCheck` itself when it wants the reason.
- **Gated abilities still refused:** an item with a Requirements or Trigger line is refused by the existing gate (`gated`) before and after this change. #1773's Anguished Flame has a Requirements line, so its entry needs a gate answer from the specifier (not decided here).

## Review Focus

- A shared text with two creatures whose sibling DCs differ gives two different DCs (Task 2 test).
- An ability with an inline check never enters the sibling path, even when an opted-in entry names it (Task 2 test).
- A sibling whose check has no DC, a basic-save sibling, a wrong-save-type sibling and a missing sibling each yield null, never a guessed DC (Tasks 1, 2 tests).
- The sibling's `area-effect` and `inflicts:` options and traits do not leak into the descriptor (Task 2 test).
- A Foundry `Collection` of items (not an array) as `item.actor.items` works (Task 2 test).

### Task 1: Pure helpers

**Files:**
- Modify: `scripts/npc-aura-linked-abilities.mjs`
- Test: `tests/npc-aura-linked-abilities.test.mjs`

**Interfaces:**
- Produces:
  - `findAuraLinkedAbility(item, plainText, saveType, entries = AURA_LINKED_ABILITIES)`: unchanged behaviour, optional fourth parameter.
  - `export function siblingNameFromText(plainText: string): string | null`.
  - `export function findSiblingSaveEntry(item, plainText, entries = AURA_LINKED_ABILITIES): entry | null`: the first entry with `siblingSave === true` whose `name` equals `item.name` and whose every `verifiedText` string is in the whitespace-collapsed text (save type is not compared here).
  - `export function resolveSiblingCheck(item, plainText, siblings, { parseCheck, entries }): { ok: true, check, entry } | { ok: false, reason }` where `siblings` is any iterable of items (`Array.from` is applied); returns `{ ok: false, reason: "noEntry" }` when no entry opts in (the caller treats that as "not applicable", not an audit failure).

- [ ] **Step 1: Write the failing tests:** `siblingNameFromText("The target must immediately attempt a Will save against feel the blades. After attempting")` is `"feel the blades"`; `"... against the bandersnatch's Confusing Gaze. After"` is `"confusing gaze"`; text with no "save against" is null; `findSiblingSaveEntry` returns null for the nine entries shipped today (the four Focus Gaze, four Focus Beauty and Petrifying Gaze entries; name them in the test so #1773's later opted-in entries do not break it) and returns a synthetic `{ name: "Focus Gaze", save: "will", siblingSave: true, verifiedText: ["against feel the blades"] }` when the item matches; a changed verified text returns null; `resolveSiblingCheck` with a sibling `{ name: "Feel the Blades", system: { description: { value: "...@Check[will|dc:17|options:area-effect]..." } } }` and the real `parseCheck` returns `ok: true` with `check.dc === 17`, `type "will"`, `options []`; `siblingName` on the entry overrides the text ("solar fare" text, sibling "Solar Flare"); name match is case-insensitive; each failure returns its reason: no phrase → `siblingNameUnreadable`, no same-named item → `siblingMissing`, same-named item without an inline check → `siblingNoCheck`, `@Check[will]` with no dc → `siblingNoDc`, sibling `fortitude` vs entry `will` → `siblingSaveMismatch`, `@Check[will|dc:17|basic]` → `siblingBasic`; with two same-named siblings the first that has an inline check is used; a `Map.values()` iterable works as `siblings`. Because `parseCheck` is private to `npc-ability-parse.mjs`, tests pass a minimal local stand-in for the helper-only cases and use the real parser in Task 2.
- [ ] **Step 2: Run** `npx vitest run tests/npc-aura-linked-abilities.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the three functions and the optional `entries` parameter in `scripts/npc-aura-linked-abilities.mjs`; document `siblingSave`/`siblingName` in the file header comment.
- [ ] **Step 4: Run** the same command → PASS (all existing tests still pass).
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1788: sibling-save helpers for the aura-linked table"`

### Task 2: parseSaveAbility integration

**Files:**
- Modify: `scripts/npc-ability-parse.mjs` (`parseSaveAbility` ~914-931, `findReviewedEntry` ~893)
- Test: `tests/npc-ability-parse-sibling-save.test.mjs`

**Interfaces:**
- Consumes: `resolveSiblingCheck`, `findAuraLinkedAbility(..., entries)` (Task 1).
- Produces: `parseSaveAbility(item, { siblings, auraEntries } = {})`. When `checks.length === 0`, it resolves `siblings ?? item.actor?.items ?? item.parent?.items ?? []` through `resolveSiblingCheck(item, renderPlain(html), siblings, { parseCheck, entries: auraEntries })`; on `ok: true` it sets `checks = [result.check]` and carries on; on any failure it returns null. When `checks.length > 0` nothing changes. `findReviewedEntry` accepts `{ auraEntries }` and passes it to the aura-linked lookup.

- [ ] **Step 1: Write the failing tests** with a synthetic opted-in entry (`auraEntries`) shaped like a Mothman-style gaze (`name "Focus Gaze"`, `save "will"`, `siblingSave: true`, `verifiedText` from the item, a small `descriptor` with `degrees` via the same `failures` shape as the real table: copy the minimal literal) and synthetic items with the real description style ("... must immediately attempt a Will save against feel the blades. ..."): the sibling's DC 17 becomes `descriptor.dc` and `descriptor.save` is `"will"`; the same item text on two creatures whose sibling DCs are 17 and 31 yields 17 and 31; `rollOptions` is `[]` and no `area-effect` leaks even when the sibling's check has `options:area-effect,inflicts:frightened`; the entry's outcomes drive `degrees`/`greater`, `family` is `"auraLinked"` and `mode` is `"auto"`; with the sibling passed explicitly as `{ siblings: [...] }` and again as `item.actor.items` being a `Map`-backed collection (`{ [Symbol.iterator]: ... }`) the result is the same; every failure (no sibling, sibling without check, no DC, basic, save mismatch) returns null; an item with an inline `@Check` plus an opted-in entry of the same name parses exactly as it does without the entry (compare to the no-entry result); without `auraEntries` and without siblings every real slice row classifies as before: run `tests/npc-ability-parse-coverage.test.mjs` and `tests/npc-aura-linked-abilities.test.mjs` unchanged and green; the Requirements-gated item is still refused.
- [ ] **Step 2: Run** `npx vitest run tests/npc-ability-parse-sibling-save.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the integration; keep `check` as a `let`-free derived value by computing `checks` once before the existing `const check = checks[0]`.
- [ ] **Step 4: Run** the new test, then `npx vitest run tests/npc-ability-parse.test.mjs tests/npc-ability-parse-coverage.test.mjs tests/npc-aura-linked-abilities.test.mjs tests/aura-linked-save.test.mjs` → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1788: read the save and DC from a sibling item for opted-in aura-linked entries"`

### Task 3: Audit tool and gate

**Files:**
- Modify: `tools/audit-prose-abilities.mjs` (`recognized`), `module.json`

- [ ] **Step 1:** Change `recognized(item)` to `recognized(item, siblings)` and pass `{ siblings }` to `parseSaveAbility` only (`const parsers = [... p === parseSaveAbility ? (i) => p(i, { siblings }) : p ...]`), then call it as `recognized(item, actor.items ?? [])` at the existing call site, so the tool passes each creature's own items.
- [ ] **Step 2:** With `PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e`, run `node tools/audit-prose-abilities.mjs` and confirm `git diff --stat` is empty for `tests/fixtures/npc-prose-audit.json` (no entry opts in, so the counts hold); if other rows drift, revert the regenerated file and note the drift on #1788 without committing it.
- [ ] **Step 3:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s.
- [ ] **Step 4: Gate:** full `npx vitest run` → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1788: audit tool passes each creature's items; version bump"`; open the PR "Refs #1788", merge it, and close #1788 by hand afterwards. #1773 is unblocked once this lands (the specifier removes `blocked` from #1773).

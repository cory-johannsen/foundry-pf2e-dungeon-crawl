# Consume Flesh Once-Per-Corpse Wording Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every real Consume Flesh item whose text has the once-per-corpse rider in any of its real wordings is recognized (and the rider stripped before the heal is read); a new audit test fails when a future wording drifts.

**Architecture:** In `scripts/npc-self-parse.mjs`, `ONCE_PER_CORPSE_RE` and the two strip patterns in `recognizeCorpseClauses` become one shared pattern source. A new test walks the pf2e 8.7.2 pack data.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-consume-flesh-once-per-corpse-wording-design.md`; builds on #982 and #1685.

## Global Constraints

- One pattern: a subject of one to four words ending before ` can ` (`It`, `He`, `She`, `They`, `The cultist`, a name), then `regain Hit Points`, `regain HP` or `gain these benefits`, then ` from ` `any given corpse` or `a given body`, then ` only once.` The meaning (one use per corpse) is unchanged. A sentence about anything else with "only once" does not match.
- Real wordings (pf2e 8.7.2, 46 once-clause items): `It` x42 (Ghastly Bear, Barnacle Ghoul, Zeal-damned Ghoul, Ghoulish Gardener, ...; the Ghast Outlaw's text has a stray "Hit Points" before the sentence and still matches); `He` (Augrael, Falrok, Pesgahi the Poisoner, Smiler); `She` (Lyari Zinfeld, Lyari Zinfeld (3-4)); `They` (Skaveling); `The cultist` (Canker Cultist); `Nhakazarin`; `It can regain HP` (Ghoul Crocodile).
- Not widened: Ghoul Stalker (BB) (its text has no Requirements block, so `recognizeCorpseClauses` returns null; "a given body" is in the pattern but the item stays unrecognized), and the Averill Quint family (four items, raw fish, no corpse). Dread Leshy Ghoul and Leshy Ghoul have a Requirements block and no once-per-corpse sentence: recognized, `oncePerCorpse` false (unchanged).
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #2028, stays open".

## Live shape of the fields read

| Field | Compendium shape | Live shape |
|---|---|---|
| description | `system.description.value` HTML: `<p><strong>Requirements</strong> ...</p><hr /><p><strong>Effect</strong> ...</p>` | the same string on `item.system.description.value`; paragraph breaks `<p>...</p>` as the compendium (the rider may be its own `<p>` or inline, the two strip patterns already cover both) |
| item | a plain object in the pack JSON | an `Item` whose `system.description.value` is that string; `parseSelfAbility(item)` reads only `item.system` and `item.name` |

Type branches: the rider as its own paragraph and the rider inline after other effect text; the compendium-shaped item (plain object) and the live-shaped item (an object with `system.description.value` as an Item exposes it, plus `type: "action"`). Each wording has a fixture of both forms.

## Review Focus

- A sentence like "It can regain Hit Points from any given corpse only once per day." or "The goblin can regain Hit Points only once." does not match (Task 1).
- The rider is stripped from the effect for every wording, so the heal formula and the leftover prose screen see no stray sentence (Task 1).
- Ghoul Stalker (BB) and the Averill Quint items stay unrecognized (Task 2).
- A Consume Flesh item with an unknown wording fails the audit rather than silently dropping (Task 2).
- The audit skips cleanly, with a message, when no pf2e data directory exists, and fails when the data is the wrong version (Task 2).

## Planner findings

- The recognizer is `recognizeCorpseClauses` (npc-self-parse.mjs ~512); it tests the rendered plain text with `ONCE_PER_CORPSE_RE` and strips the HTML in two patterns that repeat the same words. Task 1 builds all three from one source string so they cannot drift.
- The real 8.7.2 population (counted from the pack data): 42 `It` + 4 `He` + 2 `She` + 1 each of `They`, `The cultist`, `Nhakazarin`, `It ... HP`, the Ghast Outlaw, and the `a given body` Ghoul Stalker (BB); plus Dread Leshy Ghoul, Leshy Ghoul (no once clause) and four Averill Quint items (not corpse items).
- #1922's `tools/lib/pf2e-pack-docs.mjs` is planned but not on main; the audit uses a small local recursive reader over `resolvePf2eDataDir()` and switches to #1922's reader if it has merged by implementation time (one import swap, same shape: an iterator of pack documents).
- Tests that read pf2e data use `~/pf2e-data` locally (tag `pf2e-8.7.2`); CI fetches the same tag.

---

### Task 1: One shared pattern

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (~503 `ONCE_PER_CORPSE_RE`, ~516-519 the two strip patterns)
- Test: `tests/npc-corpse-once-wording.test.mjs` (new)

**Interfaces:**
- Produces: `ONCE_SENTENCE_SRC` (a module-private string source: `(?:[A-Z][\\w'’-]*)(?: [\\w'’-]+){0,3} can (?:regain Hit Points|regain HP|gain these benefits) from (?:any given corpse|a given body) only once\\.`, subject limited to a capitalised first word and at most three more words) and three regexps built from it: `ONCE_PER_CORPSE_RE` (global-free test), the paragraph strip `<p>\\s*SRC\\s*</p>` and the inline strip `\\s*SRC`, the last two case-insensitive as today. No exported API changes; `parseSelfAbility(item).corpse.oncePerCorpse` is the observable result.

- [ ] **Step 1: Write the failing tests.** For each real wording (`It`, `He`, `She`, `They`, `The cultist`, `Nhakazarin`, `It ... HP`), a Consume Flesh item built both in compendium form (plain object, paragraph rider) and live form (an Item-like object, rider inline in the effect paragraph): `parseSelfAbility(item).corpse.oncePerCorpse === true`, `maxAgeSeconds === 3600`, and the heal formula is read (`3d6` style) with no leftover "only once" in the screened prose. Negatives: `only once per day`, a sentence without `from any given corpse`, and `The goblin can regain Hit Points only once.` give `oncePerCorpse === false`. The Ghoul Stalker (BB)-shaped item (no Requirements block) stays `null`. The existing `tests/npc-corpse-*.test.mjs` stay green.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-corpse-once-wording.test.mjs` FAIL (only the `It` forms pass).
- [ ] **Step 3: Implement** the shared source and the three regexps in `npc-self-parse.mjs`.
- [ ] **Step 4: Run to verify they pass,** plus `npx vitest run tests/npc-corpse-coverage.test.mjs tests/npc-corpse-table.test.mjs tests/npc-corpse-exceptions.test.mjs tests/npc-corpse-execute.test.mjs tests/npc-corpse-targeting-parse.test.mjs`. PASS.
- [ ] **Step 5: Commit** `feat(#2028): one once-per-corpse pattern for every real wording`.

---

### Task 2: The real-population audit and the version bump

**Files:**
- Create: `tests/npc-corpse-consume-flesh-audit.test.mjs`
- Modify: `module.json` (`version`, `download`); the audit fixture `tests/fixtures/npc-corpse-audit.json` and the count constant in `tests/npc-corpse-coverage.test.mjs` only if the newly recognized rows change `expected` (regenerate with the command in that test's header; the offered count may only grow)
- Test: the new audit test, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: the test walks every NPC document under `resolvePf2eDataDir()` (`tools/lib/pf2e-data-dir.mjs`; recursive over the pack directories, JSON files only, `type === "npc"`), collects every item named `Consume Flesh`, and asserts each is either `parseSelfAbility(item)?.corpse` truthy (recognized) or listed in `LEFT_OUT` by creature name with a reason: `Ghoul Stalker (BB)` (no Requirements block), `Averill Quint (1-2)`, `(3-4)`, `(5-6)`, `(7-8)` (raw fish, no corpse). It also asserts every item whose plain text contains `from any given corpse only once` or `from a given body only once` and has a Requirements block is recognized with `oncePerCorpse` true (the count of such items is at least 46), and that `LEFT_OUT` has no entry that is now recognized (a stale reason fails).

- [ ] **Step 1: Write the test.** Skip with a visible message when `resolvePf2eDataDir` finds no directory (local only; CI has the tag); fail when `readPf2eVersion` is not `8.7.2`. Walk the data; build the three assertions above.
- [ ] **Step 2: Run to verify it passes** with Task 1 in place and fails with the old pattern (run it once against `git stash`-free checkout by temporarily reverting only the pattern line, then restore; or reason from Task 1 Step 2). `npx vitest run tests/npc-corpse-consume-flesh-audit.test.mjs` PASS.
- [ ] **Step 3: Regenerate the corpse audit fixture** if the coverage test's mismatch check reports newly offered rows (He, She, They, The cultist, Nhakazarin, HP rows); confirm the diff moves only those rows to offered; update the monotonic count constant only upward.
- [ ] **Step 4: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 5: Run the neighbours.** `npx vitest run tests/npc-corpse-once-wording.test.mjs tests/npc-corpse-consume-flesh-audit.test.mjs tests/npc-corpse-coverage.test.mjs tests/module-manifests.test.mjs`; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2028): Consume Flesh audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2028, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none (one file edited, one test added, no import changes).
- **Deployment impact:** a `scripts/` change: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a live Ghoul Crocodile is offered Consume Flesh next to a fresh corpse and not a second time on the same corpse.
- **Owner review points:** none new. The Ghoul Stalker (BB) override stays with the reporter on request.

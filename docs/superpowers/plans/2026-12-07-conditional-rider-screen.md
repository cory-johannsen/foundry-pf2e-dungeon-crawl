# conditionalRider Gap Screen: Per-Ability Annotation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the #1587 screen in the #1024 golden audit: each of the 47 `conditionalRider` abilities names its owning capability ticket(s) (#1688, #1699 to #1702, #1684, #1590, #1613) or a never-offered reason, with a coverage test. No offered count or `MIN_OFFERED_COUNT` change.

**Architecture:** Data plus one small generalization of the existing mechanism in `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`, `SCREENED_SHAPES`, `buildAudit`): an `abilityTickets` value may now also be a sorted array of two or more ticket numbers (an ability in two groups). Add `"conditionalRider"` to `SCREENED_SHAPES`, the entries below to `SCREEN_ABILITY_TICKETS`, regenerate the golden.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-conditional-rider-screen-design.md`

## Global Constraints

- Merge order: #1584, #1585, #1586 are already on `main`; this plan builds on their `abilityTickets`/`SCREENED_SHAPES`/`neverOffered` mechanism. Do not run in parallel with any other plan that regenerates `tests/fixtures/npc-self-ability-audit.json` (the #1607-#1612 and #1103 tickets); rebase and regenerate, never hand-merge the golden.
- Map storage is keyed by ability NAME across all shapes. Drink Blood (1684) and Share Defenses (neverOffered) are already in the map from #1586; do not change them.
- New entries (ability strings exactly as in the golden; 47 abilities, 77 rows). A bracket is an array of owners, stored sorted ascending:
  - **#1688 (action history, group A):** Rime Shield, Suck Blood, Soulfire Inhalation, Feed, Feed on Blood, Feast on Illness, Eye Pluck, Tooth Tug, Consume Thoughts, Drain Dreams, Keep Up With Me!. **Wicked Bite: [1688, 1701]** (groups A and D).
  - **#1699 (triggers, group B):** Warded Casting, Pallid Curse, Blood Soak, Bloodletting, Never Fall, Recovery, Thus Always to Tyrants, Lifedrinker, Absorb Sin, Chemical Fertilizer, Primal Sink, Unleash Psyche, Numbing Strike. **Debilitating Strike, Precise Debilitations, Read the Cards: [1699, 1701]** (groups B and D). **Warning Hoot, Shelyn's Thanks, Ancestral Response: [1590, 1699]** (groups B and E).
  - **#1700 (next-action riders, group C):** Volcanic Purge, Shackling Cold, Necrotic Infusion, Breach the Pit, Breach the Outer Rifts, Breach the Abyss, Brimstone Blessing, Demon-Touched Weapon, Divine Weapon.
  - **#1590:** Inspiring Display. **#1613:** Thrash. **#1702 (one-offs):** Grasping Tendrils, Restorative Familiar, Fungal Possession.
  - Drink Blood and Share Defenses: already mapped, untouched.
  - Count check: the coverage test requires all 47 `conditionalRider` abilities to be in the map (the sum above is 47 including the two pre-mapped).
- `shapeTickets.conditionalRider` stays 1587 (tracker). Unless an ability is in the map its entry keeps the shape ticket; after this change none do.
- Test/tool-fixture only: no `scripts/` change, no offered-count change, `MIN_OFFERED_COUNT` stays 97. The regenerated golden changes ONLY by new `abilityTickets` entries and the per-entry `ticket`/`tickets` fields of these abilities; every `rows` entry and count is unchanged (verify by diff).
- Ranked-entry shape for an array owner: `tickets: [..]` (no `ticket` key). Single owner keeps `ticket: N`, never-offered keeps `neverOffered`.
- Regenerate with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`.
- Patch bump `module.json` above `origin/main`'s at merge. Architecture impact: none. Deployment impact: none. The worker leaves #1587 OPEN as a tracker: merge with explicit `--subject/--body` using only "Refs #1587" (no close/fix/resolve words before an issue number, even negated); remove `in progress`/`claimed`; comment pointing at #1699-#1702.

## Review Focus

- A `conditionalRider` ability with no owner fails the coverage test (Task 1).
- An array owner with a non-number, an empty array or a duplicate fails a unit test of the validation helper (Task 1).
- Existing single-owner and neverOffered entries (#1584-#1586) render identically (Task 1 test).

---

### Task 1: Multi-owner support and the 47 annotations

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`buildAudit`, `SCREENED_SHAPES`, `SCREEN_ABILITY_TICKETS`), `tests/npc-self-audit.test.mjs`, `tests/npc-self-parse-coverage.test.mjs` (the owner test at the `SCREENED_SHAPES` `it.each` accepts a non-empty array of numbers; the ranked check accepts `tickets`), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `module.json`

**Interfaces:**
- Produces: `buildAudit(rows, tickets, abilityTickets)` where an `abilityTickets[ability]` array of numbers yields a ranked entry `{ ...g, tickets: [...] }`; `isOwned(value): boolean` exported from `tools/npc-self-audit.mjs` (true for a number, a non-empty duplicate-free array of numbers, or an object with string `neverOffered`) and used by the coverage test.

- [x] **Step 1: Write failing tests**: in `tests/npc-self-audit.test.mjs`, `buildAudit` with `{ A: [1688, 1701] }` gives `tickets: [1688, 1701]` and no `ticket`; `isOwned` truth table (number, `[1,2]`, `[]`, `[1,1]`, `["x"]`, `{neverOffered:"r"}`, `undefined`); in the coverage test, every `conditionalRider` ability is owned, Wicked Bite is `[1688, 1701]`, Warning Hoot is `[1590, 1699]`, Thrash is 1613, Rime Shield 1688, Volcanic Purge 1700, Grasping Tendrils 1702, Drink Blood still 1684, Share Defenses still never offered; `buildAudit(liveRows, golden.shapeTickets, golden.abilityTickets)` equals `golden`.
- [x] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** `isOwned`, array handling in `buildAudit`, the `SCREENED_SHAPES` addition and the map entries; regenerate the golden and diff it (only the allowed changes).
- [x] **Step 4: Run** `npx vitest run tests/npc-self*.test.mjs` — Expected: PASS. Bump `module.json` (patch) after re-reading `origin/main`'s.
- [x] **Step 5: Commit** `git add tools tests module.json && git commit -m "#1587: per-ability owners in the self-parse audit"`

### Planner decisions (spec was silent)

- Multi-owner values are sorted number arrays (`tickets` on ranked entries); the spec left the storage to the builder.
- Group E's "#1590" owns Inspiring Display alone, and Warning Hoot, Shelyn's Thanks and Ancestral Response carry both #1590 and #1699 (they sit in groups B and E).
- No live playtest; #1587 stays open as a tracker with no lifecycle label after merge.

# Interpose on a Bond Record Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Chakanaj, Tattoo Guardian and Thorn Guardian use Interpose on their bonded host or ward (+2 circumstance AC until the start of the guardian's next turn), driven by a minimal GM-settable bond record.

**Architecture:** A flag `bond` on the guardian read by a small pure module `scripts/bond.mjs` (read, clean, predicates); two requirement predicates in the #1858 set; three reviewed entries in #1759's single-ally table (`data/npc-ally-single-effects.json`) whose `targetFilter` is a new `bondTarget` resolved from the record.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-interpose-bond-design.md` (#1673; tracker #1585, touches #1590)

## Global Constraints

- Record: `flags.pf2e-dungeon-crawl.bond = { hostTokenId, state: "bonded" | "free" }`; the host is a token on the same scene. Unreadable or malformed data, or a host token that is gone, reads as no bond (the record is then cleaned best-effort, as `deployedAuraSource` does at `aura-source.mjs:54`).
- `bondedWithHost`: true for `state === "bonded"`. `bondedOrAdjacentToWard`: true when bonded, or when the record names a ward token that is adjacent (one square, footprint-aware). No record: Interpose is not offered.
- Effect: the compendium "Effect: Interpose" (`Compendium.pf2e.bestiary-effects.Item.7PjBr9LsVB0Jjzyu`: FlatModifier `ac`, circumstance, +2, `duration` 1 round, `expiry: "turn-start"`), applied to the record's host or ward only, lasting until the start of the guardian's next turn, replaced if the same guardian uses Interpose again (#1759's lifecycle).
- Real texts (pinned by `descriptionHash`): Chakanaj (Night of the Gray Death) "is Bonded with a Host"; Tattoo Guardian (Bestiary 3) and Thorn Guardian (Strength of Thousands) "is Bonded with or adjacent to its ward"; all 1 action.
- Not built (ticketed): Bond with Host or Ward, Peel Away, Fly Free, Retaliate (#2011); ward assignment in generated encounters (#2012). They stay listed unmodeled in the audit.
- Foundry 14 only. Deployment impact: none. Architecture impact: one new small `scripts/` file, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Dependencies and ordering

This plan builds on #1759's plan (`docs/superpowers/plans/2026-12-10-single-ally-buffs-and-heals.md`: `scripts/npc-ally-single-table.mjs`, the `allyEffectSingle` descriptor, `resolveAllyBuffTargets` filters, `applyNpcAllyEffect`, the "until start of next turn" handling). **#1759 is planned but not merged: Tasks 3 and 4 wait for it** (check `scripts/npc-ally-single-table.mjs` exists on `origin/main`). Tasks 1 and 2 are independent and can start now.

## Planner findings

- **Restore My Masterpiece is out of scope (checked 2026-12-11 against merged #1759, PR #2103).** It now sits in `LEFT_OUT` in `scripts/npc-ally-single-table.mjs` (target "an aberration or a creature modified using fleshwarping" has no trait or record; needs a held healer's toolkit). This plan never targets it: Interpose's one legal target comes from the bond record, so there is nothing to patch for it. Do not add it to the table here.
- **`targetFilter` validation changed in the merged #1759.** `validateAllySingleTable` accepts `"creature"` or a lowercase-hyphen slug (`TARGET_FILTER_RE = /^[a-z][a-z-]*$/`), so the camelCase `bondTarget` fails validation. Task 3 must either use the slug `bond-target` or special-case it in that check, and update the schema file to match; the test asserts the table with the three entries validates.

- **`bondTarget` is a new target filter, not a range filter.** #1759's filters (`willing`, `undead`, `minion`, `adjacent`) choose among allies near the actor; Interpose has exactly one legal target, named by the record. The plan adds `targetFilter: "bondTarget"` to the single-ally candidate builder: it resolves to the token with `hostTokenId` (live, same scene, not defeated) and yields one candidate, ignoring `rangeFeet` for the bonded case (a bonded host occupies or rides with the guardian, so range is not a rule here). For the adjacent-ward case the same single token is the target and the predicate already gated adjacency.
- **The effect text already carries the rule.** The compendium effect's `expiry: "turn-start"` handles the end; #1759 decides how that expiry is anchored to the guardian's turn (the effect is created with the guardian as origin). The worker confirms with #1759's tests that the effect ends at the start of the guardian's next turn, not the host's.
- **Adjacency.** A footprint-aware one-square test exists in the movement code (`footprintGapSquares`, `dungeon-combat.mjs:2790`); the worker reuses it (gap of 0 squares) and keeps `bond.mjs` pure by taking an injected `isAdjacent(tokenA, tokenB)`.
- **"Ward" with no token.** The spec's record has only `hostTokenId`; the adjacent-ward wording uses the same field for the ward (the creature's host and ward are the one bonded creature). A GM who sets `state: "free"` with `hostTokenId` set gets the adjacent-ward behavior for Tattoo/Thorn Guardian and no Interpose for the Chakanaj (its predicate needs `bonded`).
- **Setting the record by hand.** The GM sets the flag from the console or a macro; the plan adds no UI. A short comment in `bond.mjs` documents the shape and `docs/` gets one line in the NPC abilities doc if one exists (worker's call).

## Review Focus

- No record, a record with a missing/foreign-scene host token, or a malformed record: Interpose not offered, record cleaned, nothing thrown.
- Chakanaj with `state: "free"` and the host adjacent: not offered (needs bonded). Tattoo/Thorn Guardian free and adjacent: offered; free and 2 squares away: not.
- The guardian's host is defeated: not offered. The host is a large token whose edge is adjacent: adjacent counts.
- A second Interpose by the same guardian replaces the first effect (one effect on the host); another guardian's Interpose on the same host stacks nothing beyond PF2e's own same-type rule (the circumstance bonus does not stack).
- The effect ends at the start of the guardian's next turn, and at combat end.
- A changed Interpose description disables its entry (hash pin).

---

### Task 1: Bond record and predicates

**Files:**
- Create: `scripts/bond.mjs`
- Modify: `scripts/npc-self-parse.mjs` (`parseRequirementClause`), `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds`, `dungeon-combat.mjs:8171`)
- Test: `tests/bond.test.mjs` (new), `tests/npc-self-parse*.test.mjs`

**Interfaces:**
- Produces:
  - `readBond(actor, scene): { hostTokenId, state } | null` (validates shape, requires the host token on `scene`; a failing record is cleaned with `actor.unsetFlag`, best-effort, never throws).
  - `bondedWithHost(actor, scene): boolean`; `bondedOrAdjacentToWard(actor, scene, { isAdjacent }): boolean`; `bondTargetToken(actor, scene): Token | null` (live and not defeated).
  - Predicates `{ type: "bondedWithHost" }` (clause "is Bonded with a Host", case-insensitive, after the subject) and `{ type: "bondedOrAdjacentToWard" }` (clause "is Bonded with or adjacent to its ward"); `npcSelfRequirementHolds` evaluates them through `bond.mjs` (the worker threads the scene and the adjacency helper the way existing cases get their context).

- [x] **Step 1: Write failing tests:** the Review Focus record cases (none, malformed, missing host, foreign scene, valid), both predicates for bonded, free-adjacent, free-far, and the clauses parse for the three real wordings and not for a different bond wording.
- [x] **Step 2: Run** `npx vitest run tests/bond.test.mjs tests/npc-self-parse*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the module (no Foundry imports; scene and adjacency injected), the two grammar clauses and the evaluator cases.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1673: bond record and predicates`.

### Task 2: Interpose slice and audit rows

**Files:**
- Create: `tests/fixtures/npc-interpose-slice.json` (the three real items from the pf2e packs, with their `system.description`)
- Modify: `tests/fixtures/npc-self-ability-audit.json` (regenerate with `node tools/npc-self-audit.mjs` after Task 4), `tests/npc-self-parse-coverage.test.mjs`
- Test: `tests/npc-interpose-table.test.mjs` (new; runs after #1759's table exists)

- [x] **Step 1: Write failing tests:** the slice holds exactly the three items; each description contains the pinned requirement wording and the Interpose effect link; the audit lists Bond with Host or Ward, Peel Away, Fly Free and Retaliate as unmodeled with owner #2011.
- [x] **Step 2: Run** `npx vitest run tests/npc-interpose-table.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the slice file.
- [x] **Step 4: Run** the same command. Expected: PASS for the slice checks (table checks pass after Task 3).
- [x] **Step 5: Commit** `#1673: Interpose slice`.

### Task 3: Interpose entries and the `bondTarget` filter (needs #1759 merged)

**Files:**
- Modify: `data/npc-ally-single-effects.json` (three entries), `data/schema/npc-ally-single-effects.schema.json` and `scripts/npc-ally-single-table.mjs` (add `bondTarget` to the closed `targetFilter` list), `scripts/dungeon-combat.mjs` (`resolveAllyBuffTargets`: the `bondTarget` branch calls `bondTargetToken`)
- Test: `tests/npc-interpose-table.test.mjs`, `tests/interpose-target.test.mjs` (new)

**Interfaces:**
- Entry shape per creature: `{ key: "interpose|<creature-slug>", name: "Interpose", descriptionHash, rangeFeet: null, targetFilter: "bondTarget", effectUuid: "Compendium.pf2e.bestiary-effects.Item.7PjBr9LsVB0Jjzyu", reviewer }`; the validator accepts `rangeFeet: null` only with `bondTarget`.
- The candidate builder emits one candidate (the bond token) or none; execution re-checks `bondTargetToken` and spends nothing if the host is gone.

- [x] **Step 1: Write failing tests:** each entry matches its real item and a one-word change does not; the validator accepts the entry and rejects `bondTarget` with a range; the target is the host or ward token only; not offered when the predicate fails or the host is defeated; a repeat use replaces the effect; the effect carries the AC bonus and ends at the guardian's next turn start.
- [x] **Step 2: Run** `npx vitest run tests/npc-interpose-table.test.mjs tests/interpose-target.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the entries, the filter and the branch.
- [x] **Step 4: Run** the same command plus #1759's tests (`tests/npc-ally-single*.test.mjs`, `tests/dungeon-combat-ally-single*.test.mjs`). Expected: PASS.
- [x] **Step 5: Commit** `#1673: Interpose`.

### Task 4: Audit, architecture, release

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json`, `tests/npc-self-parse-coverage.test.mjs`, `docs/architecture.md`, `module.json`

- [ ] **Step 1: Write failing test:** the coverage ratchet expects the three Interpose rows modeled (`statefulResource` lowered by three) and the four bond-lifecycle abilities listed unmodeled.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Regenerate the audit with `node tools/npc-self-audit.mjs`; comment on #1585 that the three rows are modeled and name #2011/#2012.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Run the `update-architecture-docs` skill (new `bond.mjs` imported by `dungeon-combat.mjs`); fetch `origin/main`; bump `module.json` (patch); commit `#1673: Interpose on a bond record (vX.Y.Z)`.

### Gate

- `npx vitest run` green; #1759 merged before Tasks 3 and 4 start.
- Merge with `Refs #1673` and `Refs #1585`, no closing keyword. No reload or restart needed. Live check by the verifier: set a bond flag on a Tattoo Guardian naming an adjacent token; Interpose targets only that token, the +2 AC appears and ends at the guardian's next turn; with no flag it is not offered.

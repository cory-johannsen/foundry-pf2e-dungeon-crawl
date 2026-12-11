# Vermlek Inhabit and Abandon Body Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vermleks (Vermlek, Vermlek Centaur 3-4 and 5-6, Veteran Vermlek, Festering Vermlek) inhabit a fresh adjacent corpse, lose their bite while inside it, and can abandon it to regain 10 or 15 HP, leaving a husk.

**Architecture:** A small pure module `scripts/inhabit-body.mjs` (state record, reviewed table, kind check, husk rule) over `corpses.mjs` (#982). A reviewed table `data/npc-inhabit-body.json` pinned per item by `descriptionHash` holds the three Inhabit texts' and three Abandon texts' numbers. `dungeon-combat.mjs` offers and runs an `inhabit` family beside the corpse-ability branch of `computeNpcSelfEntries`, adds the `inhabitingBody` predicate to `npcSelfRequirementHolds`, and drops the bite at the candidate choke point.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-vermlek-inhabit-abandon-body-design.md` (#1674; tracker #1585)

## Global Constraints

- State: the item's toggleable roll option (`inhabit-body` or `inhabit-centaur`, set with `actor.toggleRollOption("all", option, item.id, true)` as `dungeon-combat.mjs:18693` does) plus an actor flag `inhabiting: { tokenId, name, kind: "body" | "centaur", option }`. Set and cleared together; on disagreement the record wins and the roll option is corrected at the next read.
- Inhabit (3 actions, manipulate): requires not already inhabiting; target an adjacent corpse (one square, never the vermlek's own token), unused (no `husk`, not consumed by it), dead for at most 1 week (`604800` s) for the Vermlek text (the Veteran/Festering worm-demon text has no age limit: use the table's `maxAgeSeconds: null`); kind: Medium humanoid (`record.size === "med"` and `humanoid` in `record.traits`) for Inhabit Body, `centaur` in `record.traits` for Inhabit Centaur Body. Effect: roll option on, record written. The roll option already carries the +3 circumstance AC (and the Deception bonus) through the item's own rules, so nothing else applies it.
- While inhabiting: the bite Strike is dropped from candidates (`Bite` for Vermlek and Veteran/Festering, `Jaws` for the centaurs; the table names it; the worker confirms the centaur text and whether the hoof/Trample stay). Weapons are already wielded by the existing Strike candidates.
- Abandon Body (2 actions, manipulate): requires `inhabitingBody` (with kind: body vs centaur); effect: roll option off, record cleared, heal 10 (Vermlek, Veteran, Festering) or 15 (both centaurs) through the self-heal path, and the corpse record gets `husk: true`. A husk is never a valid corpse for Inhabit or any other corpse ability (`corpsesNear` skips it).
- Death while inhabiting drops the record with the actor; a corpse token deleted while inhabited reads as not inhabiting and the roll option is corrected.
- Unsettling Movement (Will save, Frightened 1) is ticketed separately and not built here; the audit keeps it listed.
- Foundry 14 only. Deployment impact: none. Architecture impact: one new `scripts/` file (`inhabit-body.mjs`), so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Dependencies and ordering

Needs #1858's requirement predicates (the evaluator `npcSelfRequirementHolds`, `dungeon-combat.mjs:8171`) and #982's corpse tracking (`scripts/corpses.mjs`, already merged). #1858's plans are written (check whether its code has merged; if it has not, add the `inhabitingBody` case to the evaluator as the existing cases are written and reconcile on merge). The bite-drop wrapper is its own (`dropInhabitRestricted`) at the candidate choke point near `dungeon-combat.mjs:15022`; if #1554's `dropFormRestricted` has merged, share its item lookup, but there is no dependency.

## Planner findings

- **Inhabit Body is not in the self-ability audit** (only the three Abandon Body rows are, `tests/fixtures/npc-self-ability-audit.json:182`): the Inhabit items carry toggleable roll-option rules and a `[[/act impersonate]]` link, so the generic parser never reads them. The table entries therefore replace parsing for these items by name and hash, and the three Inhabit texts are new rows in the slice (`tests/fixtures/npc-inhabit-slice.json`, built from the pf2e packs: `pathfinder-monster-core-2/vermlek`, `pfs-season-2-bestiary/2-18/vermlek-centaur-3-4` and `-5-6`, `pfs-season-4-bestiary/4-99/veteran-vermlek` and `festering-vermlek`).
- **Real texts differ:** Vermlek's Inhabit has a requirement ("isn't already Inhabiting a Body") and a one-week limit; the Veteran/Festering worm-demon text has neither (no age limit and no stated requirement, but the same state logic applies); the Centaur variants are a separate text. Abandon's requirement wording varies by subject ("The vermlek is Inhabiting a Body", "...a Centaur Body", "The worm demon is Inhabiting a Body"), heal 10/15 as `@Damage[N[healing]]`.
- **Corpse plumbing already fits.** `corpsesNear` (`corpses.mjs:125`) returns adjacent corpses with `record.size`, `record.traits` and `record.diedAtWorldTime`; `eligibleCorpsesFor` (`dungeon-combat.mjs:8560`) is the adjacent-corpse resolver and `markConsumed` (`:22262`, `corpses.mjs:163`) the "used" mark. The husk is a new boolean on the same record (written with `token.setFlag`), and `corpsesNear` gains one line to skip it.
- **The predicate takes the kind.** `{ type: "inhabitingBody", kind: "body" | "centaur" | null }`: the clauses "is Inhabiting a Body" and "is Inhabiting a Centaur Body" parse to the two kinds; "isn't already Inhabiting a Body" parses to `notInhabitingBody`. Both are evaluated from the actor flag through `inhabit-body.mjs`.

## Review Focus

- A fresh adjacent Medium humanoid corpse: Inhabit offered; a two-week-old corpse (Vermlek text), a Large corpse, a non-humanoid, a non-adjacent one, an already-husked one, the vermlek's own token: not offered. Centaur variant: offered only for a centaur corpse.
- Already inhabiting: Inhabit not offered; Abandon offered. Not inhabiting: Abandon not offered. A centaur-body inhabitant has no Abandon offered under a body-kind text.
- Inhabiting: the bite/jaws Strike is not among the candidates; other Strikes are; after Abandon the bite returns.
- Abandon heals 10 or 15 (capped at max HP), clears record and roll option, and the corpse becomes a husk that Inhabit and other corpse abilities (e.g. an eater's) no longer offer.
- Record and roll option disagree (GM toggled by hand): the record wins and the option is corrected. The corpse token is deleted while inhabited: reads as not inhabiting.
- A changed Inhabit or Abandon description disables its entry (hash pin).

---

### Task 1: State module and table

**Files:**
- Create: `scripts/inhabit-body.mjs`, `data/npc-inhabit-body.json`, `data/schema/npc-inhabit-body.schema.json` (shape of the swallow-whole schema), `tests/fixtures/npc-inhabit-slice.json`
- Test: `tests/inhabit-body.test.mjs`, `tests/npc-inhabit-table.test.mjs`

**Interfaces:**
- Entry: `{ key, ability: "inhabit" | "abandon", name, descriptionHash, kind: "body" | "centaur", option: "inhabit-body" | "inhabit-centaur", maxAgeSeconds: number | null, dropStrike: string, heal: number | null, reviewer }`; Abandon entries carry `heal` and `kind`, Inhabit entries `maxAgeSeconds`, `option`, `dropStrike`.
- Produces: `validateInhabitTable(raw)`, `loadInhabitTable()`, `getInhabitTable()`, `setInhabitTable(entries)`, `inhabitEntryFor(item, table): entry | null`; `corpseFitsInhabit(record, entry, { now }): boolean` (size/humanoid or centaur trait, age limit, not husk); `readInhabiting(actor): { tokenId, name, kind, option } | null` (validates shape); `isInhabiting(actor, kind): boolean`; `huskRecord(record): record` (`husk: true`).

- [x] **Step 1: Write failing tests:** the validator accepts the entries and rejects an unknown kind, a missing hash, `heal` on an Inhabit entry; each real item (3 Inhabit texts, 3 Abandon texts, from the slice) matches exactly one entry and a one-word change does not; `corpseFitsInhabit` for fresh, one week plus a second old, Large, non-humanoid, centaur-for-body, husk; `readInhabiting` for valid, malformed, absent; `isInhabiting` per kind.
- [x] **Step 2: Run** `npx vitest run tests/inhabit-body.test.mjs tests/npc-inhabit-table.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the module and hand-enter the six entries from the real texts (read each item; record the bite/jaws name per creature in `dropStrike`).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1674: inhabit body table and state`.

### Task 2: Predicate and husk rule

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (`parseRequirementClause`), `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds`), `scripts/corpses.mjs` (`corpsesNear` skips `record.husk`)
- Test: `tests/inhabit-requirements.test.mjs` (new), `tests/corpses*.test.mjs`

**Interfaces:**
- Predicates `{ type: "inhabitingBody", kind }` and `{ type: "notInhabitingBody" }` from the clauses in the findings; `corpsesNear` never returns a record with `husk: true`.

- [x] **Step 1: Write failing tests:** the three Abandon wordings and the Inhabit requirement parse to the predicates; evaluator true/false per state and kind; `corpsesNear` skips a husk and still returns a normal corpse (existing corpse tests stay green).
- [x] **Step 2: Run** `npx vitest run tests/inhabit-requirements.test.mjs tests/corpses*.test.mjs tests/npc-self-parse*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1674: inhabiting predicate and husk rule`.

### Task 3: Offer and execute Inhabit and Abandon

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeNpcSelfEntries` inhabit branch beside the corpse branch at ~9100; `executeNpcSelfCandidate` cases `inhabit` and `abandon`)
- Test: `tests/inhabit-body-offer.test.mjs`, `tests/inhabit-body-execute.test.mjs` (new)

**Interfaces:**
- Inhabit entries: one per eligible corpse (`eligibleCorpsesFor`-style resolver filtered by `corpseFitsInhabit`), `family: "inhabit"`, `cost: 3`, `targetId` the corpse token id. Abandon: one entry, `family: "abandon"`, `cost: 2`, only while the predicate holds.
- Execute Inhabit: re-resolve the corpse live and re-check fit; toggle the roll option on; write the `inhabiting` flag; return `{ performed: false }` with no state change if either step fails (a failed flag write rolls the toggle back). Execute Abandon: heal through the self-heal path with the entry's amount, toggle the option off, clear the flag, `setFlag` the husk on the corpse token (a missing token is tolerated).

- [x] **Step 1: Write failing tests:** the offer cases of the Review Focus; execution sets and clears state consistently, heals 10 or 15 capped at max, husks the corpse, a rolled-back failure leaves no half state, a corpse that vanished or became a husk between offer and execution refuses.
- [x] **Step 2: Run** `npx vitest run tests/inhabit-body-offer.test.mjs tests/inhabit-body-execute.test.mjs tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1674: vermleks inhabit and abandon bodies`.

### Task 4: Bite drop and state reconciliation

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`dropInhabitRestricted` at the choke point near 15022; a reconcile step where the self entries are built)
- Test: `tests/inhabit-body-restrictions.test.mjs` (new)

**Interfaces:**
- `dropInhabitRestricted(candidates, actor): Candidate[]`: while `readInhabiting(actor)` is set, drops Strike candidates whose attack name equals the entry's `dropStrike` (looked up from the actor's inhabit item entry); otherwise unchanged. `reconcileInhabit(actor): Promise<void>`: record absent but roll option on -> toggle off; record present but option off or corpse token gone -> clear the record and toggle off (best-effort, never throws).

- [x] **Step 1: Write failing tests:** bite/jaws dropped only while inhabiting and other Strikes kept; the reconcile cases; a stale chosen bite candidate is refused at execution while inhabiting.
- [x] **Step 2: Run** `npx vitest run tests/inhabit-body-restrictions.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the same command plus `npx vitest run tests/agent-candidates.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1674: inhabited vermleks lose their bite`.

### Task 5: Audit, architecture, release

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` (regenerate with `node tools/npc-self-audit.mjs`), `tests/npc-self-parse-coverage.test.mjs`, `docs/architecture.md`, `module.json`

- [x] **Step 1: Write failing test:** the coverage ratchet expects the three Abandon Body rows modeled (`statefulResource` lowered by three), the Inhabit items covered by the table, Unsettling Movement still listed with its own ticket.
- [x] **Step 2: Run** `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [x] **Step 3:** Regenerate the audit; comment on #1585 that the rows are modeled.
- [x] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [x] **Step 5:** Run `update-architecture-docs` (new `inhabit-body.mjs`); fetch `origin/main`; bump `module.json` (patch); commit `#1674: vermlek inhabit and abandon body (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1674` and `Refs #1585`, no closing keyword. No reload or restart needed. Live check by the verifier: a Vermlek next to a fresh Medium humanoid corpse inhabits it (AC +3, no bite), then abandons it (heals 10, the corpse reads as a husk and nothing offers it again).

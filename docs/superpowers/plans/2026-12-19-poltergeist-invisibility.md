# Poltergeist Natural Invisibility and Frighten Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Poltergeists are Invisible from the start of combat, become visible only when they use Frighten, and become Invisible again at the start of their next turn; Frighten itself (a 30-foot Will save for Frightened 2) is offered only while the poltergeist is Invisible.

**Plan-time finding (corrects the spec):** the spec says "#2390's save rows unchanged", but #2390 **did not ship the four Frighten rows**: its plan moved them to this ticket (`docs/superpowers/plans/2026-12-18-coupled-conditions.md`: "Frighten's four texts ... are moved to #2874 (the owner approved the four rows on 2026-12-18; the executor and the visibility design are the open part)"), and `data/npc-save-overrides.json` has no Frighten row. So this plan builds **both**: the four Frighten rows and the visibility toggle.

**Architecture:** Two reviewed pieces. (1) The four Frighten rows in `data/npc-save-overrides.json` (the #915/#1613 engine, `npc-save-overrides-table.mjs`; frightened 2, critical failure also Fleeing "for as long as it's frightened" through the existing `while:frightened` duration, success immune 1 minute), gated by a `hasCondition invisible` requirement. (2) New `scripts/natural-invisibility.mjs` and reviewed table `data/npc-natural-invisibility.json` (shaped like `go-dark-reveal.mjs`, #1394: matched by `descriptionHash`, a flag records that the module added the condition so only that Invisible is ever removed). The module adds the native Invisible condition when a matching creature joins a combat, removes it when Frighten is used, restores it at the start of the poltergeist's next turn. `dungeon-combat.mjs` and `module.mjs` get call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-poltergeist-invisibility-design.md`. Refs #2874, #2390, #1394, #1613, #1574.

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):**
  - **Natural Invisibility** `18369608a8a039` (passive, `rules: []`; carriers: Pathfinder Sentinel, Saggorak Poltergeist, Erissa, Poltergeist, Poltergeist (Holy Hand), Watchtower Poltergeist): "A poltergeist is naturally Invisible. It becomes visible only when it uses Frighten." (Other creatures' Natural Invisibility texts, e.g. Veldenar `01b3121e856820`, Animate Aria `126eb7c5827cf6`, Polong `14c28c1cfcb70b`, are **different texts and are not rows**; a row each later through the same table.)
  - **Frighten** (1 action, concentrate/emotion/fear/incapacitation/mental): "Requirements The poltergeist must be Invisible. Effect The poltergeist becomes visible, appearing as a skeletal, ghostlike humanoid. Each creature within 30 feet must attempt a Will save (DC 21), becoming Frightened 2 on a failure. On a critical failure, it's also Fleeing for as long as it's frightened. On a success, the creature is temporarily immune for 1 minute. At the start of its next turn, the poltergeist becomes invisible again." Four texts: `00beca5b0e1072` (Pathfinder Sentinel, Erissa, Poltergeist; DC 21), `04ef373f2f8b4e` (Poltergeist (Holy Hand); DC 21), `10390c5045d674` (Watchtower Poltergeist; DC 33), `17afd51d7381ae` (Saggorak Poltergeist; DC 33).
- **Frighten rows (Task 1):** four save-override rows pinned by hash: shape emanation 30 ft (every creature within 30 feet, allies included, "each creature"), Will DC 21/21/33/33; degrees: critical success `none: true`; success `none: true, immuneSeconds: 60`; failure Frightened 2; critical failure Frightened 2 plus Fleeing with `durationSeconds: "while:frightened"`; the one-minute immunity applies **on a success** (the text says "On a success"; a critical success is also a success, so it too grants it). **Requirement:** `requirements [{ type: "hasCondition", slug: "invisible" }]` through the existing `npcSelfRequirementHolds` `hasCondition` case (`combat-leaves-3.mjs` ~1095); Task 1 Step 1 finds how a reviewed override declares and passes a Requirements block (`requirementsNoted`, `npc-ability-parse.mjs` ~953) and adds the field if the table lacks it. The row's use removes the module's Invisible condition (Task 3) and says the poltergeist appears.
- **Natural Invisibility (spec 1, 2, Task 2):** `data/npc-natural-invisibility.json` entries `{ key, name, descriptionHash, heldBy: [names], reviewer, fixture { name, descriptionHash } }`; one row `natural-invisibility|poltergeist-1836` pinned to `18369608a8a039` naming the six carriers. Matching a creature requires the actor's own item to hash to the pin. When a matching creature **joins a combat** (`createCombatant`, the hook precedent at `module.mjs` ~1524) the module adds the native Invisible condition (`actor.increaseCondition("invisible")`, as Go Dark adds Hidden) and sets `flags[MODULE_ID].naturalInvisibility = { addedByModule: true, combatId }`; **nothing is added and no flag set if the creature is already Invisible** from another source; outside combat it keeps whatever the GM set. Every system rule and module check that reads Invisible then behaves as printed (the #1394 precedent).
- **Frighten use (spec 4, Task 3):** after the Frighten row's use, the module **removes the module's Invisible** (`decreaseCondition("invisible", { forceRemove: true })`, only when the flag is set; a condition from another source is never removed) and sets `flags[MODULE_ID].frightenRevealed = { combatantId, round }`. At the **start of the poltergeist's next turn** (`updateCombat` turn change, active GM only) the module re-adds Invisible and clears the flag; it also restores at combat end, adds nothing for a defeated or removed combatant,; if the creature is Invisible from another source at restore time nothing is added; if something else removed the module's condition first, the restore re-adds it only while the `frightenRevealed` flag is set. Cards: "the poltergeist appears" on use and "the poltergeist fades from sight" at the restore.
- **AI (spec 5):** Frighten is offered when the poltergeist is Invisible and at least one non-immune enemy is within 30 feet; once visible the AI treats it as an ordinary creature that turn. Per-observer visibility stays a separate topic (#1424).
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2874, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| Natural Invisibility item | passive `type: "action"` (or feat), `rules: []` | same live; Task 2 Step 1 prints its hash and rules on a live Poltergeist and Holy Hand |
| Invisible condition | n/a | `actor.conditions` / `actorHasCondition(actor, "invisible")`; added with `increaseCondition`, removed with `decreaseCondition(..., { forceRemove: true })` (the Go Dark precedent) |
| flags | n/a | `actor.flags[MODULE_ID].naturalInvisibility`, `.frightenRevealed` plain objects |
| turn change | n/a | `updateCombat(combat, changes)` with `changes.turn`/`round`; the combatant whose turn starts is `combat.combatant` |
| override row | `data/npc-save-overrides.json` | the existing rows (Menacing Growl) are the live shape; Task 1 Step 1 prints how `requirements` is read |

Type branches: already Invisible from another source versus not; Frighten used versus not; restore at next turn versus combat end versus defeated; each of the four DCs.

## Review Focus

- A poltergeist is Invisible when it joins combat and Frighten is offered only then; a visible one never offers Frighten (Tasks 2, 3).
- Using Frighten reveals it and the next turn's start hides it again; combat end restores; a defeated combatant gets nothing (Task 3).
- A condition from another source is never removed (Task 3); an already-Invisible creature gets no flag (Task 2).
- Each degree's Frightened/Fleeing and the success immunity are exact; each DC matches its creature; a changed text disables its row (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's test runs the real rows, `createCombatant` handler, Frighten use and turn-change restore on live-shaped poltergeists (stubbed saves); it must **fail** while any row, hook or call-through line is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** not removing Invisible on use (Task 3); removing an Invisible from another source (Task 3); not restoring at the next turn (Task 3); changed hash (Tasks 1, 2).

---

### Task 1: The four Frighten rows

**Files:** Modify `data/npc-save-overrides.json` (four rows), `scripts/npc-save-overrides-table.mjs` and/or the row loader only if `requirements` needs a field (Step 1). Test: `tests/poltergeist-frighten-rows.test.mjs`; regression `tests/npc-save-overrides*.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** print the five hashes on live creatures (expect those above; a mismatch stops the task) and how a reviewed override passes a Requirements block; paste on #2874.
- [ ] **Step 2: Write the failing tests:** each row validates and matches its creature's DC; failure Frightened 2; critical failure Frightened 2 and Fleeing `while:frightened`; success and critical success none with the 1-minute immunity; the requirement `hasCondition invisible` gates the offer; a changed text drops its row. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/poltergeist-frighten-rows.test.mjs tests/npc-save-overrides*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2874: the four Frighten rows`).

### Task 2: Natural Invisibility at combat entry

**Files:** Create `scripts/natural-invisibility.mjs` (`validateNaturalInvisibilityTable`, `loadNaturalInvisibilityTable`, `getNaturalInvisibilityTable`, `setNaturalInvisibilityTable`, `naturalInvisibilityEntry`, `grantNaturalInvisibility`), `data/npc-natural-invisibility.json`; modify `scripts/module.mjs` (`createCombatant` call-through through `safeRegister`). Test: `tests/natural-invisibility.test.mjs`, `tests/natural-invisibility-table.test.mjs`.

**Interfaces:** `grantNaturalInvisibility(actor, combat) -> Promise<{ added: boolean, reason? }>` (never throws; `reason: "alreadyInvisible"` leaves no flag).

- [ ] **Step 1 (live gate, read-only):** print the Natural Invisibility hash and `rules` on a live Poltergeist and a Holy Hand; paste on #2874.
- [ ] **Step 2: Write the failing tests:** a matching creature gets Invisible and the flag at combat join; an already-Invisible creature gets none; a non-matching creature or a changed text gets none; the six carriers match, the other creatures' Natural Invisibility texts do not. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/natural-invisibility.test.mjs tests/natural-invisibility-table.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2874: poltergeists are Invisible in combat`).

### Task 3: Frighten reveal and restore

**Files:** Modify `scripts/natural-invisibility.mjs` (`revealForFrighten`, `restoreInvisibility`, `clearAtCombatEnd`), `scripts/module.mjs` (`updateCombat` turn-start call-through, combat-end call-through), `scripts/dungeon-combat.mjs` (**one call-through** after the Frighten use). Test: `tests/natural-invisibility-frighten.test.mjs`.

- [ ] **Step 1: Write the failing tests:** Review Focus lines 1-3: use removes the module's Invisible and sets `frightenRevealed`; the next turn's start restores it; the restore is skipped when the flag is gone or the combatant is defeated; combat end restores; a condition from another source is never removed; the cards' wording. FAIL.
- [ ] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/natural-invisibility-frighten.test.mjs tests/go-dark*.test.mjs`. PASS.
- [ ] **Step 4: Commit** (`#2874: Frighten reveals the poltergeist`).

### Task 4: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/poltergeist-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-3 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, a table, hooks); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** start a combat with a Poltergeist and PCs (Invisible, Frighten offered); it Frightens (visible, saves, Frightened 2, Fleeing on a critical failure) and fades from sight at the start of its next turn. Note results on the ticket. **Step 7: Commit** (`#2874: wire the poltergeist visibility`).

---

## Gate

- **Architecture impact:** one new `scripts/` file, a table and hooks; Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Design points (review notes):** (1) the four Frighten rows are built here, not in #2390 as the spec assumed (the owner's 2026-12-18 approval of the four rows, recorded in #2390's plan, still stands); (2) the poltergeist is Invisible from the start of combat, outside combat it keeps whatever the GM set; (3) Frighten's immunity applies on any success, as the text says; (4) per-observer visibility is #1424.
- **Ordering:** 1, 2, 3 in order (3 needs 1 and 2), 4 last. `module.mjs` and `dungeon-combat.mjs` seams overlap other open plans: run one at a time.

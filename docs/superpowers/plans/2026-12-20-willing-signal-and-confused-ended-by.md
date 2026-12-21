# Willing Signal and Confused-Ended-By Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (#3244) Give the drain family a GM-set "willing" signal so Extract Memory and the other abilities whose Requirements say "or willing" can be offered against a willing target; (#3245) record, and pin with a guard test, that nothing in the module ends Confused early, so Extract Memory's critical-failure restriction already holds.

**Architecture:** One boolean actor flag `flags.pf2e-dungeon-crawl.willing` (default false), set by the GM through a `setWilling(token, boolean)` API call and a token-HUD toggle, cleared at combat end. A small pure helper `isWilling(actor)` reads it, and the drain-family candidate builders accept it as one more qualifying state beside Grabbed, Paralyzed, Restrained and Unconscious. #3245 adds no feature code: a scan guard pins the "Confused is never ended early" fact.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-willing-signal-and-confused-ended-by-design.md` (Refs #3244 and #3245, both stay open as trackers).

## Global Constraints

- Refs #3244, #3245, stay open: no closing keyword anywhere.
- The flag is GM-set only. The AI never prompts a player to agree (that would stall the turn). A creature without the flag behaves exactly as today.
- The flag is cleared at combat end (`deleteCombat` for the module's combat), so a creature is not willing forever.
- Only the abilities whose Requirements clause names "willing" are changed, and only a row that currently drops "or willing". The spec's seven: Extract Memory (Nymolus), Implant (Xill), Siphon Mind (Ilakni), Tissue Siphon, Vargouille's Kiss (drain family; "Grabbed, Paralyzed, Restrained, Unconscious, or willing"), plus Bond with Host (a bond ability) and Warding Shift ("adjacent to a willing ally"), which are not drain-family rows: Task 2 Step 1 checks each against its existing table row and changes only what drops "or willing"; abilities that mention a willing creature only in the effect text are out of scope. The Middenworm (#2370) text already lists "willing" in `npc-drain-variants.mjs` as not modeled: that row reads the flag too once it exists.
- `scripts/dungeon-combat.mjs` is frozen (#2388): no edit there (the vocabulary caller at ~5130 already calls `drainCandidates`).
- Agents never bump `module.json`.
- Architecture impact: a new module `scripts/willing-signal.mjs` imported by the candidate builders and `module.mjs`; refresh `docs/architecture.md` prose and GROUPS in the same PR with the `update-architecture-docs` skill (never the generated Mermaid block), and run the cycle and export-pin guards.
- Deployment impact: world reload; no containers or hosts. The #3245 task changes only a test.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Willing flag | `actor.getFlag("pf2e-dungeon-crawl", "willing")` a boolean; the HUD toggle writes the actor's flag (for an unlinked token, the token's synthetic actor) | n/a | Task 1 Step 1 live read-only check of where the HUD toggle's write lands for a linked and an unlinked token |
| Conditions | `actor.conditions` / `actorHasCondition(actor, slug)` | same | existing drain builders |
| Opponent pool | `combatantOpponents(combat, combatant)`: a party member is an opponent of an NPC | n/a | `drainCandidates` in `combat-leaves-3.mjs` |
| Combat end | `deleteCombat` hook with the combat document | n/a | `attach-rider.mjs` / `aura-source.mjs` register the same hook |

Tests give a live actor with the flag set and unset, each of the five drain-family texts offered only against a willing target, and the flag cleared at combat end, alongside the pack shape.

## Review Focus

- A willing party character is offered to the drain abilities only while the flag is on; once combat ends the flag is gone and a later combat starts unwilling.
- Unlinked tokens: two tokens of one actor, only one flagged willing, still resolve per token (the flag lives on the token's actor, not the base actor).
- A creature that is both willing and in a qualifying condition is offered once, not twice.
- Setting the flag on a creature not in a combat works and is cleared when the next combat that includes it ends (the sweep clears flagged actors on every module combat end, not only combatants of that combat).
- A player cannot set the flag: the HUD control is GM-only and the API call checks `game.user.isGM`.

---

### Task 1: The flag, `setWilling`, the HUD toggle and the combat-end clear

**Files:**
- Create: `scripts/willing-signal.mjs`
- Modify: `scripts/module.mjs` (a `renderTokenHUD` registration beside the others at ~1392, a `deleteCombat` registration, and exposing `setWilling` on the module API object the other APIs use; mirror how an existing GM-only HUD handler such as `handleSwallowCorpseHud` in `combat-leaves-4.mjs` is wired), `lang/en.json` (the HUD label, e.g. `PF2EDC.Willing.ToggleButton`)
- Test: `tests/willing-signal.test.mjs` (create), `tests/socket-registration-ready.test.mjs` untouched unless a registration moves

**Interfaces:**
- Consumes: `isModuleCombat(combat)`, the GM check the other HUD handlers use.
- Produces: `WILLING_FLAG = "willing"`; `isWilling(actor) -> boolean` (true only when the flag is exactly `true`; unreadable gives false); `setWilling(token, value) -> Promise<boolean>` (GM only; writes the flag on `token.actor`; false for a non-GM, a missing actor, or a failure, logged); `handleWillingHud(app, element, overrides = {})` (adds a GM-only toggle button to the token HUD, labelled and `aria-pressed` by state; a `run` seam for tests); `clearWillingAtCombatEnd(combat, deps) -> Promise<number>` (clears the flag on every actor in the scene's tokens, and the combat's combatant actors, that carries it; number cleared; never throws; active GM only).

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** For a linked and an unlinked token, report which actor `token.actor` is and where `setFlag` lands, so the HUD toggle writes the per-token actor for an unlinked token. Record in the test header.
- [ ] **Step 2: Write the failing tests.** `isWilling` true for `true`, false for `false`, undefined, `"true"`, `1` and a missing actor; `setWilling` by a GM sets and clears (returns true), by a non-GM does nothing and returns false; the HUD handler adds one button for a GM, none for a player, removes a stale button before re-adding (no duplicates on re-render), pressed state matches the flag, and clicking calls `setWilling` with the opposite value; `clearWillingAtCombatEnd` clears flagged actors (combatants' and scene tokens'), skips others, ignores a non-module combat, does nothing on a non-GM client, and survives a failing update on one actor.
- [ ] **Step 3: Run** `npx vitest run tests/willing-signal.test.mjs`. Expected: FAIL, module missing.
- [ ] **Step 4: Implement** `scripts/willing-signal.mjs` and the `module.mjs` registrations; refresh `docs/architecture.md` prose and GROUPS with the `update-architecture-docs` skill.
- [ ] **Step 5: Run** `tests/willing-signal.test.mjs`, the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3244): GM-set willing flag, HUD toggle, cleared at combat end` (Refs #3244, stays open).

### Task 2: Read the flag in the drain-family builders

**Files:**
- Modify: `scripts/combat-leaves-3.mjs` (`drainCandidates`: the helpless test at the `isHelplessTarget` filter, ~2121-2150), `scripts/npc-drain-variants.mjs` (`WIDE_CONDITIONS` use for the Middenworm, and any other state test for a row whose text names "willing"; update the stale "willing is not modeled" comment at line ~27), the sibling builders for the other rows the Step 1 scan finds (`scripts/npc-drain.mjs`, `scripts/npc-grab-save.mjs` if one of the seven lives there), the reviewed tables under `data/` only if a row's requirement text must change
- Test: `tests/npc-drain*.test.mjs` (find with `ls tests | grep -i drain`), `tests/dungeon-combat-drain*.test.mjs`

**Interfaces:**
- Consumes: `isWilling(actor)` from Task 1.
- Produces: the drain-family state tests accept `isWilling(target.actor)` as one more qualifying state (an OR beside the conditions), where the row's own text allows "willing". A creature without the flag behaves as today.

- [ ] **Step 1: Scan the seven (read-only).** From the pf2e 8.7.2 packs in `~/pf2e-data`, read the Requirements of Extract Memory, Implant, Siphon Mind, Tissue Siphon, Vargouille's Kiss, Bond with Host and Warding Shift, and find each one's existing table row or builder (`grep -n` the names in `data/` and `scripts/`). Record in the PR which rows exist, which already allow "willing", and which change. A row whose text says "willing ally" (Warding Shift) reads the flag on an ALLY, not an opponent: do not widen an opponent pool for it; if it has no row today, leave it and say so in the PR.
- [ ] **Step 2: Write the failing tests** (live-shaped actors and combatants): for each changed row, a willing target with none of the qualifying conditions is offered; the same target without the flag is not; a target that is both willing and Grabbed is offered once; clearing the flag removes the offer; the Middenworm accepts a willing creature and its "not modeled" comment is gone; an unchanged row's behaviour is identical (existing tests stay green).
- [ ] **Step 3: Run** the affected test files. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** the OR at each state test, importing `isWilling`. Keep each edit minimal; do not restructure the builders.
- [ ] **Step 5: Run** the affected files, `tests/willing-signal.test.mjs`, the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3244): drain-family abilities accept a willing target` (Refs #3244, stays open).

### Task 3 (#3245): pin that nothing ends Confused early

**Files:**
- Create: `tests/confused-never-ended-early.test.mjs`
- Modify: none (no runtime change)

**Interfaces:**
- Consumes: nothing.
- Produces: a whole-`scripts/` scan guard that fails when a script removes or decreases the Confused condition outside its own timer (the module never automates Confused's recovery flat check, so Extract Memory's critical failure, "can only roll to end this condition if it takes damage from the nymolus themself or if counteracted", already holds).

- [ ] **Step 1: Confirm by search (read-only).** `grep -rn "confused" scripts/*.mjs` for `decreaseCondition`, `removeCondition`, `deleteEmbeddedDocuments` and `toggleCondition` on the confused slug, and for anything that makes a flat check (DC 11) on damage. Record the result in the test header. If any code ends Confused early (other than the 60-second timer), stop and message the planner with the file and line.
- [ ] **Step 2: Write the guard test** with a vacuity check (the pattern matches a synthetic `actor.decreaseCondition("confused")` and does not match an applying call such as `increaseCondition("confused", ...)`) and an allowlist of `{ file, reason }` entries (empty if the search finds none; the timer's own expiry path, if it deletes the condition, is the one legitimate entry with its reason).
- [ ] **Step 3: Run** `npx vitest run tests/confused-never-ended-early.test.mjs`. Expected: PASS (the fact already holds). If it fails, the failing lines are the Step 1 stop condition.
- [ ] **Step 4: Commit** `test(#3245): guard that nothing ends Confused early` (Refs #3245, stays open). Note in the PR that the guard comes with the instruction: if Confused's recovery flat check is ever automated, this restriction needs a record then.

### Gate

World reload needed (Task 1 and 2). The architecture-doc check from Task 1 passes. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set: toggles Willing on a zz party character through the token HUD, confirms an AI Nymolus offers Extract Memory against it and does not once the toggle is off, then ends the combat and confirms the flag is gone. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3244, #3245, stay open".

## Self-review

- Spec coverage: the flag, API, HUD and combat-end clear (Task 1), the drain-family read and the per-row check of the seven (Task 2), #3245's no-code finding pinned by a guard (Task 3), architecture refresh (Task 1).
- The Warding Shift ally case is called out so the opponent pool is not widened by mistake.
- Types: `isWilling`, `setWilling`, `handleWillingHud`, `clearWillingAtCombatEnd` are defined in Task 1 and only `isWilling` is used by Task 2.

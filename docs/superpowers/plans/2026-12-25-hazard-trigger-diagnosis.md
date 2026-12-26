# Hazard Action Triggers: Say Why a Joined Hazard Did Not Fire Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a gallery hazard (the Poisoned Dart Gallery's Continuous Barrage) is joined to a combat but cannot fire because of a real setup problem, the active GM gets one plain whisper per cause per session naming the hazard and the fix; normal skips (a creature outside the room, an unjoined hazard, an unperformed action) stay silent.

**Architecture:** A new leaf `scripts/hazard-trigger-diagnosis.mjs` exports the pure `whyBarrageSkipped(combat, combatant, deps)` and the once-per-session reporter `reportSkips(...)`; `scripts/hazard-action-trigger.mjs` calls it after the existing `isGM` gate in `fireActionFinished` and in `onActionMessage`; the existing changed-text drift whisper stays the only report for that cause.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-hazard-trigger-diagnosis-design.md` (Refs #3708, #3446, #3678).

**Depends on:** nothing unmerged. #3678's flag registry is unrelated (this is about triggers, not flags).

## Global Constraints

- **Causes (exactly five):** `no-token` (a hazard combatant with no `token`), `disabled` (the `trapDisabled` flag set), `destroyed` (`hasHealth` and hp at or below 0), `renamed` (the actor's `system.slug` (or sluggified compendium source name) matches a reviewed `actionFinished` entry's hazard, but its `name` does not: the "name miss"), `no-room` (`hazardAreaFor(scene, token, ...)` returns null: no module room under the hazard's centre). The changed-text case keeps its existing memoed drift whisper and is not a sixth cause.
- **Scope of "a hazard":** a hazard combatant (`isHazardCombatant`) whose actor is the module's own gallery: it matches an `actionFinished` entry by exact name or by slug (the `renamed` case). Any other hazard is never diagnosed. The `actionFinished` kind only.
- **Silent by design:** a creature outside the room (the room exists, the creature is not in it), an unjoined hazard (no hazard combatant), an unperformed action, a hazard's own action, the re-entrancy guard, a client that is not the active GM. Nothing claims the module can explain "no active GM"; the README says so in one line.
- **Words:** one plain sentence per cause naming the hazard and the fix, in `lang/en.json` keys `PF2EDC.Dungeon.Trap.Diagnosis.<cause>` (each with `{hazard}`; `renamed` also `{name}` and `{expected}`), e.g. "Poisoned Dart Gallery is joined to the combat but its token is not on this scene"; "... is named 'Dart Gallery' but the module only recognises its compendium name".
- **Once per session per cause:** a module-scope `Set` keyed `<hazardActorId>|<cause>` suppresses repeats until the page reloads; `reportSkips` returns the causes it actually posted (for tests). A throwing whisper is caught and does not mark the cause reported.
- **Where:** after the `isGM` gate in `fireActionFinished` (also when `executionResult` says the action was taken; never for an unperformed action) and in `onActionMessage` for a player's action; a diagnosis never changes what fires (`barrageSources` is untouched).
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| hazard combatant | `combat.combatants` entries with flag `hazardCombatant`; `token` may be null if the token was deleted; `actor` the synthetic hazard actor | n/a | hazard-action-trigger.mjs:126 |
| disabled / destroyed | actor flag `trapDisabled`; `system.attributes.hasHealth`, `hp.value` | n/a | hazard-action-trigger.mjs:113 |
| slug | `actor.system.slug` (pf2e hazard slug) and `actor.name` | the pack hazard `system.slug`/name | Task 1 |
| entries | `hazardReactionsFor(actor, table, { onDrift })` filtered to `trigger.kind === "actionFinished"` | `data/hazard-reactions.json` | hazard-action-trigger.mjs:131 |
| room | `hazardAreaFor(scene, token, { combatants })` an array or null | n/a | hazard-area.mjs |

## Review Focus

- Each of the five causes produces exactly one whisper naming the hazard; the same cause twice in a session produces one.
- A creature outside the room, an unjoined hazard and an unperformed action produce none; a client that is not the active GM produces none.
- A renamed actor with the right slug is reported; a different hazard entirely (no matching slug) is not.
- A hazard that fires normally produces no diagnosis; diagnosing never changes `barrageSources`' result or what fires.
- A throwing whisper or an unreadable actor never throws out of the trigger and never blocks the barrage.

## File Structure

- Create `scripts/hazard-trigger-diagnosis.mjs`, `tests/hazard-trigger-diagnosis.test.mjs`.
- Modify `scripts/hazard-action-trigger.mjs`, `lang/en.json`, `README.md` (one line on the active-GM limit), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend `tests/hazard-action-trigger*.test.mjs`.

---

### Task 1: Live read of the hazard's slug and name

**Files:** none (read-only; results go in the PR body).

- [ ] **Step 1: Read-only check** (ops-verifier or REST query, no writes): on a live Poisoned Dart Gallery token's actor, `actor.name`, `actor.slug` and `actor.system.slug` (which one exists on a v14 hazard actor), and on a renamed copy the same; record which field the `renamed` read uses and what `hazardReactionsFor` does with a renamed actor (it matches none, which is the "name miss").

### Task 2: The diagnosis leaf

**Files:** Create `scripts/hazard-trigger-diagnosis.mjs`, `tests/hazard-trigger-diagnosis.test.mjs`; Modify `lang/en.json`.

**Interfaces:**
- Produces: `DIAGNOSIS_CAUSES = ["no-token","disabled","destroyed","renamed","no-room"]`; `whyBarrageSkipped(combat, combatant, deps): { hazardCombatant, cause }[]` (pure; `deps = { table, hazardArea?, slugOf? }`); `reportSkips(skips, deps): Promise<string[]>` (posts through `deps.whisper`, once per `hazardActorId|cause` per session; `deps.seen` a test seam); `resetDiagnosisSession()` for tests.

- [ ] **Step 1: Write the failing tests** (an unlinked Poisoned Dart Gallery with its real pack items, combatants as live documents, `hazardAreaFor` stubbed): each of the five causes yields one cause entry and one whisper naming the hazard; the same cause twice posts once; a creature outside the room, an unjoined hazard and a hazard combatant as the acting creature yield none; a renamed actor with the right slug is reported and a different hazard entirely is not; a normal firing hazard yields none; a throwing whisper does not mark the cause seen and does not throw; the changed-text drift is not a diagnosis cause.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-trigger-diagnosis.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (imports `hazardReactionsFor`/`getHazardReactionTable` from `hazard-reactions.mjs`, `hazardAreaFor` from `hazard-area.mjs`, `isHazardCombatant` through a dep to avoid a cycle with `hazard-turn.mjs` if needed; confirm no cycle) and the language keys.
- [ ] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3708): diagnose why a joined hazard's trigger did not fire"`.

### Task 3: Wire the trigger, docs and the live check

**Files:** Modify `scripts/hazard-action-trigger.mjs`, `README.md`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/hazard-action-trigger*.test.mjs`.

- [ ] **Step 1: Write the failing tests:** `fireActionFinished` on a joined gallery with no token on the scene posts the `no-token` diagnosis once and fires nothing; a disabled gallery posts `disabled`; a performed action by a creature outside the room posts nothing; an unperformed action (`executionResult` null) posts nothing; `onActionMessage` for a player in a gallery whose room is missing posts `no-room`; a non-GM client posts nothing; `barrageSources`' return and what fires are identical to today in every existing case.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-action-trigger*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** the two call sites after the `isGM` gate (and the performed-action check) in `fireActionFinished` and `onActionMessage`, each wrapped so a failure never reaches the trigger; the README line.
- [ ] **Step 4: Run to verify pass:** the trigger tests, `tests/hazard-reactions.test.mjs`, the `lang/en.json` key guards, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-trigger-diagnosis.mjs` imported by `hazard-action-trigger.mjs`; the #3446 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Poisoned Dart Gallery joined to a combat with its token deleted, then disabled, then at 0 HP: one whisper per cause on the first AI action each; a second action of the same cause posts nothing; a creature outside the room posts nothing.
- [ ] **Step 7: Commit** `git commit -m "feat(#3708): the GM is told why a hazard trigger did not fire"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the five causes and the pure function (Task 2); plain wording keys (Task 2); once per session per cause (Task 2); active GM only, the two call sites (Task 3); silent cases (Tasks 2-3 tests); README line (Task 3); the five spec tests (Tasks 2-3).
- Found beyond the spec: `renamed` needs the slug read, so Task 1 confirms which field a v14 hazard carries; `isHazardCombatant` lives in `hazard-turn.mjs`, so the leaf takes it by dep if importing would cycle.
- Left to code reads at implementation: Task 1's slug field and the exact drift whisper text.
- Types: `DIAGNOSIS_CAUSES`, `whyBarrageSkipped`, `reportSkips`, `resetDiagnosisSession` are named the same in every task.

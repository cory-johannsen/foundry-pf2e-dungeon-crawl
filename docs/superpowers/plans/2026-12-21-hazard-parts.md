# Hazard Capability H: Several Actors in One Hazard (Malevolent Mannequins) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reviewed hazard row can bind several tokens of one hazard actor as parts; the Malevolent Mannequins act for 3 actions per live part, each part Striding 50 ft and Striking twice with its own multiple attack penalty.

**Architecture:** A new leaf `scripts/hazard-parts.mjs` binds the parts (tokens of the hazard's actor in the same module room), counts live parts and runs a per-part sub-routine from each part's own token; `hazard-turn.mjs` gains a `perPart` step. Telekinetic Swarm Trap stays a GM card and gets a follow-up capability request.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-hazard-parts-design.md` (Refs #3451, #3251, #3028, #3447).

**Depends on:** #3447 (capability D: the `move` step and `towardNearest`, plan `2026-12-21-hazard-movement-random-direction.md`) must be merged first; the per-part sub-routine uses its `move` step. This ticket gets `blocked` alongside `planned`. #3448, #3449 and #3450 also add step kinds to `hazard-turn.mjs`; whichever merges later rebases.

## Global Constraints

- **Malevolent Mannequins** (level 14, 9 actions): one actor (70 HP, AC 35) for three mannequins. Each mannequin uses three of the haunt's actions each turn; the haunt loses three actions each turn for every disabled or destroyed mannequin. Each uses its first action to **Stride up to 50 feet** and its remaining two to make **clockwork fist Strikes**; each has its **own separate multiple attack penalty**. The Awaken reaction (a creature within 30 feet of a mannequin: all Stride toward it, then initiative) and the two disable checks stay with the GM (reviewer note).
- A part is one token of the hazard's actor in the same module room as the anchor token (the first, which carries the combatant). If fewer than the row's `parts.count` tokens are present the row stays a GM card (whole-or-nothing, #3251). A part is lost when its token is at 0 HP or carries the GM's `hazardPartDisabled` flag; each lost part removes its 3 actions.
- Strike variants: variant index 0 for a part's first Strike, 1 for its second (the `AtVariant` path takes an index; the multiple attack penalty resets per part).
- Telekinetic Swarm Trap stays a GM card; its audit reason names the missing state (a growing cloud damage value, a rebuilt cloud with its own HP, designated targets that persist until 1 mile away). Its File request goes to the reporter after this merges and when the dispatcher says (not filed by the planner).
- Hazard code stays out of `dungeon-combat.mjs` (#2388). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| hazard actor | `type: "hazard"`, `isComplex`, one actor; routine HTML says "Each of the mannequins uses three of the haunt's actions"; items `Awaken` (reaction), `Clockwork Fist` (melee) | pack `hazards/malevolent-mannequins.json` (hp 70) | the pack, read at planning |
| parts | several unlinked tokens whose `token.actor` is the same hazard actor (`actor.id` equal), `token.actorLink` false: HP is per-token (synthetic actor), so a part's HP reads `token.actor.system.attributes.hp.value` | n/a | spec design 1 |
| combatant | one `Combatant` for the anchor token (`joinHazard`, hazard-turn.mjs:29, matches by `tokenId`) | n/a | hazard-turn.mjs:29-46 |
| disabled flag | token flag `hazardPartDisabled` (module-owned boolean), read with `getFlag` | n/a | spec design 2 |

## Review Focus

- Three live parts act for 9 actions, two live parts for 6; a destroyed part (0 HP) and a GM-disabled part each cost 3 actions.
- Each part's second Strike takes its own multiple attack penalty (variant 1) and the next part starts clean (variant 0).
- Two tokens when the row says three stay a GM card with nothing applied; a token of a different actor in the room is not a part.
- All parts of one hazard are bound once per turn, in a stable token order (sorted by token id), and the anchor is first.
- A part with no creature in reach still Strides and skips the Strikes without error; a part blocked from Striding still Strikes.
- A changed text disables the row.

## File Structure

- Create `scripts/hazard-parts.mjs`, `tests/hazard-parts.test.mjs`, `tests/hazard-turn-parts.test.mjs`.
- Modify `scripts/hazard-turn.mjs` (the `perPart` step and `parts` row field), `data/hazard-routines.json`, `tests/fixtures/hazard-routine-audit.json`, `docs/architecture.md`, GROUPS.

---

### Task 1: Binding and counting parts

**Files:** Create `scripts/hazard-parts.mjs`, `tests/hazard-parts.test.mjs`.

**Interfaces:**
- Produces: `PART_DISABLED_FLAG = "hazardPartDisabled"`; `bindParts(scene, anchorToken, { count, combatants = [] }): Array<TokenDocument> | null` (null when fewer than `count` tokens of the anchor's actor stand in the anchor's module room; the anchor first, the rest by token id); `isPartLive(token): boolean` (HP above 0 and the flag not set); `liveParts(parts): TokenDocument[]`; `actionBudget(parts, perPart = 3): number` (3 per live part); `variantFor(strikeNumber: 1|2): 0|1`.

- [ ] **Step 1: Write the failing tests** (live-shaped: unlinked tokens with their own synthetic `actor.system.attributes.hp.value`, a `getFlag` returning the disabled flag, module-room tiles as in `hazard-area.mjs`): three tokens give three parts and a budget of 9; one at 0 HP gives 6; one flagged disabled gives 6; both give 3; two tokens for `count: 3` return null; a token of a different actor in the room is not a part; the anchor is first and the order is stable across calls; `variantFor` is 0 then 1.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-parts.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the exports. Reuse the room-tile lookup of `hazard-area.mjs` (export a small `roomTileAt` wrapper from there if it is not exported; one line, no behaviour change).
- [ ] **Step 4: Run to verify pass:** the same file and `tests/hazard-area*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3451): bind and count a hazard's parts"`.

### Task 2: The `perPart` step, the Mannequins row and the audit

**Files:** Modify `scripts/hazard-turn.mjs`, `data/hazard-routines.json`, `tests/fixtures/hazard-routine-audit.json`; Test `tests/hazard-turn-parts.test.mjs`.

**Interfaces:**
- Consumes: Task 1's exports; the #3447 `move` step (`{ action: "move", feet, direction: "towardNearest" }`) and the existing `trigger` step.
- Produces: row field `parts: { count, name }`; step `{ action: "perPart", steps: [ ... ] }` accepted by `validateRoutineTable` (nested steps validated by the same `rowProblems` rules, no nested `perPart`); `runRoutine` runs the nested steps once per live part **from that part's own token**, with `deps.trigger` called with that token as `hazardToken` and a `variant` option (0 for the first Strike of the part, 1 for the second).

- [ ] **Step 1: Write the failing tests** (live-shaped hazard actor `type: "hazard"`, `isComplex`, three unlinked tokens, creatures in a module room; the real Mannequins row; a recording `deps.trigger` and `moveToken`): three live parts run three Stride-plus-two-Strike sequences (3 moves, 6 triggers) in token order from each part's own token; two live parts run two; a destroyed part and a GM-disabled part are each skipped; each part's triggers carry variant 0 then 1 and the next part restarts at 0; two tokens for `count: 3` return a GM card with nothing run; a part with no creature in reach still moves and runs no Strikes; the validator rejects a `perPart` with no `steps`, a nested `perPart` and a `parts.count` below 1; a changed text matches no row.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-turn-parts.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the validation and the `runRoutine` branch. First read how `deps.trigger` (`triggerTrap`, `trap-combat.mjs:219`) selects its Strike and whether it takes a variant: if it does not, add an optional `variant` to its `deps`/options passing through to `rollAndApplyStrikeAtVariant` (the existing variant seam, `dungeon-combat.mjs` calls it with an index; do **not** edit `dungeon-combat.mjs`: pass the index from the `trap-combat.mjs` strike branch). The row goes in `data/hazard-routines.json` with the hash computed from the pack text (never typed from memory): `parts: { count: 3, name: "Malevolent Mannequin" }`, one `perPart` step = `move` 50 ft `towardNearest`, then `trigger` at `adjacentCreatures` twice. Reviewer note: Awaken and the disable checks stay with the GM. Flip the Mannequins audit row to `entered`; rewrite Telekinetic Swarm Trap's reason to name the missing state.
- [ ] **Step 4: Run to verify pass:** the new test, the existing hazard-turn, hazard-area and trap-combat tests, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-parts.mjs` imported by `hazard-turn.mjs`; GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Malevolent Mannequins with three tokens in a module room and two creatures: the hazard's turn moves each mannequin up to 50 ft toward the nearest creature and Strikes twice each, the second Strike at the -5 multiple attack penalty; disabling one token cuts the turn to two mannequins.
- [ ] **Step 7: Commit** `git commit -m "feat(#3451): parts: the Malevolent Mannequins act per part"`.

## Gate

- #3447's code is merged before work starts; targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`. After the merge the dispatcher asks the reporter to file the Telekinetic Swarm Trap capability ticket.

## Self-review

- Spec coverage: parts binding with the whole-or-nothing fallback (Task 1); the action budget and lost parts, incl. the `hazardPartDisabled` flag (Task 1); the `perPart` step with per-part penalties (Task 2); the entered Mannequins row, Awaken and disable checks recorded as GM-held (Task 2); Telekinetic stays a GM card with a follow-up (Task 2 and Gate); the five spec tests (Tasks 1-2).
- Not in the spec, added: the random spawn placing `count` tokens is not built (the GM places them by hand; the spec lists it as an option). If the spec's random spawn is wanted it is a follow-up.
- Left to code reads at implementation: whether `triggerTrap` takes a variant (Task 2 Step 3), the exact shape of the #3447 `move` step once merged, and the room-tile helper's export.
- Types: `bindParts`, `isPartLive`, `liveParts`, `actionBudget`, `variantFor`, `PART_DISABLED_FLAG`, the `perPart` step and `parts` field are named the same in every task.

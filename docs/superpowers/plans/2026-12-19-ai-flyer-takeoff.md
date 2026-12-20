# AI Flyer Take-off Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A grounded AI creature with a fly Speed and a reviewed Powerful Dive entry can take off (the PF2e Fly action, straight up to the module's fly height in its own square) when a legal dive follows, so wyverns can actually use Powerful Dive and Punishing Momentum in play (#2397).

**Architecture:** New pure module `scripts/flyer-takeoff.mjs` (`takeoffOffered`, `takeoffCandidate`) decides and builds one candidate `fly:takeoff` (type `stride`, `posture: "takeoff"`, cost 1). `planNpcMove` (`scripts/combat-leaves-4.mjs`, the `divePlanProblem` call ~3673) gains an optional `opts.startElevation` so the planner can be asked "would a dive be legal from the fly height" without moving anything. The candidate is added where movement candidates are assembled (`agent-candidates.mjs` `buildMovementCandidates` takes an optional precomputed `takeoff` argument; `buildCandidateList` passes it through) and executed in the `stride` branch of the decision apply (`dungeon-combat.mjs` ~16172) by one call-through: `setMoverElevation(combatant, "fly")`, one action spent, no horizontal move. No new elevation model, no forced landing.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-ai-flyer-takeoff-design.md`. Refs #2917, #2397, #1574.

## Global Constraints

- **Rule (spec, PF2e Fly as written):** Fly is 1 action, "move up to your fly Speed", requires a fly Speed; nothing requires horizontal movement, so rising to the fly height and stopping is a legal Fly (10 feet of the fly Speed, `FLY_ELEVATION_FT` = 10, `combat-primitives.mjs` ~2452). Reactive Strike triggers on leaving a square, not on rising in place, so reactions are unchanged. No house rule.
- **When offered (Task 1, all must hold, else no candidate):** (a) the creature is grounded (`token.elevation` 0) with a fly Speed (`moverSpeedsOf(actor)` has `fly`; the module's `NPC_MOVE_MODES`); (b) it has a **reviewed Powerful Dive entry** (`diveEntryFor` over its items, `npc-powerful-dive.mjs` ~103, hash-pinned); (c) **at least 3 actions remain** (1 to take off, 2 for the dive); (d) the dive planner, asked with `startElevation: FLY_ELEVATION_FT`, returns a legal plan to at least one enemy (forward 20 ft, descent 10 ft, the size rule: `divePlanProblem` null) through `planNpcMove(combat, combatant, descriptor, "approach", target, { startElevation })`. The AI never takes off and then cannot dive. Not offered to an airborne carrier, a creature without a fly Speed, one without a dive entry, one with fewer than 3 actions, or one with no legal dive path.
- **Execution (Task 2):** `fly:takeoff` sets the elevation through `setMoverElevation(combatant, "fly")` (re-read fresh: a creature already airborne by then does nothing and spends nothing), stays in the square, spends 1 action; the token update is written once and a failed write is reported by `setMoverElevation` and the action still counts as taken only if the elevation actually changed (Task 2 Step 1 reads the return behaviour). The card says "takes off" and notes the elevation.
- **After take-off:** #2397's existing wiring offers the dive since the carrier is airborne: a turn is take-off then dive, 1 + 2 actions. **Landing:** no rule forces a flyer to land at the end of its turn, so none is added; it stays at 10 ft until a non-fly move lands it (as `setMoverElevation` already does for a land Stride).
- **Left out:** a generic Fly candidate (approach, retreat, hazard crossing): it would spend the forward distance the dive needs and change every flyer's behaviour; the reporter can ticket it.
- Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2917, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| token elevation | n/a | `token.elevation` number on the token document (0 grounded, 10 flying), `Number(token.elevation) \|\| 0` as `setMoverElevation` reads it; Task 1 Step 1 prints a live grounded and an airborne wyvern |
| speeds | `system.attributes.speed.otherSpeeds` | `moverSpeedsOf(actor)` over the live prepared actor (derived; a fly Speed appears under the `fly` key there); fixtures carry both |
| dive entry | `data/npc-powerful-dive.json` row by hash | `diveEntryFor(item, table)` on the live item; Task 1 Step 1 prints a live Wyvern's Powerful Dive hash |
| actions remaining | n/a | `getAgentTurnState(combat, id).actionsRemaining` |

Type branches: grounded versus airborne; fly Speed versus none; dive entry versus none; 3, 2, 1 actions; legal dive path versus not (size rule, distance, no enemies).

## Review Focus

- Take-off is offered only to a grounded flyer with a dive entry, 3 actions and a legal dive path; never otherwise (Task 1).
- Executing it sets elevation 10, stays in the square, spends 1 action; an already airborne creature spends nothing (Task 2).
- After take-off the dive is offered and resolves with a start elevation of 10 (Task 2).
- The existing "a grounded wyvern is offered only land moves" test changes only for the stated conditions (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's test runs the real candidate builder and executor path with a live-shaped grounded wyvern, a legal target and 3 actions (stubbed token update), asserting `fly:takeoff` is offered, executed and followed by a dive candidate; it must **fail** while the module, the planner option or the call-through line is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** offering with 2 actions (Task 1); offering with no legal dive path (Task 1); offering to an airborne carrier (Task 1); spending an action when already airborne (Task 2).

---

### Task 1: The decision and the planner option

**Files:** Create `scripts/flyer-takeoff.mjs` (`takeoffOffered`, `takeoffCandidate`); modify `scripts/combat-leaves-4.mjs` (`planNpcMove` accepts `opts.startElevation`, used in the `divePlanProblem` call ~3673), `scripts/agent-candidates.mjs` (`buildMovementCandidates` gains optional `takeoff`, `buildCandidateList` passes it), `scripts/dungeon-combat.mjs` (**one call-through** where the candidate list is assembled: compute `takeoff` through `takeoffOffered`). Test: `tests/flyer-takeoff.test.mjs`, update `tests/npc-powerful-dive-wiring.test.mjs` for the stated conditions only; regression `tests/agent-candidates*.test.mjs`, `tests/plan-npc-move*.test.mjs`.

**Interfaces:** `takeoffOffered({ grounded, hasFlySpeed, hasDiveEntry, actionsRemaining, diveLegalFromAir }) -> boolean`; `takeoffCandidate({ id: "fly:takeoff", type: "stride", posture: "takeoff", targetId: null, cost: 1, summary: "Take off (fly to 10 ft) to dive" })`.

- [x] **Step 1 (live gate, read-only):** print a live grounded Wyvern's token elevation, speeds, Powerful Dive hash and the dive planner's answer with a hypothetical `startElevation` 10 (via a read-only call of `planNpcMove` with the new option once added, or by reading `divePlanProblem` directly); paste on #2917.
- [x] **Step 2: Write the failing tests:** Review Focus lines 1 and 4 plus the spec's testing list (live-shaped elevation and speeds beside the compendium shape). FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/flyer-takeoff.test.mjs tests/npc-powerful-dive-wiring.test.mjs tests/agent-candidates*.test.mjs tests/plan-npc-move*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2917: offer a take-off Fly before a dive`).

### Task 2: Executing the take-off

**Files:** Modify `scripts/dungeon-combat.mjs` (**one call-through** in the `stride` branch ~16172: `posture === "takeoff"` runs `takeOff(combatant)`), `scripts/flyer-takeoff.mjs` (`takeOff(combatant, deps) -> Promise<{ performed, text }>`; deps default to `setMoverElevation`), `scripts/agent-action-display.mjs` only if the card text needs a case. Test: `tests/flyer-takeoff-execution.test.mjs`.

- [x] **Step 1: Write the failing tests:** Review Focus lines 2 and 3 (elevation 10 written once, same square, one action; already airborne writes nothing and spends nothing; after take-off the dive candidate is offered and `divePlanProblem` sees start elevation 10; a failed token write reports and spends no action). FAIL.
- [x] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/flyer-takeoff-execution.test.mjs tests/npc-powerful-dive*.test.mjs`. PASS.
- [x] **Step 4: Commit** (`#2917: execute the take-off`).

### Task 3: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/flyer-takeoff-wiring.test.mjs`.

- [x] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [x] **Step 3: Run:** the wiring test, Tasks 1-2 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [x] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a grounded Wyvern with 3 actions and a PC in dive range takes off (token at 10 ft, same square) then dives (Powerful Dive and its Grab or Prone); with 2 actions it only moves on land. Note results on the ticket. **Step 7: Commit** (`#2917: wire the take-off`).

---

## Gate

- **Architecture impact:** one new `scripts/` file; Task 3 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/`: a world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 6.
- **Design points (review notes):** (1) the AI takes off only to dive, the narrowest choice that fixes the ticket; (2) a flyer is left airborne after the dive, as the rules allow; (3) take-off is not offered with fewer than 3 actions remaining; (4) `planNpcMove` gains an optional `startElevation` so the hypothetical dive check moves nothing.
- **Ordering:** 1, 2, 3 in order. `combat-leaves-4.mjs`, `agent-candidates.mjs` and `dungeon-combat.mjs` seams overlap #2809 and others: run one at a time.

# Bison Toss Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Long-horned Bison's Toss Shoves a creature that ends its movement within reach of its horn; the Beheaded Bison's Toss, after its own damaging horn Strike, rolls Athletics against the target's Fortitude DC and on a success moves the target to another free space within horn reach.

**Architecture:** Two hash-pinned overrides in `scripts/npc-reaction-overrides.mjs` (the table already supports a per-element `descriptionHash`, #1888) with two new reaction shapes: `shoveReaction` on `proximityEndTurn` (Long-horned) and `tossMove` on `ownStrikeHit` (Beheaded). The Shove runs through the existing maneuver pipeline (`runManeuverCheck` / `applyManeuverOutcome`, `dungeon-combat.mjs` ~25277); the move reuses `rollSkillAgainstDc`, a new pure `pickTossCell`, and the forced-move hazards code (`area-move.mjs` `resolveForcedMoveHazards`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-bison-toss-design.md` (#2312, left out of #1893); read with `docs/superpowers/plans/2026-12-12-skill-check-trigger-reactions.md` (the `descriptionHash` override pin) and `scripts/npc-reaction-triggers.mjs`.

## Global Constraints

- Pins (planner, `descriptionHash` on the 8.7.2 pack; the worker re-prints them in Task 1 Step 1): **Long-horned Bison** (level 6, Quest for the Frozen Flame book 2, Hoof and Horn melee, Horn +16 `2d10+8`) Toss `0d1690696af904`; **Long-horned Bison Beheaded** (level 2, Horn +11 `1d10+3`) Toss `000ce1b01508c9`. Both reaction items are named `Toss`, so the override array has two elements keyed `toss`, each carrying its `descriptionHash` and a `verifiedAgainstSubstring` ("Shove the triggering creature with its horns" and "tosses its head"). A changed text matches neither and is never offered (the audit lists it).
- **Long-horned Toss:** trigger `proximityEndTurn` generalised to **horn reach** (`params: { limb: "horn" }`: the subject ends its movement within reach of the reactor's ready horn Strike, as `strikeReactionAt(reactor, "horn", ...)` already decides for counter-strikes, not the adjacency-only branch Slink uses); effect `shoveReaction`: the maneuver executor's shove (`slug: "shove"`, skill Athletics, the horn's Athletics modifier through `runManeuverCheck`) against the triggering creature, with the degree applied by `applyManeuverOutcome`. No MAP (a reaction, not the bison's own turn). Spent once per round (the normal reaction budget). "Can't Stride after" is a card note only.
- **Beheaded Toss:** trigger `ownStrikeHit` offered **only after the bison's own horn Strike that dealt damage** (the text's requirement; the existing own-event seam hands the collector the Strike's damage fact, Task 2 Step 1 confirms it is carried; no damage dealt is not offered); effect `tossMove`: `rollSkillAgainstDc(actor, "athletics", fortitudeDc)` with `fortitudeDc = target.actor.saves.fortitude.dc.value` (the live prepared value); a success or critical success moves the target, a failure or critical failure leaves it.
- **Space choice (spec point 4):** `pickTossCell(cells, { reactor, target, allies, reach })` over the free cells within the bison's horn reach (reach squares from `actionReachSquares`) that are not occupied, not blocked by a wall or impassable terrain, not the target's current cell and not out of reach: prefer a cell flanked by the bison's allies (an ally on the opposite side), else the first free cell in a stable order (row, then column). `null` leaves the target in place and the card says so.
- Movement is a **forced move**: the target token is placed with `{ teleport: true }` (so Foundry's wall-collision constraint does not interfere, #141) and `resolveForcedMoveHazards` runs over the new cell so drop-offs and hazards apply.
- AI reactors only (both are monsters); the decision is the existing reaction policy (`always`).
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2312, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| reaction item | `type: "action"`, `system.actionType.value: "reaction"`, `system.description.value` | `actor.itemTypes.action`; hash over the raw html as `findReactionOverride` does; printed live from each bison in Task 1 Step 1 |
| horn Strike | `melee` item "Horn" | `actor.system.actions` (Array of prepared strikes, slug `horn`), `.ready`, `.item.system.damageRolls`; reach from `actionReachSquares(action, gridDistanceFt)` |
| Fortitude DC | n/a | `actor.saves.fortitude.dc.value` (prepared statistic) |
| own-Strike event | n/a | the `ownStrikeHit` event `{ outcome, target, damaged }` the own-event collector builds (~14013 `dungeon-combat.mjs`); the damage fact confirmed live in Task 2 Step 1 |
| cells | n/a | combatant `token` documents, `combat.scene.grid.size`; `cellOccupied`, `wallBlocked`, `chebyshevSquares` helpers in `dungeon-combat.mjs` |
| maneuver | n/a | `runManeuverCheck("shove", combatant, target, { skill })` returns the degree string; `applyManeuverOutcome(slug, combat, combatant, target, outcome, skill)` posts and applies it |

Type branches: horn in reach vs out of reach; a Strike that dealt damage vs missed or dealt none; each Shove degree; Athletics success vs failure; a free flanked cell vs only unflanked vs none; an occupied cell; a wall; a drop-off in the new cell; both bison texts and a drifted text. Each is in the tests, with live-shaped actors and events beside the pack shape.

## Review Focus

- The Long-horned Toss is offered only to a creature ending its movement within reach of the horn and Shoves with the horn's Athletics modifier (Task 1).
- The Beheaded Toss is offered only after its own horn Strike that dealt damage (Task 2).
- A Toss success never moves the target to an occupied, walled or out-of-reach cell; with no free cell it stays (Task 2).
- A new-cell drop-off or hazard applies through the forced-move code (Task 2).
- A drifted text matches no element (Task 1).

## Planner findings

- Slink's `proximityEndTurn` branch tests **adjacency** (`isAdjacentSquares`), which is wrong for a horn with reach; the collector's counter-strike branch uses `strikeReactionAt` (limb reach), so `shoveReaction` rides that branch with `params.limb`.
- Both reactions spend the reaction (they are reactions); the own-event "free" kinds (`executeOwnEventReaction`) spend none, so Toss is a reaction def with `free: false`, not one of those kinds.
- The maneuver pipeline is written for the AI's own turn (`getAgentTurnState`, the MAP counter); the Shove here skips MAP (`computeManeuverMapModifier` is only added when the candidate carries one), so the reaction calls `runManeuverCheck` and `applyManeuverOutcome` directly rather than `executeManeuverCandidate`.

---

### Task 1: The Long-horned Bison's Toss

**Files:**
- Modify: `scripts/npc-reaction-overrides.mjs` (the two `toss` elements, one per hash), `scripts/npc-reaction-triggers.mjs` (`WIRED_TRIGGERS` unchanged; the horn-reach param on `proximityEndTurn`), `scripts/npc-reactions.mjs` (a `shoveReaction` def), `scripts/dungeon-combat.mjs` (collector: honour `params.limb` on `proximityEndTurn` at ~3961; `executeShoveReaction`)
- Test: `tests/npc-reaction-triggers.test.mjs`, `tests/dungeon-combat-bison-toss.test.mjs` (new)

**Interfaces:**
- Produces: override elements `{ descriptionHash, verifiedAgainstSubstring, trigger: { kind: "proximityEndTurn", params: { limb: "horn" } }, effect: { shape: "shoveReaction", params: { limb: "horn" } } }`; `executeShoveReaction(combat, chosen)`: spends the reaction, runs the shove maneuver (no MAP) and applies the degree, posts one card with the "can't Stride after" note; never throws.

- [ ] **Step 1 (live gate, worker, read-only):** re-print the two hashes from the live items; print each bison's `system.actions` (horn slug, ready, reach) and one Toss item; confirm `runManeuverCheck` and `applyManeuverOutcome` can be called from a reaction (the owner-review point); record on the ticket.
- [ ] **Step 2: Write the failing tests:** the Long-horned text classifies as an executable `shoveReaction` with `proximityEndTurn` and limb `horn`, the Beheaded text does not, a one-word change matches nothing; a creature ending its move within horn reach (not only adjacent) is offered the Toss and one outside reach, a reactor with a spent reaction or no ready horn is not; the shove rolls with the horn's Athletics modifier and no MAP, each degree applies through `applyManeuverOutcome`; the reaction is spent once per round. Fixtures carry live shapes beside the pack shape.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-reaction-triggers.test.mjs tests/dungeon-combat-bison-toss.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2312): Long-horned Bison Toss`.

---

### Task 2: The Beheaded Bison's Toss, architecture and version

**Files:**
- Create: `scripts/toss-move.mjs` (pure `pickTossCell(cells, ctx)`)
- Modify: `scripts/npc-reaction-overrides.mjs` (the Beheaded element: trigger `ownStrikeHit` with `params: { limb: "horn", requiresDamage: true }`, effect `tossMove`), `scripts/npc-reactions.mjs` (a `tossMove` def, `triggers: ["ownStrikeHit"]`, `free: false`), `scripts/dungeon-combat.mjs` (collector: offer after the own damaging horn Strike; `executeTossMove`), `docs/architecture.md` (via `update-architecture-docs`), `module.json` (`version`, `download`)
- Test: `tests/toss-move.test.mjs` (new), `tests/dungeon-combat-bison-toss.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `pickTossCell(cells, { reactor, target, allies, reach }) => cell | null` (free cells within reach, not occupied or walled, not the target's cell; prefers a cell flanked by the reactor's allies, else a stable first); `executeTossMove(combat, chosen)`: Athletics vs the target's Fortitude DC, a success places the target token (`teleport: true`) and runs `resolveForcedMoveHazards`, a failure leaves it; one card names the bison, the target, the result and the space; never throws.

- [ ] **Step 1 (live gate, worker, read-only):** confirm the `ownStrikeHit` event carries whether the Strike dealt damage (the requirement) and the target; confirm a `teleport: true` update of a token one cell over does not trigger Foundry's movement reactions; record on the ticket.
- [ ] **Step 2: Write the failing tests:** `pickTossCell` prefers a flanked cell, else the first free cell in row-then-column order, skips an occupied cell, a walled cell, the target's own cell and a cell out of reach, and returns null with none; the Toss is offered after the bison's own horn Strike that dealt damage and not after a miss, a Strike that dealt none, another creature's Strike or a Strike with another limb; success moves the target and applies a drop-off or hazard in the new cell, failure leaves it in place; the reaction is spent; the card names the space or says it stays. Fixtures carry live shapes.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/toss-move.test.mjs tests/dungeon-combat-bison-toss.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass,** then `npx vitest run tests/toss-move.test.mjs tests/dungeon-combat-bison-toss.test.mjs tests/npc-reaction-triggers.test.mjs tests/module-manifests.test.mjs` plus the reaction-override and forced-move neighbours (`ls tests | grep -i "reaction-override\|area-move"`). PASS; one full suite on the branch before the PR; regenerate `tests/fixtures/npc-other-reaction-audit.json` if the audit fixture lists these items.
- [ ] **Step 6: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md`.
- [ ] **Step 7: Commit** `feat(#2312): Beheaded Bison Toss (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2312, stays open").

---

## Gate

- **Architecture impact:** a new `scripts/toss-move.mjs` imported by `dungeon-combat.mjs`; Task 2 runs `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a PC ends its movement within the Long-horned Bison's horn reach: the bison Shoves it by degree with the stride note; the Beheaded Bison hits with its horn and Tosses: a successful Athletics moves the target to a free space within reach (a flanked one if available), a failure leaves it.
- **Owner-review points:** (1) the space-choice rule is the spec's call (flanked first, else stable order); (2) the maneuver pipeline is called from a reaction without the AI turn state (Task 1 Step 1 confirms).

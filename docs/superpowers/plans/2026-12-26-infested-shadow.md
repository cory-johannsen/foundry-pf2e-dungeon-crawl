# Otari Ilvashti's Infested Shadow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Otari's Infested Shadow (2 actions, divine, teleportation) becomes a reviewed offering row: the AI picks a foe host within 30 feet and a different target within reach of the host, makes one Ghostly Hand Strike measured from the host's square, gives the target Off-Guard until the start of Otari's next turn on a hit, and exposes the host to filth fever (`filth-fever-dc25`).

**Architecture:** A new leaf `scripts/infested-shadow.mjs` holds the pair selection and the executor, wired through the existing self-ability vocabulary (offer entry and executor registered like the other reviewed rows); the Strike goes through `npcStrikeSeries` (`dungeon-combat.mjs`, injected through a core object, never imported), Off-Guard through `applyNpcAbilityDegree` (`actorNextTurnStart`), the exposure through `applyExposure` (`afflictions.mjs`). Task 1 decides how the Strike is measured from the host's square.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-infested-shadow-design.md` (Refs #3743, #3665, #3562).

**Depends on:** nothing unmerged (`filth-fever-dc25` is already in `data/npc-afflictions.json`; #3665's strike-exposure leaf is a sibling, not a requirement).

## Global Constraints

- **Cost** is read from the item (2 actions), never typed. The row is hash-pinned (`descriptionHash`, computed by a throwaway script from the real item, never typed); changed text disables it.
- **Pairs:** the host is another FOE within 30 feet of Otari (AI tuning, for the dispatcher to accept: the text allows any creature, but the exposure should land on an enemy); the target is a DIFFERENT creature within Otari's reach (5 ft, Ghostly Hand has no reach trait) of the host's square, the one the AI would Strike anyway; among hosts one not already carrying filth fever first, then the nearest to Otari. No valid pair: not offered, nothing spent.
- **Strike:** one Ghostly Hand Strike (the item's melee Strike, variant 0 at the turn's MAP) measured from the host's square. No token moves unless Task 1 finds `npcStrikeSeries` cannot take an origin override; then Otari's token is moved to a free square beside the host with a `displace`, the Strike is made, and he is moved back as one step (teleportation provokes no reactions; "reappears at his starting point"), and the plan says so in the PR.
- **Effects:** a hit or critical hit: Off-Guard until the start of Otari's next turn (`applyNpcAbilityDegree`, `actorNextTurnStart`); a miss gives none. The host is exposed in both cases through `applyExposure` with `filth-fever-dc25`: a disease-immune host is skipped (existing immunity check), an already-affected host follows the existing branch.
- **Left out:** other Strike-disease carriers (#3665) and an ally as host.
- `dungeon-combat.mjs` gets no logic (frozen, #2388); the core object gains collaborators in one line. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Otari | `abomination-vaults-bestiary/book-1-ruins-of-gauntlight/otari-ilvashti.json`: Infested Shadow (2 actions), Ghostly Hand (melee, agile, finesse, magical), Filth Fever item DC 25 | same | Task 1 |
| strike series | `npcStrikeSeries(combat, combatant, target, actionSlug, variants, extras)` returns outcomes (strings); `extras` carries `modifiers`, `report`, `onDamage` | n/a | dungeon-combat.mjs:9592 |
| affliction row | `filth-fever-dc25` in `data/npc-afflictions.json` | n/a | npc-afflictions.json:1123 |
| exposure | `applyExposure({ combatant, item, target, afflictions }, { affliction })` | n/a | giant-ant-army.mjs:324 |
| distance | `pf2eDistanceFeet(a, b, gridSize, gridFeet)`, `gapSquares`, `inStrikeReach(combat, combatant, target, squares, gridSize)` | n/a | ally-reaction-grants.mjs core list |

## Review Focus

- A foe host 20 ft away with a second foe beside it: offered at cost 2.
- A hit gives Off-Guard on the target until Otari's next turn start and exposes the host; a miss gives no Off-Guard and still exposes the host.
- A target equal to the host, or beyond the host's reach, is not a pair; no pair offers nothing and spends nothing.
- A disease-immune host is exposed without effect; a host already carrying filth fever is ranked last.
- Changed text disables the row; Otari's own square and position are unchanged afterwards in both measurement approaches.

## File Structure

- Create `scripts/infested-shadow.mjs`, `tests/infested-shadow.test.mjs`.
- Modify the self-ability vocabulary and executor registration files Task 1 names, the core object line in `scripts/dungeon-combat.mjs`, `data` table or row (as Task 1 finds the reviewed-row pattern), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Read the Strike seam and the reviewed-row pattern

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1: Read** `rollAndApplyStrikeAtVariant` and `npcStrikeSeries`'s `extras`: can an origin override (for reach, range and cover, from the host's square) be passed? If yes, record the field; if not, record how `displace` moves a token and whether it triggers hazards, zones or reactions, for the move-beside-and-back fallback. Read an existing reviewed self-ability row's registration (for example the willing-card or ally-reaction-grants offer and executor) and pick the pattern to follow; read the real Otari items and compute the `descriptionHash`.
- [ ] **Step 2: Live read (ops-verifier, read-only):** the real Otari actor's Infested Shadow (`actions` value, traits), Ghostly Hand Strike, and Filth Fever item.

### Task 2: The leaf, the row and the wiring

**Files:** Create `scripts/infested-shadow.mjs`, `tests/infested-shadow.test.mjs`; Modify the wiring files from Task 1 and the core line.

**Interfaces:**
- Produces: `infestedShadowPairs(combat, combatant, core): { host, target }[]` (ranked); `infestedShadowEntries(combat, combatant, item, actionsRemaining, core)`; `executeInfestedShadow(combat, combatant, item, candidate, core)`.

- [ ] **Step 1: Write the failing tests** (the real Otari on an unlinked actor, with foes as unlinked actors): the offer at cost 2 for a foe host 20 ft away with a second foe beside it; hit gives Off-Guard until next turn start and exposure; miss exposes only; target equal to the host or beyond reach is not a pair; no pair offers nothing and spends nothing; a disease-immune host is skipped by the exposure and a host with filth fever ranks last; changed text disables the row; the Strike is measured from the host's square (the override field or the move-and-back, per Task 1) and Otari ends at his starting square.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/infested-shadow.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the row and its registration, and the core-line collaborators.
- [ ] **Step 4: Run to verify pass:** the same file, `tests/afflictions-*.test.mjs`, `tests/combat-module-cycles.test.mjs`, the source-pin tests that `readFileSync` `dungeon-combat.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `infested-shadow.mjs` and its imports, the `GROUPS` list; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Otari with two scratch foes 20 ft away: Infested Shadow is offered; on a hit the target is Off-Guard until Otari's next turn and the host is exposed to filth fever (affliction marker); a miss only exposes the host; Otari's token never moves visibly.
- [ ] **Step 7: Commit** `git commit -m "feat(#3743): Otari's Infested Shadow"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the pair rule with its AI-tuning line (Global Constraints); the Strike from the host's square with the fallback (Tasks 1-2); Off-Guard on a hit and exposure either way (Task 2); hash pin (Task 2); no pair means no offer (Task 2); the six spec tests (Task 2).
- Found beyond the spec: `npcStrikeSeries` is a private function in the frozen file, so the leaf reaches it through the core object; the spec's "Task 1" decision on the origin override gates the measurement approach.
- Left to code reads at implementation: Task 1's override field or fallback, the reviewed-row registration pattern and the final file list.
- Types: `infestedShadowPairs`, `infestedShadowEntries`, `executeInfestedShadow` are named the same in every task.

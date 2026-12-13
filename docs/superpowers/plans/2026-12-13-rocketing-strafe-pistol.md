# Rocketing Strafe Slide-Pistol Option Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Rocketeer's Rocketing Strafe gets its second option: forgo the two melee Strikes and Fly with one slide pistol Strike at the best point in the movement, +2d6 damage and the normal multiple attack penalty, spending one loaded round.

**Architecture:** A second candidate from the same Rocketing Strafe entry of #1898's `plan.strideStrikes` (same description hash), marked `option: "pistol"`: one ranged Strike by the slide pistol through `executeStrideStrikes`, with `maxStrikes: 1`, `bonusDamage: { dice: "2d6", precision: false, whenAbove: false }` and `mapRule: "normal"`. The candidate builder offers it only with a loaded round; the existing firearm path (`rollAndApplyStrikeAtVariant`, misfire, fatal) does the Strike and spends the round.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-rocketing-strafe-pistol-design.md` (#2317, left out of #1898); **depends on #1898** (`docs/superpowers/plans/2026-12-12-move-multi-strike-riders.md`: the Rocketing Strafe entry, `strideStrikes`, `bonusDamage`, `mapRule`). Serialize after #1898.

## Global Constraints

- Pin (planner, `descriptionHash` on the 8.7.2 pack, shared with #1898; the worker re-prints it in Task 1 Step 1): Rocketing Strafe (Rocketeer, Pathfinder NPC Core `engineer/rocketeer`, level 6, 2 actions) `0087e3f9ef1c19`; the same entry yields both options, so a changed text turns off both. Slide pistol: `capacity-5`, concussive, `fatal-d10`.
- The pistol option: Fly the same movement, make **one** Strike with the slide pistol (a ranged Strike) at one creature at the point of the movement where it is best placed, `+2d6` damage on a hit (doubled on a critical hit, as the melee option's `bonusDamage`), and the **normal** multiple attack penalty (the first attack of the action, so MAP 0 at the turn's current increment). The Interact to select the next chamber is a card note: the firearm state counts loaded rounds against `capacity` (`loadedRounds`, `scripts/firearm-state.mjs`), not chambers, so it changes no count and the either-order clause costs nothing.
- Offered only when the Slide Pistol is a ready firearm with `loadedRounds(weapon) >= 1`; with none only the melee option is offered. One round is spent by the Strike itself (pf2e's `consumeAmmo` on the roll, as for any firearm Strike); the module never spends a second one. Misfire and the fatal d10 trait are handled as today.
- AI preference: the melee option when it has two reachable different targets; the pistol option when it holds a loaded pistol and a target the melee option cannot reach with two different targets (so one target in pistol range but fewer than two in melee reach); otherwise melee. The AI never offers both as the same turn's two picks (one entry, one use).
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2317, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| Slide Pistol weapon | `type: "weapon"`, `system.traits.value` includes `capacity-5`, `fatal-d10`; `system.ammo`/`system.expend` for the chamber | the prepared weapon item; `isLoadable(weapon)`, `ammoCapacity(weapon)`, `loadedRounds(weapon)` (`firearm-state.mjs`); printed live from a Rocketeer in Task 1 Step 1 |
| pistol Strike | `melee` entry "Slide Pistol" (bonus 17) on the NPC | `actor.system.actions` Array entry (slug `slide-pistol`, `.item` the weapon, ranged); range from `rangeIncrementFeet(weapon)` |
| plan | #1898's `plan.strideStrikes { maxStrikes, mapRule, bonusDamage, limbs }` | the parsed plan object; extended with `option` and `ranged` |
| firearm round | n/a | `weapon.consumeAmmo()` is pf2e's; the Strike roll consumes it, the module does not |

Type branches: a loaded vs empty pistol; one target vs two vs none in reach; a target beyond the first range increment; a misfire; melee vs pistol preference; a changed text. Each is in the tests, with a live-shaped weapon (prepared `system.ammo`) beside the pack shape.

## Review Focus

- The pistol option is offered with at least one loaded round and not with none; the melee option stays offered either way (Task 1).
- One ranged Strike is made at one creature with +2d6 on a hit and the turn's normal MAP; one round is spent, no more (Task 2).
- The AI prefers melee when two different targets are reachable, the pistol otherwise when it can shoot (Task 2).
- A changed text turns off both options (Task 1).

## Planner findings

- `npcMoveStrikeActions` (`dungeon-combat.mjs` ~19409) and `npcMoveStrikeFrom` (~19432) are **melee-only** (`readyMeleeStrikeActions`, `reachSquares`), so a ranged Strike during the move needs a ranged branch: the pistol's `reachSquares` becomes its first range increment in squares (`rangeIncrementFeet(weapon) / gridDistanceFt`), with line of sight as before. Task 1 adds it behind `ranged: true` and leaves the melee behaviour untouched.
- "Interact to select the next loaded chamber" is a pure card note; no chamber state exists and none is added.
- The two options come from one table entry, so the second is a candidate field (`option`), not a second table row; the audit counts the entry once.

---

### Task 1: The pistol option and its candidate

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (the Rocketing Strafe entry also yields `pistolOption: { limb: "slide pistol", maxStrikes: 1, mapRule: "normal", bonusDamage: { dice: "2d6", precision: false, whenAbove: false }, ranged: true }`), `scripts/dungeon-combat.mjs` (`npcMoveStrikeActions`/`npcMoveStrikeFrom` ranged branch; the candidate builder emits `option: "pistol"` only with `loadedRounds >= 1`), `scripts/agent-candidates.mjs` (carry `option` on the move candidate)
- Test: `tests/npc-move-parse.test.mjs`, `tests/dungeon-combat-rocketing-strafe-pistol.test.mjs` (new)

**Interfaces:**
- Consumes: #1898's `plan.strideStrikes` with `bonusDamage` and `mapRule`.
- Produces: `plan.strideStrikes.pistolOption` (above) on the Rocketing Strafe entry only; the candidate list holds the melee candidate and, with a loaded round, a second with `option: "pistol"`; `npcMoveStrikeActions(actor, limbs, gridDistanceFt, { ranged })` returns the pistol with `reachSquares` from its range increment.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** confirm #1898 has merged (else stop and tell the dispatcher); re-print the hash; print a Rocketeer's `system.actions` (the slide pistol's slug, `ready`, `item.system.ammo`, `loadedRounds`) and its first range increment; record on the ticket.
- [x] **Step 2: Write the failing tests:** the Rocketing Strafe item parses with `pistolOption`, a changed text and the Desmohund-style same-name items do not; with a loaded pistol the candidate list has both options, with none only the melee option; the ranged branch gives the pistol a reach of its first range increment in squares and leaves melee actions as they were. Fixtures carry live shapes (prepared weapon) beside the pack shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-move-parse.test.mjs tests/dungeon-combat-rocketing-strafe-pistol.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2317): Rocketing Strafe pistol option candidate` (one combined commit 93182ac8; Tasks 1-2 implemented together).

---

### Task 2: The Strike, the AI preference, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeStrideStrikes` ~20630: run the pistol option with one ranged Strike and the Interact card note; `scripts/agent-candidates.mjs` preference), `docs/architecture.md` (only if imports change; run `update-architecture-docs`), `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-rocketing-strafe-pistol.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: the pistol option's execution makes one Strike with `rollAndApplyStrikeAtVariant(combat, combatant, opponent, "slide-pistol", mapIncrement)` at the best point of the movement (the first cell from which `canStrikeFrom` holds, preferring the nearest target), adds `bonusDamage` through the #1898 path, posts the flight, target, result, extra damage, the round spent and the Interact note; the preference function chooses melee when two distinct targets are reachable from the movement, else pistol when it can shoot.

- [x] **Step 1: Write the failing tests:** the pistol option flies and makes exactly one ranged Strike with +2d6 on a hit (doubled on a critical hit, none on a miss) at the turn's normal MAP; one round is spent (the loaded count falls by one, not two); a misfire is handled as for any firearm Strike; the card carries the Interact note; with two reachable targets the AI picks melee and with one target beyond melee reach and a loaded pistol it picks the pistol; with an empty pistol it picks melee. Fixtures use live shapes.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-combat-rocketing-strafe-pistol.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** then `npx vitest run tests/npc-move-parse.test.mjs tests/dungeon-combat-rocketing-strafe-pistol.test.mjs tests/dungeon-combat-move-multi-strike.test.mjs tests/module-manifests.test.mjs` plus the firearm neighbours (`ls tests | grep -i "firearm"`). PASS; one full suite on the branch before the PR.
- [x] (skipped: versions are assigned at merge, #2386; architecture refreshed) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md` if imports changed.
- [x] **Step 6: Commit** `feat(#2317): Rocketing Strafe pistol Strike and AI choice (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2317, stays open").

---

## Gate

- **Architecture impact:** none expected (edits to existing files); Task 2 runs `update-architecture-docs` and commits any change in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Rocketeer with a loaded slide pistol and one target at range uses Rocketing Strafe: it Flies and fires once for +2d6 with one round spent; with two targets in melee reach it Strafes with two melee Strikes; with an empty pistol only the melee option appears.
- **Owner-review points:** (1) the no-op Interact (rounds, not chambers) and the AI preference are the spec's calls; (2) `npcMoveStrikeActions` gains a ranged branch (Planner findings); (3) ordering: this plan serializes after #1898.

# Shield Wall Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shield Wall (champion or fighter 6, reaction) is offered as a reaction when an adjacent ally Raises a Shield while the reactor's shield is raised, creating a two-sided standard-cover effect that a watcher ends when adjacency or either shield is lost.

**Architecture:** A new sibling `scripts/shield-wall.mjs` on the `scripts/devoted-guardian.mjs` pattern (#2586: hash-pinned feat `isDevotedGuardian`, module-managed effect with no duration, `recheckWards` :398 run from `onWardItemChange` :436, `onWardTokenUpdated` :450, `onWardTokenDeleted` :461, `onWardCombatantDeleted` :472, `onWardCombatDeleted` :483; `registerDevotedGuardianHooks` :498; PF2e's own `raise-a-shield` effect is the shield-raised signal). It imports the shared helpers (`tokensAdjacentDocs` :182, arrival bookkeeping) and does NOT edit `devoted-guardian.mjs`. The reaction goes through the existing resolver (`resolveReactions`, like Shield Block) with a new trigger kind `allyRaisesShield`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-shield-wall-design.md` (Refs #3983, #3339, #2586; follows `2026-12-26-take-cover-derived-level-design.md`, where Shield Wall was recorded never offered).

**Depends on:** nothing for the feature itself. One test (Take Cover derives `greater` with Shield Wall) needs #3339's code (plan PR #3981, unmerged): that test is skipped with a TODO-free `it.skipIf` guard on the leaf's existence until it lands, and the worker adds it then. The ticket is not `blocked`.

## Global Constraints

- **Text (pf2e 8.7.2):** Shield Wall (champion or fighter 6, reaction, no rule elements): "Trigger: Your shield is raised and an adjacent ally Raises a Shield. Both you and the triggering creature have Standard Cover as long as you remain adjacent to each other and you both have your shields raised; when this is no longer the case, the effect ends. You and your ally can't use this cover to Hide, ... but can use it to Take Cover. Normally, if you and your ally don't move, Shield Wall lasts until the beginning of your next turn."
- **Trigger:** the creation of a `raise-a-shield` effect on an adjacent ally, seen by the same item-created hook on the active GM client only. The reactor must hold a hash-pinned Shield Wall feat (hash by throwaway script from the pack text, never typed; a drifted text is ignored and the GM told once, as Devoted Guardian does), have its own Raise a Shield effect, an unused reaction, and be adjacent to the ally. Players decide through the existing reaction resolver as for other reactions.
- **Effect:** module-built on BOTH creatures (not the system's shared "Effect: Cover"): standard cover's +2 circumstance to AC, +2 to Reflex saves against area effects, +2 to Stealth for Sneak and avoiding detection but NOT Hide; roll options `self:cover-bonus:2` and `self:cover-level:standard` so `cover-calc` and #3339's Take Cover see standard cover and step it up to greater. Its own slug and flag (Task 1), no duration. Stealth-to-Sneak kept and bonus non-stacking with the map's cover are the specifier's calls for the owner.
- **Watcher:** removes the effect from both creatures when they stop being adjacent, when either Raise a Shield effect ends (the "until the beginning of your next turn" case), when a token moves away or is deleted, when a combatant is removed, or when the combat ends; reuses `recheckWards`' event wiring. One reaction per round, spent when the effect is created.
- **Left out:** an ally that is a hazard or a non-token creature; a reactor whose shield is raised through a non-standard route (no `raise-a-shield` effect).
- **Flag clears** on an unlinked token's synthetic actor use the empty-form write, never `actor.unsetFlag`. New `module.mjs` hook lines obey the module-load test (no `game` or socket reads at load; `safeRegister`); `dungeon-combat.mjs` only a one-line call if the AI wiring needs it (source-pin tests then). Agents never bump `module.json`.
- Architecture impact: new module and hook registration; refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Raise a Shield effect | an effect item with `system.slug "raise-a-shield"`; `actor.attributes.shield.raised` | Task 1 |
| ward effect id | module effect with its own slug and flag (as `WARD_EFFECT_SLUG`/`WARD_FLAG`) | Task 1 |
| cover recognition | how `cover-calc` reads an existing cover effect (`targetEffectLevel`, roll options) | Task 1; cover-calc.mjs |
| adjacency | `tokensAdjacentDocs(a, b, gridSize)` over token documents | devoted-guardian.mjs:182 |

## Review Focus

- The ally raising a shield while the reactor's is raised creates the effect on both; a non-adjacent ally, a reactor with a lowered shield and a spent reaction each create nothing.
- Moving apart removes both; lowering either shield removes both; combat end removes both; the effect gives AC +2 and excludes Hide.
- Take Cover with Shield Wall derives `greater` (after #3339); a drifted feat text is ignored; Devoted Guardian is unchanged.
- Hook handlers run only on the active GM client and never throw.

## File Structure

- Create `scripts/shield-wall.mjs`, `tests/shield-wall.test.mjs`.
- Modify the reaction trigger registry (`scripts/npc-reactions.mjs` triggers list ~:75 or the character reaction table; Task 1 names the file), `scripts/module.mjs` (hook registration), `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read the live shape of the Raise a Shield effect (`system.slug`, `attributes.shield.raised`), how `recheckWards` identifies a ward effect (to give Shield Wall its own slug and flag), how `cover-calc` recognises an existing cover effect so #3339's step-up sees this one, where a new reaction trigger kind (`allyRaisesShield`) is registered for `resolveReactions`/`collectDefensiveReactionOptions`, and how a player's reaction decision is relayed (Devoted Guardian's socket relay).

### Task 2: The module

**Files:** create the module and test; modify the files above.

**Interfaces:**
- Produces: `isShieldWall(item): boolean` (hash-pinned); `buildShieldWallEffect({ self, other }): EffectSource`; `onRaiseShield(item, info, deps): Promise<void>` (trigger); `recheckShieldWalls(scene, deps)`; `registerShieldWallHooks(hooks, opts)`; trigger kind `allyRaisesShield`.

- [ ] **Step 1: Write the failing tests** (live fighter and ally tokens adjacent on a real grid with real shield items and Raise a Shield effects): the Review Focus lines.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/shield-wall.test.mjs` (plus `grep -ln "devoted-guardian" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the module, the trigger kind, the hook registration in `module.mjs` through `safeRegister`, and the one reaction per round spend.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new module, imports, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** two scratch adjacent fighters with raised shields: the second raising creates the cover effect on both; stepping apart removes it.
- [ ] **Step 7: Commit** `git commit -m "feat(#3983): Shield Wall trigger and watcher"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: trigger and hash-pinned feat (Task 2); the two-sided effect without Hide (Task 2); watcher (Task 2); one reaction per round (Task 2); the seven spec tests (Task 2; the Take Cover one after #3339); Task 1's reads.
- Found beyond the spec: the Take Cover `greater` test needs #3339's code, so it is guarded until that lands; the new trigger kind must be registered where the reaction collector enumerates triggers (`npc-reactions.mjs` triggers list) and a player's decision needs the relay Devoted Guardian already has; hooks must run on the active GM client only.
- Left to code reads at implementation: Task 1's registry, ward identification and relay.
- Types: `isShieldWall`, `buildShieldWallEffect`, `recheckShieldWalls`, `allyRaisesShield` named the same in every task.

## Corrections found in Task 1

- The live Raise a Shield effect has no `system.slug` in the pack and its slug is `effect-raise-a-shield`, not `raise-a-shield`; pf2e finds it by compendium source, so the trigger and the watcher recognise it by `RAISE_SHIELD_EFFECT_UUID` (slug as fallback).
- A player reactor is prompted only when the trigger's source is an AI (`livePlayerReactionOwners`); the raising ally is usually a player, so `resolveReactions` is called with `ownersFor` set to look owners up as for an AI source. The answer relay is the #1386 reaction-prompt relay, not Devoted Guardian's (an action card, not a reaction).
- The character reaction classifier cannot read Shield Wall's trigger, so its def is built in `shield-wall.mjs`; `allyRaisesShield` is added to `REACTION_TRIGGERS` (documentation only, nothing reads the array).
- `cover-calc` does not read roll options: `existingCoverLevel` recognises only the system's own Effect: Cover. `shieldWallCoverLevel(actor)` is exported for #3339's Take Cover step-up; the `greater` test is skipped until `scripts/take-cover-level.mjs` exists (#3339 merged only docs).
- Devoted Guardian registers no `createItem` hook; Shield Wall registers its own.

# Guided by the Stars on Hazard and Trap Saves Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The four unhooked hazard and trap save rolls offer Guided by the Stars to an AI-controlled character before the roll, as the module's two save funnels already do.

**Architecture:** One new export `guidedByTheStarsForToken(origin, { actor, token }, saveSlug)` in `scripts/trigger-timed-live.mjs` resolves the target's combatant from the token (`combatantForTokenId`, `troop-combatants.mjs`) and calls the existing `guidedByTheStarsBeforeSave`, with a new `originIsHazard` dep on `applyGuidedByTheStars` that skips the `areHostile` test (a hazard has no side). One awaited line before each of the four `statistic.roll` calls. `dungeon-combat.mjs` is not touched.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-guided-by-the-stars-hazard-saves-design.md` (Refs #4112, #4104, #3319; owner approved 2026-12-27).

**Depends on:** nothing unresolved (#3319 and #4104 code is on `main`).

## Global Constraints

- **The four sites** (grep `saveStat.roll(` / `stat.roll(`, since a grep for `.saves` misses them): `scripts/trap-combat.mjs` `doSave` (~294, area-trap saves, one per `area.targets` entry, inside the cover wrapper) and `scripts/hazard-reaction-runtime.mjs` ~205 (choice-save), ~467 (`fireDegreeSave`) and ~507 (prelude save). Hazard routine-step saves (#3251) already go through `rollSaveWithReactions`; the other grep hits (`combat-base-reactions.mjs:929`, `:2019`, `combat-primitives.mjs:3088`, `combat-leaves.mjs:3998`) are a helper, an already-hooked funnel, and skill rolls: leave them.
- **The effect must exist before the roll's context is built**, so this is a call at each site, never a `Check.roll` wrapper. The after-roll rerolls (Cat's Luck, Shift Fate) already ride the wrapper for these saves.
- **Hazard origin counts as hostile** (the specifier's call, flagged for the owner): the feat text has no hostility condition; this is the module's own heuristic.
- **Named limits:** no combatant for the token (a trap fired outside any combat) means no offer; skill checks (puzzle and skill-challenge rolls) stay out (#3319 chose saves only); a player-controlled character is still not acted for.
- The helper never throws, and a throw in it never stops the save. The feat is spent only when the effect was created (existing behavior).
- Tests and fixtures use made-up names (the repo is public). Agents never bump `module.json`.
- Architecture impact: none expected beyond one export (Task 2 re-checks the import cycle). Deployment impact: world reload (module code under `scripts/`).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Trap/hazard target | `area.targets[]` entries `{ actor, token }`; `token` a placeable (`mover.object ?? mover`) with `.id` | Task 1 |
| Combatant for the token | `combatantForTokenId(combat, token.id)`; `combat` is `deps.combat ?? game.combat` | Task 1 |
| Hazard in the combat | a hazard has a combatant when `joinHazard` ran (`isHazardCombatant`) | Task 1 |
| `areHostile(combat, hazardActor, combatant)` | what it returns for a hazard origin | Task 1 |
| Feat and effect | the compendium feat/effect as in `tests/guided-by-the-stars-spell-saves.test.mjs` (real pack JSON, effect resolves by id `Compendium.pf2e.feat-effects.Item.raLQ458uiyd3lI2K`) | existing test |

## Review Focus

- A trap or hazard save outside any combat: no effect, no spend, the save still rolls.
- A player-controlled character, a character with no use left, and a character that already has the effect: each skipped, save unchanged.
- A target with no combatant for its token (troop segment ids resolve through `combatantForTokenId`).
- Two area-trap targets, one with the feat: only that one gets the effect, one use spent.
- A throw inside the helper (the effect load fails): the save still rolls.

## File Structure

- Modify `scripts/trigger-timed-self-effects.mjs`: `applyGuidedByTheStars` honors `deps.originIsHazard`.
- Modify `scripts/trigger-timed-live.mjs`: add `guidedByTheStarsForToken`.
- Modify `scripts/trap-combat.mjs`, `scripts/hazard-reaction-runtime.mjs`: the four call lines.
- Create `tests/guided-by-the-stars-hazard-saves.test.mjs`; extend `tests/trigger-timed-self-effects.test.mjs`.

### Task 1: Live reads (read-only; the ops-verifier does any live query)

**Files:** none changed. Findings go in the PR body.

- [ ] **Step 1:** In a live combat with a hazard that joined it, read: whether the targeted token resolves through `combatantForTokenId(game.combat, token.id)`; what `areHostile(game.combat, hazardActor, characterCombatant)` returns; whether `area.targets[].token` carries an id. Use the zz scratch scope with `noRewards` and `holdAi`; no live writes by the worker.
- [ ] **Step 2:** Run `grep -n "trigger-timed-live\|combat-leaves" tests/combat-module-cycles.test.mjs scripts/trap-combat.mjs scripts/hazard-reaction-runtime.mjs`. `combat-leaves.mjs` imports `trap-combat.mjs` (line 75) and `trigger-timed-live.mjs` imports `combat-leaves.mjs`, so a static `trap-combat.mjs` → `trigger-timed-live.mjs` import is a cycle. Decide: (a) a lazy `await import("./trigger-timed-live.mjs")` inside a small local wrapper in each of the two files, if `combat-module-cycles.test.mjs` ignores dynamic imports; else (b) an injected dep (`deps.guidedByTheStars`, bound where `dungeon-combat.mjs` already passes the trap/hazard deps, one line there; run the source-pin tests after any edit to it). Record the choice; Task 2 uses it.

### Task 2: The helper and the four call lines

**Files:**
- Modify: `scripts/trigger-timed-self-effects.mjs` (~79), `scripts/trigger-timed-live.mjs`, `scripts/trap-combat.mjs` (~294), `scripts/hazard-reaction-runtime.mjs` (~205, ~467, ~507)
- Test: `tests/guided-by-the-stars-hazard-saves.test.mjs` (new), `tests/trigger-timed-self-effects.test.mjs`

**Interfaces:**
- Consumes: `applyGuidedByTheStars(combatant, deps)`, `guidedByTheStarsBeforeSave(origin, target, saveSlug, combat)`, `combatantForTokenId(combat, tokenId)`.
- Produces: `guidedByTheStarsForToken(origin, { actor, token }, saveSlug, combat = null): Promise<void>` (never throws); `deps.originIsHazard` on `applyGuidedByTheStars`; `guidedByTheStarsBeforeSave` gains a fifth parameter `opts = {}` passed through as `originIsHazard`.

- [ ] **Step 1: Write the failing tests** in `tests/guided-by-the-stars-hazard-saves.test.mjs`, reusing the fixtures of `tests/guided-by-the-stars-spell-saves.test.mjs` (real feat and effect JSON; a live-shaped AI character with `type: "character"`, `items` an Array, `itemTypes.effect`; give at least one case the live token shape with `token.id` and the combatant found through the combat's `scene.tokens`). Cases, each with the roll recording what was on the actor when it was made:
  - `it("area trap save: the effect exists at the roll and the day's use is spent")` (drives `trap-combat.mjs`'s area-trap path)
  - `it("choice-save, degree-save and prelude saves each create it before the roll")` (three hazard-reaction sites)
  - `it("out of combat: nothing created, nothing spent, the save still rolls")`
  - `it("a player character, a character with no use left, and one that already has the effect are skipped")`
  - `it("a second save the same day does not re-apply it")`
  - `it("two area targets, one with the feat: only that one gets it")`
  - `it("a throw in the helper does not stop the save")` (`fromUuid` rejects)
  - `it("a hazard origin is not required to be hostile: areHostile is not consulted")`; and in `tests/trigger-timed-self-effects.test.mjs`: `it("originIsHazard skips the hostility test; without it a non-hostile origin still declines")`.
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/guided-by-the-stars-hazard-saves.test.mjs tests/trigger-timed-self-effects.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement** `applyGuidedByTheStars`'s `if (!deps.originIsHazard && !areHostile(...))` at `trigger-timed-self-effects.mjs:79`; and in `trigger-timed-live.mjs` `export async function guidedByTheStarsForToken(origin, { actor, token }, saveSlug, combat = null)`: wrap everything in try/catch (log `#4112` like the sibling), take `combat ?? game.combat`, return when there is none or no combatant (`combatantForTokenId(combat, token?.id)`), else `await guidedByTheStarsBeforeSave(origin, combatant, saveSlug, combat, { originIsHazard: true })`.
- [ ] **Step 4:** Add one line before each `statistic.roll` using the Task 1 decision, `await guidedByTheStarsForToken(hazardActor, { actor, token }, <save slug>); // #4112`. Slug per site: `parsed.save` (trap-combat, inside `doSave` so it runs before each target's roll and after the cover wrapper starts), `save` (choice-save), `spec.save` (degree-save and prelude). The `origin` is the hazard actor. Sites ~205 and ~507 use `mover.object ?? mover` as the token.
- [ ] **Step 5:** Run the Step 2 command. Expected: PASS. Also run `tests/trap-combat-*.test.mjs`, `tests/hazard-reactions.test.mjs`, `tests/guided-by-the-stars-spell-saves.test.mjs`, `tests/combat-module-cycles.test.mjs`, `tests/module-load-safety.test.mjs`, and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`).
- [ ] **Step 6:** Commit: `feat(#4112): Guided by the Stars on hazard and trap saves`.

## Gate

Targeted tests above green; `test` check green on the PR. Live check by the ops-verifier in the zz scratch scope (`noRewards`, `holdAi`): an AI lizardfolk-style character with the real feat takes an area-trap save and a hazard-reaction save in a combat; the effect is on it at the roll and the use is spent; the same out of combat creates nothing. Deployment impact: world reload. PR body: "Refs #4112, stays open" (no closing keyword).

## Self-review

- Spec coverage: helper (Task 2 Step 3), four lines (Step 4), hazard-as-hostile flag (Step 3), named limits (Global Constraints; the out-of-combat test), live-shaped tests (Step 1), live reads (Task 1).
- Spec vs code: the spec says `trap-combat.mjs` and `trigger-timed-live.mjs` need only "one line"; `trigger-timed-live.mjs` imports `combat-leaves.mjs`, which imports `trap-combat.mjs`, so a static import is a cycle; Task 1 Step 2 settles lazy import versus injected dep.
- Types: `guidedByTheStarsForToken` and `originIsHazard` named the same in every task.
- Proportion: one helper, one flag, four lines.

# Flurry of Blows at Two Targets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A human player's Flurry of Blows may Strike two different enemies: with two or more eligible targeted tokens a picker chooses who gets the first and second Strike (nearest as defaults), each Strike uses its own target's reach and damage, damage combines only for the same creature, and Stunning Blows runs once per creature hit.

**Architecture:** Edits to `scripts/flurry-of-blows-logic.mjs` (eligible targets, defaults, grouping), `scripts/flurry-of-blows.mjs` (picker, per-target rolling, per-creature damage and Stunning Blows) and `lang/en.json`. No new file, no import change.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-flurry-two-targets-design.md`; builds on #1718 (`flurry-of-blows*.mjs`) and #1751 (Stunning Blows).

## Global Constraints

- Human players only; the AI Monk's Flurry is untouched. One flourish per turn and one action charged by the tracker, both unchanged.
- Eligible target: a targeted token hostile to the Monk (`areHostile`), in the combat, not defeated, not the Monk's own token; other targeted tokens are ignored. None eligible: the existing `NoTarget` notice, nothing rolled. Exactly one eligible: no picker, both Strikes at it (today).
- Picker (two or more eligible): two choices, labels "First Strike at" and "Second Strike at"; defaults are the two nearest (nearest first); the same creature twice is allowed; cancel or close rolls nothing and posts a notice.
- Each Strike is the highest-modifier ready unarmed melee Strike in reach of its own target (`pickUnarmedStrike`); either target without one: the existing `NoStrike` notice, nothing rolled.
- MAP unchanged (`flurryVariants`: first at the current step, second at the next). The second Strike is skipped only when both Strikes share a target and the first alone is certain to defeat it (`wouldDefeatTarget`).
- Damage: same creature, one combined message (today's `buildCombinedDamageRoll`); two creatures, each Strike's damage in its own message to its own creature, never combined; resistances and weaknesses come from the system for each. Stunning Blows once per creature hit with that creature's own outcomes and applied damage; a failure on one never stops the other.
- Runtime change (`scripts/`, `lang/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #1720, stays open".

## Live shape of the fields read

Read from the existing code and the tracker source (grep-checked); the worker's Task 2 Step 1 confirms the dialog return live.

| Field | Compendium/test shape | Live shape |
|---|---|---|
| `game.user.targets` | tests use a plain `Set` of `{ id, document: { id } }` | `UserTargets`, a `Set` subclass of **Token objects** (`token.id`, `token.document.id` the same id); iterate with `[...targets]`, never index |
| combatants | tests: object with `find`/`get` | `combat.combatants` an EmbeddedCollection (`find`, `get`, `contents`); `combatant.tokenId`, `isDefeated`, `token` a TokenDocument, `actor` |
| Strikes | tests: `{ type, ready, totalModifier, variants[], item }` | `actor.system.actions`, an **Array** of StrikeData with the same fields; `variants[i].roll({ target, createMessage, skipDialog })` |
| distance | `d.chebyshevSquares(a.token, b.token, gridSize)` | the existing dep, squares between two TokenDocuments |
| Stunning relay payload | `{ type: "stunningBlowsRelay", combatId, monkId, targetId, outcomes, appliedDamage, cardId }` | one **object per creature**; `cardId` a string (today the GM dedupes on `cardId` alone) |
| tracker `DamageCombinator` | n/a | it only acts on leaves with the `combineDamage` modifier and returns without combining when the paired attack/damage messages name different target tokens (`pf2e-auto-action-tracker/main.js` `extractMessagesAndTarget`: `every(c => c === a)` else no merge): two creatures' damage is not merged |

Type branches: eligible 0, 1, 2 and 3 targets; same target picked twice versus two targets; the first Strike defeating its target (same versus different creature); each Strike with and without reach. Each is in the tests, once with the plain-Set fixture and once with the live-shaped fixture (Token objects with `document`).

## Review Focus

- Three or more targeted enemies: the picker lists all, defaults the nearest two (Task 1, Task 2).
- A targeted ally or defeated token alongside two enemies is ignored, not an error (Task 1).
- The first Strike killing creature A does not skip the second Strike aimed at creature B (Task 3).
- The same creature chosen twice behaves exactly as today, including the skip and combined damage (Task 3).
- Each Strike's damage goes to its own creature with that Strike's own target (no cross-posting) (Task 3).
- Stunning Blows for the second creature is not swallowed by the GM's per-card dedupe (Task 4).

## Planner findings

- **The GM relay dedupes on `cardId` alone** (`handledCards` in `flurry-of-blows.mjs`): with two creatures the second relay would be dropped. The key becomes `cardId:targetId` (Task 4).
- **Per-target Strikes.** Today one `strike` serves both rolls and the damage post; with two targets the strike (and its `rollStrikeDamage`) must be chosen per target, and the damage message's `strike`/`target` pair follows each hit (Task 3).
- **`validateFlurryTarget` becomes unused** (single-target, `multiple` reason) and its `MultipleTargets` notice and lang string are removed; `NoTarget` is reworded because it says "exactly one".
- **Picker timing.** The picker runs after the tracker log wait and the flourish check but **before** `withDialogsSuppressed` (that only suppresses the system's check and damage dialogs; the module's own dialog must stay visible).
- **The picker is a module dialog on the player's own client** (`DialogV2.prompt` with two selects); the hook already runs only on the author's client.

---

### Task 1: Eligible targets, defaults and grouping (pure logic)

**Files:**
- Modify: `scripts/flurry-of-blows-logic.mjs`, `tests/flurry-of-blows-logic.test.mjs`

**Interfaces:**
- Produces: `eligibleFlurryTargets({ targets, actorTokenId, combat, isHostile }) => [{ token, combatant }]` (`isHostile(combatant) => boolean`; in target-set order; skips the Monk's own token, tokens not in the combat, defeated combatants and non-hostiles; accepts a Set or an Array); `defaultFlurryPicks(eligible, distanceOf) => { first, second }` (`distanceOf(entry) => squares`; nearest first; with one entry both are it; ties keep set order); `groupHitsByTarget(strikes) => [{ combatantId, hits }]` where `strikes` is `[{ combatantId, hit | null }]` in Strike order (groups a creature's hits, drops misses, keeps first-Strike creature first). Remove `validateFlurryTarget` and its tests.

- [x] **Step 1: Write the failing tests:** one eligible (the live-shaped Token fixture and the plain-Set fixture give the same result); an ally, a defeated enemy, the Monk's own token, a token with no combatant and a non-hostile are all dropped; three eligible keep set order; `defaultFlurryPicks` returns the two nearest nearest-first, both the same entry for one, and keeps set order on equal distance; `groupHitsByTarget` for `[A hit, A hit]` gives one group of two, `[A hit, B hit]` two groups of one in that order, `[A miss, B hit]` one group, `[A hit, A miss]` one group of one.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/flurry-of-blows-logic.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1720): Flurry eligible targets and picks`.

---

### Task 2: The picker and the notices

**Files:**
- Modify: `scripts/flurry-of-blows.mjs` (`onFlurryCard`, `defaultDeps`, new `pickFlurryTargets`), `lang/en.json`
- Test: `tests/flurry-of-blows.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `pickFlurryTargets(eligible, defaults) => Promise<{ first, second } | null>` using `foundry.applications.api.DialogV2.prompt` with two `<select name="first">` and `<select name="second">` (options are the eligible tokens by name, defaults selected, titles from the lang keys below, `rejectClose: false`), resolving the chosen entries or `null` on cancel or close; a dep `d.pickTargets` (default this function) so tests inject it. `onFlurryCard` now: `eligible = eligibleFlurryTargets(...)` with `isHostile` using `d.areHostile(combat, mover, combatant)`; none: `NoTarget`; one: no picker; two or more: the picker, `null` posts `Cancelled` and returns. Lang: reword `NoTarget` ("target at least one enemy to Strike"), remove `MultipleTargets`, add `PickerTitle`, `PickFirst` ("First Strike at"), `PickSecond` ("Second Strike at"), `Cancelled`, `Targets` ("{first} and {second}").

- [x] (skipped live; read from repo+pf2e source, Foundry core not installed) **Step 1 (live gate, worker):** confirm in the installed system source what `DialogV2.prompt` returns from `ok.callback` and with `rejectClose: false` on close (a read of `foundry.applications.api.DialogV2` in the installed Foundry, or a read-only console check): the plan assumes the callback value and `null`.
- [x] **Step 2: Write the failing tests:** no eligible target notifies `NoTarget` and rolls nothing; one eligible never calls `pickTargets` (today's behavior, Strikes at it); two eligible call the picker once with the nearest two as defaults; three eligible list all three; a `null` pick posts `Cancelled`, rolls nothing and does not throw; the lang file has every new key and no `MultipleTargets`; fixtures in plain-Set and live-Token shapes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/flurry-of-blows.test.mjs` FAIL.
- [x] **Step 4: Implement,** replacing the `validateFlurryTarget` call and `REASON_KEY` entries; the picker runs before `withDialogsSuppressed`.
- [x] **Step 5: Run to verify they pass,** plus the picker cases removed from the old "two targets notifies" test (it now exercises the picker). PASS.
- [x] **Step 6: Commit** `feat(#1720): Flurry target picker`.

---

### Task 3: Per-target Strikes and per-creature damage

**Files:**
- Modify: `scripts/flurry-of-blows.mjs` (`onFlurryCard` rolling and damage), `tests/flurry-of-blows.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: in `onFlurryCard`, after the picks: `strikeFor(entry)` chooses `pickUnarmedStrike` with that entry's distance (either null: `NoStrike`, nothing rolled); `strikeOnce(variantIndex, strike, entry)` rolls at that target and its damage with `createMessage: false`; the skip rule runs only when both picks are the same creature; hits are grouped with `groupHitsByTarget`; per group `d.postDamage({ strike, mover, target, hits })` with that group's strike and target (same creature: one call, two hits, as today; two creatures: two calls, one hit each, creature of the first Strike first); one chat line (`Targets`) when the creatures differ. `postFlurryDamage`'s flavor names its target.

- [x] **Step 1: Write the failing tests:** two creatures, both hit: two `postDamage` calls, each with one hit and its own target and Strike, never combined; same creature twice: one call with two hits (the existing case unchanged); first Strike kills creature A (the `wouldDefeat` fake true), the second Strike at B is still rolled; the same creature with `wouldDefeat` true skips the second (existing); A hit and B miss: one `postDamage`; both miss: none; per-target reach: creature B out of reach (different `actionReachSquares`) posts `NoStrike` and rolls nothing; each Strike's `rollStrikeDamage` receives its own target; the variants rolled are `[v, v+1]`; the `Targets` line posts once for two creatures and not for one.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/flurry-of-blows.test.mjs tests/flurry-of-blows-logic.test.mjs tests/flurry-of-blows-contract.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#1720): Flurry per-target Strikes and damage`.

---

### Task 4: Stunning Blows per creature, the audit and the version bump

**Files:**
- Modify: `scripts/flurry-of-blows.mjs` (`runStunningBlows` call per group, `handleStunningBlowsRelay` dedupe key), `tests/stunning-blows-flurry.test.mjs`, `module.json` (`version`, `download`)
- Test: `tests/stunning-blows-flurry.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 3's groups. `runStunningBlows` is called once per group, each with `hpBefore` measured just before that creature's damage post, that group's `outcomes` and target; the player-client socket emit carries `targetId` per creature; `handledCards` keys on `${cardId}:${targetId}`.

- [x] **Step 1: Write the failing tests:** two creatures, both hit: `resolveStunning` called twice, each with its own target, outcomes and applied damage; only B hit: once for B; A's Stunning failure (a throwing `resolveStunning`) does not stop B; the player-client path emits two relays, one per creature; the GM relay handler resolves both creatures of one card and still refuses a repeat of the same card and creature; same creature twice: once, as today (existing tests unchanged).
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/stunning-blows-flurry.test.mjs tests/stunning-blows.test.mjs tests/flurry-of-blows.test.mjs tests/flurry-of-blows-logic.test.mjs`. PASS.
- [x] (skipped: the merge-time assign-version job numbers merges, #2386; version/download untouched) **Step 5: Bump the version** (fetch first; the next patch above `origin/main` and any released tag, never reused; edit the `download` URL); `npx vitest run tests/module-manifests.test.mjs` PASS. If the merge-time assign-version job (#2386) is live, do not bump (its rules win).
- [x] **Step 6: Commit** `feat(#1720): Flurry Stunning Blows per creature (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1720, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none (edits to existing files and a language string); no import changes, so no `docs/architecture.md` refresh.
- **Deployment impact:** `scripts/` and `lang/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a live Monk with two enemies targeted and with one targeted: the picker order, each Strike's roll and damage on its own creature, resistance applied to each, Stunning Blows per creature.
- **Owner-review points:** (1) the second chosen creature gets its own Stunning Blows save even when the first creature's save already stunned; (2) one extra chat line names both creatures when they differ; (3) three or more targeted enemies list all in the picker.

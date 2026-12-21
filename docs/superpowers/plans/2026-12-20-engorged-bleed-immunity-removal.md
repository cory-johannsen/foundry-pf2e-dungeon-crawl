# Blood Engorged Bleed Immunity Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While the Strangleroot is blood engorged it actually lacks its bleed immunity on every path (a player's persistent bleed, a spell, the module's own damage), and the immunity returns by itself when the effect ends.

**Architecture:** The module's `Blood Engorged` effect gains pf2e's own `Immunity` rule element with `mode: "remove"` and `type: ["bleed"]`, which `IWRRuleElement#afterPrepareData` applies to `system.attributes.immunities`. The module-only `ENGORGED_ADJUSTMENT` bypass (read only in the module's own `applyDamage` path) is removed so there is one mechanism. A ready-time sweep adds the rule to any Blood Engorged effect already on a live actor.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-engorged-bleed-immunity-removal-design.md` (Refs #3237 and #2746, both stay open as trackers).

## Global Constraints

- Refs #3237, #2746, stay open: no closing keyword anywhere.
- No change to how the state starts or ends: Drain Blood still renews it, Blood Spray still ends it, the 1-hour world-time duration and the `bloodEngorged.expiresAtWorldTime` stamp stay as they are; the effect is still not `endsWithCombat` (#2878/#2905).
- The rule is exactly `{ "key": "Immunity", "mode": "remove", "type": ["bleed"] }`.
- `ENGORGED_ADJUSTMENT` and the `iwrAdjustments` flag on this effect are removed; `scripts/iwr-adjustments.mjs` itself stays (other effects use it). Do not edit `scripts/dungeon-combat.mjs` (frozen, #2388); it only imports from `blood-engorged.mjs`.
- The sweep updates an existing effect's rules in one embedded-item update per effect, never creates a second effect, and is idempotent.
- Agents never bump `module.json`.
- Architecture impact: none expected (rules in an effect, a removal and a sweep; no new imports). Task 2 checks whether registering the sweep adds an import edge in `module.mjs` and, if so, refreshes `docs/architecture.md` prose and GROUPS with the `update-architecture-docs` skill.
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| NPC source immunities | `system.attributes.immunities`: `{ type, exceptions }` objects | same (Strangleroot: bleed, unconscious, visual) | pack data in `~/pf2e-data` tag `pf2e-8.7.2` |
| Derived immunities | `actor.attributes.immunities`: `Immunity` objects with `.type` (a Set-like of types is built from them) | n/a | Task 1 Step 1 live check |
| Effect rules | `effect.system.rules`: an Array of rule sources | same | `bloodEngorgedEffect` source |
| Engorged marker | `flags.pf2e-dungeon-crawl.bloodEngorged = { expiresAtWorldTime }` | n/a | `blood-engorged.mjs` |

Fixtures give a live Strangleroot with an engorged effect: a persistent bleed added by a player or a spell now applies, and after the effect is removed it is blocked again, alongside the compendium shape.

## Review Focus

- Persistent bleed from a non-module source (a player's Strike, a spell) is no longer blocked while engorged, and is blocked again once the effect is gone (expiry, Blood Spray, deletion, combat reset).
- A Strangleroot with a SECOND source of bleed immunity (an effect or item granting it) keeps it: the rule removes the Strangleroot's own listing, and the plan checks whether the pf2e rule removes by type (so both go) and records the answer.
- Renewing Drain Blood while engorged never leaves two effects or two rules.
- A pre-existing engorged effect (made before this change) is swept to carry the rule once and not again, and an expired one is left alone.
- The Strangleroot's other immunities (unconscious, visual) are untouched.

---

### Task 1: The rule on the effect, and the bypass removed

**Files:**
- Modify: `scripts/blood-engorged.mjs` (`bloodEngorgedEffect`, `ENGORGED_ADJUSTMENT`, the header comment which still describes the bypass)
- Test: `tests/blood-engorged.test.mjs`, `tests/iwr-effect-adjustments.test.mjs`, `tests/berries-engorged-wiring.test.mjs`, `tests/npc-drain-variants-wiring.test.mjs` (the last two only if they assert the old flag)

**Interfaces:**
- Consumes: pf2e's `Immunity` rule element (`IWRRuleElement`, pf2e.mjs around line 43635).
- Produces: `bloodEngorgedEffect({ name, now })` whose `system.rules` is `[{ key: "Immunity", mode: "remove", type: ["bleed"] }]` and whose flags carry `agentSelfEffect` and `bloodEngorged` only; `ENGORGED_ADJUSTMENT` is no longer exported (delete it and grep for other users first: none outside `blood-engorged.mjs` today).

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** Create a throwaway effect on a zz Strangleroot copy carrying the `Immunity` rule above; confirm the derived `actor.attributes.immunities` loses `bleed` (and keeps unconscious and visual), that adding persistent bleed then succeeds, and that deleting the effect restores the immunity. Also check whether a second source of bleed immunity (an effect granting it) survives. Record the answers in the test header. If the rule does not run in `afterPrepareData` for a module-created effect, stop and message the planner.
- [ ] **Step 2: Write the failing tests.**
  - `bloodEngorgedEffect` has exactly the `Immunity` remove rule, no `iwrAdjustments` flag, and the unchanged duration (1 hour) and stamp.
  - A pf2e-shaped derivation test: applying the rule's `afterPrepareData` semantics to a live-shaped actor (immunities as `{ type }` objects: bleed, unconscious, visual) leaves unconscious and visual and drops bleed (a small pure helper in the test that mirrors the system's remove, or the system's own function if the test setup can import it).
  - `tests/iwr-effect-adjustments.test.mjs`: the engorged case no longer expects an `immunityIgnore` adjustment (the other cases in the file stay).
  - Renewal (`renewEngorged`) still ends the old effect and creates one new effect with one rule.
- [ ] **Step 3: Run** `npx vitest run tests/blood-engorged.test.mjs tests/iwr-effect-adjustments.test.mjs tests/berries-engorged-wiring.test.mjs tests/npc-drain-variants-wiring.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 4: Implement.** Replace the empty `rules` with the Immunity rule, drop `iwrAdjustments` from the flags and delete `ENGORGED_ADJUSTMENT`; update the file's header comment (it describes the bypass).
- [ ] **Step 5: Run** the four files and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `fix(#3237): Blood Engorged removes the bleed immunity with pf2e's own rule` (Refs #3237, #2746, stay open).

### Task 2: The ready-time sweep for effects already on live actors

**Files:**
- Modify: `scripts/blood-engorged.mjs` (a new `sweepEngorgedRules(actors, { now }) -> Promise<number>`), `scripts/module.mjs` (one `Hooks.once("ready", ...)` registration beside the other ready-time sweeps, through `safeRegister`; `module.mjs` already imports other sweeps, e.g. `sweepStaleSuspended`)
- Test: `tests/blood-engorged.test.mjs`

**Interfaces:**
- Consumes: `engorgedEffects(actor)` and `isEngorged` (`blood-engorged.mjs`), the active-GM check the other ready sweeps use.
- Produces: `sweepEngorgedRules(actors, { now = worldNow() } = {}) -> Promise<number>`: for every actor, for each Blood Engorged effect that is unexpired and lacks the `Immunity` remove rule, one `effect.update({ "system.rules": [...existingRules, rule] })`; resolves the number updated; never throws (a failure is logged and skipped); run only by the active GM.

- [ ] **Step 1: Write the failing tests:** an unexpired effect without the rule gets it once (one update, rules gain exactly one entry, existing rules kept); a second sweep updates nothing; an effect already carrying the rule is untouched; an expired effect (stamp at or before `now`) is untouched; an actor with no engorged effect is skipped; a failing update on one effect does not stop the next; a non-GM client does nothing.
- [ ] **Step 2: Run** `npx vitest run tests/blood-engorged.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement** `sweepEngorgedRules` and the ready registration (the actors are `game.actors` plus the scene tokens' unlinked actors, as the nearest existing ready sweep does: read it and mirror its actor enumeration). If registering adds an import edge, refresh `docs/architecture.md` with the `update-architecture-docs` skill.
- [ ] **Step 4: Run** `tests/blood-engorged.test.mjs`, `tests/berries-engorged-wiring.test.mjs`, `tests/socket-registration-ready.test.mjs`, the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `fix(#3237): sweep existing Blood Engorged effects at ready` (Refs #3237, #2746, stay open).

### Gate

World reload needed (Deployment impact). After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, makes a zz Strangleroot engorged (Drain Blood), then applies persistent bleed from a Strike and from a spell and confirms both land, uses Blood Spray and confirms bleed is blocked again, and confirms an effect created before the reload gains the rule at ready. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3237, #2746, stay open".

## Self-review

- Spec coverage: the rule on the effect and the bypass removed (Task 1), the live check first (Task 1 Step 1), the sweep (Task 2), unchanged start and end (Global Constraints), architecture check (Task 2).
- Open design question carried to a step, not decided here: whether a second bleed-immunity source survives (Task 1 Step 1, Review Focus).
- Types: `bloodEngorgedEffect`, `sweepEngorgedRules` are the only new or changed signatures; `ENGORGED_ADJUSTMENT` is deleted.

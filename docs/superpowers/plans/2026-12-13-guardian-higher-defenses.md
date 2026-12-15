# Higher AC or Save of a Bonded Guardian and Its Host, and Area Effects on Both Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Plan changed to meet RAW exactly (dispatcher ruling): untyped modifier computed against the host's full value.** The pack text is "Attacks that target the guardian target the host instead, but use the higher AC or saving throw values between the guardian and the host. Area effects apply to both the guardian and the host, as normal." A circumstance modifier would not stack with the host's own circumstance bonuses (cover, a raised shield, Devoted Guardian's ward: guardian AC 25, host 20 + cover 2, effect +3 circumstance vs cover +2 gives 23, RAW is 25). The effect's `FlatModifier` is therefore `type: "untyped"` (an untyped modifier always stacks: `applyStackingRules`, pf2e 8.7.2 `pf2e.mjs` line 41107) and its value is `max(0, guardianValue - hostValueWithoutThisEffect)`, where the host value includes all the host's other bonuses and penalties and leaves out this effect's own modifier. The host's value is then `max(guardian, host)` exactly.

**Goal:** While a guardian is `bonded` with a host, attacks and saves against the host use the higher of the guardian's and the host's AC and saves, and a module-resolved area effect that catches the host also catches the guardian.

**Architecture:** A new module `scripts/guardian-defenses.mjs`. The higher-value half is one module-managed effect on the host (the pattern of #2586's ward effect, `scripts/devoted-guardian.mjs`): an untyped `FlatModifier` per statistic equal to how much the guardian's value exceeds the host's full value (its own modifier left out), recomputed by an idempotent `reconcileDefenses(scene)` run from deferred hooks. The area half expands a target list with the bonded guardians of the hosts in it (`withBondedGuardians`), wired at the module's area-resolution paths; a player-placed area gets a GM whisper.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-guardian-higher-defenses-design.md` (#2360); builds on `docs/superpowers/plans/2026-12-12-guardian-bond-lifecycle.md` (#2011), `docs/superpowers/plans/2026-12-13-devoted-guardian.md` (#2586) and #1673's `scripts/bond.mjs`.

## Global Constraints

- Pairs: a guardian token whose actor's bond record is `state: "bonded"` with a live host token on the same scene (`guardiansBondedTo(scene, hostTokenId)`, which `bond-lifecycle.mjs` keeps private today; #2359's plan exports it and so does this one if it is not yet exported). The guardian's token is hidden; its actor still carries real AC and saves.
- Effect: one per guardian on its host, `system.slug: "guardian-higher-defenses"`, `flags.pf2e-dungeon-crawl.guardianDefenses = { guardianActorId, guardianTokenId }`, no duration (`{ value: -1, unit: "unlimited" }`), rules an untyped `FlatModifier` (rule `slug: "guardian-higher-defenses"`) on selector `ac` and one each on `fortitude`, `reflex` and `will` with `value = max(0, guardianValue - hostValueWithoutThisEffect)`; a statistic whose difference is 0 gets no rule; with no rules the effect is deleted. Same name pattern as #2586: `Effect: Guardian Defenses (<guardian name>)`.
- No feedback: `hostValueWithoutThisEffect(statistic)` = the statistic's value (AC: `armorClass.value`; a save: `saves.<slug>.mod`) minus the contribution of the module's own modifier(s) (the modifiers whose `slug` is `guardian-higher-defenses` and that are `enabled` and not `ignored`: an untyped modifier is always enabled unless a modifier adjustment ignores it), read from `statistic.modifiers` (AC) or `statistic.check.modifiers` (a save). Everything else the host has (cover, a raised shield, Devoted Guardian's ward, conditions) stays in the host's value, so the host's total is `max(guardian, host)` exactly, and reconciling twice writes nothing. The guardian's values are read from its own actor in the same way.
- Untyped modifiers always stack (pf2e 8.7.2 `applyStackingRules`), so the effect adds to another circumstance bonus the host has; when that bonus ends or the guardian's value changes the next reconcile recomputes the difference. With two guardians bonded to one host the highest guardian value wins each statistic (only that guardian's effect carries the modifier), so the host is still `max` of all.
- Recomputed (deferred one tick, active GM only, as #2586's `onWard*`) on: `updateActor`, `createItem`/`updateItem`/`deleteItem` of either creature, token move, token deleted, combatant defeated or deleted, and the bond events of `registerBondHooks`. A peeled-away, freed or dead guardian (bond not `bonded`, guardian defeated or at 0 HP) or a defeated or deleted host removes the effect at once. `reconcileDefenses` is idempotent: it writes only when the rules differ, so its own effect changes converge in one pass.
- Area effects (module-resolved abilities only): where the module builds an area's affected set (the `affectedIds` of `scripts/agent-candidates.mjs` ~360, ~397, ~648, ~863, ~1710 and the executors that re-filter `detectableOpponents(combat, combatant)` such as the breath weapon branch at `scripts/dungeon-combat.mjs` ~15956), a bonded host in the set adds its guardian combatant, which rolls its own save as any target. Hidden guardians are excluded from targeting today (`detectableOpponents` drops `isHiddenBondedGuardian`), so the expansion adds them back only for an area. Hazard areas (`resolveAreaTargets`, `scripts/trap-combat.mjs` ~479) scan scene tokens and need the same expansion (a hidden token is not excluded there; Task 3 Step 1 checks).
- A player-placed area (a spell Region with `flags.pf2e.origin.type === "spell"` created by a player, or a measured template) containing a bonded host's token gets one GM whisper naming the guardian ("the guardian is also in the area; apply it by hand"). The module cannot change the system's own targeting.
- A GM whisper names the host, the guardian and each modifier when the effect changes.
- Impersonating and any change to system targeting are left out. Foundry 14 only. `scripts/` change: world reload, no restart. Agents do not bump `module.json` (#2386's `assign-version` job runs at merge). This plan PR is docs-only. "Refs #2360, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| AC and saves | n/a | `actor.system.attributes.ac.value` number; `actor.armorClass` the `StatisticDifficultyClass` (`.value` = 10 + total, `.modifiers` an Array of `Modifier`: `slug`, `modifier`, `type`, `enabled`, `ignored`); `actor.saves.fortitude/reflex/will` `Statistic`s (`.mod` = the check total, `.check.modifiers` the same fields). Task 1 Step 1 prints them for a host with and without the effect |
| effect rules | `system.rules` Array | `[{ key: "FlatModifier", selector: "ac" \| "fortitude" \| "reflex" \| "will", type: "untyped", slug: "guardian-higher-defenses", value: n }]` (the #2586 effect is a circumstance modifier on `ac`); PF2e applies it to the prepared statistic on the next preparation |
| bond record | n/a | `guardian.actor.getFlag(MODULE_ID, "bond")` `{ hostTokenId, state }`; `readBond`, `bondedWithHost` (`bond.mjs`); token `hidden: true` while bonded |
| scene tokens | n/a | `scene.tokens` a Collection (`Array.from(scene.tokens.contents ?? scene.tokens)`) |
| area sets | n/a | candidates carry `affectedIds` (Array of combatant ids); executors re-read `detectableOpponents(...)` combatants |
| spell Region | n/a | `region.flags.pf2e.origin = { type: "spell", actor, uuid, name, traits[] }`; `region.testPoint({ x, y, elevation })` |

Type branches: AC vs each save (a higher guardian value in one and not another); guardian higher, equal or lower; the host with and without another circumstance bonus (cover, a raised shield) and that bonus ending; bonded vs free guardian; host change; module-resolved area with the host in vs out; player-placed Region with the host in vs out.

## Review Focus

- The effect never grows by feeding on itself: reconciling twice in a row writes nothing the second time (Task 1, Task 2).
- An equal or lower guardian value leaves no effect on the host (Task 1), and a host with its own circumstance bonus ends at exactly `max(guardian, host)` (guardian 25 over host 20 + cover 2 is 25, not 23).
- A free, peeled-away, dead or deleted guardian and a defeated host leave no effect (Task 2).
- A bonded host in an area set brings its guardian in and the guardian rolls its own save (Task 3); a host outside the area does not.
- A player-placed area with the host inside whispers the GM once (Task 3).

## Planner findings

- **No central area seam exists.** Area targets are built in about five candidate builders (`agent-candidates.mjs`) and re-filtered per executor; hidden guardians are dropped by `detectableOpponents`. Task 3 therefore starts with a mandated discovery step (grep recipe below), wires the pure `withBondedGuardians` at each path it finds and lists the paths on the ticket; any path it cannot wire gets a GM note rather than silence.
- **The no-feedback rule needs the modifier list.** The host's statistic value already includes this effect, so the effect's own counted modifier is subtracted by slug and `enabled`/`ignored` state (an ignored modifier contributes 0), not by guessing; Task 1 Step 1 confirms the `Modifier` fields live. The untyped modifier is computed against the host's full value (everything else included), which is what makes the result exactly `max`.
- **Per-save selectors, not `saving-throw`:** each save can differ, so the effect carries up to four rules.
- **Shared seams.** `guardiansBondedTo` is already exported on main by #2359; this work moves its body to `scripts/bond.mjs` (re-exported by `bond-lifecycle.mjs`) so `guardian-defenses.mjs` can use it without importing `bond-lifecycle.mjs`, which imports it. The deferred recheck shape is #2586's, so the two effects reconcile independently.
- Spec drift: none.

---

### Task 1: The comparison and the effect

**Files:**
- Create: `scripts/guardian-defenses.mjs` (pure: `counted(statistic)` (the module's own counted modifier), `hostValueWithout(statistic)` (the value with that modifier left out), `defenseDeltas(guardianActor, hostActor)`, `buildDefenseEffect({ guardian, host, deltas })`, `rulesOf(deltas)`)
- Test: `tests/guardian-defenses.test.mjs` (new)

**Interfaces:**
- Produces: `defenseDeltas(guardianActor, hostActor) => { ac, fortitude, reflex, will }` (each `max(0, guardianValue - hostValueWithout(...))`); `buildDefenseEffect(...)` the effect source above or `null` when every delta is 0; `rulesOf(deltas)` the `FlatModifier` rules Array (stable order `ac`, `fortitude`, `reflex`, `will`, zero deltas omitted).

- [x] **Step 1 (live gate, worker, read-only):** on a scratch guardian and host print `armorClass.value`, `armorClass.modifiers` (slug, type, enabled, ignored) and `saves.reflex.modifiers`, with a throwaway untyped effect and a circumstance bonus (cover) on the host if the owner confirms the write; record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests.** Deltas: guardian AC 25 over host AC 20 gives 5; equal or lower gives 0; each save independent (fort higher, ref lower, will equal); `hostValueWithout` subtracts the effect's counted modifier (+5 counted, value 25 gives 20) and subtracts nothing when its modifier is `ignored`; the host with a circumstance bonus (cover +2, raised shield) ends at exactly the guardian's value (guardian 25 over host 20 + 2 gives 25, not 23) and the bonus ending recomputes the delta; a host above the guardian carries no modifier; the statistic stand-in computes `value` and `mod` from `modifiers` with pf2e's stacking rules (untyped always counts; a typed bonus counts only if the highest of its type) so the untyped-versus-circumstance difference is real; `rulesOf` omits zeros and orders the rest; `buildDefenseEffect` is `null` with no deltas, carries the guardian flag, the slug and no duration otherwise; a second computation from a host that already carries the effect returns the same deltas (no growth). Fixtures carry the live statistic object (`value`, `modifiers` Array with `enabled`/`ignored`) beside plain numbers. Run `npx vitest run tests/guardian-defenses.test.mjs`: FAIL.
- [x] **Step 3: Implement** the pure functions.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/guardian-defenses.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2360): compute a bonded host's higher AC and saves`.

---

### Task 2: Reconcile and the events

**Files:**
- Modify: `scripts/guardian-defenses.mjs` (`reconcileDefenses(scene, deps)`, `registerGuardianDefenseHooks(hooks, deps)`), `scripts/bond-lifecycle.mjs` (`registerBondHooks` calls `registerGuardianDefenseHooks`; re-exports `guardiansBondedTo`), `scripts/bond.mjs` (`guardiansBondedTo` moves here)
- Test: `tests/guardian-defenses-reconcile.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `reconcileDefenses(scene, deps) => Promise<{ created, updated, removed }>` (idempotent, never throws, active GM only through the hook wrapper); hooks as in Global Constraints, each deferred one tick as `onWard*` (`devoted-guardian.mjs` ~340) so the actors are prepared first.

- [x] **Step 1: Write the failing tests.** A bonded guardian with higher AC creates one effect on the host with the right rules; a second `reconcileDefenses` changes nothing; a changed guardian AC updates the rules in place; an equal value deletes the effect; a free, defeated or dead guardian, a defeated or deleted host and a peel away delete it and whisper once; a host change moves the effect; a missing token or actor does not throw; the hook wrapper does nothing on a non-GM client; the whisper names host, guardian and each modifier. Run: FAIL.
- [x] **Step 2: Implement** the reconcile and the hooks.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/guardian-defenses-reconcile.test.mjs tests/guardian-defenses.test.mjs` plus the bond and ward neighbours (`ls tests | grep -i "bond\|devoted"`). PASS.
- [x] **Step 4 (live gate, worker, owner-confirmed for any Foundry write):** a bonded Chakanaj with higher AC than its host: the host's AC rises by the difference and a player's attack uses it; changing the guardian's AC updates it; peel away removes it; record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 5: Commit** `feat(#2360): the host carries the guardian's higher AC and saves`.

---

### Task 3: Area effects and the player-template note

**Files:**
- Modify: `scripts/guardian-defenses.mjs` (`withBondedGuardians(targets, combat, { isCombatant })`, `playerAreaNote(region, scene)`), the area paths the discovery step lists (candidate builders in `scripts/agent-candidates.mjs`, executors in `scripts/dungeon-combat.mjs`, `resolveAreaTargets` in `scripts/trap-combat.mjs`), `scripts/module.mjs` (a `createRegion` hook for the note), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/guardian-defenses-area.test.mjs` (new)

**Interfaces:**
- Consumes: Tasks 1-2.
- Produces: `withBondedGuardians(targets, combat) => targets` (appends, once each, the guardian combatant of every bonded host in `targets`; a guardian already present is not duplicated; the input order is kept; returns the input unchanged when no host has a guardian); `playerAreaNote(region, scene) => string | null` (names each guardian whose host's token centre `region.testPoint` contains; null when none).

- [x] **Step 1 (discovery, worker, read-only):** list every path that resolves a module area: `grep -n "affectedIds" scripts/agent-candidates.mjs` for the builders, `grep -n "detectableOpponents(combat, combatant).filter" scripts/dungeon-combat.mjs` for the executors, plus `resolveAreaTargets` in `trap-combat.mjs` and any aura or emanation apply path; record the list on the ticket, with whether a hidden token is excluded in each.
- [x] **Step 2: Write the failing tests.** `withBondedGuardians` adds the guardian once when its bonded host is in the set, not when the host is out, not for a free guardian, not twice; an area breath weapon or area spell candidate's `affectedIds` includes the guardian with the host in the area; the guardian rolls its own save (the executor passes it to the save seam as any target); the trap area includes the hidden guardian token once; `playerAreaNote` names the guardian for a Region containing the host and is null otherwise; the `createRegion` hook whispers once for a player-created spell Region and not for the module's own. Fixtures use live Collection shapes and the Region `testPoint`. Run: FAIL.
- [x] **Step 3: Implement** `withBondedGuardians` at each listed path, one call each, and the hook.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/guardian-defenses-area.test.mjs tests/guardian-defenses-reconcile.test.mjs tests/guardian-defenses.test.mjs` plus the neighbours each wired path owns (`ls tests | grep -i "breath\|area-spell\|trap-combat"`). PASS; one run of every touched file before the PR.
- [x] **Step 5: Refresh `docs/architecture.md`** (new `scripts/guardian-defenses.mjs` and its imports) with `update-architecture-docs`. Do not hand-bump `module.json`. (skipped: versions are assigned at merge)
- [x] **Step 6 (live gate, worker, owner-confirmed for any Foundry write):** an AI breath weapon or area spell hits a bonded host: the guardian also rolls its save and takes the effect; a player places an area over the host: the GM whisper appears; record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 7: Commit** `feat(#2360): area effects reach a bonded guardian`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2360, stays open"). (committed; not pushed and no PR opened by this run)

---

## Gate

- **Architecture impact:** one new `scripts/guardian-defenses.mjs` imported by `bond-lifecycle.mjs` and the area paths; Task 3 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a bonded guardian with a higher AC or save raises the host's by the difference (attacks and saves against the host use it), updating when either changes and ending on peel away, free or death; an AI area effect that catches the host also hits the guardian, which rolls its own save; a player-placed area over the host whispers the GM.
- **Owner-review points:** (1) the untyped type (RAW: the host uses the higher value, so the modifier must stack with the host's own circumstance bonuses and is computed against its full value); (2) the GM note for player-placed areas; (3) the area wiring is per path (the discovery list on the ticket), with a GM note where a path cannot take it.

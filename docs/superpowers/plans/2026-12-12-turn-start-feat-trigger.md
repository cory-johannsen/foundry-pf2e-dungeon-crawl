# Turn-Start Feat Trigger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a generic `turnStart` own-event trigger, fired once per turn start before the AI plans the turn, and use it for two kineticist free-action feats: Imperious Aura (use a stance impulse that affects the kinetic aura) and Effortless Impulse (Sustain one active sustainable impulse).

**Architecture:** `turnStart` joins `TRIGGERS` (`scripts/npc-trigger-abilities.mjs`) and the reaction trigger list (`scripts/npc-reactions.mjs`); `emitTurnStart(combat)` in `scripts/dungeon-combat.mjs` calls `emitOwnEvent` guarded by a combat flag, and `scripts/module.mjs` calls it from the `updateCombat` handler before `autoPlayCombatantTurnIfDue`. Two reaction rows and two hash-pinned entries in `data/npc-trigger-abilities.json`; options through `collectOwnEventOptions`; executors reuse `executeSelfEffectFeat` and `executeSustain`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-turn-start-feat-trigger-design.md`; builds on #1699 (`emitOwnEvent`), #1857/#1120 (`scripts/kinetic-state.mjs`), #1102 (`scripts/sustained-effects.mjs`) and #2143's offered-options log (applies automatically through `resolveReactions`). Left out: Clear as Air (#2167), Walk Through the Conflagration (#2168), Two-Element Infusion (#2169), Fresh Produce (#2170).

## Global Constraints

- Trigger `turnStart`: fired once when a combatant's turn begins, for that combatant only (an agent-controlled NPC with a free row for the trigger), before the AI plans the turn; once per round, turn and combatant via the combat flag `flags.pf2e-dungeon-crawl.turnStartFired` holding the last stamp `${round}:${turn}:${combatantId}` (a stamp equal to the current one skips). GM client, module combats only.
- Pinned items (`descriptionHash` of the 8.7.2 text): Imperious Aura **`1010913269a558`** (kineticist 16, free, traits impulse/kineticist/primal), Effortless Impulse **`1ac4d41058d7cc`** (kineticist 12, free, trait kineticist). A changed text disables the entry. Table keys `imperious-aura|kineticist` and `effortless-impulse|kineticist`; `trigger: "turnStart"`.
- Imperious Aura: offered when `kineticState(actor).auraActive` is true; one option per stance impulse feat the actor holds that appears in the entry's reviewed `stances` list (the stance-and-impulse kineticist feats whose text names the kinetic aura: Air Shroud, Crowned in Tempest's Fury, Desert Wind, Drifting Pollen, Drowning Mist, Geologic Attunement, Ghosts in the Storm, Kindle Inner Flames, Magnetic Field, Orchard's Endurance, Ravel of Thorns, Sea Glass Guardians, Shattershields, Steam Knight, Thermal Nimbus, Winter Sleet; Assume Earth's Mantle does not name the aura and is not listed; the worker derives the slugs from the pack and a test pins the list against the pack text) that is not already the active stance and is runnable (`system.selfEffect` present). The executor is `executeSelfEffectFeat` with the current stance replaced (RAW: entering a stance ends the one you were in), spending no action and no frequency beyond the feat's own.
- Effortless Impulse: offered when `buildSustainCandidates(actor, { actionsRemaining: 3, isAffectedEnemy })` has at least one candidate; one option per candidate; the executor is `executeSustain(combatant, candidate, deps)` with the deps the normal Sustain case builds, spending no action. **Finding:** the module's `sustaining` record (#1102) holds only NPC save-ability uses and no kineticist impulse is recorded there (sustained effects are excluded from module-run self effects, `isUnsafeSelfEffectForNpc`), so for a kineticist the option is empty until impulse uses are recorded; Task 3 Step 1 confirms live and the plan does not invent a record.
- Left out: other turn-start abilities (filed by the reporter as they come up).
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2166, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (both feats `actionType: free`, `rules: []`, descriptions `Trigger Your turn begins.`); Task 1 Step 1 and Task 3 Step 1 are the worker's read-only live confirmations.

| Field | Compendium shape | Live shape |
|---|---|---|
| kinetic aura | n/a | `kineticState(actor).auraActive`: an `effect-kinetic-aura` item on the actor or `actor.rollOptions.all["self:effect:kinetic-aura"] === true` |
| stance impulse feats | `feats/class/kineticist/*`, traits include `stance` and `impulse`, `system.selfEffect` `{ uuid, name }` or absent | prepared feat items on `actor.itemTypes.feat`; the active stance is an effect item whose id is `candidate.replacesStance` in the normal vocabulary builder (the worker reads that builder for the exact lookup) |
| sustaining record | n/a | `actor.getFlag(MODULE_ID, "sustaining")` a plain object keyed by ability slug: `{ abilityName, actionName, targets: [{ id, ... }], roundsSustained, maxRounds, until, allyDesignation? }` (an **Object** map, not an Array) |
| the turn | n/a | `combat.round`, `combat.turn` Numbers; `combat.combatant` the current Combatant; `combat.previous` the previous turn state |
| trigger option | n/a | `{ reactor, def, optionKey, ctx: { trigger: "turnStart", item, entry, summary } }` as `collectOwnEventOptions` builds them |

Type branches: aura on and off; zero, one and several qualifying stances (one already active); zero, one and several sustaining records; entry text changed; an AI combatant and a player character (never fires for a player). Each is in the tests.

## Review Focus

- `turnStart` fires once per turn start: a second `updateCombat` for the same round, turn and combatant does nothing (Task 1).
- Imperious Aura is offered only with the aura up and a qualifying, not-already-active stance (Task 2).
- Effortless Impulse is offered only with a sustainable record and never charges an action (Task 3).
- A changed text offers nothing; a non-agent combatant never fires (Tasks 1, 2, 3).
- A failing emit never blocks the turn from being played (Task 1).
- The audit fixture no longer lists the two feats as `impulse-state` (Task 4).

## Planner findings

- **Effortless Impulse's "existing Sustain" cannot reach an impulse today:** `sustaining` records exist only for #1102's reviewed NPC save abilities, and sustained effects are excluded from module-run self effects, so no kineticist impulse ever creates a record. The plan implements the feat over the record as it is (offered per record, running `executeSustain`) and flags the gap for the owner rather than inventing an impulse-sustain model; recording impulse uses would be its own ticket (the reporter files it if wanted).
- **Imperious Aura needs a reviewed stance list**, because "affects your kinetic aura" is a text property of 16 feats, not a field; the list is pinned by a pack test so a pack change shows up.
- **Ordering:** the new call sits after `runProximityTurnReactions` and before `autoPlayCombatantTurnIfDue` in the `updateCombat` handler, so the free action is spent before the plan is built (the spec's owner-review point).
- **#2143's log applies for free:** the options go through `resolveReactions`, so offered options are logged when that plan lands.

---

### Task 1: The trigger and its firing

**Files:**
- Modify: `scripts/npc-trigger-abilities.mjs` (`TRIGGERS`), `scripts/npc-reactions.mjs` (trigger list), `scripts/dungeon-combat.mjs` (`emitTurnStart`), `scripts/module.mjs` (the call)
- Test: `tests/dungeon-combat-turn-start-trigger.test.mjs` (new), `tests/npc-trigger-abilities.test.mjs`

**Interfaces:**
- Produces: `emitTurnStart(combat) => Promise<void>` (never throws): returns unless GM, module combat, a current agent-controlled combatant, stamp not equal to the flag; sets the flag, then `emitOwnEvent(combat, combat.combatant, "turnStart", {}, ownEventDeps())`.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print `combat.round`, `combat.turn`, `combat.combatant.id` at two consecutive `updateCombat` hooks for one turn change (a console hook) to confirm one handler call per turn start; record on the ticket.
- [ ] **Step 2: Write the failing tests:** `turnStart` is a valid trigger in the table validator; `emitTurnStart` calls `emitOwnEvent` once for an agent NPC and not a second time for the same stamp, and again for the next turn; a player character, a non-module combat and a non-GM client do not emit; a throwing `emitOwnEvent` is caught and the flag is still set; the call in `module.mjs` precedes `autoPlayCombatantTurnIfDue` (source-order test, as other handler-order tests in the suite do).
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass,** plus `tests/npc-own-event.test.mjs`. PASS.
- [ ] **Step 6: Commit** `feat(#2166): turnStart trigger`.

---

### Task 2: Imperious Aura

**Files:**
- Modify: `data/npc-trigger-abilities.json` (entry with `stances`), `scripts/npc-reactions.mjs` (row `imperious-aura`, kind `turnStartStance`, free, `decision: true`), `scripts/npc-own-event.mjs` (option collection), `scripts/npc-trigger-abilities.mjs` (`executeTurnStartStance`)
- Test: `tests/npc-trigger-abilities.test.mjs`, `tests/npc-own-event.test.mjs`, `tests/imperious-aura-stances.test.mjs` (new, pack-backed, skipped without `~/pf2e-data`)

**Interfaces:**
- Produces: the entry fields `trigger: "turnStart"`, `stances: [feat slugs]`; options one per qualifying stance (`optionKey` the stance slug, summary "Use <stance> (Imperious Aura)"); `executeTurnStartStance(args, deps)` runs `executeSelfEffectFeat` for the stance feat through `deps.runSelfEffectFeat(combatant, { itemId, replacesStance })`.

- [ ] **Step 1: Write the failing tests:** with the aura up and two qualifying stances there are two options; aura down, no stance feat, an unlisted stance, and the already-active stance each give none; a changed text gives none; the executor creates the stance effect and removes the previous stance effect; a missing `selfEffect` is not performed; the pack test: every slug in `stances` resolves to a pack feat with both `stance` and `impulse` traits whose text names the kinetic aura, and no other such feat is missing from the list.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2166): Imperious Aura`.

---

### Task 3: Effortless Impulse

**Files:**
- Modify: `data/npc-trigger-abilities.json`, `scripts/npc-reactions.mjs` (row `effortless-impulse`, kind `turnStartSustain`, free, `decision: true`), `scripts/npc-own-event.mjs`, `scripts/npc-trigger-abilities.mjs` (`executeTurnStartSustain`)
- Test: `tests/npc-trigger-abilities.test.mjs`, `tests/npc-own-event.test.mjs`

**Interfaces:**
- Produces: options one per `buildSustainCandidates` candidate (`optionKey` the ability slug, summary the candidate's); `executeTurnStartSustain(args, deps)` calls `deps.executeSustain(combatant, candidate)` and spends no action.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print a kineticist's `actor.getFlag("pf2e-dungeon-crawl", "sustaining")` after it has used a sustained impulse (expected `{}`: impulses are not recorded) and one #1102 NPC's record shape; record on the ticket. If impulse uses are recorded by the time this task runs, nothing here changes.
- [ ] **Step 2: Write the failing tests:** with one live record (live-shaped object map) there is one option and the executor refreshes it through `executeSustain`, with no action spent; two records give two options; no record, a record at its cap and an entry whose text changed give none; the executor does not run when the reactor is defeated.
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass,** plus `tests/sustained-effects*.test.mjs` (name the real files). PASS.
- [ ] **Step 6: Commit** `feat(#2166): Effortless Impulse`.

---

### Task 4: Audit fixture, architecture docs and the version bump

**Files:**
- Modify: `scripts/kinetic-state.mjs` (`IMPULSE_STATE_REASONS`: remove `imperious-aura` and `effortless-impulse`), `tests/fixtures/kineticist-feat-audit.json` (regenerated), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/audit-kinetic-spellshape.test.mjs` and the test that reads the fixture (`grep -ln kineticist-feat-audit tests`, name it), `tests/module-manifests.test.mjs`

- [ ] **Step 1:** remove the two reasons; regenerate the fixture with `PF2E_SYSTEM_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-archetype-feats.mjs kineticist` (the tool's own header gives the exact form); diff must touch only the two rows, the counts and the date lines; update the tests that pinned the counts or the reasons (the `impulse-state` count 13 becomes 11).
- [ ] **Step 2: Run `update-architecture-docs`** (the new trigger and the `module.mjs` call) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 3: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/dungeon-combat-turn-start-trigger.test.mjs tests/imperious-aura-stances.test.mjs tests/npc-trigger-abilities.test.mjs tests/npc-own-event.test.mjs` and the audit tests; PASS; one full suite on the branch before the PR.
- [ ] **Step 4: Commit** `feat(#2166): turn-start feat trigger (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2166, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** a new trigger fired from `scripts/module.mjs`; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a kineticist with the aura up and a qualifying stance feat uses Imperious Aura at the start of its turn (one use per turn start); the feats' audit rows are gone; Effortless Impulse's behaviour with a real sustaining record is checked where one exists.
- **Owner-review points:** (1) the trigger fires before the AI plans the turn, so a free action it spends is gone before the plan; (2) Effortless Impulse has nothing to sustain for a kineticist until impulse uses are recorded (the gap above); (3) the reviewed stance list for Imperious Aura.

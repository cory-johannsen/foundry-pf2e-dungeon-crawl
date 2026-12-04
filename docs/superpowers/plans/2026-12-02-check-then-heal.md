# Check-Then-Heal (Morlock Tinker) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let AI morlocks use **Instinctual Tinker** (Morlock, Warped Brew Morlock, Vool) and **Uncanny Tinker** (Morlock Engineer): a Crafting check against an adjacent construct's or hazard's Fortitude DC, then degree-varying healing (or, for the engineer, damage), a +1 circumstance attack-bonus effect on a critical heal, self-damage on a critical failure, the target-level gate, and the once-until-Repaired limit.

**Architecture:** A pure recognizer `scripts/npc-check-heal.mjs` (`parseCheckHeal(item)`, closed phrases, all-or-nothing) feeds a new `npcCheckHeal` vocabulary type (one entry per legal target and mode, ranked and capped like #1056's `resolveAllyHealTargets`) built next to the #1056 ally-heal entries in `dungeon-combat.mjs`; an `applyNpcCheckHeal` executor branch in `applyAgentDecision` rolls the check through the system, applies the level-gate downgrade, then applies the degree via the existing heal/damage/effect helpers; the repair limit is a flag on the target cleared by a `createChatMessage` listener for the system's Repair action result and a GM context action.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e system 8.5.0, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-check-then-heal-design.md`

## Global Constraints

- **Existing facts (verified):** #1056 is merged: `scripts/npc-ally-heal-parse.mjs` (`recognizeAllyHeal`, `describeAllyHeal`) is called from `parseSelfAbility` (`npc-self-parse.mjs` ~line 670); `resolveAllyHealTargets(combat, combatant, descriptor, item, effectSlug)` (~line 6040) ranks lowest HP fraction first (ties distance then id) and caps at `ALLY_HEAL_CAP` (3); `hasAbilityImmunity`, `npcMeleeReachFeet`, `actionItemSlug`, `combatantAllies`, `hasLineOfSight`, `pf2eDistanceFeet` exist in `dungeon-combat.mjs`; `applyNpcAllyHeal` (~line 15725) / `applyNpcSelfHeal(combatant, item, descriptor, { target })` roll a heal (`target.actor.applyDamage({ damage: -total, token })`, system clamps at max HP) and `agentSelfEffectSource(combatant, item, effect, target)` builds an agent-tagged effect source (the module's combat-end cleanup removes only unlimited-duration effects, so a 1-minute effect survives -- check the helper and test this); the `applyAgentDecision` family dispatch is around line 16187 (`else if (descriptor.family === "allyHeal") ...`); the Athletics-vs-Fortitude maneuver check path is `runManeuverCheck` (#1022 `executeElectricReflexesReaction`, ~line 4589) -- a **generic skill check against a DC is not yet a helper**; real fixtures: `tests/fixtures/npc-self-ability-slice.json` holds Instinctual Tinker x4 and Uncanny Tinker texts (2 actions, no traits, no frequency) with the texts in the spec's "Investigation findings".
- **Spec-versus-code corrections:** (1) the spec says new `npcCheckHeal` **vocabulary entries**; the existing #934/#981/#1056 pipeline is the `npcSelf` family dispatch -- **discover** (read the vocabulary builder around lines 6500-6620, where `descriptor.family === "allyHeal"` appears twice) whether `npcCheckHeal` is cleaner as a new `family: "checkHeal"` inside `npcSelf` (preferred: reuses the model-facing vocabulary shape, targets-per-entry and summary text, no `agent-service` change) or a separate vocabulary array; the plan assumes `family: "checkHeal"` and keeps `parseCheckHeal` standalone so either works; (2) the "#1156-style post-damage seam" the spec cites for engineer damage is the `updateActor` detector from #1156's plan, which may not be merged -- apply damage through the same helper `rollAndApplyStrike` uses (`target.actor.applyDamage` then `applyDefeatIfReducedToZero(target)`), which fires any seam registered later.
- **`parseCheckHeal(item) -> null | descriptor` (pure; all-or-nothing, every sentence consumed):** requires an action item (1-3 actions) whose text matches the closed phrase "tinkers with an adjacent construct or mechanical hazard ... attempt a `@Check[crafting|defense:fortitude]` check against the construct's or hazard's Fortitude DC" (**read the real enricher text from the fixture** and pin the exact regex to it), then the level-gate sentence in exactly one of two closed wordings (`noSuccess`: "can't succeed if the target's level is more than double the morlock's"; `noBetterThanFailure`: "can't get an outcome better than failure if the target's level is more than double"), optionally the repair-limit sentence ("once a construct or hazard regains Hit Points from this ability, it can't do so again until it's been Repaired"), and the four degree blocks via #935's degree grammar (`@Damage[...[healing]]` -> `heal`, `@Damage[...[untyped]]` -> `damage`, "Alternately, the morlock can deal" -> damage mode with `choice: true`, the `@UUID[Compendium.pf2e.bestiary-effects.Item.<id>]` -> `effectUuid` with `durationSeconds: 60`, "the morlock injures themself, taking ..." -> `selfDamage`). Descriptor shape exactly as the spec's block (`cost, skill: "crafting", against: "fortitudeDC", targetKinds: ["construct","hazard"], reach: 5, levelGate: { factor: 2, mode }, repairLimit, degrees: { criticalSuccess, success, failure: null, criticalFailure }`). Anything else, including Vool's wooden-stake-pick sentence on a different ability, -> `null` (#1249 is out of scope); the five fixture abilities are pinned.
- **Vocabulary (per legal target and mode, deterministic):** heal mode targets = adjacent (5 ft, `pf2eDistanceFeet <= reach`, line of sight) **allied** constructs (`actor.traits.has("construct")`) and hazard tokens (`actor.type === "hazard"`; **discover** how this module reads hazard HP and Fortitude DC -- `actor.system.attributes.hp` and `actor.system.attributes.fortitude?.dc ?? actor.saves?.fortitude?.dc`, pinned by a test fixture) that are below max HP, not defeated/destroyed, and without `flags.pf2e-dungeon-crawl.tinkerRepaired`, ranked lowest HP fraction first, capped at 3; damage mode (only when `degrees.*.damage` exists) targets = adjacent **enemy** constructs/hazards, ranked highest remaining HP fraction first, capped at 3. Level gate: `noSuccess` filters out targets whose level > 2 x the actor's level; `noBetterThanFailure` keeps them with the note "can't do better than failure: target level N > 2xM". Summary (deterministic): "Tinker: repair `<name>` (Crafting vs Fortitude DC `<dc>`) -- heal `<crit dice>`/`<success dice>`, +1 attack on crit" or "Tinker: damage `<name>` (...) -- `<dice>`", plus the gate note when present. Entries carry `{ targetId, mode }`; the cost is the item's action cost.
- **Execution (`applyNpcCheckHeal(combat, combatant, item, descriptor, candidate)`):** (1) re-resolve the entry from the live board (adjacency, legality, `tinkerRepaired`, level gate) -- stale -> `{ performed: false }`, action **not** spent; (2) roll **Crafting** through the system against the target's Fortitude DC with the target as roll context and dialogs suppressed (`withDialogsSuppressed`, as #1022): implement a small reusable helper `rollSkillAgainstDc(actor, skillSlug, dc, { target, options })` returning `{ degree, total }` (`criticalSuccess|success|failure|criticalFailure`) via the actor's skill statistic `.roll({ dc: { value }, skipDialog: true, createMessage: true })` -- **discover** the exact call in pf2e 8.5.0 and pin with a stub-based test; a roll that throws/returns nothing leaves the action unspent and reports; (3) level-gate downgrade (`noSuccess`: success/critical success -> failure; `noBetterThanFailure`: anything better than failure -> failure; a critical failure stays); (4) apply the degree: `heal` -> roll the healing formula, apply capped at max HP (reuse `applyNpcSelfHeal`'s target-generalized path), set `flags.pf2e-dungeon-crawl.tinkerRepaired = { round, sourceId }` on the target when `repairLimit` and HP was **actually restored**; `damage` -> roll untyped damage, for the engineer the executor picks **bludgeoning** unless the target has a weakness to piercing or slashing (pure `chooseTinkerDamageType(target)`: highest weakness among bludgeoning/piercing/slashing, ties -> bludgeoning), apply through the normal damage path (resistances apply) then `applyDefeatIfReducedToZero(target)`; `effectUuid` -> create the linked effect (`Effect: Instinctual Tinker (Critical Success)` / `Effect: Uncanny Tinker`) on the healed target via `agentSelfEffectSource` (agent-tagged; 1 minute; **if `fromUuid` cannot resolve it, build the fallback timed effect** `FlatModifier` +1 circumstance to attack rolls, 1 minute, with a debug log); `selfDamage` on critical failure -> roll and apply untyped damage to the actor (type bludgeoning, announced as "typically bludgeoning, piercing or slashing") **even if the target was destroyed meanwhile**; (5) announce publicly and return the #925 descriptor `{ performed, degree, text, target: { id, name }, healed?, damaged?, effect?, selfDamage?, tone, gmNote? }`; effect-creation failure is logged, the rest of the degree still applies, and a `gmNote` names it.
- **Repair limit:** `tinkerRepaired` is **not** cleared at combat end. Clear it (1) when the system's **Repair** action result targets the creature/hazard with a success or critical success (a `createChatMessage` listener for the pf2e Repair action message -- **discover** the message flags: `flags.pf2e.origin.rollOptions`/`context.options` containing `action:repair` and `context.outcome`, `context.target.actor` or `flags.pf2e.target`; pin with a fixture) and (2) by a GM context action "Clear Tinker limit" on the token/actor (**discover** the module's existing GM context-action pattern; if none exists for actors, provide `api.clearTinkerLimit(tokenOrActorUuid)` and say so in the PR). Listener runs on the active GM only and never throws.
- **Audit:** a tool (extend the existing NPC-ability audit if one lists unmodeled self abilities, e.g. `tools/audit-npc-self-abilities.mjs`; **find it**) reports each Tinker ability as modeled and any near-miss as unparsed with the reason.
- **Errors:** an illegal-at-execution target rejects without spending the action; a failed roll leaves the action unspent; healing never exceeds max HP; effect failure never blocks the degree; malformed parse -> not offered with an audit reason; hooks never throw into the combat turn.
- **Out of scope:** #1249 (Vool's wooden stake pick), check-based heals with other skills/DCs (new phrases later), prose interpretation by the reasoning model.
- **Architecture impact:** new `scripts/npc-check-heal.mjs` imported by `npc-self-parse.mjs`/`dungeon-combat.mjs` -- run the `update-architecture-docs` skill in the same PR (Task 4).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; the model already receives npcSelf entries as `summary` text; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.40 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A target above double the actor's level is not offered for `noSuccess` abilities and is offered-but-downgraded for `noBetterThanFailure` (a roll that would crit-succeed lands as failure; a crit failure still self-damages) (Task 1 + 2 tests).
- Healing a full-HP target, or a heal that restores 0 HP, never sets `tinkerRepaired`; a flagged target is never re-offered until the Repair listener or the GM action clears it, and the flag survives combat end (Task 2 + 3 tests).
- A target destroyed/moved/flagged between listing and execution rejects without spending the action; a critical-failure self-damage still applies when the target died meanwhile (Task 2 test).
- A hazard token with no readable Fortitude DC is not offered (never rolls against `undefined`); a non-construct creature is never a legal target (Task 2 test).
- A near-miss ability text (changed skill, changed DC, extra sentence) parses to `null` and the audit says why (Task 1 test).

---

### Task 1: Recognizer

**Files:**
- Create: `scripts/npc-check-heal.mjs` (`parseCheckHeal`, `chooseTinkerDamageType`, `applyLevelGate`)
- Modify: `scripts/npc-self-parse.mjs` (call `parseCheckHeal` next to `recognizeAllyHeal`, returning `{ family: "checkHeal", params }`)
- Test: `tests/npc-check-heal.test.mjs` (new), `tests/npc-self-parse.test.mjs` (extend)

**Interfaces:**
- `parseCheckHeal(item) -> descriptor | null`, `applyLevelGate({ degree, targetLevel, actorLevel, gate }) -> degree`, `chooseTinkerDamageType(target) -> "bludgeoning"|"piercing"|"slashing"`, `describeCheckHeal(descriptor, { targetName, dc, gateNote }) -> string`.

- [x] **Step 1: Write failing tests** from the real fixture texts: each of Instinctual Tinker (Morlock, Warped Brew Morlock, Vool) and Uncanny Tinker parses to the expected degree table, gate mode, repair-limit flag and damage option (assert the dice and the effect UUID per degree); near-misses -> `null` (wrong skill, wrong DC, missing gate sentence, extra trailing sentence, Vool's stake pick ability); `applyLevelGate` for both modes (success/crit -> failure, crit failure unchanged, target at exactly double is allowed); `chooseTinkerDamageType` ties and weakness selection; summary text deterministic; **regression**: `parseSelfAbility` on Dero Medicine, other npcSelf abilities and non-tinker items unchanged.
- [x] **Step 2: Run** `npx vitest run tests/npc-check-heal.test.mjs tests/npc-self-parse.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1176: recognize the Tinker check-then-heal abilities"
```

---

### Task 2: Vocabulary and executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`resolveCheckHealTargets`, the `checkHeal` vocabulary entries, `applyNpcCheckHeal`, `rollSkillAgainstDc`, family dispatch), `scripts/npc-check-heal.mjs` (pure target filter helpers)
- Test: `tests/npc-check-heal-exec.test.mjs` (new), `tests/dungeon-combat-npc-self*.test.mjs` (extend; `ls tests | grep npc-self`)

**Interfaces:**
- `resolveCheckHealTargets(combat, combatant, descriptor, item) -> Array<{ combatant, mode, gateNote? }>`, `applyNpcCheckHeal(combat, combatant, item, descriptor, candidate) -> Promise<result>`, `rollSkillAgainstDc(actor, skillSlug, dc, { target }) -> Promise<{ degree, total } | null>`.

- [ ] **Step 1: Discovery**: confirm in pf2e 8.5.0 the skill roll call and degree property names, and how hazard tokens expose HP and Fortitude DC; record them in comments.
- [ ] **Step 2: Write failing tests** (mocked Foundry): heal and damage targets (adjacency, construct/hazard filter, ally vs enemy side, repaired-flag exclusion, DC-less hazard excluded, defeated excluded), level-gate filtering/note, ranking and cap of 3, deterministic summaries; execution for each degree of each variant (healing capped at max HP, `tinkerRepaired` set only when HP was restored, damage through the normal path with the chosen type and `applyDefeatIfReducedToZero`, effect created and agent-tagged, fallback effect when `fromUuid` fails, self-damage on critical failure even if the target is gone), level-gate downgrade at execution, stale target -> `performed: false` and action unspent, roll failure -> unspent, effect failure -> degree still applies plus `gmNote`; **regression**: #1056 flat heals, #909 skill checks, #935 grammar tests unchanged.
- [ ] **Step 3: Run** `npx vitest run tests/npc-check-heal-exec.test.mjs tests/dungeon-combat-npc-self*.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Global Constraints.
- [ ] **Step 5: Run** `npx vitest run tests/npc-check-heal*.test.mjs tests/npc-self*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1176: offer and execute check-then-heal Tinker abilities"
```

---

### Task 3: Repair limit clearing

**Files:**
- Modify: `scripts/npc-check-heal.mjs` (`isRepairSuccess(message)`, `clearTinkerLimit(target)`), `scripts/module.mjs` (`createChatMessage` hook wiring, GM action or `api.clearTinkerLimit`)
- Test: `tests/npc-check-heal-repair.test.mjs` (new)

**Interfaces:**
- `isRepairSuccess(message) -> { targetUuid } | null`, `clearTinkerLimit(actorOrToken) -> Promise<boolean>`.

- [ ] **Step 1: Discovery**: capture the shape of a real pf2e Repair action chat message (success and critical success) and pin it as a fixture.
- [ ] **Step 2: Write failing tests**: a Repair success/critical success on a flagged target clears the flag; a failure or critical failure does not; a Repair on an unflagged target does nothing; only the active GM acts; the GM action clears the flag; combat end leaves the flag; hook errors are swallowed and logged.
- [ ] **Step 3: Run** `npx vitest run tests/npc-check-heal-repair.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement**.
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1176: clear the Tinker repair limit on a successful Repair"
```

---

### Task 4: Audit, docs and version

**Files:**
- Modify: the NPC-ability audit tool (**find it**; extend to list Tinker as modeled and near-misses with reasons), `docs/architecture.md`, `module.json`
- Test: the audit tool's existing test (extend)

- [ ] **Step 1:** Extend the audit and its test (each fixture Tinker ability reported as modeled; a mutated text reported as unparsed with a reason).
- [ ] **Step 2:** Run the `update-architecture-docs` skill (new module and its imports); bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add tools tests docs module.json
git commit -m "#1176: audit, docs and version for check-then-heal"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A morlock engineer repairs an allied construct (heal, +1 attack effect, repair flag) and damages an enemy construct; a morlock's tinker fails critically and takes self-damage; a target above double level is not offered (or is downgraded for the engineer); a Repair action clears the limit.

## Self-review

- Spec coverage: recognizer with closed phrases and fixtures (Task 1); vocabulary per target and mode with level gate, ranking, summaries (Task 2); check roll, degree application, effect, self-damage, announce and descriptor (Task 2); repair limit flag and its clearing (Tasks 2-3); effects fallback (Task 2); audit (Task 4); error handling (Tasks 2-3).
- Deviations (planning-time): hosted as `family: "checkHeal"` in the existing npcSelf pipeline rather than a separate vocabulary type (discovery step confirms); damage goes through the common strike damage helper rather than a seam that may not be merged; a reusable `rollSkillAgainstDc` helper is introduced because no generic helper exists; the GM "Clear Tinker limit" falls back to an API function if the module has no actor context-action pattern.
- Names consistent: `npc-check-heal.mjs`, `parseCheckHeal`, `applyLevelGate`, `chooseTinkerDamageType`, `describeCheckHeal`, `resolveCheckHealTargets`, `applyNpcCheckHeal`, `rollSkillAgainstDc`, `isRepairSuccess`, `clearTinkerLimit`, `tinkerRepaired`, `family: "checkHeal"`, modes `noSuccess`/`noBetterThanFailure`.

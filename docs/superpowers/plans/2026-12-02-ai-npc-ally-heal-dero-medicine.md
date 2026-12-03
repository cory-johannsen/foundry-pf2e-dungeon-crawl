# Self-or-Ally Heals (Dero Medicine) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI offers Dero Medicine (1 action, healing/manipulate) for itself or an adjacent wounded ally -- ranked lowest HP fraction first -- rolls the flat heal, applies the linked "Effect: Dero Medicine" (slashing weakness 2, 1 hour) to the target, and never offers it again for that target while the effect (immunity) lasts.

**Architecture:** Extend the #934/#981 `npcSelf` pipeline instead of adding a new vocabulary type: a new descriptor family `allyHeal` recognized in `scripts/npc-self-parse.mjs` (pure recognizer in a new `scripts/npc-ally-heal-parse.mjs`, called from `parseSelfAbility` next to `recognizeAllyEffect`), one vocabulary entry per eligible target (like `allyEffectSingle`) built in the `dungeon-combat.mjs` npcSelf builder, and an `applyNpcAllyHeal` executor branch next to `applyNpcSelfHeal` / `applyNpcAllyEffect`. Requirements (`wearing`, `handFree`) already exist in the #934 closed set.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT + PF2e system, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-ally-heal-dero-medicine-design.md`

## Global Constraints

- **Compendium text (all seven Dero Medicine creatures, fixture `tests/fixtures/npc-self-ability-slice.json`):** Requirements "The dero is wearing a cytillesh toolkit and has a hand free"; Effect "... healing themself or an ally in reach for @Damage[(2d8+10)[healing]]{...}. For 1 hour, the target has slashing weakness 2 and is immune to Dero Medicine." plus `@UUID[Compendium.pf2e.bestiary-effects.Item.vqKBIflXiAmCx5QQ]{Effect: Dero Medicine}`. **The heal formula is read from the text** (`(2d8+10)` in the Dero Magister row; other creatures differ), not hard-coded to `2d8` as the spec's prose says.
- **All-or-nothing recognition:** every sentence must be consumed (closed phrase "healing themself|themselves|himself|herself or an ally in reach for HEAL", then the rider sentence "For <N> <unit>, the target has <weakness|resistance> <type> <N> and is immune to <this ability's own name>", then the linked effect `@UUID` from `bestiary-effects`); anything else -> `null` (stays unmodeled, as `parseSelfAbility(Dero Medicine)` returns today -- the current `tests/npc-self-parse.test.mjs` exclusion test is replaced).
- **Reach:** "in reach" = the creature's melee reach (5 ft for normal creatures; use the same reach measurement as the creature's melee Strikes -- `pf2eDistanceFeet` plus the actor's melee reach, minimum 5 ft); line of sight required (as `resolveAllyBuffTargets`).
- **Eligible targets:** the acting combatant itself, plus allies (`combatantAllies`), standing (not unconscious/dying -- a dying ally at 0 HP is not offered), in reach, with `hp.value < hp.max`, and not immune: not carrying an effect item with the linked effect's slug **or** an `abilityImmunity` entry for this ability that has not expired (flag `flags.pf2e-dungeon-crawl.abilityImmunity` on the target actor: `{ [slug]: expiresAtWorldTime }`, written by the executor, compared with `game.time.worldTime`). Max-HP creatures are never offered.
- **Ranking and cap:** lowest HP fraction first, ties by distance then id; at most 3 entries per ability; the model chooses via the existing #909 pipeline.
- **Healing application:** reuse `applyNpcSelfHeal`'s mechanism, generalized to a target -- roll `descriptor.params.formula` (posted to chat), apply through `target.actor.applyDamage({ damage: -total, token })` (system clamps at max HP), report the actually-regained HP.
- **Effect application:** `agentSelfEffectSource(combatant, item, effect, target)` as #981 uses; the acting NPC is the origin. Do **not** let the module's combat-end cleanup remove a finite 1-hour effect early if `agentSelfEffectSource` tags every effect for cleanup -- check the helper; if it tags unconditionally, add an option `{ persist: true }` for effects with a finite duration of a minute or more and test it. Effect creation failure: the heal still applies, a GM note is returned, and the immunity flag is still written.
- **Public announcement and #925 descriptor:** result `{ performed, healed, text: "heals <name> for N HP", target, rider, tone }` via the existing result path used by `applyNpcSelfHeal`.
- **Out of scope:** the check-then-heal executor (#1176), group heals (#1057), healing spells.
- **Architecture impact:** one new module `scripts/npc-ally-heal-parse.mjs` imported by `npc-self-parse.mjs`; run the `update-architecture-docs` skill in the same PR (Task 4).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; no `tools/agent-service/` change -- the model already receives npcSelf entries as `summary` text; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.6 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A wounded ally who already carries Effect: Dero Medicine (or a live `abilityImmunity` flag after the effect was removed) must not be offered again (Task 2 test).
- A target at full HP, a dying/unconscious ally, an ally out of reach, and an ally without line of sight are never offered (Task 2 test).
- With the toolkit not worn or no free hand, nothing is offered (Task 2 test via the existing requirement predicates).
- Healing a target that is at 1 HP below max reports the actual HP regained, not the roll total (Task 3 test).
- If the effect cannot be created the heal still lands, the GM is told and the immunity flag is written (Task 3 test).

---

### Task 1: Recognize Dero Medicine

**Files:**
- Create: `scripts/npc-ally-heal-parse.mjs`
- Modify: `scripts/npc-self-parse.mjs` (call site next to `recognizeAllyEffect`, ~line 590; `describeNpcSelfAbility` ~line 651), `tests/fixtures/npc-self-ability-slice.json`
- Test: `tests/npc-ally-heal-parse.test.mjs` (new), `tests/npc-self-parse.test.mjs` (replace the Dero Medicine exclusion test at line ~146)

**Interfaces:**
- `recognizeAllyHeal(blocks, item, { renderPlain, replaceHealingEnrichers, normalizeHealingFormula }) -> { family: "allyHeal", params: { formula: string, reach: "melee", rider: { effectUuid: string, durationSeconds: number, immuneTo: string } } } | null`. The module has no imports from `npc-self-parse.mjs` (the helpers are injected, avoiding a cycle).
- `parseSelfAbility(item)` returns `family: "allyHeal"` with `requirements` from the existing `parseRequirements` (`[{type:"wearing", name:"cytillesh toolkit"}, {type:"handFree"}]` for Dero Medicine), `cost: 1`; the free-heal guard at line ~623 does not apply to this family.
- `describeNpcSelfAbility(descriptor, { hpFraction, allyNames, targetHp })` for `allyHeal`: `heals <name> for <formula> (HP 12/40); gives slashing weakness 2 for 1 hour` (self target: `heals itself ...`).

- [x] **Step 1: Write failing tests**: for each of the seven creatures' real Dero Medicine row in the fixture, `parseSelfAbility` returns `family: "allyHeal"`, the row's own formula (e.g. `2d8+10` for the Dero Magister), `durationSeconds: 3600`, `immuneTo: "Dero Medicine"`, and the two requirements; rejection cases built by editing a real row: an extra unmodeled sentence, a different immunity name, a missing `@UUID` link, a non-`bestiary-effects` link, a second `@Damage`, a heal-only text without the rider (that one stays the plain #928 `selfHeal` path only if it says "regains HEAL" -- this text does not, so `null`); `describeNpcSelfAbility` wording for self and ally targets. Update the fixture rows' `expected` from `null` to the new descriptor shape (same format as neighboring `allyEffectSingle` rows).
- [x] **Step 2: Run** `npx vitest run tests/npc-ally-heal-parse.test.mjs tests/npc-self-parse.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the recognizer and the call/describe wiring (try `recognizeAllyHeal` before `recognizeAllyEffect`; they cannot both match).
- [x] **Step 4: Run** `npx vitest run tests/npc-ally-heal-parse.test.mjs tests/npc-self-parse*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-ally-heal-parse.mjs scripts/npc-self-parse.mjs tests/npc-ally-heal-parse.test.mjs tests/npc-self-parse.test.mjs tests/fixtures/npc-self-ability-slice.json
git commit -m "#1056: recognize Dero Medicine as an ally-heal ability"
```

---

### Task 2: Targets and vocabulary entries

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (npcSelf builder ~lines 6060-6140, `ALLY_BUFF_FAMILIES` near line 5948, new `resolveAllyHealTargets`)
- Test: `tests/dungeon-combat-npc-ally-heal-vocabulary.test.mjs` (new; model on the existing ally-buff vocabulary tests -- `grep -ln allyEffectSingle tests`)

**Interfaces:**
- `resolveAllyHealTargets(combat, combatant, descriptor, item, effectSlug) -> Combatant[]` (exported for tests): the eligible targets per Global Constraints, ranked and capped at 3.
- Builder: for `allyHeal`, one entry per target: `{ ...base, targetId: target.id, affectedIds: [target.id], hpFraction: <target's>, summary }` where `base.family === "allyHeal"`; the builder's existing "actor already has the effect" skip must not drop the entry (add `allyHeal` to the set that bypasses `actorAlreadyHasEffectFrom`; the per-target immunity check replaces it); the existing `selfHeal` HP-fraction gate is not applied to the actor itself (the target's HP matters).
- `agent-candidates.mjs` ranking line (~1665) uses `entry.hpFraction` for `allyHeal` the same way as `selfHeal` (`rank = hpFraction`), so the most wounded target sorts first.

- [x] **Step 1: Write failing tests** (fake combat/combatants as in the ally-buff vocabulary tests): self and one adjacent wounded ally both offered, lowest HP fraction first; full-HP ally and full-HP self omitted; dying ally omitted; ally 10 ft away omitted; ally behind a wall (no LOS) omitted; ally carrying the effect omitted; ally with a live `abilityImmunity` flag omitted and with an expired flag offered; four wounded eligible targets -> three entries; toolkit not worn or no free hand -> no entries; summary text for self and ally.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-ally-heal-vocabulary.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat-npc-*.test.mjs tests/agent-candidates*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs scripts/agent-candidates.mjs tests/dungeon-combat-npc-ally-heal-vocabulary.test.mjs
git commit -m "#1056: offer Dero Medicine for the actor and adjacent wounded allies"
```

---

### Task 3: The executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyNpcSelfHeal` ~line 15112 generalized, new `applyNpcAllyHeal`, the family dispatch at ~line 15167, `agentSelfEffectSource` option if needed)
- Test: `tests/dungeon-combat-npc-ally-heal-execute.test.mjs` (new)

**Interfaces:**
- `applyNpcSelfHeal(combatant, item, descriptor, { target = combatant } = {})`: heals `target` (default unchanged behavior for existing callers); returns the same result shape plus `target`.
- `applyNpcAllyHeal(combat, combatant, item, descriptor, candidate) -> result`: (1) re-resolve `resolveAllyHealTargets` and require `candidate.targetId` to be among them, else `{ performed: false }` (nothing spent); (2) heal via `applyNpcSelfHeal(..., { target })`; if it fails `{ performed: false }`; (3) fetch the linked effect (`fromUuid(descriptor.params.rider.effectUuid)`), create it on the target via `agentSelfEffectSource` (finite-duration persistence per Global Constraints); (4) write `flags.pf2e-dungeon-crawl.abilityImmunity[<item slug>] = game.time.worldTime + durationSeconds` on the target actor (always, even if the effect failed); (5) return `{ performed: true, healed, text: "heals <name> for N HP", target, rider, tone, ...(effectFailed ? { gmNote } : {}) }`.
- `executeNpcSelfCandidate` dispatches `allyHeal` to it, spends the cost like every other npcSelf family.

- [x] **Step 1: Write failing tests** (mocked Foundry as in the existing `applyNpcSelfHeal` tests): ally healed and effect created with the combatant as origin; self target; target 1 HP below max reports healed 1; roll total capped by `applyDamage`'s clamp; stale target (moved out of reach or already immune) -> `performed: false`; effect creation throws -> heal applied, `gmNote`, flag written; flag expiry value equals `worldTime + 3600`; a finite 1-hour effect is not removed by `cleanupAgentSelfEffects` at combat end (or, if the helper already skips it, the test pins that).
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-ally-heal-execute.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/npc-*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/dungeon-combat-npc-ally-heal-execute.test.mjs
git commit -m "#1056: execute ally heals with the rider effect and immunity window"
```

---

### Task 4: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [x] **Step 1:** Run the `update-architecture-docs` skill (new import edge `npc-self-parse.mjs` -> `npc-ally-heal-parse.mjs`); add one sentence to the npcSelf subsystem prose about the `allyHeal` family.
- [x] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [x] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [x] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1056: docs and version for ally heals"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A dero (toolkit worn, hand free) at less than full HP heals itself with Dero Medicine, then on a later turn heals an adjacent wounded dero; the chat shows the heal roll and the effect appears on the target with slashing weakness 2; on the next turn the same target is not offered again; a full-HP, dying, or distant ally is never offered.

## Self-review

- Spec coverage: recognition incl. rejection of variants and fixtures (Task 1); target eligibility, ranking, cap, immunity exclusion, summary (Task 2); executor with heal cap, effect, immunity flag, requirement and stale-target re-check, effect-failure handling, announcement (Task 3); docs (Task 4); live verification listed.
- Deviations (planning-time): the spec's separate `npcAllyHeal` vocabulary type and `npc-ally-heal.mjs` module become the existing `npcSelf` pipeline with an `allyHeal` family and a pure `npc-ally-heal-parse.mjs` (the pipeline already carries frequency, requirements, cost spending and per-target entries; a new type would duplicate it); the heal formula is the text's own (`(2d8+10)` on the Dero Magister), not `2d8`; "fixture hash" is the existing slice fixture's `expected` rows.
- Names consistent: `allyHeal`, `recognizeAllyHeal`, `resolveAllyHealTargets`, `applyNpcAllyHeal`, `abilityImmunity`, `agentSelfEffectSource`.

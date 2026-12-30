# Juggernaut Energy Projector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Juggernaut's Energy Projector (#4353) is offered and resolved through the breath-weapon path, with damage type, area shape, distance, save statistic and DC taken from the actor's power source and from the item's own bullet list.

**Architecture:** A new Foundry-free leaf `scripts/power-source.mjs` reads the actor's `flags.system.powerSource` and the four variants out of the item text. `parseBreathWeaponEffect(html, { actor })` returns the actor's variant for this text shape (literal `damageType`, `areaType` cone or line, distance, save, DC, recharge) and is unchanged for every literal text. A line area uses `linePlacements` instead of `computeConePlacements`, and the executor passes the right shape to `saveAreaFor`.

**Tech Stack:** Vanilla ES modules, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-juggernaut-energy-projector-design.md`

**Deployment impact:** none (module code only). **Architecture impact:** new leaf imported by `agent-candidates.mjs` and, via the shared reader, the death-reaction code (#4348): Task 4 refreshes `docs/architecture.md` prose and the `GROUPS` list in `tools/generate-architecture-graph.mjs` through the `update-architecture-docs` skill (the Mermaid block is generated, never hand-edited).

## Global Constraints

- Do not edit `module.json` (#2386). `scripts/dungeon-combat.mjs` is frozen; not touched.
- Numbers (distance, DC, save, template type) come from the item's text, never from code. A missing bullet means the ability is not offered and one warning names it.
- Allowed power sources: `cold`, `electricity`, `fire`, `poison` (lower-cased). A missing or invalid flag: not offered, one warning naming the flag; no silent default to cold (spec; same call as #4348).
- Every literal-type breath text parses exactly as today: `tests/agent-candidates*.test.mjs` cases for `parseBreathWeaponEffect` pass unmodified. The new return keys appear only on the power-source shape, plus `areaType` which already exists.
- Out of scope: the Self-Destruct (#4348), "requires two hands" (no hand model for this ability).
- **One reader for both abilities.** #4348 (Self-Destruct, in progress when this plan was written) needs the same flag rule. Whichever of #4348 and #4353 lands second imports `readPowerSource` from `scripts/power-source.mjs`; Task 2 Step 1 checks which case applies.
- Live checks belong to the ops-verifier in the "zz scratch scope" (`noRewards`, `holdAi`), never the worker.
- Local tests: targeted only, `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) and the source-pin tests of every edited script (`grep -ln "<script name>" tests/*.test.mjs`).

## Live data shape

| Field | Live shape | Compendium shape | How checked | Fixture |
|---|---|---|---|---|
| Power source | `actor.flags.system.powerSource` plain string (`"cold"` live default) | the Power Source item's rules (a RollOption with four suboptions, an ActiveEffectLike writing the flag) | #4348 spec read-only query | actor with the flag; actor with item rules only and no flag (must NOT offer); invalid values |
| Item text | `system.description.value` html: damage line `@Damage[14d6[@actor.flags.system.powerSource]|options:area-damage]`, `[[/gmr 1d4 #Recharge Energy Projector]]`, then a `<ul>` of four `<li><strong>Cold</strong> @Template[type:cone|distance:30] ... @Check[reflex|basic|dc:31|...]</li>` | same | `pathfinder-npc-core/engineer/juggernaut.json` in `~/pf2e-data` | the real text, read like `tests/self-destruct-pack-texts.test.mjs` |
| Item actor | `item.actor` on a live Item document | n/a | Task 1 read | scratch fixtures set `item.actor` |
| Item action data | `system.actions.value = 2`, `system.actionType.value = "action"`, `system.category` offensive, trait alchemical | same | the pack file | the real item json |

## Review Focus

- **A Juggernaut with no or an invalid power-source flag does not offer the Projector** and warns once (no silent cold).
- **Poison uses Fortitude**, not Reflex; the other three use Reflex.
- **Electricity is a 60 ft line**: placements catch only creatures within 5 ft either side of the aim line, up to 60 ft, and never the Juggernaut's allies in the candidate's `affectedIds`.
- **Recharge**: unavailable for 1d4 rounds after use, then ready; a recharge formula `1d4` is read from the text, not hard-coded.
- **The literal breath texts (dragons, Magma Dragons, the Volcanic Purge path) and `isBreathWeaponInScope` for non-actor callers behave as before.**

---

## File Structure

- Create `scripts/power-source.mjs`, `tests/power-source.test.mjs`.
- Modify `scripts/agent-candidates.mjs` (`parseBreathWeaponEffect`, `buildBreathWeaponCandidates`), `scripts/combat-primitives.mjs` (`isBreathWeaponInScope`), `scripts/combat-agent-turn.mjs` (~1010), `scripts/combat-leaves-4.mjs` (~4934 pass the actor), `scripts/controlled-creature-turn.mjs` (~26), `scripts/combat-agent-loop.mjs` (~882), `scripts/combat-strike-executors.mjs` (`castBreathWeaponAndApplyDamage` ~1142).
- Tests: `tests/agent-candidates*.test.mjs` (the breath-parser file; find with `grep -ln parseBreathWeaponEffect tests/*.test.mjs`), a new driver test next to the existing breath-weapon executor test.
- Modify `docs/architecture.md`, `tools/generate-architecture-graph.mjs` (`GROUPS`).

### Task 1: Read (no code change; record on #4353)

- [ ] **Step 1:** Does `item.actor` exist for the `isBreathWeaponInScope(item)` callers (`combat-agent-turn.mjs` ~1010, `combat-leaves-4.mjs` ~4932, `controlled-creature-turn.mjs` ~26)? List each caller and how it can pass the actor.
- [ ] **Step 2:** `areaOriginFor` (`scripts/combat-leaves-2.mjs`, used by `saveAreaFor` ~2046): does it accept shape `"line"`? What origin does it return for `"cone"`? If `"line"` is unknown, the line needs the same origin as a cone (the creature's own cell); record what the small change is.
- [ ] **Step 3:** `breathDamageRollFormula(damage, damageFormula, damageType)`: confirm that an empty `damage` array falls back to `damageFormula` and `damageType` (the placeholder text yields no literal `[type]` term), and how `consumeVolcanicPurge` / smoke recording read `candidate.areaType` if at all.
- [ ] **Step 4:** How `linePlacements` is called by its current user (`scripts/npc-ongoing-execute.mjs` 168) — which `allies` list and which grid arguments — so the candidate builder calls it the same way. Check `tests/area-geometry-note-sites-guard.test.mjs`: its finders are `creaturesInEmanation`, `creaturesInShapeAt`, `computeAreaPlacements` only; say whether adding `linePlacements` to `combat-agent-turn.mjs` changes the guard's result (the spec expects the inventory to list the line executor; add a row only if the guard demands it).
- [ ] **Step 5:** Comment the findings on #4353.

### Task 2: The leaf and the parser

**Files:** Create `scripts/power-source.mjs`, `tests/power-source.test.mjs`; Modify `scripts/agent-candidates.mjs`, `scripts/combat-primitives.mjs`, the callers from Task 1 Step 1; Test the breath-parser test file.

**Interfaces:**
- `POWER_SOURCES = ["cold", "electricity", "fire", "poison"]`.
- `readPowerSource(actor): "cold" | "electricity" | "fire" | "poison" | null` — `actor?.flags?.system?.powerSource`, lower-cased, accepted only if in `POWER_SOURCES`.
- `parsePowerSourceVariants(html): Record<source, { areaType: "cone" | "line", distanceFeet: number, save: string, dc: number }> | null` — one entry per `<li><strong>Name</strong> ...` of the list, from that bullet's own `@Template[type:T|distance:N]` and `@Check[stat|basic|dc:N...]` (either option order, as the existing regex accepts); null unless all four sources are present.
- `parseBreathWeaponEffect(descriptionHtml, { actor } = {})`: for a text whose `@Damage` type is the placeholder `[@actor.flags.system.powerSource]`, return `{ damageFormula, damageType: <literal>, damage: [], areaType, distanceFeet, save, dc, rechargeFormula }` from the actor's variant; null (and one console warning per actor-and-text naming the flag or the missing bullet) when the flag or a bullet is missing. `isBreathWeaponInScope(item)` passes `{ actor: item.actor }`.

- [ ] **Step 1: Coordinate with #4348.** `ls scripts/power-source.mjs; grep -n resolveBlastDamageType scripts/npc-reactions-death.mjs`. If `resolveBlastDamageType` exists on main with its own flag read, replace that read with `readPowerSource` (its tests unchanged); if it does not exist yet, build only the leaf and comment on #4348 that its resolver imports `readPowerSource` from `scripts/power-source.mjs`.
- [ ] **Step 2: Write the failing tests.** `tests/power-source.test.mjs`: `readPowerSource` for the four values, `"Fire"`, missing flag, `""`, `"acid"`, a number, and an actor with no `flags`; `parsePowerSourceVariants` on the real Juggernaut text gives cold cone 30 reflex 31, electricity line 60 reflex 31, fire cone 30 reflex 31, poison cone 30 fortitude 31, and returns null when one bullet is removed. In the breath-parser test file: the real text with an actor of each source returns the right object (damageFormula `14d6`, rechargeFormula `1d4`, `damage: []`); no flag or invalid flag returns null and warns once (a second call with the same actor and text adds no line); `isBreathWeaponInScope` is true for the Juggernaut item with a flagged actor, false without; every existing literal-type case unchanged; a fixture in the compendium shape (item rules only, no flag) returns null.
- [ ] **Step 3:** `npx vitest run tests/power-source.test.mjs <the breath-parser test file>`. Expected: FAIL.
- [ ] **Step 4: Implement** the leaf and the `parseBreathWeaponEffect` branch; update the three callers to pass the actor.
- [ ] **Step 5:** Run the Step 3 command, the source-pin tests of the edited scripts and the scan guards. Expected: PASS. **Commit.**

### Task 3: Line placement, execution, recharge

**Files:** Modify `scripts/agent-candidates.mjs`, `scripts/combat-agent-turn.mjs`, `scripts/combat-agent-loop.mjs`, `scripts/combat-strike-executors.mjs`, and whatever Task 1 Step 2 names; Test the existing breath-weapon executor test (`grep -ln castBreathWeaponAndApplyDamage tests/*.test.mjs`) plus a new describe.

**Interfaces:**
- `readyBreathWeapons[i].areaType` and `buildBreathWeaponCandidates` candidates carry `areaType` ("cone" default).
- `castBreathWeaponAndApplyDamage(combat, combatant, targets, itemId, damageFormula, damageType, save, dc, rechargeFormula, areaCtx, damage = null, areaType = "cone")`: the last parameter is new and defaults so every existing caller is unchanged; it replaces the literal `"cone"` in the `saveAreaFor` call.
- In `combat-agent-turn.mjs` ~1017: `areaType === "line"` → `linePlacements(combatant, rawOpponents, allies, effect.distanceFeet, gridSize, gridFeet)` (arguments as Task 1 Step 4 found), else `computeConePlacements(...)` as today.

- [ ] **Step 1: Write the failing tests:** (a) a line placement catches the foe on the aim line within 60 ft and misses one 10 ft off the line and one past 60 ft; allies on the line appear in `affectedAllies`, not `affectedIds`; (b) a cone source (cold, fire, poison) still uses the cone placements (30 ft); (c) the candidate for a poison Juggernaut has `save: "fortitude"`, `dc: 31`, `damageType: "poison"`, and the executor rolls `fortitude` on the target; (d) electricity: `areaType: "line"` reaches `saveAreaFor` as `"line"`; (e) recharge: after use `isAbilityRecharged` is false for the rolled number of rounds (stub the 1d4 roll to 3: unavailable at rounds +1..+2, ready at +3), then the candidate returns; (f) a Juggernaut of each source in a driver test built like the existing breath-weapon executor test: damage type and save match the table.
- [ ] **Step 2:** Run the new and existing breath tests. Expected: FAIL.
- [ ] **Step 3: Implement** the candidate field, the line branch, the executor parameter and the `saveAreaFor` change (plus the `areaOriginFor` line case if Task 1 Step 2 found it needed).
- [ ] **Step 4:** Run the Step 2 command, `tests/area-geometry-note-sites-guard.test.mjs`, the source-pin tests of every edited script and the scan guards. Add an inventory row only if the guard demands it (Task 1 Step 4). Expected: PASS. **Commit.**

### Task 4: Architecture docs

- [ ] **Step 1:** Run the `update-architecture-docs` skill: add `power-source.mjs` (a pure leaf read by `agent-candidates.mjs`) to the right group's prose in `docs/architecture.md` and to `GROUPS` in `tools/generate-architecture-graph.mjs`; leave the generated graph block to CI. Run the architecture guard tests (`grep -ln "generate-architecture-graph" tests/*.test.mjs`).
- [ ] **Step 2:** Run the scan guards once. **Commit.**

## Gate

- Targeted tests green; literal breath tests unmodified; scan guards and source pins green.
- **Deployment impact:** none. **Architecture impact:** docs updated in the same PR (Task 4).
- **Verifier (ops-verifier, zz scratch scope, scratch actors only, `noRewards`, `holdAi`):** in a held scratch combat a scratch Juggernaut (exact pack name) of each source uses the Projector on its turn: cold, fire and poison as a 30 ft cone, electricity as a 60 ft line; the damage type and save match the table (poison rolls Fortitude); it is not usable again for 1d4 rounds; a scratch Juggernaut with no flag does not use it and the warning appears once. A capability the scratch hooks lack goes to the dispatcher as a gap for the reporter.

## Self-review

- **Spec coverage:** leaf reader shared with #4348 (Task 2 Step 1), variants read from the text (Task 2), parser with `{ actor }` and scope (Task 2), line support and executor shape (Task 3), poison Fortitude and recharge (Task 3 tests c, e), missing flag not offered with one warning (Task 2), inventory note (Task 3 Step 4 / Task 1 Step 4), architecture docs (Task 4), real driver (Task 3 f and the Gate).
- **Order with #4348:** order-agnostic; Task 2 Step 1 decides who imports whom.
- **Type consistency:** `readPowerSource` returns the same lower-case string the `damageType` field carries; `areaType` is the string `"cone"` or `"line"` from the parser through the candidate to `saveAreaFor`; the new executor parameter is last and defaulted.
- **Proportion:** four tasks; code bodies left to the implementer.

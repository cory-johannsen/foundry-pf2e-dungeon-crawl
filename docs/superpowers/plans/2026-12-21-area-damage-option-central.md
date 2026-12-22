# The area-damage Roll Option for Every Area-Damage Caller Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every caller of `applyBasicSaveDamage` that deals area damage passes `["area-damage"]`, so a target's area-damage weakness or resistance applies; a scan guard makes every future caller classify itself.

**Architecture:** One new leaf `scripts/area-damage-option.mjs` holds the rule (`areaDamageOptionsFor`). Callers pass its result in the existing `rollOptions` slot of `applyBasicSaveDamage(..., { rollOptions })` (#3248, #3384), as same-size call-site edits. A whole-`scripts/` scan test requires each call to carry `areaDamageOptionsFor(` or a `// not-area: <reason>` marker.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-area-damage-option-central-design.md` (Refs #3385, #3248, #3329, #2388).

**Depends on:** nothing blocking. #3329 (Propel Sphere) also edits `applyBasicSaveDamage`'s options and the sphere call; whichever merges second rebases (the sphere call stays `not-area`).

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): only same-size edits at existing `applyBasicSaveDamage(` call sites (an options object added or extended); no new logic. Run the source-pin tests that read it after the edit.
- pf2e's rule decides, not a shape table: a spell gets `area-damage` exactly when it has an `area` and a damaging effect (pf2e.mjs:54804); an NPC ability's damage line carries it as `@Damage[...|options:area-damage]`. **The pack text is the evidence**: 201 monster-core and bestiary files carry it (4046 option occurrences), and e.g. Spreading Flames (`@Damage[3d6[fire]`, no option) is NOT area.
- The roll option reaches pf2e as a `Set` (`rollOptions: new Set(...)` is built inside `applyBasicSaveDamage`, #3249); callers pass an Array.
- Agents never bump `module.json`. Deployment impact world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| spell area | `spell.system.area` is an object `{ type, value }` or null; damage kinds `spell.damageKinds` a **Set** | `system.area` object/null; `system.damage` an object keyed by id | pf2e.mjs:54804; #1871 fixtures |
| NPC ability text | `item.system.description.value` HTML containing `@Damage[<formula>[<type>]\|options:area-damage]` for area damage | same | the pack (201 files) |
| rollOptions | an Array of strings at the call; the function wraps it in a `Set` | n/a | dungeon-combat.mjs:10793-10809 |

## Review Focus

- A single-target spell (`system.area` null) and a chain or target-count spell: no option (the helper reads the spell, so a spell caller can always call it).
- An NPC ability whose damage line has no `options:area-damage` (Spreading Flames): no option, even though it hits several creatures.
- A damage line with extra options (`options:area-damage,sinful-bite`): still recognised.
- A target with an area-damage weakness 15 takes the extra damage from a converted caller (Mandible Frenzy) and not from a not-area one.
- The scan guard fails on an unmarked call and on a marker with no reason, and passes on every current call after conversion.

## File Structure

- Create `scripts/area-damage-option.mjs`; `tests/area-damage-option.test.mjs`; `tests/area-damage-guard.test.mjs`.
- Modify the callers in the table (Tasks 1 and 2); `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

## Caller table (line numbers re-read at implementation; one line each)

**Rule for the helper (Task 1):** `areaDamageOptionsFor({ item, text, area })` returns `["area-damage"]` when (a) `item` is a spell with `system.area` non-null and a damaging effect, or (b) the item's description (or the passed `text`) has an `@Damage[...]` whose `options:` list contains `area-damage`, or (c) `area` is a non-empty shape string (the caller knows its own geometry: `"emanation"`, `"burst"`, `"cone"`, `"line"`, `"wall"`); else `[]`.

| Caller | Classification and reason |
|---|---|
| `blood-engorged.mjs:286` | area: `area: "emanation"` (the descriptor already carries the emanation) |
| `bond-lifecycle.mjs:474` | not-area: Retaliate bleed on the one attacker |
| `conflagration-walk-feat.mjs:156` | area: `area: "emanation"` (the whorl) |
| `diabolic-impalement.mjs:147, 194` | not-area: the one impaled creature |
| `hazard-routine-save.mjs:157` | text-check: the hazard action's `@Damage` (step damage has no item); area iff its text carries `area-damage`; record the result in the PR |
| `mandible-frenzy.mjs:157` | area: Mandible Frenzy's burst around the swarm (the spec's converted caller) |
| `npc-aura-save.mjs:243` | area: an aura is an emanation (`area: "emanation"`) |
| `pleroma-spheres.mjs:496` | not-area: a single creature hit (its immunity bypass is #3329); marker only |
| `swarming-bites.mjs:299` | area: already passes `["area-damage"]`; switch to the helper with `area: "emanation"` so one rule owns it |
| `wall-of-fire-execute.mjs:210` | area: a spell with a wall area (`area: "wall"`) |
| `dungeon-combat.mjs:6178` (Unleash Psyche core) | area: the core's own comment names an emanation; `area: "emanation"` |
| `dungeon-combat.mjs:6397` (Alter Dweomer feedback) | not-area: the one caster takes force damage |
| `dungeon-combat.mjs:6455` (redirected spell) | area iff the intercepted spell is: `areaDamageOptionsFor({ item: spell })` |
| `dungeon-combat.mjs:6731` (detonated blast) | area: a blast is a burst; `areaDamageOptionsFor({ item: blast.spell, area: "burst" })` |
| `dungeon-combat.mjs:6789` (Erosion Aura) | area: an emanation aura; `area: "emanation"` |
| `dungeon-combat.mjs:9031` (`rollSharedDamageAndSaves`) | per caller of the helper function, which gains one optional `rollOptions` parameter: 8924, 9385, trick-shot.mjs:208 are text-checks (pass the ability's `item` text); 8950 not-area (one captive); 15469 Scatter Blast explosion is area (`area: "burst"`) |
| `dungeon-combat.mjs:9545` (`executePointAreaSave`) | area: `{ center, shape, feet }` is its input, `area: shape` |
| `dungeon-combat.mjs:9732` (constrict-like) | not-area: the one grabbed target |
| `dungeon-combat.mjs:10007` (last-action follow-up) | text-check with the item: Spreading Flames and Choking Pain carry no `area-damage` in the pack, so not-area unless the text says otherwise |
| `dungeon-combat.mjs:10030` (Pull Apart rider) | not-area: the one target |
| `dungeon-combat.mjs:10850, 10890, 11012, 11361, 11574, 11663` (spell casts) | spell rule: `areaDamageOptionsFor({ item: spell })` (single-target, chain and target-count spells return `[]`) |
| `dungeon-combat.mjs:13365` (event-history limb strike) | not-area: a Strike's damage |
| `dungeon-combat.mjs:13416` (nearby-creature rider) | not-area: the rider on the one creature hit, unless its item text says otherwise (text-check) |
| `dungeon-combat.mjs:16193` (aura basic damage) | area: `area: "emanation"` |

Every "text-check" row is decided in Task 2 Step 1 by reading the pack item's `@Damage` options; the PR body lists each row's result.

---

### Task 1: The helper, the scan guard, and the leaf callers

**Files:** Create `scripts/area-damage-option.mjs`, `tests/area-damage-option.test.mjs`, `tests/area-damage-guard.test.mjs`; Modify the non-`dungeon-combat.mjs` callers in the table.

**Interfaces:**
- Produces: `areaDamageOptionsFor({ item = null, text = null, area = null }): string[]`. Imports nothing from the combat core (a leaf).

- [ ] **Step 1: Write the failing tests** (`area-damage-option.test.mjs`): a live-shaped spell (`system.area` an object, `damageKinds` a Set) gives `["area-damage"]`; a compendium-shaped spell with `system.area` an object and a damage object too; a spell with `area` null gives `[]`; an NPC item whose text is `@Damage[3d6[fire]|options:area-damage]` gives the option, `options:area-damage,sinful-bite` too, and `@Damage[3d6[fire]` (Spreading Flames) gives `[]`; `{ area: "emanation" }` gives the option and `{ area: "" }` / null does not; no input gives `[]`. Guard (`area-damage-guard.test.mjs`): reads every `scripts/*.mjs`, finds each `applyBasicSaveDamage(` call (excluding the function definition and doc comments), and requires `areaDamageOptionsFor(` or `// not-area: <non-empty reason>` within the call's statement; assert the regex fails on a synthetic unmarked call and on a marker with no reason (a vacuity check, as `strike-damage-guard.test.mjs` does).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/area-damage-option.test.mjs tests/area-damage-guard.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the helper and convert the leaf callers per the table (`{ rollOptions: areaDamageOptionsFor({ ... }) }` as the options argument, or the `// not-area: <reason>` marker; Pleroma keeps `{ skipIWR: true }` plus its marker). Add a converted-caller test in the existing test file of each area caller (Mandible Frenzy: a swarm with area-damage weakness 15 takes the extra damage, a single-target caller does not).
- [ ] **Step 4: Run to verify pass:** the two new files plus `tests/mandible-frenzy*.test.mjs tests/swarming-bites*.test.mjs tests/pleroma-spheres*.test.mjs tests/diabolic-impalement*.test.mjs tests/wall-of-fire*.test.mjs tests/npc-aura-save*.test.mjs tests/blood-engorged*.test.mjs tests/conflagration-walk*.test.mjs tests/hazard-routine*.test.mjs tests/bond-lifecycle*.test.mjs`. The guard still fails on the unconverted `dungeon-combat.mjs` calls until Task 2: mark its first test `it.fails` is NOT used; instead keep the guard's scope in Task 1 to files other than `dungeon-combat.mjs` and widen it to all files in Task 2 Step 3.
- [ ] **Step 5: Commit** `git add scripts/area-damage-option.mjs tests/area-damage-option.test.mjs tests/area-damage-guard.test.mjs <converted files>` then `git commit -m "feat(#3385): the area-damage roll option rule, a scan guard, and the leaf callers"`.

### Task 2: The `dungeon-combat.mjs` callers, docs

**Files:** Modify `scripts/dungeon-combat.mjs` (call sites only), `tests/area-damage-guard.test.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

- [ ] **Step 1: Resolve the text-check rows.** For each text-check row (hazard routine, `rollSharedDamageAndSaves` callers 8924, 9385, trick-shot, last-action follow-up, nearby-creature rider) read the real pack item's `@Damage` options (`grep -o "@Damage\[[^]]*\]"` over `~/pf2e-data/packs/pf2e`, never from memory) and record `area` or `not-area` with the quoted option list in the PR body.
- [ ] **Step 2: Write the failing tests:** one per classification kind through the real function: a `applyBasicSaveDamage` spy receives `rollOptions: ["area-damage"]` from `executePointAreaSave`, from a spell cast with an area (`castAreaSpellAndApplySaves`), and none from `executeConstrictLike`, a single-target save spell and Alter Dweomer's feedback; `rollSharedDamageAndSaves` passes its new `rollOptions` parameter through.
- [ ] **Step 3: Implement** the same-size edits per the table, widen the guard to every `scripts/*.mjs` including `dungeon-combat.mjs`, and run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/area-damage-guard.test.mjs tests/dungeon-combat-cast-remaining-saves.test.mjs` plus every test that `readFileSync`s `dungeon-combat.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 4: Architecture docs** via the `update-architecture-docs` skill: a paragraph for `area-damage-option.mjs` (a leaf, imports nothing) and its importers; GROUPS entry; no Mermaid edit.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`).** A scratch swarm with area-damage weakness 15: one converted area caller deals the extra 15, Spreading Flames does not.
- [ ] **Step 6: Commit** `git commit -m "feat(#3385): every area-damage caller passes the area-damage roll option"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: one central rule and module (Task 1); callers pass the result in the existing slot, call-site edits only (Tasks 1 and 2); the scan guard with the `// not-area:` marker (Task 1, widened in Task 2); the per-caller table with one line each, including Propel Sphere `not-area` and `diabolic-impalement` `not-area`; tests as listed.
- One departure from the spec, stated: for an NPC ability the helper reads the pack text's own `options:area-damage` instead of a per-row module parse, because pf2e's data is the rule's source and exists for 201 files; a caller that knows its geometry may pass `area` instead. Text-check rows are settled against the real pack in Task 2 Step 1, not here.
- Types: `areaDamageOptionsFor` and its three inputs are defined once and used the same everywhere.

# Pyroclastic Breath Candidate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the four Magma Dragon Pyroclastic Breath texts (Young, Adult, Ancient, Archdragon) parse as breath weapons and deal their two damage types (fire and bludgeoning) as one roll with one instance per type, so the AI offers them and #1700's Volcanic Purge is offered to Magma Dragons.

**Architecture:** `parseBreathWeaponEffect` (`scripts/agent-candidates.mjs`) accepts the save in either order and returns a `damage` list of every `@Damage` term while keeping `damageFormula`/`damageType` as the first term; the breath candidate carries the list; `castBreathWeaponAndApplyDamage` builds one `DamageRoll` from the list using the comma-joined multi-instance syntax already used by `castTierScalingAreaSpellAndApplySaves`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-pyroclastic-breath-candidate-design.md`; builds on #1700 (Volcanic Purge). Tor Linnorm's smoke rider is #2418, out of scope.

## Global Constraints

- Parser: the save matches `@Check[<save>|dc:N|basic` **or** `@Check[<save>|basic|dc:N` (the pack's four Magma texts write `reflex|basic|dc:N|options:area-effect`; the existing breaths write `reflex|dc:N|basic|...`). A non-basic save still returns null. `damageFormula` and `damageType` stay the first term, so every other reader is unchanged; the new field is `damage: [{ formula, type }, ...]` (one entry for a one-type breath).
- The terms come from the first `@Damage[...]` enricher: `@Damage[10d6[fire],5d12[bludgeoning]|options:area-damage]` gives `[{ formula: "10d6", type: "fire" }, { formula: "5d12", type: "bludgeoning" }]`. A second `@Damage` enricher in the text (Tor Linnorm's smoke) is not read.
- Executor: with more than one term, one `DamageRoll` of `(F1)[t1],(F2)[t2]` (comma-joined, **not** `+`-joined, which collapses to untyped); scaled with `.alter(0.5, 0)` on a success, `.alter(2, 0)` on a critical failure, none on a critical success exactly as today. A one-type breath builds the same `(F)[t]` roll as today.
- Out of scope: Tor Linnorm's smoke rider (#2418), any breath whose save is not basic, other multi-term abilities.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2096, stays open".

## Live shape of the fields read

Checked in `~/pf2e-data` (the five distinct Pyroclastic Breath texts, printed for this plan) and `scripts/agent-candidates.mjs`; Task 2 Step 1 is the worker's read-only live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| `item.system.description.value` | the HTML string above; the Magma texts: `@Damage[10d6[fire],5d12[bludgeoning]\|options:area-damage]`, `@Template[cone\|distance:60]`, `@Check[reflex\|basic\|dc:40\|options:area-effect]`, `[[/gmr 1d4#Recharge Pyroclastic Breath]]` (note: no space before `#Recharge`) | the same string on a prepared action item (the module reads it raw, unenriched) |
| `item.system.actions.value` | `2` | `2` |
| roll instances | n/a | `new DamageRoll("(10d6)[fire],(5d12)[bludgeoning]")` evaluated has `roll.instances` an **Array** of two `DamageInstance`s with `type` `fire` and `bludgeoning`; `await roll.alter(0.5, 0)` keeps both instances (Task 2 Step 1 confirms on a live actor) |
| candidate | n/a | gains `damage: [{ formula, type }]` beside `damageFormula`/`damageType` |

Type branches: save order (`dc` first, `basic` first), one or two or three damage terms, non-basic save, no `@Template`, recharge text with and without the space before `#`. Each is in the tests.

**Recharge note (finding):** the existing pattern `/\[\[\/gmr (\d+d\d+) #Recharge/` needs a space before `#`, but the Magma texts have `[[/gmr 1d4#Recharge ...`; the parser would return `rechargeFormula: null` and the breath would never recharge. Task 1 widens it to ` ?#Recharge`.

## Review Focus

- Each of the four Magma texts parses with two damage terms, DC, distance and recharge `1d4` (Task 1).
- Every breath that parsed before parses to the same `damageFormula`, `damageType`, `save`, `dc`, `distanceFeet`, `rechargeFormula` (Task 1 audit).
- A two-type roll halves and doubles each type and is resisted per type; a one-type breath is unchanged (Task 2).
- Two terms with the same type or a third term do not break the roll (Task 2).
- A non-basic save and a missing template still return null (Task 1).

## Planner findings

- The spec says the Magma texts write the save "in either order"; the pack data confirm `reflex|basic|dc:N` for the four Magma texts and `reflex|dc:N|basic` elsewhere (so the order is the only parser blocker, not a missing `basic`).
- The recharge pattern miss above would have left the Magma breath permanently "ready" or unrechargeable; it is fixed in the same task.
- Consumers of the parse result: `isBreathWeaponInScope` (`dungeon-combat.mjs:3464`, a null check), the candidate builder site (`~16028`), and Volcanic Purge's `purgeBreathOffer` (`~26542`, reads `distanceFeet`). None read `damageType` beyond the first term, so adding `damage` is additive. `creature-events.mjs` records a breath's damaged ids from the executor's outcomes, independent of types.
- Once the Magma breaths parse, `purgeBreathOffer` returns an offer for them, which is the intended #1700 effect; Task 2 pins it.

---

### Task 1: The parser and the audit

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`parseBreathWeaponEffect`)
- Test: `tests/agent-candidates.test.mjs` (extend), `tests/breath-weapon-pack-audit.test.mjs` (new)

**Interfaces:**
- Produces: `parseBreathWeaponEffect(html) => { damageFormula, damageType, damage: [{ formula, type }], areaType, distanceFeet, save, dc, rechargeFormula } | null`; the existing `toEqual` expectations in `tests/agent-candidates.test.mjs` gain `damage: [{ formula: '13d6', type: 'poison' }]`.

- [x] **Step 1: Write the failing tests:** the four Magma description strings from the pack (Young `5d6[fire],3d12[bludgeoning]`, cone 30, DC 28; Adult `7d6`/`4d12`, 40, 33; Ancient `10d6`/`5d12`, 60, 40; Archdragon `11d6`/`6d12`, 60, 44) parse with `damage` of two entries, `save: "reflex"`, `rechargeFormula: "1d4"`; the existing Poison Breath-shaped and no-recharge cases still pass with `damage` of one entry; a three-term `@Damage[1d6[fire],1d6[cold],1d6[acid]]` gives three entries; a non-basic save and a missing `@Check` return null; the audit test (skipped without `~/pf2e-data`, as the other pack tests) walks every actor item in the 8.7.2 bestiary pack whose `system.traits.value` or description marks a breath, runs `parseBreathWeaponEffect`, and asserts against an inline expected set: the four Magma items now parse, and every item that parsed before this change (computed by the pre-change regex copied into the test as `legacyParses`) still parses to an identical first-term result.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/agent-candidates.test.mjs tests/breath-weapon-pack-audit.test.mjs` FAIL.
- [x] **Step 3: Implement** in `parseBreathWeaponEffect`: accept both check orders, collect the terms of the first `@Damage[...]` enricher (split on commas outside brackets, each `NdM[type]`), widen the recharge pattern to ` ?#Recharge`.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `fix(#2096): parse Pyroclastic Breath`.

---

### Task 2: Carry the list and roll it

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`buildBreathWeaponCandidates`), `scripts/dungeon-combat.mjs` (the `readyBreathWeapons` push at `~16034`, the `breathWeapon` call at `~31337`, `castBreathWeaponAndApplyDamage`)
- Test: `tests/agent-candidates.test.mjs`, `tests/dungeon-combat-save-cover.test.mjs` (the breath test lives here; add cases), `tests/dungeon-combat-breath-two-types.test.mjs` (new), the Volcanic Purge test file (`grep -ln purgeBreathOffer tests`)

**Interfaces:**
- Consumes: `parseBreathWeaponEffect` from Task 1.
- Produces: `buildBreathWeaponCandidates` copies `ability.damage` onto the candidate as `damage`; `castBreathWeaponAndApplyDamage(combat, combatant, targets, itemId, damageFormula, damageType, save, dc, rechargeFormula, areaCtx, damage = null)`: when `damage` has more than one entry the roll formula is `damage.map(({ formula, type }) => \`(${formula})[${type}]\`).join(",")`, else the existing `(${damageFormula})[${damageType}]`.

- [x] **Step 1 (live gate, worker, read-only):** on the live world, with an actor that can build a `DamageRoll` (any), evaluate `(10d6)[fire],(5d12)[bludgeoning]` (no chat message, nothing applied) and print `roll.instances.map(i => [i.type, i.total])`, then `(await roll.alter(0.5, 0)).instances` and the `+`-joined form for contrast; record on the ticket that two typed instances survive `alter`.
- [x] **Step 2: Write the failing tests:** the candidate carries `damage`; the executor with two terms builds one roll whose formula is the comma-joined string (fake `DamageRoll` records the formula) and applies it once per target, with `.alter(0.5, 0)` on a success, `.alter(2, 0)` on a critical failure and no roll on a critical success; a one-term call builds exactly `(4d6)[fire]` as today (the existing save-cover test unchanged); a `damage` of two entries with the same type and one of three entries do not throw; a roll fixture carries a live-shaped `instances` Array and a compendium-shaped single-instance one; `purgeBreathOffer` for a Magma-shaped item with a creature in the cone returns an offer (it returned null before).
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement** the three edits above.
- [x] **Step 5: Run to verify they pass,** plus `tests/dungeon-combat-save-cover.test.mjs`, `tests/dungeon-combat-npc-event-history-vocabulary.test.mjs` and the Volcanic Purge tests. PASS.
- [x] **Step 6: Commit** `fix(#2096): breath weapons roll every damage type`.

---

### Task 3: Version bump

**Files:**
- Modify: `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [ ] **Step 1: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/agent-candidates.test.mjs tests/breath-weapon-pack-audit.test.mjs tests/dungeon-combat-breath-two-types.test.mjs tests/dungeon-combat-save-cover.test.mjs`; PASS; one full suite on the branch before the PR.
- [ ] **Step 2: Commit** `fix(#2096): Pyroclastic Breath (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2096, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none (no file or import change); no `docs/architecture.md` task.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Magma Dragon in an encounter is offered Pyroclastic Breath, the cone damages creatures with fire and bludgeoning halved on a success, the breath recharges, and Volcanic Purge is offered to it.
- **Owner-review points:** (1) the recharge-pattern widening (a fix beyond the spec's stated cause); (2) the audit test compares against a copy of the pre-change regex, to be deleted once the change has landed.

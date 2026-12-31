# One Damage Roll per Area Cast Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every route that deals area damage from ONE cast or trigger rolls its damage once and applies that roll to each creature through its own save and IWR (owner ruling 2026-12-30), starting with Unleash Psyche and `castAreaSpellAndApplySavesMarked`.

**Architecture:** A tiny import-free leaf `scripts/area-damage-once.mjs` (`onceRoll`, a memoised async roll) is used at each changed route; each route keeps its own save, `shapeDamageRoll`, spellshape rider and `applyBasicSaveDamage` per creature and only moves the roll out of the per-target loop. The shared routes (`rollSharedDamageAndSaves`, `executePointAreaSave`, Blood Spray, the basic burst) already roll once and are not touched. The end-of-turn aura route stays per creature on purpose and is pinned.

**Tech Stack:** Foundry VTT 14, pf2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-area-damage-one-roll-design.md` (issue #4485; refs #4431, #4393, stays open as the tracker)

## Global Constraints

- The rule: ONE damage roll per cast or trigger; each creature's saving throw, halving (`.alter(0.5, 0)`), doubling (`.alter(2, 0)`) and resistances and weaknesses apply separately, through `applyBasicSaveDamage` as today. Each troop segment hit by one cast shares that cast's roll and saves separately (#4393; segments of a troop share the base actor's id, so tests use a troop).
- One chat damage message per area cast (the roll's own message, `createMessage: true` once). A cast with nobody failing still rolls once for the spells (the spell's own card, as before for the no-target case); Unleash Psyche rolls only when someone takes full damage (no roll and no error when nobody does).
- A roll that fails to evaluate or post is a hand-resolution line as the module's shared route does, never a throw that stops the other creatures; `shapeDamageRoll` (#2163) and `applyBasicSaveDamage` stay per target and must not mutate the shared roll (`alter` returns a new roll; a test pins that the shared roll's total is unchanged after every target).
- Save, DC, condition, sound, reaction-intercept and spellshape behaviour are unchanged; no change to the shared routes; `npc-aura-save.mjs` (~248) end-of-turn aura saves stay per creature (each creature's own turn end is its own occurrence), pinned by a test.
- `scripts/dungeon-combat.mjs` is not touched. Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: code module only; the release job versions it; a Foundry reload picks it up; no container or host change. Architecture impact: one new leaf and its importers (the spec said none); Task 2 refreshes `docs/architecture.md` prose and `GROUPS`.

## The sweep (spec item 3), decided under the ruling

Found by grepping every `DamageRoll`/`rollDamage(` construct in `scripts/` and keeping those inside a per-target loop of ONE cast or trigger. Task 1 verifies each row against the code and corrects this table in `docs/area-damage-one-roll-sweep.md`.

| Route (file, function) | Per-creature roll today | Decision |
|---|---|---|
| `unleash-psyche.mjs` ~122 `executeUnleashPsyche` | yes, after each save | CHANGE (named) |
| `combat-npc-abilities.mjs` ~402 `castAreaSpellAndApplySavesMarked` | `spell.rollDamage` per target | CHANGE (named); also covers the hazard Wheel of Misery (`hazard-routine-cast.mjs` calls it) |
| `combat-strike-executors.mjs` ~988 `castTierScalingAreaSpellAndApplySavesMarked` | `rollForActor(new DamageRoll)` per target (the spec says it already shares; it does not) | CHANGE |
| `combat-strike-executors.mjs` ~1055 `castAutoHitAreaSpellAndApplyDamageMarked` | per target (~1086, ~1106) | CHANGE |
| `combat-spell-executors.mjs` ~1011 `castDualAreaAndApplyMarked`, harm loop | `spell.rollDamage` per harmed target | CHANGE the harm loop; the heal loop is healing, not damage: unchanged, flagged to the specifier |
| `combat-strike-executors.mjs` ~1176 `castBreathWeaponAndApplyDamage` | roll built inside the target loop (~1184) | CHANGE |
| `npc-area-degree-execute.mjs` ~84-96 `executeAreaDegree` | roll per victim | CHANGE |
| `combat-strike-executors.mjs` ~1492 `applyDevastatingEmanation` | roll per victim (~1494) | CHANGE |
| `combat-npc-abilities.mjs` ~253 `applyNpcFoeAreaDamage` (#1591) | `rollAndApplyDamage` per foe, no save | CHANGE (roll once, every foe takes the same total through its own IWR) |
| `mandible-frenzy.mjs` ~145, `swarming-bites.mjs` ~475, `blood-engorged.mjs` ~264 (Blood Spray) | to be read in Task 1 (the roll sits outside the visible loop) | CHANGE only if the roll is per creature; Blood Spray is already shared per the spec |
| `npc-aura-save.mjs` ~248 end-of-turn aura | per creature, at that creature's own turn end | UNCHANGED, pinned |
| `combat-spell-executors.mjs` ~319-333 `applyErosionAuraTurnStart`, `combat-leaves-2.mjs` ~3439 `consumeVolcanicPurge` (persistent), `pleroma-spheres.mjs` ~505, `wall-of-fire-execute.mjs` ~210, `smoke-cone-execute.mjs` ~85 | each creature triggers its own occurrence (its own turn start, entering, or end) | UNCHANGED; Task 1 reads each and pins it |
| `castChain` (Chain Lightning's explicit "roll once", `combat-spell-executors.mjs` ~840) and `castTargetCountSpellAndApplyMarked` | per target; not an area | OUT OF SCOPE; flagged to the specifier |

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| a spell's damage roll | `spell.rollDamage({ target: { document: token }, createMessage })` returns a `DamageRoll`; it does NOT scale by save outcome (`applyBasicSaveDamage` does, `combat-spell-executors.mjs` ~801) | source; comments at ~790 and `combat-self-and-casts.mjs` ~1308 | a fake roll with `total` and `alter` |
| target (a troop segment) | a segment view shares its combatant's id and base actor id; `fanOutByTokenIds` yields one view per caught segment (#4383) | `troop-segments.mjs` | a 2-segment troop plus a lone creature |
| outcome | the strings `criticalSuccess`, `success`, `failure`, `criticalFailure` | `applyBasicSaveDamage` | each of the four |
| `DamageRoll` class | `CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll")`; `evaluate()`, `alter(mult, add)` returns a new roll, `instances` per typed part | source | the fake of the existing area tests |

## Review Focus

1. Two creatures with different save degrees from one cast get the same underlying roll (the roll count is 1) and each its own half, full or double (Tasks 2-4).
2. Two segments of ONE troop share the cast's roll and save separately (Tasks 2-4).
3. A cast where every creature critically succeeds (nobody takes damage) still makes exactly one roll for the spell routes and does not throw (Task 2).
4. A creature whose save cannot roll or whose damage throws is a hand line and the others still take the shared roll (Tasks 2-4).
5. The aura end-of-turn route still rolls once per creature, and the shared roll is never mutated by `shapeDamageRoll` or `alter` (Tasks 1-2).

---

## File Structure

- Create `scripts/area-damage-once.mjs`: `onceRoll(make): () => Promise<roll | null>`.
- Modify `scripts/unleash-psyche.mjs`, `scripts/combat-npc-abilities.mjs`, `scripts/combat-strike-executors.mjs`, `scripts/combat-spell-executors.mjs`, `scripts/npc-area-degree-execute.mjs`, and the files Task 1 confirms.
- Create `docs/area-damage-one-roll-sweep.md`: the verified sweep table.
- Modify `docs/architecture.md`.
- Tests: `tests/area-damage-once.test.mjs`, `tests/area-damage-one-roll.test.mjs` (one describe per route), `tests/area-damage-per-occurrence-pins.test.mjs`; the existing per-route tests must keep passing.

---

### Task 1: Verify the sweep and pin what stays per creature

**Files:** Create `docs/area-damage-one-roll-sweep.md`; Test `tests/area-damage-per-occurrence-pins.test.mjs`.

- [ ] **Step 1: Read** each row of the sweep table's two "to be read" lines and the UNCHANGED rows (`mandible-frenzy.mjs` ~100-160, `swarming-bites.mjs` ~440-490, `blood-engorged.mjs` ~240-280, `applyErosionAuraTurnStart`, `consumeVolcanicPurge`, `resolveEntered`, `hurt`, `blastOne`, `npc-aura-save.mjs` ~230-260). For each, decide under the ruling (one cast or trigger vs each creature's own occurrence) and write the table with file, function, line, decision and a one-line reason; correct the plan's table in the PR if a row differs. Also run `grep -n "DamageRoll\|rollDamage(" scripts/*.mjs` again and list any construct inside a loop not yet in the table.
- [ ] **Step 2: Write the pin tests** (live-shaped fakes; they pass on current code): the aura end-of-turn route, the Erosion aura, the persistent-damage consumer, the Pleroma sphere entry, Wall of Fire and the smoke blast each roll once PER CREATURE for creatures that trigger separately (a roll counter equals the creature count).
- [ ] **Step 3: Run** `npx vitest run tests/area-damage-per-occurrence-pins.test.mjs`. Expected: PASS (characterisation).
- [ ] **Step 4: Commit** `docs(#4485): area damage sweep and per-occurrence pins`.

### Task 2: The leaf and the two named routes

**Files:** Create `scripts/area-damage-once.mjs`; Modify `scripts/unleash-psyche.mjs`, `scripts/combat-npc-abilities.mjs`, `docs/architecture.md`; Test `tests/area-damage-once.test.mjs`, `tests/area-damage-one-roll.test.mjs`.

**Interfaces:**
- Produces: `onceRoll(make: () => Promise<roll | null>): () => Promise<roll | null>`: calls `make` on the first invocation only and returns the same promise afterwards (a rejection is returned once as `null` after logging nothing; the caller owns the hand line).

- [ ] **Step 1: Write the failing tests**: `onceRoll` calls `make` once for three calls, shares the result, and does not call `make` if never invoked; **Unleash Psyche** (`executeUnleashPsyche` with the deps bag): a 3-creature emanation (ally, foe, and one troop of 2 segments counted as two views) with outcomes failure, criticalFailure, success, criticalSuccess makes exactly ONE `DamageRoll`, `deps.applyFullDamage` receives that same roll object for each full-damage creature, a success or critical success gets none, no one failing makes no roll and no error, and a creature with no save result becomes a note while the rest still take damage; **`castAreaSpellAndApplySavesMarked`**: with a fake spell whose `rollDamage` counts calls, two targets with a success and a failure (and a 2-segment troop) call `rollDamage` once with `createMessage: true` and the first target as `target`, `applyBasicSaveDamage` gets the SAME roll for each, its outcome selecting half, full or double, the shared roll's `total` is unchanged afterwards, `shapeDamageRoll` and `applySpellshapeEffects` run per target, all-critical-success makes one roll and applies none, an empty `targets` makes no roll beyond the cast, and a target with no save stat is skipped as before; the hazard path (`hazard-routine-cast.mjs` through `castAreaSpellAndApplySaves`) still passes its existing tests.
- [ ] **Step 2: Run** `npx vitest run tests/area-damage-once.test.mjs tests/area-damage-one-roll.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf; in `executeUnleashPsyche` build `const roll = onceRoll(async () => { const r = new DamageRoll(...); await r.evaluate(); return r; })` before the loop and call `await roll()` for each full-damage creature (lazy, so no roll when none); in `castAreaSpellAndApplySavesMarked` roll once before the target loop with `spell.rollDamage?.({ target: { document: targets[0].token }, createMessage: true })` when `targets.length`, and use that roll for every target (a null roll is a skipped damage with the rest of the per-target work unchanged). Use the `update-architecture-docs` skill: a `#4485` paragraph in `docs/architecture.md` (the leaf imports nothing, imported by the changed routes, never `dungeon-combat.mjs`) and its place in `GROUPS`; the generated graph and clusters doc are not edited.
- [ ] **Step 4: Run** the two new tests, `tests/unleash-psyche*.test.mjs` (`ls tests | grep -i psyche`), the existing area-spell cast tests (`grep -ln "castAreaSpellAndApplySaves" tests/*.test.mjs`), `tests/area-damage-per-occurrence-pins.test.mjs`, the architecture-docs guards (`grep -ln "architecture.md" tests/*.test.mjs`) and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(#4485): one damage roll for Unleash Psyche and area spells`.

### Task 3: The sibling spell routes

**Files:** Modify `scripts/combat-strike-executors.mjs` (tier-scaling ~988, auto-hit ~1055), `scripts/combat-spell-executors.mjs` (dual-area harm loop ~1011); Test `tests/area-damage-one-roll.test.mjs`.

**Interfaces:**
- Consumes: Task 2's `onceRoll`.

- [ ] **Step 1: Write the failing tests** (same fakes): for each of `castTierScalingAreaSpellAndApplySaves`, `castAutoHitAreaSpellAndApplyDamage` and `castDualAreaAndApply` (harm targets), two targets with different outcomes and a 2-segment troop make one roll (one `DamageRoll` construct or one `rollDamage`), each target gets its own `alter` of it, a critical-success target gets no damage, the shared roll's total is unchanged afterwards, and the heal loop of the dual cast still rolls per healed target (unchanged, pinned).
- [ ] **Step 2: Run** `npx vitest run tests/area-damage-one-roll.test.mjs`. Expected: FAIL on the three new describes.
- [ ] **Step 3: Implement** each route: the tier-scaling cast builds its `rollForActor(combatant.actor, new DamageRollClass(formula))` once before the loop (#2863 dice opt-in kept); the auto-hit cast rolls once the same way it does now per target; the dual cast rolls the harm spell damage once with the first harm target as `target`.
- [ ] **Step 4: Run** the new tests and the existing tests of those routes (`grep -ln "castTierScalingAreaSpellAndApplySaves\|castAutoHitAreaSpellAndApplyDamage\|castDualAreaAndApply" tests/*.test.mjs`) plus the ~31 scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `fix(#4485): one damage roll for the tier, auto-hit and dual area casts`.

### Task 4: The ability routes

**Files:** Modify `scripts/combat-strike-executors.mjs` (breath ~1176, devastating emanation ~1492), `scripts/npc-area-degree-execute.mjs` (~84), `scripts/combat-npc-abilities.mjs` (`applyNpcFoeAreaDamage` ~253) and any file Task 1 marked CHANGE; Test `tests/area-damage-one-roll.test.mjs`.

- [ ] **Step 1: Write the failing tests** for `castBreathWeaponAndApplyDamage`, `executeAreaDegree`, `applyDevastatingEmanation`, `applyNpcFoeAreaDamage` (and each Task 1 CHANGE row): one roll for two creatures with different degrees plus a 2-segment troop, each creature's own degree, halving, doubling and IWR; for `applyNpcFoeAreaDamage` (no save) every foe takes the same total through its own resistance and a foe whose damage throws is named in the hand line while the others are damaged; the existing text of each route's result is unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/area-damage-one-roll.test.mjs`. Expected: FAIL on the new describes.
- [ ] **Step 3: Implement** with `onceRoll` (breath, degree and emanation roll before the loop; `applyNpcFoeAreaDamage` reads `rollAndApplyDamage` first and adds a sibling that applies an existing roll through the same damage seam, `by` and flavor kept, rather than changing `rollAndApplyDamage`'s other callers).
- [ ] **Step 4: Run** the new tests, the existing tests of each route (`grep -ln "castBreathWeaponAndApplyDamage\|executeAreaDegree\|applyDevastatingEmanation\|applyNpcFoeAreaDamage\|foeAreaDamage" tests/*.test.mjs`) and the ~31 scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `fix(#4485): one damage roll for breath, degree, emanation and foe-area abilities`.

## Gate

- All targeted tests and the scan guards pass; the per-occurrence pins pass unchanged; `test` is green.
- **Ops-verifier live check** (scratch scene, `noRewards`, `holdAi`; never the worker): one area spell cast and one Unleash Psyche trigger over a 2-segment troop and a lone creature: the chat shows ONE damage message per cast, each creature's damage is that roll halved, full or doubled by its own save, and the segments' amounts are consistent with one roll (the verifier's 5-and-9 case of v0.134.794 no longer occurs); the end-of-turn aura still rolls per creature.
- Deployment impact: code module only. Architecture impact: Task 2 (the new leaf).

## Self-review

- **Spec coverage:** scope 1 (Unleash Psyche) and 2 (`castAreaSpellAndApplySavesMarked`) -> Task 2; 3 (the sweep, each route decided) -> the table, Task 1 and Tasks 3-4; 4 (aura route unchanged, pinned) -> Task 1; 5 (troops share the roll, save separately) -> every route's test; tests list -> Tasks 1-4; the one-chat-message rule -> Task 2.
- **Departures and findings for the specifier:** (1) the spec says the tier-scaling area cast already uses one roll with `.alter`; it rolls per target (`combat-strike-executors.mjs` ~1030) and is changed; (2) the sweep adds the auto-hit area cast, the breath weapon, the area-degree route, the devastating emanation and `applyNpcFoeAreaDamage`; (3) the dual cast's heal loop is healing and `castChain` / `castTargetCountSpellAndApplyMarked` are not area casts, so they are left unchanged and flagged for the owner; (4) the new leaf makes the architecture impact non-zero.
- **Type consistency:** `onceRoll` is the only new name and is used the same in every task.

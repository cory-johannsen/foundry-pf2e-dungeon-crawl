# NPC Fire Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI actors can use the ravener's Manipulate Flames and the Totum Font's Brilliance of Flame (fly 30 ft, then a free Elemental Eruption in fire damage).

**Architecture:** A pure module `scripts/npc-fire-abilities.mjs` and a reviewed table `data/npc-fire-abilities.json` (pinned per item by `descriptionHash`, like #1385's carry table and #1421's swallow table). The ravener's ability is a self-ability family `foeAreaDamage` wired beside `swallowWhole` in `computeNpcSelfEntries`/`executeNpcSelfCandidate`. Brilliance of Flame is a table descriptor in the movement family (beside `carryActionDescriptor`) whose plan carries a `thenUse` step run after the Fly, through `castBreathWeaponAndApplyDamage`, the executor Elemental Eruption already parses into (it matches `parseBreathWeaponEffect`).

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-fire-abilities-design.md` (#1591)

## Global Constraints

- Rules as written: Manipulate Flames "Every foe within 60 feet taking persistent fire damage takes 5d6 fire damage", no save, 1 action. Brilliance of Flame: 2 actions, requires attunement to fire, "flies 30 feet and explodes in a fiery Elemental Eruption" (the free use costs no action).
- Damage goes through the module's damage seam (`applyDamage` with a `DamageRoll`), so resistances and immunities apply.
- The table is pinned by `descriptionHash`; a changed text disables only that entry, and a new unreviewed variant fails the audit test.
- Out of scope (ticketed): the red dragon's Manipulate Flames, Claim Wealth, the font's other attunement abilities, switching attunement.
- Foundry 14 only; no v13 fallbacks.
- Deployment impact: none. Architecture impact: new `scripts/npc-fire-abilities.mjs`, so the last task runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings (verified against the repo and the pf2e packs)

- **`foeAreaDamage` and `moveThenUse` are new names**; nothing in `scripts/` has them. The ravener's text has no `@Template`, `@Check` or damage enricher beyond `@Damage[5d6[fire]]`, so neither `parseSaveAbility` (rejects `@Damage`) nor `parseBreathWeaponEffect` (needs template and check) reads it.
- **Persistent fire is readable**: `actorHasPersistentDamage(actor, "fire")` (`npc-ability-parse.mjs:1153`, #1096) reads the `persistent-damage` condition's `system.persistent.damageType`. Reuse it.
- **Elemental Eruption is modeled, with a defect.** The item (slug `elemental-eruption`, 2 actions, `@Template[type:emanation|distance:20]`, `@Damage[9d6[bludgeoning]|options:area-damage]`, basic Reflex DC 36) matches `parseBreathWeaponEffect`, so it is already offered as a breath weapon; but the executor uses the parsed `bludgeoning` and ignores the item's four `DamageAlteration` rules (`damage-type` override by predicate `elemental-attunement:<element>`). A fire-attuned font would deal bludgeoning. Task 2 fixes this for both the standalone and the free use; this is in scope because the spec requires "fire type from the attunement".
- **Totum Font**: fly 60, so a 30-ft Fly is always inside its budget. Its Elemental Attunement item is a toggleable `RollOption` `elemental-attunement` with suboptions; `actor.getRollOptions()` carries `elemental-attunement:fire` only when the suboption is selected.
- `parseMovementAbility` rejects any item with a Requirements line, so the Brilliance entry must come from the table (as the carry table's `action` entries do through `carryActionDescriptor`, `dungeon-combat.mjs:15783`), not the parser.
- `castBreathWeaponAndApplyDamage(combat, combatant, targets, itemId, damageFormula, damageType, save, dc, rechargeFormula, areaCtx)` (`dungeon-combat.mjs:20206`) rolls the save, applies scaled damage and records recharge; its area is built with `saveAreaFor(..., "cone", areaCtx)`. For the emanation the worker checks `saveAreaFor` and passes the emanation shape if it accepts one, else keeps the cone and notes it as a known limit on the PR.

## Review Focus

- Totum Font with no attunement suboption selected (or roll options unreadable): Brilliance of Flame is not offered, nothing is spent.
- Font attuned to water/air etc.: Brilliance not offered; its standalone Elemental Eruption deals that element's type (air electricity, metal slashing, wood piercing, else bludgeoning).
- Ravener: foe with persistent fire at exactly 60 ft is hit, at 65 ft is not; foe with persistent acid only is not; an ally with persistent fire is not hit (foes only); a fire-immune foe takes 0 (applyDamage), and the ability is still spent.
- No qualifying foe: Manipulate Flames is not offered, nothing is spent.
- Fly disrupted or the font defeated mid-move: the free Eruption does not fire.
- Eruption's own frequency/recharge is not consumed by the free use (it has none; the free use must not call `setAbilityRecharge` with a stale formula).

---

### Task 1: Pure module, reviewed table, schema and audit

**Files:**
- Create: `scripts/npc-fire-abilities.mjs`, `data/npc-fire-abilities.json`, `data/schema/npc-fire-abilities.schema.json` (copy the shape of `data/schema/npc-swallow-whole.schema.json`), `tests/fixtures/npc-fire-abilities-slice.json` (the three real items: ravener Manipulate Flames, Totum Font Brilliance of Flame and Elemental Eruption, copied from `/home/cjohannsen/pf2e-data/packs/pf2e/pathfinder-monster-core-2/{ravener,totum-font}.json` item entries)
- Test: `tests/npc-fire-abilities.test.mjs`, `tests/npc-fire-abilities-audit.test.mjs` (mirror `tests/npc-swallow-audit.test.mjs`)

**Interfaces:**
- Produces:
  - `validateFireTable(raw): { entries, problems }`, `loadFireTable()`, `getFireTable()`, `setFireTable(entries)` (same shape as the swallow table loader in `npc-swallow.mjs`).
  - `fireEntryFor(item, table): entry | null`, matching `name` plus `descriptionHash(item.system.description.value)` (import from `npc-prose-table.mjs`).
  - `foesInFireRange({ foes, distanceFeetOf, rangeFeet, persistentType }): foe[]` where `foes` are objects with `actor`, `distanceFeetOf(foe)` returns feet; keeps foes with `distance <= rangeFeet` and `actorHasPersistentDamage(foe.actor, persistentType)`.
  - `attunementMet(rollOptions: string[] | null, option: string): boolean` (false for null/unreadable).
  - `damageTypeOverride(item, rollOptions: string[] | null): string | null`: the `value` of the first `DamageAlteration` rule with `property: "damage-type"`, `mode: "override"` whose whole `predicate` is in `rollOptions`; null when none or options unreadable.
- Table entries: `{ family: "foeAreaDamage", name, descriptionHash, rangeFeet, persistentType, damage, damageType }` and `{ family: "moveThenUse", name, descriptionHash, requiresRollOption, move: { mode: "fly", feet }, then: { itemSlug, cost } }`. Seed: ravener Manipulate Flames (`60`, `"fire"`, `"5d6"`, `"fire"`), Brilliance of Flame (`"elemental-attunement:fire"`, fly, `30`, `"elemental-eruption"`, `0`). Compute both hashes with `descriptionHash` from the real items (Brilliance is `1bcd4d84edc4ac` in `tests/fixtures/npc-prose-audit.json`).

- [ ] **Step 1: Write failing tests** in `tests/npc-fire-abilities.test.mjs`: `validateFireTable` accepts the shipped table and rejects an unknown family, a missing hash and a non-positive range; `fireEntryFor` matches the real item and returns null for the same name with changed text; `foesInFireRange` for 60 ft (hit), 65 ft (skip), persistent acid only (skip), no persistent (skip); `attunementMet(["elemental-attunement:fire"], "elemental-attunement:fire")` true, `[]` and `null` false; `damageTypeOverride` on the real Eruption item returns `"fire"` with the fire option, `"slashing"` with metal, `null` with none or `null` options. In the audit test: every item in the slice whose name is in the table matches exactly one entry, and the table has no entry without a slice item.
- [ ] **Step 2: Run** `npx vitest run tests/npc-fire-abilities.test.mjs tests/npc-fire-abilities-audit.test.mjs`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the module, table and schema per the Interfaces block; the validator is hand-rolled (no Ajv in the browser) and a test also runs the JSON schema over the shipped data as the swallow test does.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1591: fire ability table, matcher and damage-type override`.

### Task 2: Honor the item's damage-type override in the breath-weapon path

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the `readyBreathWeapons` loop near line 14949)
- Test: `tests/npc-fire-abilities-breath.test.mjs`

**Interfaces:**
- Consumes: `damageTypeOverride(item, rollOptions)` from Task 1.
- Produces: `breathDamageType(item, actor, parsedType): string` exported from `npc-fire-abilities.mjs`: `damageTypeOverride(item, rollOptionsOf(actor)) ?? parsedType`, where `rollOptionsOf(actor)` is `actor.getRollOptions?.() ?? null` (an array or null; never throws).

- [ ] **Step 1: Write failing tests:** with a stub actor whose `getRollOptions()` returns `["elemental-attunement:fire"]`, `breathDamageType(eruptionItem, actor, "bludgeoning")` is `"fire"`; with no options `"bludgeoning"`; an item without `DamageAlteration` rules keeps its parsed type (a dragon breath fixture).
- [ ] **Step 2: Run** the new test file. Expected: FAIL (function not defined).
- [ ] **Step 3: Implement** `breathDamageType`, and use it for `damageType` in the `readyBreathWeapons.push` call. Existing breath tests must stay green.
- [ ] **Step 4: Run** `npx vitest run tests/npc-fire-abilities-breath.test.mjs tests/agent-candidates.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1591: Elemental Eruption honors the attunement damage type`.

### Task 3: Ravener's Manipulate Flames (`foeAreaDamage`)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeNpcSelfEntries` near 8965 and `executeNpcSelfCandidate` near 22608, each beside the `swallowWhole` branch)
- Test: `tests/npc-fire-abilities-self.test.mjs`

**Interfaces:**
- Consumes: `loadFireTable`, `fireEntryFor`, `foesInFireRange` (Task 1).
- Produces: `fireAreaCandidate(combat, combatant, item): { descriptor, foes } | null` (module-private in `dungeon-combat.mjs`, like `swallowCandidate`): null unless the table has a `foeAreaDamage` entry for the item and at least one detectable opponent qualifies (`detectableOpponents`, distance via `pf2eDistanceFeet`, grid from the scene). Descriptor: `{ family: "foeAreaDamage", cost: Number(item.system.actions.value), frequency: null, requirements: [], rechargeFormula: null, crossRecharge: null, glowRider: false, corpse: null, conditions: [], params: { damage, damageType, rangeFeet } }`. The self entry has `family: "foeAreaDamage"`, `affectedIds` of the foes, `targetId: null`.

- [ ] **Step 1: Write failing tests** (follow how `tests/` exercises `swallowCandidate` through `computeNpcSelfEntries`): the entry is offered with two qualifying foes and lists both ids; not offered with none, with only an ally having persistent fire, or at 65 ft; executing it rolls one `5d6` fire `DamageRoll` per foe and calls `applyDamage` for each (stubbed `CONFIG.Dice.rolls`), posts the usage card, applies defeat via `applyDefeatIfReducedToZero`, and returns `{ performed: true }`; a changed description (hash miss) returns `{ performed: false }`; a foe losing its persistent fire between candidate and execute is skipped (re-resolved live, as swallow does).
- [ ] **Step 2: Run** `npx vitest run tests/npc-fire-abilities-self.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `fireAreaCandidate`; in `computeNpcSelfEntries` add the branch before `parseSelfAbility` (respect `actionsRemaining`, `continue` after a match); in `executeNpcSelfCandidate` re-resolve live and run the executor. Roll and apply through the existing `rollSwallowDamage` pattern: extract its body into a shared `rollAndApplyDamage(target, formula, flavor)` (rename, keep swallow's call sites working) rather than duplicating it. `DamageRoll` formula is `(5d6)[fire]`. No save, no recharge, no frequency.
- [ ] **Step 4: Run** the new test plus `npx vitest run tests/npc-swallow.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1591: ravener Manipulate Flames`.

### Task 4: Brilliance of Flame (`moveThenUse`)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new `fireMoveDescriptor` beside `carryActionDescriptor` at 15783; its two call sites at 16708 and 17078 get `?? fireMoveDescriptor(combat, combatant, item)`; the plain-move executor after the move, beside the `postMoveSave` block at 17154)
- Test: `tests/npc-fire-abilities-move.test.mjs`

**Interfaces:**
- Consumes: `fireEntryFor`, `attunementMet`, `breathDamageType` (Tasks 1, 2).
- Produces: `fireMoveDescriptor(combat, combatant, item): descriptor | null`: null unless a `moveThenUse` entry matches, `attunementMet(actor.getRollOptions?.() ?? null, entry.requiresRollOption)` holds, and the actor has a fly Speed. The descriptor has the same shape `carryActionDescriptor` returns, with `plan: { kind: "move", modes: ["fly"], fixedFeet: entry.move.feet, speedFactor: 1, repeat: 1, ..., thenUse: { itemSlug, cost } }` (every other plan field as in that function) and `cost` from the item's actions. A plain move needs no target; check what `computeNpcMoveEntries` does for a plain move and keep that path.

- [ ] **Step 1: Write failing tests:** offered for a fire-attuned font; not offered with `[]`, with water attunement, with `getRollOptions` missing; executing flies 30 ft (the existing plan machinery) then calls `castBreathWeaponAndApplyDamage` once with the Eruption item's id, damage type `"fire"`, `save: "reflex"`, `dc: 36`, `targets` = opponents within 20 ft of the final position (one at 20 ft hit, one at 25 ft not), `rechargeFormula: null`; a disrupted move or a defeated font skips the Eruption; the Eruption item missing from the actor skips it with a GM note and the move stands.
- [ ] **Step 2: Run** `npx vitest run tests/npc-fire-abilities-move.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `fireMoveDescriptor` and the post-move step: after the move, when `plan.thenUse` and not disrupted and not defeated, find the actor's action item by slug, parse it with `parseBreathWeaponEffect`, pick targets by `pf2eDistanceFeet` from the new position to each detectable opponent (`<= distanceFeet`), and call `castBreathWeaponAndApplyDamage` with `breathDamageType(...)`; append a rider line to `result.riders` naming the targets or "no creature in range". Cost 0: the turn's action spend stays the ability's own 2.
- [ ] **Step 4: Run** the new test plus `npx vitest run tests/npc-move-parse.test.mjs tests/npc-move-parse-coverage.test.mjs tests/npc-carry-swim-placement.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1591: Brilliance of Flame moves then erupts`.

### Task 5: Audit fixtures, architecture docs, version

**Files:**
- Modify: `tools/audit-prose-long-tail.mjs` (classifier: the Brilliance hash `1bcd4d84edc4ac` is served by the fire table, the dragon's Manipulate Flames hash `1ab8752a6e971f` stays `served: false` with its missing mechanic), `tests/fixtures/npc-prose-long-tail-audit.json` (regenerate with `node tools/audit-prose-long-tail.mjs`; byte-identical on a re-run), `tests/fixtures/npc-move-ability-slice.json` (the Brilliance row's `expected`, as `tests/npc-move-parse-coverage.test.mjs` defines it), `tests/audit-prose-long-tail.test.mjs`, `docs/architecture.md`, `module.json`
- Test: `tests/audit-prose-long-tail.test.mjs`, `tests/npc-prose-coverage.test.mjs`

- [ ] **Step 1: Write failing tests:** classifier returns `served: true` for the Brilliance hash and `served: false` for the dragon's; the long-tail ratchet demands a matching table entry for the served group (`tests/npc-prose-long-tail-coverage.test.mjs` pattern).
- [ ] **Step 2: Run** `npx vitest run tests/audit-prose-long-tail.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the classifier change, regenerate the fixture, adjust the move-slice `expected` row.
- [ ] **Step 4: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Run** the `update-architecture-docs` skill (new `scripts/npc-fire-abilities.mjs` imported by `dungeon-combat.mjs`; add it to the module lists and the carry/swallow-style prose in `docs/architecture.md`), fetch `origin/main`, bump `module.json` (patch), and commit `#1591: audit rows, architecture, version`.

### Gate

- `npx vitest run` green; `npm run packs:check` untouched.
- Live check by the verifier (not CI): a Totum Font attuned to fire in a combat with a foe within 20 ft after a 30-ft Fly takes fire damage from the free Eruption; a ravener with a burning foe in 60 ft damages it for 5d6 fire. Confirm in the live world that the Elemental Attunement suboption is actually set on the Totum Font actor (an unselected suboption means Brilliance is never offered; record the finding on #1591 rather than defaulting to fire).
- Merge the PR with `Refs #1591`, no closing keyword (the ticket moves to `verification` for the live playtest).

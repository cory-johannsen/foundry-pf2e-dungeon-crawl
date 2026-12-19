# Elemental Blast as an AI Action Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI-controlled kineticist with the kinetic aura up is offered Elemental Blast (1 or 2 actions) as a candidate per usable element, damage type and melee/ranged, aimed at an enemy in range; the executor drives the system's own `ElementalBlast` class and applies the damage through the module's damage seam.

**Architecture:** A new `scripts/elemental-blast.mjs` holds everything: `blastEntries(actor, opponents, turnState, gridDistanceFt)` (the vocabulary), `rankBlasts` (the preference order, pure), and `executeElementalBlast(combat, combatant, candidate, deps)`. The system class is reached through one injected factory (`deps.makeBlast(actor) -> new ElementalBlast(actor)`), so tests use a fake. The system's `ElementalBlast` is not exported by name; the live gate (Task 1 Step 1) finds the handle (`game.pf2e.ElementalBlast`, or `actor.elementalBlast`). `agent-candidates.mjs` (`buildFeatVocabulary` ~1417) gets a new `elementalBlastEntries` list with kind `elementalBlast`; `dungeon-combat.mjs` gets one `elementalBlastEntries:` line (~7358) and one dispatch line (~15307, beside `clearAsAir`); `form-state.mjs` maps the kind. Aura-down handling is unchanged: the existing Channel Elements logic (#1120, and #2915 once built) puts the aura up, and no blast is offered without it.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2 (`pf2e.mjs` `class ElementalBlast`, installed copy read; the same code as the vendored 7.12.2 source), vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-elemental-blast-design.md`. Refs #2494, #1857, #2169.

## Global Constraints

- **System contract (read from the installed 8.7.2 `pf2e.mjs`, `class ElementalBlast`, ~25100-25330):**
  - `new ElementalBlast(actor)` throws unless the actor is a character. `configs` is an Array of `{ element, label, img, damageTypes: Array<{ value, label, icon, selected }>, dieFaces (6 | 8), range: { increment | null, max, label }, maps, actionCost, ready, statistic, item }`. **`damageTypes` entries are objects, not strings** (the schema's compendium shape is strings); a not-ready disabled blast (`ready: false`, element `fire`) comes back when the actor has no `flags.pf2e.kineticist.elementalBlast`: the module skips configs with `ready !== true`.
  - `attack({ element, damageType, melee, mapIncreases, event? })` throws `No kinetic gate` without `actor.rollOptions.all["self:effect:kinetic-aura"]`; for ranged it warns and returns `null` beyond `range.max`; it reads the target from `game.user.targets.first()`; `mapIncreases` is clamped to 0..2 and becomes `attackNumber`; it returns the rolled check (or `null`) and creates the chat card.
  - `damage({ element, damageType, melee, outcome, actionCost, getFormula? })`: **`actionCost` is a parameter** (`e.actionCost ?? this.actionCost`, clamped 1..2), so the 2-action blast's Constitution bonus needs no flag write. It reads the target from `game.user.targets.first()`; it opens a `DamageModifierDialog` unless the damage context skips it (the user's `showDamageDialogs` setting off, the pattern in `dungeon-combat.mjs` ~6877 and `defensive-advance.mjs` ~201). `outcome` is `"success"` or `"criticalSuccess"` (the formula doubles on the latter); it returns the rolled damage and creates the damage card.
  - `get actionCost` reads `item.flags.pf2e.rulesSelections.actionCost` (1 or 2; the action's own choice) and uses it only for the attack's roll options (`action:cost:N`, `self:action:cost:N`) and the card glyph. **Deviation from the spec (needs the owner's eyes, Task 1 Step 1 decides):** the spec writes the flag before the roll; the plan passes `actionCost` to `damage()` instead and writes the flag only if Step 1 finds an attack-roll modifier predicated on `action:cost:2`. Fewer writes, same result.
- **Spec rules:** one candidate per element x damage type x melee/ranged at the action cost; absent without the aura, out of range, or for a non-character; the 1-action blast always, the 2-action blast only when `actionsRemaining >= 2`; the blast is an attack against AC: critical success double damage, success full damage, miss or critical failure none; the user's target is set to the chosen enemy and **restored afterwards**; the module's current multiple attack penalty goes in as `mapIncreases`; the card text is the system's own, plus the module's action line. Left out: infusions (#2169), junction effects, player-controlled kineticists.
- **Range (module side, so a candidate is never offered out of range):** ranged: `target.distanceFeet <= config.range.max`; melee: within the actor's reach (adjacent, 5 ft; `target.distanceSquares` <= 1 on the module's opponent entries) and not the same as ranged for a target the blast cannot see (`hasLineOfSight !== false`).
- **Preference (planner's order from the spec, owner-review):** (1) a damage type the target is weak to, then (2) one it neither resists nor is immune to, then (3) the larger die, then (4) ranged over melee unless the target is adjacent, then (5) the 2-action blast first only when exactly 2 actions remain (it then uses them all); with 3 remaining the 1-action blast ranks first, since the rest of the vocabulary is not known when the entries are built. The ranking sets the entry order and a `preferred` flag on the first; the model/agent still chooses among the offered candidates. Vocabulary cap: `ELEMENTAL_BLAST_VOCABULARY_CAP = 8` entries (best first) so a four-element kineticist does not flood the prompt.
- **Weakness/resistance read (Task 2):** `target.actor.attributes.weaknesses`, `.resistances`, `.immunities` are Arrays of objects `{ type, value? }` on a live actor (a Set on `immunities` in older shapes: the helper accepts both). Task 2 Step 1 prints the live shapes. Match by `type === damageType.value`.
- **Damage seam:** apply through `applyDamageWithProtection`/`applyTrackedDamage` the way the Strike path does (`dungeon-combat.mjs` ~6955), passed in as `deps.applyDamage` so `elemental-blast.mjs` imports neither. Resistances, weaknesses and the rest follow the system through `actor.applyDamage`. Attack-triggered AC reactions and riders the Strike path runs (`applyTargetedByAttackReactions` etc.) are **not** run in this ticket (listed under Owner-review points).
- **MAP:** `mapIncrement` from `getAgentTurnState(combat, combatant.id).mapIncrement`; the executor returns `attacks: 1` so the turn state counts the attack.
- New code goes outside `scripts/dungeon-combat.mjs` (#2388): that file gets the two one-line call-throughs only. Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2494, stays open; after the last task merges the ticket goes to `verification` (a live check). #2169 builds on this.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| `ElementalBlast.configs[].damageTypes` | schema: Array of strings (the flag) | Array of `{ value, label, icon, selected }` (read from the installed `#prepareBlastConfigs`; Step 1 prints one from a live kineticist) |
| `configs[].range` | schema: integer | object `{ increment, max, label }` (`max` is the feet to compare) |
| `configs[].ready`, `.element`, `.dieFaces` | n/a | boolean, element string, 6 or 8; `ready: false` blasts skipped |
| `actor.flags.pf2e.kineticist.elementalBlast` | rule-element data | object keyed per element; absent gives the disabled blast |
| item `flags.pf2e.rulesSelections.actionCost` | n/a | 1 or 2, read at construction time only |
| `actor.rollOptions.all["self:effect:kinetic-aura"]` | n/a | `true` while the aura effect stands (the system's own test); the module reads `kineticState(actor).auraActive` |
| `game.user.targets` | n/a | a `UserTargets` Set of Token objects (`.first()`); restored by re-targeting with `token.setTarget(true, { user, releaseOthers: false, groupSelection: true })` |
| target `attributes.weaknesses` / `resistances` / `immunities` | n/a | Array of `{ type, value }` / `{ type, value }` / Array or Set of `{ type }`; Task 2 Step 1 prints them |
| attack result | n/a | the rolled check: `degreeOfSuccess` (0..3) and the chat message's `flags.pf2e.context.outcome` (`criticalFailure`..`criticalSuccess`); Task 3 Step 1 confirms which the module reads (it reads the message outcome, as the Strike path does at ~6919) |

Type branches: melee versus ranged; 1-action versus 2-action; weak, resisted, immune and neutral targets; die faces 6 versus 8; the four outcomes; aura up versus down; character versus NPC.

## Review Focus

- A non-kineticist, an NPC, or a character with the aura down gets no candidate (Task 2).
- An enemy beyond the blast's range, or a melee candidate against a non-adjacent enemy, is not offered; a 2-action candidate is not offered with one action left (Task 2).
- The user's own target set is restored after the blast, including when the attack throws or returns `null` (Task 3).
- A miss and a critical failure deal no damage; a critical success applies the system's doubled roll and nothing is doubled twice (Task 3).
- An immune or resisting target is not the preferred damage type when another is on offer; a weak one is (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test builds a live-shaped kineticist and a fake `ElementalBlast` factory, calls `buildFeatVocabulary` with the real `blastEntries` output, then runs the real candidate dispatch seam; it must **fail** while the vocabulary branch, the `form-state.mjs` kind or the dispatch line is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** dropping the `ready` filter (Task 2); not restoring the target (Task 3); applying damage on a miss (Task 3); ranking an immune type first (Task 2); ignoring `actionsRemaining` for the 2-action blast (Task 2); passing `outcome: "success"` on a critical (Task 3).

---

### Task 1: Live gate and the pure ranking

**Files:**
- Create: `scripts/elemental-blast.mjs` (this task adds `damageTypeStanding`, `rankBlasts`, `ELEMENTAL_BLAST_VOCABULARY_CAP`)
- Test: `tests/elemental-blast-rank.test.mjs`

**Interfaces:**
- Produces: `damageTypeStanding(targetActor, damageType) -> "weak" | "neutral" | "resisted" | "immune"`; `rankBlasts(blasts, { adjacent, actionsRemaining }) -> blasts` where each blast is `{ element, damageType, dieFaces, melee, cost, rangeFeet, standing }`, sorted by the preference order above (stable; ties keep input order).

- [x] **Step 1 (live gate, worker, read-only; PARTIAL: see ticket, no ready blast config live):** on a live level-5+ kineticist print: how to reach the class (`game.pf2e.ElementalBlast`, `actor.elementalBlast`, or none: note it on the ticket and stop for the dispatcher if there is no handle), one `configs` entry in full (the shape above), and an enemy's `attributes.weaknesses`/`resistances`/`immunities`. Print `actor.itemTypes.action` for the Elemental Blast item's `flags.pf2e.rulesSelections.actionCost` and whether any attack-roll modifier on the actor's synthetics is predicated on `action:cost:2` (`actor.synthetics.modifiers["elemental-blast-attack-roll"]`/`["attack-roll"]`); if one is, Task 3 writes and restores the flag around the attack. Paste the findings on #2494.
- [x] **Step 2: Write the failing tests** (compendium and live shapes of the target's weaknesses/resistances/immunities, Array and Set): `damageTypeStanding` returns each of the four values; `rankBlasts` puts a weak type first, a neutral before a resisted, a resisted before an immune, a d8 before a d6 at equal standing, ranged before melee when not `adjacent` and melee first when `adjacent`, a 2-action blast first only when `actionsRemaining === 2`, and keeps input order on a tie. `npx vitest run tests/elemental-blast-rank.test.mjs`: FAIL.
- [x] **Step 3: Implement** both pure functions (no Foundry globals).
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** (`#2494: blast ranking`).

### Task 2: The vocabulary entries

**Files:**
- Modify: `scripts/elemental-blast.mjs` (add `blastEntries`), `scripts/agent-candidates.mjs` (`buildFeatVocabulary` ~1417: a new `elementalBlastEntries = []` parameter and a loop after the `clearAsAir` one, kind `elementalBlast`, carrying `{ element, damageType, melee, cost, rangeFeet, preferred }`), `scripts/form-state.mjs` (~292: `elementalBlast: "other"`)
- Test: `tests/elemental-blast-entries.test.mjs`, `tests/agent-candidates-blast.test.mjs`

**Interfaces:**
- Consumes: Task 1; `kineticState(actor).auraActive`; `deps.makeBlast`.
- Produces: `blastEntries(actor, opponents, turnState, gridDistanceFt, { makeBlast }) -> Array<{ itemId, slug: "elemental-blast", name, cost, targetId, traits, element, damageType, melee, rangeFeet, preferred, effectSummary }>` (never throws: any failure returns `[]` with a warning); vocabulary `{ type: "feat", kind: "elementalBlast", ... }`.

- [x] **Step 1: Write the failing tests** with a fake `makeBlast` returning configs of the live shape (`damageTypes` as objects) and one compendium-shaped config: one entry per element x damage type x melee/ranged x affordable cost per enemy in range; none with `auraActive` false, for an NPC, for `ready: false`, when `actionsRemaining` is 0; no 2-action entry with 1 action left; a ranged entry beyond `range.max` absent while a melee entry for an adjacent enemy is present; an enemy without line of sight gets none; the result is capped at `ELEMENTAL_BLAST_VOCABULARY_CAP` best-first with `preferred` on the first; a throwing factory returns `[]`. In `agent-candidates-blast.test.mjs`: `buildFeatVocabulary({ elementalBlastEntries })` yields kind `elementalBlast` with the fields above, and a `blocked(entry.traits)` entry is dropped. FAIL.
- [x] **Step 2: Implement** `blastEntries` and the vocabulary loop; `traits` from the Elemental Blast item via `featGatingTraits`.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/elemental-blast-entries.test.mjs tests/agent-candidates-blast.test.mjs tests/elemental-blast-rank.test.mjs` and the neighbour `tests/agent-candidates.test.mjs` unchanged (`ls tests | grep -i agent-candidates`). PASS.
- [x] **Step 4: Commit** (`#2494: blast vocabulary`).

### Task 3: The executor

**Files:**
- Modify: `scripts/elemental-blast.mjs` (add `executeElementalBlast`)
- Test: `tests/elemental-blast-execute.test.mjs`

**Interfaces:**
- Consumes: Task 1 and 2; `deps = { makeBlast, mapIncrement, setUserTarget(token) -> restore(), suppressDialogs(run), outcomeOf(rolled) -> "criticalSuccess" | "success" | "failure" | "criticalFailure", applyDamage(target, roll, outcome), notify(text) }`.
- Produces: `executeElementalBlast(combat, combatant, candidate, deps) -> { performed, attacks: 1, text, tone }`.

- [x] **Step 1: Write the failing tests:** (a) the order: the user's target is set to the candidate's enemy, `attack` is called with `{ element, damageType, melee, mapIncreases }` where `mapIncreases` is the turn's `mapIncrement` clamped to 2, then `damage` with `{ element, damageType, melee, outcome, actionCost: candidate.cost }`, then the target is restored; (b) a success applies the damage with `outcome: "success"`, a critical success with `"criticalSuccess"` (the roll is applied as returned, not doubled again), a failure and a critical failure call `damage` zero times and apply nothing; (c) the target is restored when `attack` throws, when it returns `null` (out of range), and when `damage` throws (`performed` false only if the attack never rolled); (d) dialogs are suppressed around both calls and restored; (e) a candidate whose config has vanished or whose aura is down at execution time returns `{ performed: false }` without rolling (everything re-derived from the live actor); (f) `attacks: 1` on any rolled attack, 0 when nothing rolled. FAIL.
- [x] **Step 2: Implement** `executeElementalBlast` with `try/finally` around the target set. If Task 1 Step 1 found an `action:cost:2` attack predicate, also write and restore `flags.pf2e.rulesSelections.actionCost` on the item around the attack (a test asserts restore in `finally`).
- [x] **Step 3: Run to verify they pass.** PASS.
- [x] **Step 4: Commit** (`#2494: blast executor`).

### Task 4: Wiring, architecture and live check

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (**call-through lines only**, #2388: `elementalBlastEntries: blastEntries(combatant.actor, featTargetOpponents, turnState, gridDistanceFt, BLAST_DEPS),` beside `clearAsAirEntries` ~7358; `if (candidate.kind === "elementalBlast") return executeElementalBlast(combat, combatant, candidate, blastDepsFor(combat, combatant)); // #2494` beside ~15307; the import), `docs/architecture.md` (via the `update-architecture-docs` skill)
- Test: `tests/elemental-blast-wiring.test.mjs`

- [x] **Step 1: Write the failing wiring test** (see the Wiring-red section): the real `blastEntries` into `buildFeatVocabulary`, then the real dispatch seam with the fake factory; expect one attack call and one damage call on a hit. FAIL while any wiring line is absent.
- [x] **Step 2: Add the wiring.** `blastDepsFor` builds `deps` from existing helpers: `getAgentTurnState(...).mapIncrement`, the `showCheckDialogs`/`showDamageDialogs` toggle (extracted into a small helper in `elemental-blast.mjs` from the pattern at ~6877, not edited in place), the message outcome read as at ~6919, and `applyDamageWithProtection` through `applyTrackedDamage` as at ~6955. Keep these in `elemental-blast.mjs` where possible; `dungeon-combat.mjs` passes the collaborators.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/elemental-blast-wiring.test.mjs tests/elemental-blast-execute.test.mjs tests/elemental-blast-entries.test.mjs tests/elemental-blast-rank.test.mjs tests/agent-candidates-blast.test.mjs`. PASS.
- [x] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [x] **Step 5: Architecture refresh:** `update-architecture-docs` (a new `scripts/` file and imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** an AI kineticist with the aura up in a fight: a blast is offered, a 1-action and a 2-action blast roll the system's cards, the 2-action damage includes the Constitution bonus, a critical doubles, and the user's target set is the same afterwards. Note results on the ticket.
- [x] **Step 7: Commit** (`#2494: wire Elemental Blast`).

---

## Gate

- **Architecture impact:** one new `scripts/` file (`elemental-blast.mjs`) and edges from `dungeon-combat.mjs`/`agent-candidates.mjs`; Task 4 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Owner-review points:** (1) driving the system's `ElementalBlast` through the user-target seam (the spec's call); (2) the damage-type preference order and the cap of 8 candidates (planner's reading); (3) **deviation from the spec:** `actionCost` is passed to `damage()` instead of writing the item's flag first, because the installed `damage()` takes it as a parameter; the flag is written only if the live gate finds an attack-roll predicate on it; (4) attack-triggered AC reactions and Strike riders are not run for the blast in this ticket (a follow-up if the dispatcher wants parity with the Strike path). No table rows, so no row approval.
- **Ordering:** Tasks 1 to 3 touch only the new file and tests and can run any time; Task 4 edits the `dungeon-combat.mjs` and `agent-candidates.mjs` seams, which overlap other open plans: run one at a time. #2169 (Two-Element Infusion) waits for this ticket to merge. #2915 (Channel Elements after overflow) is independent.

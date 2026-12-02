# NPC Movement Rider Variants Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make six more NPC movement abilities executable (Unicorn and Sabosan Powerful Charge, Skeletal Hulk Massive Rush, Daeodon Charge, Rhinoceros Charge, Woolly Rhinoceros Charge) and make the post-move save hit allies.

**Architecture:** Widen two existing parser grammars (`charge-extra-damage`, `MOVE_SENTENCE`), add one new rider (`post-hit-save`) and two plan fields (`strikeDamageBonus`, `postHitSave`), then execute them in `executeNpcMoveStrike` through the existing `applyChargeExtraDamage`, `rollNpcAbilitySave`, `applyNpcAbilityDegree` and `pushTokenAway`. The pure decision logic goes in `scripts/npc-move-trailing.mjs` so it is testable without a world.

**Tech Stack:** Foundry VTT v13 ES modules, Vitest (node env, hand-rolled stubs, no jsdom).

**Spec:** `docs/superpowers/specs/2026-12-02-npc-movement-rider-variants-design.md`

## Global Constraints

- An unrecognized trailing sentence still makes the whole ability not offered (the #972 rule).
- Existing charge, push-on-hit, Pounce and grab-on-hit behavior does not change; the #972 and #1038 tests stay green.
- Only the post-move save's target selection changes (allies included, mover excluded, defeated excluded); no other save path changes.
- A rider that throws never breaks the move: log, push `"trailing effect failed"`.
- Every merge bumps `module.json` `version` (patch). Run `update-architecture-docs` only if a new `scripts/` module or import rewiring is added (none planned).

## Review Focus

- Post-hit save on a miss or critical miss: no save, no shove, no Prone.
- Target above the size cap (Large or bigger): no save, note says "too large".
- Target already Prone or with no token: shove skipped or Prone no-op, nothing throws.
- Critical hit with a damage bonus: the +4 is doubled (circumstance bonus to damage doubles on a crit).
- Post-move save: the mover never saves against itself; a defeated adjacent ally is skipped.
- Charge not met (moved under 20 ft): "on a hit" extra damage is not applied, post-hit save still is (Daeodon/Rhinoceros gate only the attack bonus / damage, not the save).

---

### Task 1: Parser — "on a hit" extra damage, damage bonus, post-hit save

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (`MOVE_SENTENCE` ~L67, `parseMoveSentence` return ~L410, `RIDER_TABLE` ~L110, `STRIKE_RIDERS` ~L217, plan literal ~L505, `describeNpcMove` ~L620)
- Test: `tests/npc-move-parse.test.mjs`

**Interfaces:**
- Produces: `plan.charge.extraDamage = { formula, type }` also from "an additional XdY [type] damage on a hit"; `plan.strikeDamageBonus: { amount: number, type: "circumstance"|"status" } | null`; `plan.postHitSave: { save: "reflex"|"fortitude"|"will", dc: number, maxSize: "tiny"|"sm"|"med"|"lg"|"huge"|"grg", shoveFeet: number|null, conditions: ["prone"] } | null`. Both new fields default to `null` in the `kind: "move"` literal. `post-hit-save` is added to `STRIKE_RIDERS`.

- [x] **Step 1: Write failing tests** in `tests/npc-move-parse.test.mjs`, one `it` each, using the real item text from the fixture (build the item the way the file's other tests do):
  - `parses "on a hit" extra damage (Unicorn)`: `plan.charge` equals `{ minFeet: 20, measure: "pathLength", attackBonus: null, damageOverride: null, extraDamage: { formula: "2d6", type: null } }`.
  - `parses "on a hit" extra damage with a type (Sabosan)`: `extraDamage` is `{ formula: "1d6", type: "slashing" }`, and `plan.modes` contains `"fly"`.
  - `parses a Strike damage bonus (Massive Rush)`: `plan.strikeDamageBonus` equals `{ amount: 4, type: "circumstance" }`, `plan.pushOnHit` equals `{ feet: 10, automatic: true }`.
  - `parses a post-hit save with shove (Rhinoceros)`: `plan.postHitSave` equals `{ save: "reflex", dc: 21, maxSize: "med", shoveFeet: 5, conditions: ["prone"] }` and `plan.charge.damageOverride` is `{ formula: "3d8+6", type: "piercing" }`.
  - `parses a post-hit save without shove (Daeodon)`: `shoveFeet` is `null`, `dc` 19, `charge.attackBonus` 2.
  - `rejects a post-hit save with no Strike`: a plain "Strides twice." ability followed by the Daeodon save sentence returns `null`.
  - `still rejects an unrecognized trailing sentence`: Rhinoceros text plus "It also sings." returns `null`.
  - `describeNpcMove mentions the new riders`: output contains `+4 damage` for Massive Rush and `Reflex DC 21` plus `Prone` for Rhinoceros.

- [x] **Step 2: Run** `npx vitest run tests/npc-move-parse.test.mjs` — Expected: the new tests FAIL.

- [x] **Step 3: Widen `charge-extra-damage`'s regex** so "an extra" becomes `an? (?:extra|additional)` and the ending becomes `damage on (?:this|the) Strike|damage on a hit`. Everything else (distance gate, `apply` shape) is unchanged. Confirm the existing narwhal test still passes.

- [x] **Step 4: Add the damage bonus to `MOVE_SENTENCE`.** After the `Strike` / `timing` group, accept `(?:\s+with a \+(?<strikeBonus>\d+) (?<strikeBonusType>circumstance|status) bonus to damage)?` (inside the optional Strike group). `parseMoveSentence` returns `strikeDamageBonus: { amount, type }` or `null`; add `strikeDamageBonus: null, postHitSave: null` to the `kind: "move"` plan literal (the spread already carries the value).

- [x] **Step 5: Add the `post-hit-save` rider** to `RIDER_TABLE` and `"post-hit-save"` to `STRIKE_RIDERS`. Regex over the flattened sentence (`plainText` leaves `@Check[...]` intact and reduces `@UUID[...]{Shoved}` to `Shoved`, `@UUID[...Prone]` to `Prone`):
  `^An? (Tiny|Small|Medium|Large|Huge|Gargantuan) or smaller creature struck by this attack must succeed at an? @Check\[(reflex|fortitude|will)\|dc:(\d+)[^\]]*\] save or be (?:automatically Shoved back (\d+) feet and )?knocked Prone(?: by the force of the blow)?\.?$` (case-insensitive on the size). `apply` sets `plan.postHitSave`, mapping the size word through the `SIZE_WORDS` table in `scripts/npc-trample.mjs` (export it if it is not already, rather than duplicating).

- [x] **Step 6: Extend `describeNpcMove`**: `+<amount> damage` for `strikeDamageBonus`; `<Save> DC <dc> save on a hit or Prone` (add `, shoved <n> ft` when set) for `postHitSave`.

- [x] **Step 7: Run** `npx vitest run tests/npc-move-parse.test.mjs tests/npc-move-trailing.test.mjs` — Expected: PASS.

- [x] **Step 8: Commit** (`git add scripts/npc-move-parse.mjs scripts/npc-trample.mjs tests/npc-move-parse.test.mjs`, message `#1345: parse on-hit extra damage, Strike damage bonus, post-hit save`, with the `Co-Authored-By` trailer).

### Task 2: Audit fixture — six abilities become offered

**Files:**
- Modify: `tests/fixtures/npc-move-ability-slice.json`, `tests/npc-move-parse-coverage.test.mjs:24-26`

**Interfaces:**
- Consumes: Task 1 parser.

- [x] **Step 1: Run** `npx vitest run tests/npc-move-parse-coverage.test.mjs` — Expected: the snapshot test FAILS listing exactly six mismatches (`Daeodon: Daeodon Charge`, `Rhinoceros: Rhinoceros Charge`, `Woolly Rhinoceros: Rhinoceros Charge`, `Unicorn: Powerful Charge`, `Sabosan: Powerful Charge`, `Skeletal Hulk: Massive Rush`), each `null -> move`. If the list differs, stop and investigate before editing the fixture (the grammar is accepting or rejecting something the spec did not intend).
- [x] **Step 2:** In the fixture, set `"expected": "move"` on those six entries only (edit by script keyed on actor and name, not by hand, so no other row moves).
- [x] **Step 3:** Update the count test to `{ move: 71, teleport: 8, none: 266 }` and its title to `71 move / 8 teleport / 266 not offered`.
- [x] **Step 4: Run** `npx vitest run tests/npc-move-parse-coverage.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `#1345: audit fixture — six more movement abilities offered`.

### Task 3: Post-hit save and damage bonus logic (pure, in trailing module)

**Files:**
- Modify: `scripts/npc-move-trailing.mjs`
- Test: `tests/npc-move-trailing.test.mjs`

**Interfaces:**
- Consumes: `plan.postHitSave`, `plan.strikeDamageBonus` (Task 1); `sizeAtMost` from `scripts/npc-trample.mjs`.
- Produces: `export async function applyPostHitSave(combat, combatant, target, outcome, plan, gridDistanceFt, deps)` returning `{ note: string|null }`. `deps` (all injectable): `rollSave(descriptor) -> degree string|null`, `shove(squares) -> Promise`, `applyProne() -> Promise<string>`, `targetSize(target) -> string`. And `export async function applyStrikeDamageBonus(target, bonus, outcome, fallbackType, deps)` returning the note or `null`, reusing `applyChargeExtraDamage` with `{ formula: String(amount), type: null }`.

- [x] **Step 1: Write failing tests**, with all deps stubbed:
  - `post-hit save is skipped on a miss and a critical miss` (rollSave never called, `note` is `null`).
  - `post-hit save is skipped above the size cap` (target size `lg`, cap `med`): rollSave not called, note contains `too large`.
  - `post-hit save failure shoves then applies Prone`: record call order `["shove", "prone"]`, shove called with `shoveFeet / gridDistanceFt` squares (5 ft on a 5 ft grid is 1).
  - `critical failure has the same effect as failure`.
  - `success and critical success apply nothing`.
  - `no shoveFeet means no shove` (Daeodon).
  - `a thrown shove still applies Prone`: shove rejects, prone still called, note mentions the shove failed.
  - `damage bonus applies on a hit and doubles on a crit`: stub `DamageRoll` through `deps.DamageRoll`; formula `4`; crit calls `alter(2, 0)`; miss returns `null` and never rolls.
- [x] **Step 2: Run** `npx vitest run tests/npc-move-trailing.test.mjs` — Expected: FAIL (functions not exported).
- [x] **Step 3: Implement** both functions. Hit means `success` or `criticalSuccess` (the module's existing `HIT` set). A cap check uses `sizeAtMost(deps.targetSize(target), plan.postHitSave.maxSize)`. Effect order: shove, then Prone, per the ability text. The note is one line, e.g. `Reflex DC 21: failed — shoved 5 ft and knocked Prone`.
- [x] **Step 4: Run** the same file — Expected: PASS.
- [x] **Step 5: Commit** `#1345: post-hit save and Strike damage bonus helpers`.

### Task 4: Wire into `executeNpcMoveStrike`

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcMoveStrike` ~L10657; imports)
- Test: `tests/dungeon-combat-npc-move-riders.test.mjs`

**Interfaces:**
- Consumes: `applyPostHitSave`, `applyStrikeDamageBonus` (Task 3), `rollNpcAbilitySave`, `applyNpcAbilityDegree`, `pushTokenAway`.

- [x] **Step 1: Write failing tests** in the riders test file, following its existing harness for `executeNpcMoveStrike`:
  - `Massive Rush adds the damage bonus with no distance gate`: plan with `strikeDamageBonus`, no `charge`; a hit adds the bonus note to `result.riders`.
  - `a post-hit save rider note lands in result.riders on a hit` and is absent on a miss.
  - `a throwing post-hit save becomes "trailing effect failed" and the move still completes`.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-move-riders.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement.** In the existing try/catch after the Strike (the `#1038` block), after `applyGrabOnHit`, call `applyStrikeDamageBonus` (strike's damage type via the same `strikeDamageType(strikeObj)` lookup the extra-damage branch uses) and then `applyPostHitSave`. Build the save descriptor as `{ save, dc, traits: [], rollOptions: [] }` and call `rollNpcAbilitySave(combatant, target, candidate.item, descriptor)` (confirm against the function's parameter use at ~L15213 that nothing else is required); Prone goes through `applyNpcAbilityDegree(combat, combatant, candidate.item, target, { conditions: [{ slug: "prone" }] })`; shove goes through `pushTokenAway(combat, combatant, target, squares)`. `targetSize` reads `target.actor.system.traits.size.value`. Push the returned notes into `riders`. Order after the Strike: charge extra damage, grab, damage bonus, post-hit save, then the existing push-on-hit (so Massive Rush damages before it pushes).
- [x] **Step 4: Run** the riders test file plus `tests/dungeon-combat-npc-move-execution.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `#1345: execute post-hit save and Strike damage bonus`.

### Task 5: Post-move save hits allies

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executePostMoveSave` ~L10406; its doc comment)
- Test: `tests/dungeon-combat-npc-move-riders.test.mjs` (existing post-move-save tests live here or beside it; extend them)

- [x] **Step 1: Write failing tests** (stubbed combat, like the existing `executePostMoveSave` tests):
  - `includes an adjacent ally`: an ally combatant within reach is in `results`.
  - `excludes the mover`.
  - `excludes a defeated creature`.
  - `still honors immunity` (an adjacent ally inside its immunity window gets `"immune"`).
  - `still skips combatants without a token`.
- [x] **Step 2: Run** — Expected: the ally test FAILS.
- [x] **Step 3: Implement.** Replace `detectableOpponents(combat, combatant)` in `executePostMoveSave` with `[...combat.combatants].filter((c) => c.id !== combatant.id)`, keeping the existing `!t.isDefeated && t.token && chebyshevSquares(...) <= MELEE_REACH_SQUARES + REACH_EPSILON` filter. Update the doc comment ("Opponents only") to say every adjacent creature. Do not touch `rollNpcAbilitySave` or any other save path.
- [x] **Step 4: Run** the riders tests — Expected: PASS.
- [x] **Step 5: Commit** `#1345: post-move save affects adjacent allies`.

### Task 6: Ship

**Files:**
- Modify: `module.json`

- [x] **Step 1: Run** `npx vitest run` — Expected: whole suite PASS.
- [ ] **Step 2:** Bump `module.json` `version` by one patch from the current `origin/main` value (re-read it right before; never reuse a number). Open the PR with an explicit `--subject/--body` squash merge and no closing keyword (the issue stays open for the live check: Rhinoceros charge on a Medium PC then a Large target, Massive Rush damage and push, Unicorn charge 2d6 only when it moved 20+ ft, Intimidating Display hitting an adjacent ally). Apply `verification` per CLAUDE.md after merge.
- [x] **Step 3:** (a new import edge npc-move-trailing -> npc-trample was added, so the diagram was regenerated) `update-architecture-docs` unless a new `scripts/` module or import rewiring was added.

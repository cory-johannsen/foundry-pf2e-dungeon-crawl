# Two-Element Infusion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI kineticist with Two-Element Infusion can use it as a free action and make its next Elemental Blast a combined two-element blast with the damage split into two typed parts.

**Architecture:** A new module `scripts/two-element-infusion.mjs` holds the pinned feat text, the pure combine/split rules, the vocabulary entries (infusion and pair blasts) and the executor. A `pendingInfusion` record on the agent turn state works like `pendingSpellshape`: set by the infusion, cleared by the next action. The combined blast drives the system's own `ElementalBlast` (as #2494 does) for the attack and for one base damage roll, then splits that total into two typed instances through a multi-instance `DamageRoll`. Only one-line call sites change in `scripts/dungeon-combat.mjs`.

**Tech Stack:** Vitest, pf2e 8.7.2 `game.pf2e.ElementalBlast` and `DamageRoll`.

**Spec:** `docs/superpowers/specs/2026-12-13-two-element-infusion-design.md` (#2169; depends on #2494, merged and awaiting live verification)

## Global Constraints

- Pinned feat: slug `two-element-infusion`, description hash `1c408053e12f17` (`descriptionHash` from `scripts/npc-prose-table.mjs`, computed from the audit fixture text); a changed text disables the entry and the audit row falls back to `impulse-state`.
- Rules (pf2e 8.7.2): "choose two of your kinetic elements"; traits of both; "the highest range and damage die among the two elements"; half the damage each element's type; "If the total damage is an odd number, you choose which element deals the higher damage"; amounts fixed "before altering the amount due to halving, doubling, resistances, weaknesses"; an element with several damage types: the blast's user picks.
- Only actors of type `character` with the kinetic aura up, at least two kinetic elements and a ready config for each (the same gate as `blastEntries`).
- Nothing new in `scripts/dungeon-combat.mjs` beyond one-line call sites and dispatch lines; nothing in `module.json` version fields.
- AI tuning, not rules text, labelled as such in code comments: `TWO_ELEMENT_BLAST_CAP = 8`, and the per-pair ordering (target standing, then larger die, then ranged before melee unless adjacent).

## Live data shape (per field)

| Field | Live shape | Compendium/on-disk shape | How checked |
|---|---|---|---|
| `new game.pf2e.ElementalBlast(actor).configs[]` | Array of `{ element, ready, dieFaces, range, damageTypes }`; `range` a number or `{max}`; `damageTypes` strings or `{value}` | n/a | #2494 `scripts/elemental-blast.mjs` (`readyConfigs`, `rangeMax`, `dtValue`), `tests/helpers/elemental-blast-fixture.mjs` |
| `blast.damage({...outcome})` result | an evaluated roll with numeric `total`; a critical success returns the doubled roll (read live, #2494) | n/a | #2494 executor comment. Task 5 therefore asks for the damage with outcome `success` always, and doubles each part itself |
| multi-instance damage | `DamageRoll` formula `"(N)[type1],(M)[type2]"` is one roll with two instances; the damage seam applies resistances per instance | n/a | spec (confirmed live, as `castTierScalingAreaSpellAndApplySaves`); `scripts/breath-multi-damage.mjs`; `CONFIG.Dice.rolls` find by name as `scripts/bond-lifecycle.mjs:464` |
| target IWR | `attributes.weaknesses/resistances/immunities` Arrays of class instances with `type` | `system.attributes` | `damageTypeStanding` in #2494 |
| kinetic elements | `kineticState(actor).elements` (Array of element strings) | `flags.pf2e.kineticist.elements` | `scripts/kinetic-state.mjs` |
| `turnState.pendingInfusion` | module data, `{ slug, setAtAction }` or null, persisted in the `agentTurnState` combat flag | same | new, Task 3 |

Fixtures in Tasks 4 and 5 use the live config shape (`range: { max }`, `damageTypes: [{ value }]`) alongside the plain one.

## Review Focus

- Total 1 (a one-point blast): parts are 1 and 0; the zero part is dropped, one instance, no crash. Task 5.
- Critical hit: each part is doubled after the split; an odd base total still gives the chosen element the higher part. Task 5.
- Pending infusion and the next action is not a blast (a Stride, a spell): the record is dropped and nothing is gained. Task 3.
- Pending infusion but the blast cannot start (no ready config, throws): the free action must not be wasted silently; the record is kept for this turn only if nothing rolled. Task 5.
- Two elements that share a damage type (e.g. two energy elements both offering fire): offered as a pair, parts typed the same; allowed. Task 4.

---

### Task 1: Pinned text and the pure rules

**Files:**
- Create: `scripts/two-element-infusion.mjs`
- Modify: `scripts/elemental-blast.mjs` (export `readyConfigs`, `rangeMax`, `dtValue`, `defaultMakeBlast`; no behaviour change)
- Test: `tests/two-element-infusion-rules.test.mjs` (create)

**Interfaces:**
- Produces: `TWO_ELEMENT_INFUSION_SLUG = "two-element-infusion"`, `TWO_ELEMENT_INFUSION_HASH = "1c408053e12f17"`, `isReviewedTwoElementInfusion(description: string): boolean`.
- Produces: `combineConfigs(a, b): { elements: [string, string], dieFaces: number, rangeMax: number | null, attackConfig: Config, damageConfig: Config }` where `dieFaces` is the larger die, `rangeMax` the larger range (null when either is unreadable), and both configs are the one with the larger die (first on a tie).
- Produces: `splitTotal(total: number, higherIndex: 0 | 1): [number, number]` (parts sum to `total`; an even total splits equally; an odd total gives `ceil(total/2)` to `higherIndex`).
- Produces: `splitFormula(parts: [number, number], types: [string, string]): string`, `"(a)[t1],(b)[t2]"`, a part of 0 omitted (a single instance `"(a)[t1]"`).

- [x] **Step 1: Write the failing tests:** `isReviewedTwoElementInfusion` true for the audit fixture's description, false for an edited one and for non-strings; `splitTotal(10,0)` is `[5,5]`; `splitTotal(9,0)` is `[5,4]`, `splitTotal(9,1)` is `[4,5]`; `splitTotal(1,0)` is `[1,0]`; `splitFormula([5,4],["fire","cold"])` is `"(5)[fire],(4)[cold]"`; `splitFormula([1,0],["fire","cold"])` is `"(1)[fire]"`; `combineConfigs` with d6 range 60 and d8 range 30 gives die 8, range 60, damageConfig the d8 one; null range when one is missing; equal dice pick the first.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/two-element-infusion-rules.test.mjs`, expect FAIL (module missing).
- [x] **Step 3: Implement** the four functions and constants in `scripts/two-element-infusion.mjs` (pure, no Foundry globals; import `descriptionHash` from `./npc-prose-table.mjs`); add the `export` keywords in `scripts/elemental-blast.mjs`.
- [x] **Step 4: Run** the new file and `npx vitest run tests/elemental-blast-entries.test.mjs`, expect PASS.
- [x] **Step 5: Commit** `feat(#2169): Two-Element Infusion rules`.

### Task 2: Audit row and fixture

**Files:**
- Modify: `scripts/kinetic-state.mjs` (`classifyImpulseState`, `IMPULSE_STATE_REASONS`)
- Modify: `tests/fixtures/kineticist-feat-audit.json` (the `two-element-infusion` entry and `counts`)
- Test: `tests/audit-kinetic-spellshape.test.mjs`

**Interfaces:**
- Consumes: `TWO_ELEMENT_INFUSION_SLUG`, `isReviewedTwoElementInfusion`.
- Produces: the audit row `{ outcome: "parses-with-state", shape: "infusion", requires: [{ type: "auraActive" }] }`.

- [x] **Step 1: Update the tests first** (red): the audited-slug list adds `"two-element-infusion"` to the modelled slugs (still 12 keys in the reasons table); the remaining `impulse-state` rows number 7 and `ticket` loses `two-element-infusion`; a new test `#2169: Two-Element Infusion moved out: parses-with-state, infusion, aura up`; the counts become `"impulse-state": 7, "parses-with-state": 5`; a drifted description falls back to `impulse-state` with the drift reason containing `#2169`.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/audit-kinetic-spellshape.test.mjs`.
- [x] **Step 3: Implement** a branch in `classifyImpulseState` after the Clear as Air one, same pattern; change the reason to `"its text no longer matches the reviewed pf2e 8.7.2 wording, so the modelled entry is disabled (#2169)"`; update the fixture entry and counts the way the Clear as Air entry shows (find the generator with `grep -rn kineticist-feat-audit tools tests`; regenerate with it if there is one, else edit by hand to the same fields).
- [x] **Step 4: Run** the audit test and every other test that reads the fixture (`grep -rln kineticist-feat-audit tests`), expect PASS.
- [x] **Step 5: Commit** `feat(#2169): audit Two-Element Infusion as modelled`.

### Task 3: The pending-infusion turn state

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`initAgentTurnState`, `applyCandidateToTurnState`, the `endTurn` branch)
- Modify: `scripts/combat-leaves-2.mjs` (the read at `getAgentTurnState` and the write at `setAgentTurnState`)
- Test: `tests/two-element-infusion-turnstate.test.mjs` (create)

**Interfaces:**
- Produces: `turnState.pendingInfusion: { slug: string, setAtAction: number } | null`, default null, stored state without the field reads null.

- [x] **Step 1: Write failing tests:** `initAgentTurnState()` has `pendingInfusion: null`; applying a candidate `{ type: "feat", kind: "twoElementInfusion", cost: 0, slug }` sets the record and leaves `actionsRemaining` unchanged (free action) and MAP unchanged; applying any other candidate (a Stride, a Strike, a spell cast, `endTurn`) clears it; applying a `twoElementBlast` candidate clears it; `pendingSpellshape` behaviour is unchanged; get/set round-trips the field through a stubbed combat flag, and a stored state lacking the field reads `null`.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/two-element-infusion-turnstate.test.mjs`.
- [x] **Step 3: Implement** beside the `pendingSpellshape` lines (same comment style, `#2169`): the record comes from a small `pendingInfusionRecord(candidate, turnState)` in `scripts/two-element-infusion.mjs`. Check that a cost-0 candidate is accepted wherever candidates are validated against `actionsRemaining`; add a test for any guard that rejects it.
- [x] **Step 4: Run** the new file plus `tests/agent-candidates-blast.test.mjs tests/agent-candidates-kinetic-coexist.test.mjs`, and the spellshape turn-state tests (`grep -rln pendingSpellshape tests`), expect PASS.
- [x] **Step 5: Commit** `feat(#2169): pending infusion on the agent turn state`.

### Task 4: Vocabulary entries

**Files:**
- Modify: `scripts/two-element-infusion.mjs`
- Test: `tests/two-element-infusion-entries.test.mjs` (create); reuse `tests/helpers/elemental-blast-fixture.mjs`

**Interfaces:**
- Consumes: `blastEntries`, `readyConfigs`, `damageTypeStanding`, `rankBlasts`, `defaultMakeBlast` from `scripts/elemental-blast.mjs`; `combineConfigs`.
- Produces: `computeInfusionEntries(actor, opponents, turnState, gridDistanceFt, deps = {}): Entry[]` (0 or 1: `{ itemId, slug, name, cost: 0, traits, effectSummary }`), offered only when the reviewed feat is on the actor, no `pendingInfusion` is set, the actor has an aura and at least one pair blast entry exists.
- Produces: `pairBlastEntries(actor, opponents, turnState, gridDistanceFt, deps = {}): Entry[]`, entries `{ itemId, slug, baseSlug: "two-element-blast", name, cost, targetId, traits, elements: [a, b], damageTypes: [ta, tb], oddHigher: 0 | 1, melee, rangeFeet, dieFaces, preferred, effectSummary }`, one per enemy, element pair, damage type of each element, melee or ranged, affordable cost (1, and 2 with two actions left) and `oddHigher`; range from `combineConfigs`; ranked and capped at `TWO_ELEMENT_BLAST_CAP`; `oddHigher` ranks first for the element whose type the target is weaker to (then neutral, resisted, immune), else 0.
- Produces: `blastVocabulary(actor, opponents, turnState, gridDistanceFt, deps = {}): { elementalBlastEntries, twoElementBlastEntries, twoElementInfusionEntries }`: with `turnState.pendingInfusion` the single-element list is empty and the pair list is filled; otherwise the pair list is empty and the infusion entry appears when offered. Never throws; fail-closed to empty lists.

- [x] **Step 1: Write failing tests:** no infusion entry without the feat, with one element, aura down, a changed text (hash mismatch), an already pending record, or no enemy in range; with two elements and an enemy the entry exists with `cost: 0`; with a pending record only pair entries come back and `elementalBlastEntries` is empty; pair entries carry both elements, the larger die and larger range, and the cap; a target weak to one element's type orders that type's higher part first; both live-shaped (`range: { max }`, `damageTypes: [{ value }]`) and plain config fixtures; a throwing `makeBlast` gives empty lists.
- [x] **Step 2: Run to verify failure.**
- [x] **Step 3: Implement** the three functions. Reuse `blastEntries`' gating and range logic by factoring nothing new into `elemental-blast.mjs` beyond Task 1's exports.
- [x] **Step 4: Run** the new file and `tests/elemental-blast-entries.test.mjs tests/elemental-blast-rank.test.mjs`, expect PASS.
- [x] **Step 5: Commit** `feat(#2169): Two-Element Infusion and pair-blast vocabulary entries`.

### Task 5: Executors

**Files:**
- Modify: `scripts/two-element-infusion.mjs`
- Test: `tests/two-element-infusion-execute.test.mjs` (create); reuse the `tests/elemental-blast-execute.test.mjs` fakes

**Interfaces:**
- Produces: `executeTwoElementInfusion(combat, combatant, candidate, deps = {}): Promise<{ performed: boolean, attacks: 0, text?: string }>` (the pending record itself is set by Task 3's transition; this posts the module's usual action line and verifies the feat is still the reviewed one and the actor still has two elements, else `performed: false`).
- Produces: `executeTwoElementBlast(combat, combatant, candidate, deps = {}): Promise<{ performed, attacks, text, tone }>` with the same `deps` as `executeElementalBlast` plus `makeRoll(formula) -> evaluated roll` (default: the `DamageRoll` class found by name in `CONFIG.Dice.rolls`). Steps: re-derive both configs from the live blast, check range with `combineConfigs`; `attack` with the damage config's element and the first damage type; on a hit call `damage` with outcome `success` (the base amount); `splitTotal(total, candidate.oddHigher)`; on a critical success double each part; build `splitFormula` with the two chosen types in element order; apply through the same `applyDamage` seam; the action line names both elements, both types and both parts. Everything fails closed (`performed: false`, nothing thrown); a miss deals nothing but still spends the action (it rolled).

- [x] **Step 1: Write failing tests:** hit with total 10 gives formula `(5)[fire],(5)[cold]`; total 9 with `oddHigher: 1` gives `(4)[fire],(5)[cold]`; critical success with total 9, `oddHigher: 0` gives `(10)[fire],(8)[cold]`; total 1 gives one instance; the `damage` call receives outcome `success` even on a critical hit; the attack uses the damage config's element; range uses the larger range; a miss applies nothing and returns `performed: true`; a config no longer ready, a missing target or a throwing `attack` gives `performed: false`; the user's target is restored; resistance per instance is exercised through the real `applyDamage` fake that receives the two-instance roll. `executeTwoElementInfusion` returns `performed: false` when the text hash changed.
- [x] **Step 2: Run to verify failure.**
- [x] **Step 3: Implement** both, modelled on `executeElementalBlast` (same `withModuleRoll`, target restore, dialog suppression, `TAG` `#2169`).
- [x] **Step 4: Run** the new file and `tests/elemental-blast-execute.test.mjs tests/strike-damage-guard.test.mjs`, expect PASS.
- [x] **Step 5: Commit** `feat(#2169): execute the Two-Element Infusion and the pair blast`.

### Task 6: Wire into the candidate pipeline

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`buildFeatVocabulary` params and loops, the candidate id rule beside the `elementalBlast` line, candidate fields)
- Modify: `scripts/dungeon-combat.mjs` (replace the `elementalBlastEntries` line near `7391` by a spread of `blastVocabulary(...)`; two dispatch lines in `executeFeatCandidate`)
- Modify: `scripts/form-state.mjs` (kind map: `twoElementInfusion: "other"`, `twoElementBlast: "other"`)
- Test: `tests/two-element-infusion-wiring.test.mjs` (create)

**Interfaces:**
- Consumes: `blastVocabulary`, `executeTwoElementInfusion`, `executeTwoElementBlast`.
- Produces: candidates `kind: "twoElementInfusion"` (cost 0) and `kind: "twoElementBlast"` carrying `elements`, `damageTypes`, `oddHigher`, `melee`, `rangeFeet`, `preferred`, one id per pair-blast variant.

- [ ] **Step 1: Write failing tests:** `buildFeatVocabulary` with the new entry lists yields the two kinds with their fields; `buildFeatCandidates` gives distinct ids per variant and none without a matching opponent; a source-scan test that `dungeon-combat.mjs` calls `blastVocabulary` and dispatches both kinds (the wiring tests in `tests/elemental-blast-wiring.test.mjs` show the pattern); the form-state map has both kinds.
- [ ] **Step 2: Run to verify failure.**
- [ ] **Step 3: Implement** the wiring, one line per call site, delegating to the new module.
- [ ] **Step 4: Run** the new file, `tests/elemental-blast-wiring.test.mjs`, `tests/agent-candidates-blast.test.mjs` and the `dungeon-combat` export-pin and cycle guards named in `.claude/skills/extract-combat-cluster`, expect PASS.
- [ ] **Step 5: Commit** `feat(#2169): offer and run Two-Element Infusion`.

### Task 7: Live-shape test, docs and PR

**Files:**
- Test: `tests/two-element-infusion-live-shape.test.mjs` (create)
- Modify: `docs/architecture.md` (via the `update-architecture-docs` skill: a new module and its imports)

- [ ] **Step 1:** End-to-end test from vocabulary to damage with live-shaped fixtures (the `Weakness`/`Resistance` class-instance Arrays, `range: { max }`, `damageTypes: [{ value }]`): a kineticist with fire and water, a target resistant to fire only, the free action then the pair blast, two instances applied, the fire part reduced by the resistance and the water-element part (typed per the chosen type) not.
- [ ] **Step 2:** Run `update-architecture-docs`; commit the refreshed `docs/architecture.md` in the same PR.
- [ ] **Step 3:** Run the targeted files from Tasks 1 to 7 plus `tests/elemental-blast-*.test.mjs tests/audit-kinetic-spellshape.test.mjs`, the whole-`scripts/` scan guards and the module manifest test through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`, expect all green.
- [ ] **Step 4:** Open the PR, `Refs #2169, stays open` (no closing keyword), automerge with explicit `--subject/--body`, ticket to `in review` then `verification`. Deployment impact: `scripts/` change, a world reload; the ops-verifier runs the live check under the zz scratch scope: a two-element kineticist runs the free action and the pair blast once, confirming two typed instances on the chat card. The first live run also confirms the multi-instance `DamageRoll` accepts numeric parts.

## Self-review

Spec design 1 (who/when) is Tasks 1 and 4; 2 (pending state) Task 3; 3 (pair choice) Task 4; 4 (combined blast, split, odd choice, types, effects) Tasks 1 and 5; 5 (audit) Task 2; 6 is out of scope. Added effects of both elements: the base blast adds none today (#2494 left junction effects out), so nothing extra is applied; if #2919 adds some later, the pair executor must apply both elements' effects, and that ticket's plan must extend `executeTwoElementBlast`.

## Review notes

- While the infusion is pending, single-element blasts are not offered (the infusion applies to the next Elemental Blast, so a plain blast after it would not be legal). Owner may prefer to allow the plain blast and lose the infusion; the plan follows the rules text.
- The odd-total choice is made when the candidate is picked (`oddHigher`), before the total is known, since the model picks the action up front.

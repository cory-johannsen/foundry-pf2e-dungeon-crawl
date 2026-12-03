# Override Entries for High-Value Archetype Feats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make #947's empty `FEAT_ACTION_OVERRIDES` table useful: add a **`sequence` shape** (an ordered list of steps from a closed set of existing executors -- stride, skill check, strike, save, apply effect) with DC resolution, last-action requirements and mythic spend, then author the owner-approved, audit-ranked override entries (first candidates: *Scout's Charge*, *Imprison Foe*).

**Architecture:** A new `scripts/feat-action-sequences.mjs` (step schema validation, `resolveFeatDC`, requirement predicates, `runSequence` with abort/refund rules, deterministic summaries); `explainTargetedFeat`/`parseTargetedFeat` already prefer overrides (`feat-action-shapes.mjs` ~line 241) so a `sequence` descriptor flows through; the vocabulary builder (`computeTargetedActionVocabularyEntries`, `dungeon-combat.mjs` ~line 6755) and `executeTargetedActionFeat` (~line 16645) gain the `sequence` case, which calls the existing executors in order; entries live in `scripts/feat-action-overrides.mjs` with fixture pins.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-archetype-feat-overrides-design.md`

## Global Constraints

- **Existing facts (verified):** `FEAT_ACTION_OVERRIDES = new Map()` (empty) and `findFeatActionOverride(item)` (by `item.slug`) in `scripts/feat-action-overrides.mjs`; `explainTargetedFeat(item)` returns `{ descriptor: { ...override, cost, traits, source: "override" }, reason: null }` when an override exists, **after** the allowlist/class gate, the `spendsMythicPoints` gate, selfEffect/composite/exclusion checks (so an override for a mythic-point feat requires #1117's relaxed gate, and an override slug must also be allowlisted -- spec: "an override is itself approval": add the slug to `ARCHETYPE_MYTHIC_ALLOWLIST` in the same change); `parseTargetedFeat(item)` and `summarizeTargetedFeat(descriptor, targetName)` are in `feat-action-shapes.mjs` (summaries branch on `descriptor.shape`); the vocabulary entries come from `computeTargetedActionVocabularyEntries(actor, opponents, turnState, gridDistanceFt)` and execution from `executeTargetedActionFeat(combat, combatant, candidate)` (dispatch on `descriptor.shape`: `strikePlus`, `targetEffect`); the last-action record is read via `lastActionSatisfies(lastAction, predicates, { isLiving })` and `turnState.lastAction` (`npc-strike-shapes.mjs` ~line 216 / `dungeon-combat.mjs` ~line 6902; **extend** its predicate switch with `lastActionDealtDamage` rather than re-reading the record); executors available: movement (#932 `stepToward`/stride, teleport-aware), skill-check actions (#909 Feint/Demoralize, `skillCheckVsDc`), strike-plus (#933, `executeTargetedStrikeFeat`), save-and-condition helpers (#915 `rollNpcAbilitySave`, #935 `applyTimedCondition`), `spendMythic`/`gainMythic`/`canSpendMythic` (#1117, `scripts/mythic-points.mjs`); **if #1117 has not merged, the `spend.mythic` step support is implemented behind an injected `deps.spendMythic` and tested with stubs, and Imprison Foe's entry lands only once #1117's module exists** (state this in the PR).
- **`sequence` descriptor (spec):** `{ shape: "sequence", params: { steps: Step[], requires?: Predicate[], spend?: { mythic?: n }, dc?: "class" | "spell" | "higherOfClassSpell" | number } }`; `Step` is a closed discriminated union: `stride { toward: "target", maxFeet?, endAdjacent? }`, `skillCheck { skill, alternateSkill?, against: "perceptionDC" | "dc", onSuccess: ConditionBlock[] }`, `strike { weaponRequirement?, mapIncrement?, extraDice?, onHit: ConditionBlock[] }`, `save { save, dc, degrees: { criticalSuccess?, success?, failure?, criticalFailure? } (each a ConditionBlock + optional approximate), immuneSeconds? }`, `applyEffect { conditions[], durationSeconds }`. **Discover** the exact `ConditionBlock`/`extraDice` shapes the executors take (`executeTargetedStrikeFeat` descriptors in `feat-action-shapes.mjs` `recognizeStrikePlus`; #935 degree blocks `{ none, conditions, penalties, immuneSeconds }`) and **reuse those shapes verbatim**. Unknown step kinds or malformed params fail validation **at load**: the entry is rejected with its slug in the message and never offered.
- **Requirements:** `requires` extends the closed predicate set with `lastActionDealtDamage` (`{ type: "lastActionDealtDamage", target?: "same" }` -- true when the previous action damaged a creature, and for `"same"` that creature is the chosen target), `lastActionWasStrike`, and the existing weapon requirement; unknown requirement text keeps the feat **not offered**; prerequisite feats are the sheet's job (#998).
- **`resolveFeatDC(actor, dcSpec) -> number | null`:** `class` -> the actor's class DC (**discover**: `actor.classDC?.dc?.value` / `actor.system.attributes.classDC.value`); `spell` -> the highest spell DC across spellcasting entries (`actor.spellcasting` entries' `statistic.dc.value`); `higherOfClassSpell` -> the higher of the two, falling back to whichever exists; a number -> itself; none available -> `null` and the feat is **not offered**. The resolved DC is named in the summary ("Will DC 41").
- **`runSequence` rules (spec):** the `spend.mythic` cost is spent before the first step (`canSpendMythic` at vocabulary time drops an unaffordable feat); a step that fails to start (no legal target, a requirement failing mid-sequence) **aborts**: later steps are skipped, `spend` is refunded **if nothing resolved**, the action is **not spent when no step ran**, and steps already resolved keep their effects (e.g. the Stride before a failed Feint); a sequence never spends points a second time; every step's result goes into the #925 descriptor; the runner never throws into the combat turn.
- **Approximate results (per-entry opt-in):** a `save`/`applyEffect` degree may carry `approximate: { kind: "removeFromPlay", durationSeconds } | { kind: "gmNote", text }`. `removeFromPlay` hides the target token (`token.update({ hidden: true })`), applies a timed marker effect for the duration (agent-tagged, `flags...removedFromPlay = { restoreHidden: <previous> }`) and restores the token when it expires/is removed/combat ends -- **discover** the combat-end/expiry cleanup seam used by #983's summon cleanup or `agentSelfEffect` removal and hook the restore there; a removed creature is also skipped by the turn order (mark it `skip` via the existing defeated-like exclusion if one exists -- if not, a GM note says so); `gmNote` whispers the text. The vocabulary summary marks approximated entries ("approximate: removed from play 1 min"). An entry without `approximate` follows the all-or-nothing rule.
- **Vocabulary and execution:** one candidate per legal target (the **first step's** target rules: `stride` -> any visible enemy; `strike` first -> within reach/range; `save` first -> within range from the descriptor), with a deterministic generated summary ("Scout's Charge: Stride, Feint `<name>`, Strike `<name>`"); `executeTargetedActionFeat` dispatches `sequence` to `runSequence`, passing the target and shared state (the Feint's Off-Guard flows to the Strike through the normal condition, no bespoke wiring); `FEAT_ACTION_OVERRIDES` entries are `{ shape: "sequence", params }` with a `reviewer` comment and are pinned by a fixture test to the item's compendium text (**text drift disables the entry** with a debug warning, mirroring the #935 rule; implement as a `verifiedText` array like `npc-ability-overrides.mjs`, checked in `findFeatActionOverride(item)`).
- **Initial entries (planner proposal; owner approves before authoring):** the audit fixture `tests/fixtures/archetype-mythic-feat-audit.json` has the candidate pool (`partial`/`unsupported` rows). Proposed from the real texts: **Scout's Charge** (2 actions, flourish, level 4; row at `slug: "scouts-charge"`, reason "no plain 'Make a Strike.' sentence"): steps `stride { toward: "target", endAdjacent: false }`, `skillCheck { skill: "deception", alternateSkill: "stealth", against: "perceptionDC", onSuccess: [off-guard until the start of your next turn... read the real Feint outcome via #909] }`, `strike { mapIncrement: 0 }` (the Strike is a normal first Strike -- a Flourish with Feint's off-guard applying); **Imprison Foe** (1 action; requires `lastActionDealtDamage { target: "same" }`; `spend: { mythic: 1 }`; `dc: "higherOfClassSpell"`; one `save { save: "will", ... }`: critical success unaffected, success Stunned 2, failure `approximate { removeFromPlay, 60 s }` + `gmNote` "Target transported to a cell in the actor's extradimensional dungeon for 1 minute.", critical failure as failure plus Stunned for the first round (approximated in the note), `immuneSeconds: 86400` regardless of the result); **Fated Duel is proposed for EXCLUSION**: it has a once-per-week frequency, an accept/refuse challenge and a duel-bond state (cannot move >30 ft from each other, harmed only by each other, Doomed over time) that no listed step models -- record it as "needs a step kind not in this spec" in the audit reasons. Beyond these, the worker runs the audit, ranks remaining `partial`/`unsupported` rows by (actions cost, range, likely AI value), and **posts the ranked proposal on #1118 for the owner to approve before authoring more** (Task 5 checkpoint).
- **Audit/ratchet:** a golden fixture `tests/fixtures/feat-action-override-audit.json` lists override entries (slug, steps, spend, approximate flags, reviewer) with a monotonic count (`MIN_OVERRIDE_ENTRIES`) so changes show in PR diffs; every override slug must classify as offered through `explainTargetedFeat` with `source: "override"` in the test.
- **Never throw into combat; every failure path reports through the descriptor.**
- **Out of scope:** publishing the audit report as docs (#1229), spellshape/kinetic state (#1120), mythic tracking itself (#1117), feats needing a step kind not listed (they stay out).
- **Architecture impact:** new `scripts/feat-action-sequences.mjs`, imported by `feat-action-shapes.mjs`/`dungeon-combat.mjs`; run the `update-architecture-docs` skill in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.33 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A sequence whose first step cannot start (no legal target) spends no action and refunds the mythic point; one that aborts after the Stride keeps the Stride and does not refund (Task 3 tests).
- `lastActionDealtDamage` is false with no last-action record, after a miss, or against a different creature when `target: "same"` (Task 2 test).
- A feat with a missing DC source (no class DC and no spellcasting) is not offered instead of rolling against `NaN` (Task 2 test).
- A drifted compendium text disables its override and the feat falls back to the parser result (Task 5 test); an unknown step kind rejects the entry at load, naming the slug (Task 1 test).
- A creature removed from play returns (token visible again, effect gone) on expiry, combat end, and manual removal of the marker (Task 4 test).

---

### Task 1: Sequence schema and validation

**Files:**
- Create: `scripts/feat-action-sequences.mjs`
- Test: `tests/feat-action-sequences.test.mjs` (new)

**Interfaces:**
- `STEP_KINDS` (frozen), `validateSequence(params, { slug }) -> { ok: true } | { ok: false, error }`, `summarizeSequence(params, targetName) -> string` (deterministic).

- [x] **Step 1: Write failing tests**: each step kind accepted with its required params; unknown kind, missing required param, bad `dc`, `approximate` on a disallowed position, `spend.mythic` non-positive, `requires` unknown predicate all rejected with the slug in the message; the Scout's Charge and Imprison Foe example params validate; `summarizeSequence` output for both (including "approximate: removed from play 1 min" and the DC).
- [x] **Step 2: Run** `npx vitest run tests/feat-action-sequences.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (reuse the existing `ConditionBlock`/degree-block validators from the executors where they exist).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/feat-action-sequences.mjs tests/feat-action-sequences.test.mjs
git commit -m "#1118: sequence shape schema with load-time validation"
```

---

### Task 2: DC resolver and requirement predicates

**Files:**
- Modify: `scripts/feat-action-sequences.mjs` (`resolveFeatDC`, `sequenceRequirementsHold`), `scripts/npc-strike-shapes.mjs` (`lastActionSatisfies`: `lastActionDealtDamage`, `lastActionWasStrike`)
- Test: `tests/feat-action-sequences-dc.test.mjs` (new), `tests/npc-strike-shapes*.test.mjs` (extend)

**Interfaces:**
- `resolveFeatDC(actor, dcSpec) -> number | null`, `sequenceRequirementsHold({ requires, lastAction, target, actor }) -> boolean`.

- [x] **Step 1: Write failing tests**: `class`, `spell` (highest of several entries), `higherOfClassSpell` (both, only one, neither -> null), fixed number; `lastActionDealtDamage` true after a damaging Strike, false with no record, after a miss, after a non-damaging action, and (`target: "same"`) against a different creature; `lastActionWasStrike`; unknown requirement text keeps the feat not offered; **regression**: existing `lastActionSatisfies` predicates unchanged.
- [x] **Step 2: Run** `npx vitest run tests/feat-action-sequences-dc.test.mjs tests/npc-strike-shapes*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1118: higher-of-class-or-spell DC resolver and last-action requirements"
```

---

### Task 3: The sequence runner, vocabulary and execution

**Files:**
- Modify: `scripts/feat-action-sequences.mjs` (`runSequence`), `scripts/feat-action-shapes.mjs` (`summarizeTargetedFeat` sequence case), `scripts/dungeon-combat.mjs` (`computeTargetedActionVocabularyEntries` and `executeTargetedActionFeat` sequence cases; step adapters over `stepToward`, the #909 skill-check action, `executeTargetedStrikeFeat`, `rollNpcAbilitySave`, `applyTimedCondition`)
- Test: `tests/feat-action-sequence-run.test.mjs` (new), `tests/dungeon-combat-targeted-feats*.test.mjs` (extend; `ls tests | grep targeted`)

**Interfaces:**
- `runSequence({ descriptor, combat, combatant, target, deps }) -> Promise<{ performed: boolean, steps: StepResult[], refunded: boolean }>`; `deps` = `{ stride, skillCheck, strike, save, applyEffect, spendMythic, gainMythic, canSpendMythic, resolveDC }` (adapters in `dungeon-combat.mjs` bind the real executors).

- [x] **Step 1: Write failing tests (mocked executors)**: the Scout's Charge sequence runs Stride -> Feint -> Strike in order and lists each step; an early abort (no legal Feint target) skips later steps, refunds `spend` when nothing resolved and leaves the action unspent; partial resolution keeps resolved effects and still reports; mythic spend before step one, unaffordable drops the feat from the vocabulary, refund on early failure, never spent twice; vocabulary: one entry per legal target with the generated summary, none when `requires` fails or the DC is unresolved; execution through `applyAgentDecision` with literal-membership validation; a thrown step is caught, reported, and aborts per the rules.
- [x] **Step 2: Run** `npx vitest run tests/feat-action-sequence-run.test.mjs tests/dungeon-combat-targeted-feats*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/feat-action*.test.mjs tests/dungeon-combat*.test.mjs tests/mythic*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1118: run sequence feats through the existing executors with abort and refund rules"
```

---

### Task 4: Approximate results (`removeFromPlay`, `gmNote`)

**Files:**
- Modify: `scripts/feat-action-sequences.mjs` (`applyApproximate`, `restoreFromPlay`), `scripts/dungeon-combat.mjs` (the cleanup seam found by discovery)
- Test: `tests/feat-action-sequence-approximate.test.mjs` (new)

**Interfaces:**
- `applyApproximate({ approximate, target, source, deps }) -> Promise<{ applied, note }>`, `restoreFromPlay(tokenOrActor, deps) -> Promise<boolean>` (idempotent).

- [x] **Step 1: Write failing tests**: `removeFromPlay` hides the token and applies the timed marker; expiry, combat end and manual marker removal each restore it (and a token that was already hidden before stays hidden); the GM note whispers the exact text; the summary marks approximated entries; an entry without `approximate` is all-or-nothing (a degree with an unmodelable effect rejects at load); hook failures are logged and never block the turn.
- [x] **Step 2: Run** `npx vitest run tests/feat-action-sequence-approximate.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (run the cleanup-seam discovery from Global Constraints).
- [x] **Step 4: Run** `npx vitest run tests/feat-action*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1118: approximate results with removeFromPlay and GM notes"
```

---

### Task 5: Override entries, fixture pins, ratchet (owner checkpoint)

> **Execution note (owner checkpoint):** the shipped `FEAT_ACTION_OVERRIDES` table stays EMPTY and no real feat is added to it or to an allowlist; the machinery (`verifiedText` pinning, load validation, `overrideAuditRows`, the golden file, `MIN_OVERRIDE_ENTRIES = 0`, the audit's `override` outcome) is tested with FIXTURE entries over the real compendium texts. The ranked proposal went to the owner out-of-band (not committed). An override is itself approval, so override slugs are NOT added to `ARCHETYPE_MYTHIC_ALLOWLIST` (that list is parses-only, enforced by `feat-action-allowlist.test.mjs`).

**Files:**
- Modify: `scripts/feat-action-overrides.mjs` (entries, `verifiedText` check, validation at load), `scripts/feat-action-allowlist.mjs` (override slugs join `ARCHETYPE_MYTHIC_ALLOWLIST`)
- Create: `tests/fixtures/feat-action-override-audit.json`, `tests/feat-action-overrides.test.mjs`
- Test: `tests/feat-action-allowlist.test.mjs` (extend)

**Interfaces:**
- `FEAT_ACTION_OVERRIDES` entries `{ shape: "sequence", params, verifiedText[] }`; `overrideAuditRows() -> rows[]`; `MIN_OVERRIDE_ENTRIES`.

- [x] **Step 1: Owner checkpoint**: run the #998 audit (`PF2E_SYSTEM_PACKS_DIR=... node tools/audit-archetype-feats.mjs archetype-mythic`) and post on #1118 the proposed list (Scout's Charge, Imprison Foe, plus any further ranked rows expressible with the step kinds, each with its reason if excluded; Fated Duel excluded as above). Author **only** the entries the owner approves; if the owner has not replied, author the two named in this plan's proposal only after they are confirmed there.
- [x] **Step 2: Write failing tests**: each approved entry matches its real compendium item (fixture text) and the descriptor equals the expected one; a drifted text disables it and the parser path applies; each entry validates through `validateSequence`; each override slug is in the allowlist and offered with `source: "override"`; precedence over the parser; #910 composites unaffected; ratchet constant and the golden file agree.
- [x] **Step 3: Run** `npx vitest run tests/feat-action-overrides.test.mjs tests/feat-action-allowlist.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** the entries with reviewer comments and `verifiedText`, generate the golden file, set the ratchet.
- [x] **Step 5: Run** `npx vitest run tests/feat-action*.test.mjs tests/targeted*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1118: reviewed sequence overrides for archetype feats, fixture-pinned"
```

---

### Task 6: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new `feat-action-sequences.mjs` and its importers); add one sentence on sequence overrides to the feat-action paragraph.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1118: docs and version for archetype feat overrides"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). An AI scout uses Scout's Charge against an enemy (Stride, Feint, Strike all happen in one action pair); an AI archfiend uses Imprison Foe after damaging a creature -- the point is spent, the target is removed for a minute and returns; a failed requirement drops the feat from the list.

## Self-review

- Spec coverage: `sequence` shape and closed step set with load-time validation (Task 1); DC resolver and last-action requirements (Task 2); runner with abort/refund rules, vocabulary and execution (Task 3); mythic spend and refund (Task 3, via #1117's API); approximate results (Task 4); audit-ranked, owner-approved entries with fixture pins, allowlisting and ratchet (Task 5); error handling in every task.
- Deviations (planning-time): the initial list is a **proposal** (Scout's Charge, Imprison Foe; Fated Duel excluded with a stated reason) gated by an explicit owner checkpoint; Imprison Foe lands only when #1117's mythic helpers exist (stubs otherwise); `verifiedText` pinning follows the #935 override-table pattern.
- Names consistent: `feat-action-sequences.mjs`, `STEP_KINDS`, `validateSequence`, `summarizeSequence`, `resolveFeatDC`, `sequenceRequirementsHold`, `runSequence`, `applyApproximate`, `restoreFromPlay`, `lastActionDealtDamage`, `lastActionWasStrike`, `removeFromPlay`, `FEAT_ACTION_OVERRIDES`, `MIN_OVERRIDE_ENTRIES`, `overrideAuditRows`.

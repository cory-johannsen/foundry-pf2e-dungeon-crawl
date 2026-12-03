# Toggleable Action-Conditional Marked-Target Effects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI characters can use marked-target feats whose effect carries a `toggleable` `RollOption` (Harsh Judgement, Nothing Personal): the module flips the toggle automatically around exactly the roll it benefits, and offers the feat only when a beneficiary action against that target is plausible.

**Architecture:** A declarative table `MARKED_TOGGLE_EFFECTS` (new `scripts/marked-toggle-effects.mjs`) names, per effect slug, the toggle's `option`/`domain`, which action it applies to (`seek` per roll against the marked creature, `strike` for the first Strike of the round) and a penalty note. `classifyTargetEffect` (#946) treats a toggleable marked effect as `marked` when every toggle is covered by the table. Offer gating lives in `computeTargetedSelfEffectVocabularyEntries`; execution wraps the two real roll funnels (`performSeek`'s per-sneaker roll and `rollAndApplyStrikeAtVariant`) in a small `withMarkedToggle` helper that sets the PF2e toggle, runs the roll, and always clears it in `finally`.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT + PF2e `actor.toggleRollOption`, Vitest, a Node audit script.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-actor-toggleable-marked-target-effects-design.md`

## Global Constraints

- Closed-world: a marked effect with a toggleable `RollOption` whose option is **not** in the table stays `unsupported` (never offered). A table entry applies only when a fixture assertion still matches the effect's real rule elements; an upstream rules change disables it (entry `verified` check at classification time: the rule set must contain the entry's `option` toggle, domain and the `TokenMark` slug).
- Deterministic wiring, no model choice. A missing/failed `toggleRollOption` skips the toggle, the action still executes, a GM note is logged (penalty then applies as RAW). Cleanup always runs in `finally`; stale toggles are also cleared by the existing combat-end `cleanupAgentSelfEffects` path (the effects are `agentSelfEffect`-tagged and removed there; toggle state lives on the effect item and dies with it).
- **Rules (compendium `feat-effects`, read in the spec):** Harsh Judgement -- Seek has a standing -1 (`action:seek`); the toggle `harsh-judgement:seek-condemned-foe` (domain `perception`) adds +2 against the condemned foe (net +1); Demoralize against the marked creature is automatic (`target:mark` predicate) and needs **no** toggle. Nothing Personal -- toggle `nothing-personal-first-strike` (domain `strike-damage`) adds the extra weapon die to the **first Strike of the round** against the marked creature.
- Target match: a toggle is set only when the roll's target is the creature the effect marks, i.e. the effect item's `flags.pf2e-dungeon-crawl.markTargetTokenUuid` (written when the module binds the mark, `dungeon-combat.mjs` ~line 14914) equals the roll target's token uuid.
- First-strike-per-round (planning-time decision: store it on the effect, not in the per-turn state, so Strikes made on others' turns -- Reactive Strike -- count and no turn-state field must be added in three places): when the toggle is set for a `firstPerRound` entry and the Strike resolves, write `flags.pf2e-dungeon-crawl.markedToggleUsedRound = combat.round` on the effect item; the toggle is set only when that flag is not already `combat.round`.
- The effect summary for the vocabulary entry appends the table's `penaltyNote` (Harsh Judgement: "-1 to every Seek (+2 vs the marked foe with the toggle)").
- Reporting: the toggle appears as a rider string in the executor result's existing `riders` array (`agent-action-display.mjs` already joins `r.riders`), e.g. "Harsh Judgement toggle applied".
- Out of scope: toggle effects without a `TokenMark`, effects whose toggles carry suboptions (Devise a Stratagem, #990), model-chosen toggling.
- **Architecture impact:** new file `scripts/marked-toggle-effects.mjs` (pure, no imports); `targeted-feat-actions.mjs` and `dungeon-combat.mjs` import it. Run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; the audit tool is dev-only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.129.22 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- Harsh Judgement with a Seek against a creature that is **not** the marked one must not set the toggle (the -1 applies as RAW) (Task 4 test).
- A throwing/absent `toggleRollOption` never prevents the Seek/Strike from running and never leaves the toggle on (Task 4 test: `finally` clears even when the roll throws).
- Nothing Personal's second Strike in the same round gets no toggle; the next round's first Strike does again (Task 4 test).
- The effect is **not offered** with no beneficiary (Harsh Judgement with no Demoralize-able target; Nothing Personal with no ready Strike) -- binding the mark alone leaves the standing -1 (Task 3 test).
- A toggleable marked effect not in the table (or whose rules no longer match the entry) is `unsupported` and never offered (Task 2 test).

---

### Task 1: The toggle table and the audit

**Files:**
- Create: `scripts/marked-toggle-effects.mjs`, `tools/audit-toggle-marked-effects.mjs`, `tests/fixtures/marked-toggle-audit.json` (generated)
- Test: `tests/marked-toggle-effects.test.mjs` (new)

**Interfaces:** (the module is pure, no imports)
- `MARKED_TOGGLE_EFFECTS` (frozen object keyed by **effect slug**): `"effect-harsh-judgement": { markSlug: "harsh-judgement", option: "harsh-judgement:seek-condemned-foe", domain: "perception", action: "seek", scope: "perAction", penaltyNote: "-1 to every Seek (+2 vs the marked foe with the toggle)", beneficiary: "demoralize" }` and `"effect-nothing-personal": { markSlug: "nothing-personal", option: "nothing-personal-first-strike", domain: "strike-damage", action: "strike", scope: "firstPerRound", penaltyNote: null, beneficiary: "strike" }`. (Slugs are the effects' real `system.slug` values; the worker confirms them against the audit output and corrects the table keys if they differ.)
- `toggleEntryForEffect(effectSlug) -> entry | null`.
- `toggleEntryMatchesRules(entry, rules) -> boolean`: true iff `rules` contains exactly one `TokenMark` with `slug === entry.markSlug` **and** a `RollOption` rule with `option === entry.option`, `toggleable === true` (and, if present, `domain === entry.domain`); and **every** other toggleable `RollOption` in `rules` is also `entry.option` (no unresolved toggles).
- `classifyToggleableMarked(effectSlug, rules) -> { covered: boolean, entry: entry | null }`: `covered` iff the rules contain at least one toggleable RollOption, an entry exists for the slug and `toggleEntryMatchesRules` holds.
- `tools/audit-toggle-marked-effects.mjs`: exports `auditToggleMarkedEffects(effects) -> rows` (`{ slug, markSlug, toggles: [{option, domain}], actions: string[] (derived from `action:<x>` tokens in the effect's predicates), classification: "table" | "unsupported", reason }`), and a CLI that reads `PF2E_SYSTEM_PACKS_DIR`'s `feat-effects` pack source files (the same reading approach as `tools/build-creature-art-pack.mjs`), keeps effects with a `TokenMark` and at least one toggleable `RollOption`, and writes `tests/fixtures/marked-toggle-audit.json` (`{ generatedFrom, rows, effects: [{slug, rules}] }` -- the rules are stored so the test needs no packs). "table" means exactly one toggle, exactly one distinct action, no suboptions.

- [x] **Step 1: Write failing tests**: (a) `toggleEntryForEffect` for both slugs and an unknown slug; (b) `toggleEntryMatchesRules` against minimal rule arrays built from the spec's Investigation findings (true for the real shape; false when the `TokenMark` slug differs, when the option is missing, when a second unrelated toggleable RollOption exists, when two TokenMarks exist); (c) `classifyToggleableMarked` covered/not covered; (d) `auditToggleMarkedEffects` on inline fake effects (one clean table row, one with two toggles -> `unsupported`, one with a suboptions toggle -> `unsupported`, one without a TokenMark excluded); (e) fixture test: every row with `classification: "table"` has an entry in `MARKED_TOGGLE_EFFECTS` whose `toggleEntryMatchesRules` holds against the stored rules, and every table entry has a `table` row.
- [x] **Step 2: Run** `npx vitest run tests/marked-toggle-effects.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the module and tool; run `PF2E_SYSTEM_PACKS_DIR=<local pf2e packs> node tools/audit-toggle-marked-effects.mjs` to generate the fixture; reconcile the table with the audit (add an entry for every other `table` row the audit finds whose single toggle maps to Seek or Strike; leave the rest `unsupported`); record the audited counts in the PR description.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/marked-toggle-effects.mjs tools/audit-toggle-marked-effects.mjs tests/marked-toggle-effects.test.mjs tests/fixtures/marked-toggle-audit.json
git commit -m "#1046: marked-effect toggle table and audit"
```

---

### Task 2: Classification

**Files:**
- Modify: `scripts/targeted-feat-actions.mjs` (`classifyTargetEffect` ~line 167, `resolveTargetedSelfEffectConfig` ~line 281)
- Test: `tests/targeted-feat-actions.test.mjs` (existing; add cases)

**Interfaces:**
- `classifyTargetEffect(rules = [], effectSlug = null)`: the existing `toggleable` early return becomes: if any toggleable `RollOption` exists, return `"unsupported"` **unless** `classifyToggleableMarked(effectSlug, rules).covered` (then fall through to the marks logic, yielding `"marked"`). All other behavior is unchanged, and calls without `effectSlug` behave exactly as before.
- `resolveTargetedSelfEffectConfig(item, effectSource)` passes `effectSource?.system?.slug` to `classifyTargetEffect`, and the returned config gains `toggle: entry | null` (`toggleEntryForEffect(slug)` when covered, else `null`).
- Update the doc comment of `classifyTargetEffect` (it currently says "-- #1046" as future work).
- Other callers of `classifyTargetEffect` (`dungeon-combat.mjs` lines ~4971 and ~5135) pass `effectSource.system.slug` / the effect's slug where it is available; where it is not, they keep the one-argument call (those paths treat toggleable as unsupported, as today).

- [x] **Step 1: Write failing tests**: Harsh Judgement and Nothing Personal real-shaped rules with their slugs -> `marked`; the same rules without the slug argument -> `unsupported` (unchanged contract); an unknown slug with a toggleable RollOption -> `unsupported`; a covered slug whose rules gained a second toggle -> `unsupported`; Devise a Stratagem's explicit config still wins and is unaffected; `resolveTargetedSelfEffectConfig` returns `toggle` for covered effects and `toggle: null` for ordinary marked effects (Hunt Prey).
- [x] **Step 2: Run** `npx vitest run tests/targeted-feat-actions.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/targeted-feat-actions.test.mjs tests/marked-target*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/targeted-feat-actions.mjs tests/targeted-feat-actions.test.mjs scripts/dungeon-combat.mjs
git commit -m "#1046: classify table-covered toggleable marked effects as marked"
```

---

### Task 3: Offer gating

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeTargetedSelfEffectVocabularyEntries` ~line 5665)
- Test: `tests/dungeon-combat-targeted-self-effect-toggle.test.mjs` (new; model on the existing `computeTargetedSelfEffectVocabularyEntries` tests)

**Interfaces:**
- Pure helper (exported from `scripts/marked-toggle-effects.mjs`): `toggleBeneficiaryHolds(entry, opponent, { hasReadyStrike }) -> boolean`: `entry.beneficiary === "demoralize"` -> `opponent.distanceFeet <= 30 && opponent.hasLineOfSight !== false && opponent.demoralizeImmune !== true` (PF2e Demoralize: 30 ft, the creature must be able to see/hear -- reuse the same fields `buildManeuverVocabulary` reads, `agent-candidates.mjs` ~line 1089-1102); `"strike"` -> `hasReadyStrike === true && opponent.hasLineOfSight !== false`.
- In the per-opponent loop, when `config.toggle` is set, skip the opponent unless `toggleBeneficiaryHolds(config.toggle, o, { hasReadyStrike: hasStratagemStrike(actor) })` (reuse the existing `hasStratagemStrike`, or a sibling `hasAnyReadyStrike(actor)` -- `a.type === "strike" && a.ready !== false` -- if `hasStratagemStrike`'s agile/ranged restriction is wrong for Nothing Personal; a normal weapon Strike qualifies). For Nothing Personal also skip when an existing effect for this item already carries `markedToggleUsedRound === combat round` is **not** required (the mark simply re-offers; the toggle logic handles it).
- `effectSummary` for `config.toggle` entries: `summarizeMarkEffect(...)` result plus `` ` [${entry.penaltyNote}]` `` when `penaltyNote` is non-null.

- [x] **Step 1: Write failing tests** (fake actors/effects as the existing tests build them; `fromUuid` stubbed to return an effect with the real Harsh Judgement / Nothing Personal rules and slug): (a) Harsh Judgement offered for an opponent at 25 ft with line of sight; not offered at 40 ft, without line of sight, or when `demoralizeImmune`; (b) Nothing Personal offered with a ready Strike and not offered without one; (c) the Harsh Judgement entry's `effectSummary` contains "-1 to every Seek"; (d) ordinary marked effects (Hunt Prey fixture) are unaffected.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-targeted-self-effect-toggle.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/marked-toggle-effects.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/marked-toggle-effects.mjs scripts/dungeon-combat.mjs tests/dungeon-combat-targeted-self-effect-toggle.test.mjs
git commit -m "#1046: offer toggleable marked effects only with a beneficiary action"
```

---

### Task 4: Execute the toggle around the roll

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new `withMarkedToggle`; `performSeek` at line ~846 gets a per-roll hook; `rollAndApplyStrikeAtVariant` ~line 12196 wraps its attack roll)
- Test: `tests/dungeon-combat-marked-toggle.test.mjs` (new)

**Interfaces:**
- `withMarkedToggle(combat, combatant, target, action, run, deps = {}) -> Promise<{ result, riders: string[] }>` (exported for tests): finds the actor's active marked-toggle effects -- `actor.itemTypes.effect` items with `flags.pf2e-dungeon-crawl.agentSelfEffect === true`, `toggleEntryForEffect(item.slug)` non-null, `entry.action === action`, and `item.flags[MODULE_ID].markTargetTokenUuid === target.token.uuid` (target match). For each (skipping a `firstPerRound` entry whose `markedToggleUsedRound === combat.round`): `await actor.toggleRollOption(entry.domain, entry.option, item.id, true)` inside try/catch (missing function or throw -> log + GM note via `deps.gmNote`, no toggle recorded). Then `await run()` in `try`, and in `finally` toggle each recorded one back to `false` (try/catch each). After a `firstPerRound` entry's `run()` resolved without throwing, write `item.setFlag(MODULE_ID, "markedToggleUsedRound", combat.round)` (try/catch). Returns the run's result and `riders` (`"<effect name> toggle applied"` per toggled effect). With no matching effects it just returns `{ result: await run(), riders: [] }` (zero overhead path).
- `performSeek(combat, hostile, deps)`: `deps.aroundRoll = (sneakerId, run) => run()` default; the per-sneaker `await d.rollPerception(hostile.actor, dc)` becomes `await d.aroundRoll(sneakerId, () => d.rollPerception(hostile.actor, dc))`. The production caller (`applyAgentDecision`'s `seek` branch, ~line 15991) passes `aroundRoll: (sneakerId, run) => withMarkedToggle(combat, combatant, sneakerCombatant(sneakerId), "seek", run).then((r) => { riders.push(...r.riders); return r.result; })` and puts the collected riders on `executionResult` (`executionResult.riders` if it is an object; the seek result is an array today -- wrap it as `{ seekResults, riders }` only when riders is non-empty, otherwise leave the array untouched so existing display code is unchanged).
- `rollAndApplyStrikeAtVariant`: wrap the attack roll(s) in `withMarkedToggle(combat, combatant, target, "strike", run)`; its returned outcome is unchanged, and the riders are returned through the existing `extras` object if one is passed (`extras.riders = [...]`), else dropped.

- [x] **Step 1: Write failing tests** (fake combatant with `actor.toggleRollOption = vi.fn()`, effects with the flags above, fake `run`): (a) Seek toggle: marked target -> `toggleRollOption("perception","harsh-judgement:seek-condemned-foe", effectId, true)` before `run`, `false` after; (b) a Seek against a **different** sneaker -> no toggle calls; (c) `run` throwing -> the `false` call still happens and the error propagates; (d) `toggleRollOption` missing on the actor -> `run` still executes, a GM note is raised, no throw; (e) Nothing Personal: first Strike this round toggles and writes `markedToggleUsedRound`, a second Strike the same round does not toggle, the next round does again; (f) no matching effects -> no `toggleRollOption` calls and `run` result returned untouched; (g) riders contain "Harsh Judgement toggle applied"; (h) `performSeek` with `aroundRoll` invoked once per sneaker with the sneaker id; (i) a Demoralize maneuver against the marked creature never calls the helper (no toggle for demoralize).
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-marked-toggle.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces. Before relying on `toggleRollOption`'s argument order, confirm it against the installed system (`grep -n "toggleRollOption" <pf2e>/pf2e.mjs`, or the existing uses at `dungeon-combat.mjs` ~15140 and ~15259: `(domain, option, itemId, value, suboption?)`).
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/stealth*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/dungeon-combat-marked-toggle.test.mjs
git commit -m "#1046: flip marked-effect toggles around Seek and Strike rolls"
```

---

### Task 5: Architecture docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill: regenerate the import graph (`npm run architecture:graph`) so `marked-toggle-effects.mjs` and its importers appear; extend the #946/#922 marked-target paragraph to mention the toggle table, the offer gating and `withMarkedToggle`.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1046: architecture docs and version for toggleable marked effects"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). An AI paladin-type actor with Harsh Judgement and a Demoralize-able enemy: the feat is offered with the "-1 to every Seek" note; after the mark binds, Seek against the marked foe (once it hides) shows the +2-adjusted Perception modifier (net +1) and the card carries the "Harsh Judgement toggle applied" rider; a Seek against another hidden creature shows -1 as RAW; Demoralize against the marked creature is adjusted automatically. An actor with Nothing Personal: its first Strike of the round against the marked creature rolls the extra weapon die and the second does not; the toggle is off afterwards (inspect the effect's toggle state).

## Self-review

- Spec coverage: declarative table + audit fixture + matching assertion (Task 1); `classifyTargetEffect` change keeping `unsupported` for uncovered toggles (Task 2); offer gating with penalty note (Task 3); automatic wiring before/after the roll with `finally` cleanup, first-per-round scope, failure paths, rider reporting (Task 4); testing groups (classifier, gating, executor, rules check via the Seek-vs-other test, audit fixture) covered; live verification listed.
- Spec corrections found while planning: Seek has no per-target selection (`performSeek` rolls one Perception check per sneaker), so the toggle is applied **per sneaker roll** through a new `aroundRoll` hook rather than around "the Seek action"; Seek candidates exist only when no opponent is visible, so Harsh Judgement's offer gate keys on the **Demoralize** beneficiary (the standing -1 matters later, when the marked creature hides and the actor Seeks); the first-strike-per-round state lives on the effect item (not the per-turn state) so Strikes on others' turns count.
- Names consistent across tasks: `MARKED_TOGGLE_EFFECTS`, `toggleEntryForEffect`, `toggleEntryMatchesRules`, `classifyToggleableMarked`, `toggleBeneficiaryHolds`, `withMarkedToggle`, `markedToggleUsedRound`, `aroundRoll`.

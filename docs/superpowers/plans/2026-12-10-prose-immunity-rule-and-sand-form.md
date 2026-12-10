# Immunity Rule Key and Sand Form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** NPCs can use Sand Form (Mummy Prophet of Set): the `Immunity` prose rule key (closed type list, `precision` first), three new form restrictions (`cast-spell`, `activate-item`, `manipulate-action`), and the Sand Form entry. Cloud of Giggles stays out (#1972).

**Architecture:** `Immunity` joins `PROSE_EFFECT_RULE_KEYS` and `FORM_RESTRICTS` grows in `scripts/npc-prose-table.mjs` (lines 21 and 24, validator at 67/107/120); `scripts/form-state.mjs` gains one pure candidate filter `formDropsCandidate(actor, candidate, itemOf)` and an extended `formNote`; `scripts/dungeon-combat.mjs` applies it once at the candidate-list choke point (the `dropRestrictedStrikes(...)` chain, near line 15022) and again at execution beside the #1077 strike guard (near line 26228); the Sand Form entry goes in `data/npc-prose-abilities.json` beside Crystalline Dust Form.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-prose-immunity-rule-and-sand-form-design.md` (#1554; builds on #1077)

## Global Constraints

- `Immunity` rule key with a closed list of allowed immunity types, starting with `precision`; the validator rejects any other type; a new type needs review. Built through the existing `buildFormEffectData` path (`scripts/npc-prose-execute.mjs:48`).
- `FORM_RESTRICTS` gains `cast-spell`, `activate-item`, `manipulate-action`. Each has its own predicate and its own filter in the candidate builders: spell candidates are dropped for `cast-spell`, item-activation candidates for `activate-item`; for `manipulate-action`, any candidate whose action carries the `attack` or `manipulate` trait is dropped, Strikes included. `formNote` names the restrictions in the reasoning model's form line. Existing forms keep their current `restricts` and behave as before.
- Sand Form entry, key `sand-form|mummy-prophet-of-set`: a 2-action `assumeForm` with resistance 10 physical, immunity to precision, fly Speed 40, the three restrictions, a 5-minute duration (`durationSeconds: 300`) and `dismissCost` 1; frequency once per day. "Can slip through tiny cracks" goes in `limitations`, as for Crystalline Dust Form. Pinned by `descriptionHash` and covered by the completeness rule.
- Audit: `tests/fixtures/npc-transformation-audit.json` moves Sand Form from unsupported to modeled and lists Cloud of Giggles with its missing mechanics (shared space, fly-only movement, end-of-turn giggles save).
- Foundry 14 only. Deployment impact: none. Architecture impact: none expected (edits to existing files); Task 4 still runs `update-architecture-docs` and commits only if it changes.
- Runtime change (`scripts/`, `data/`, `tests/`): the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **One choke point, not many.** Strike candidates are filtered at three places today (`strikeUsable` `dungeon-combat.mjs:9861`, `formBlocksStrikeSlug` `:9842`, the execution guard `:26228`), but all candidates pass through the single `buildCandidateList(...)` result wrapped by `dropRestrictedStrikes`/`restrictCandidates`/`withCompulsion` at `:15022`. The new filter wraps that result once (`dropFormRestricted`) so every candidate family (spells, area spells, breath weapons, NPC abilities, feats, NPC self) is covered without per-builder edits; the Strike case stays handled by the existing code.
- **Classification** is a pure table in `form-state.mjs`: candidate `type` -> `"spell"` (the spell candidate types in `agent-candidates.mjs`: `spell`, `areaSpell`, `attackSpell`, `debuffSpell`, `chainSpell`, `healSpell`, `buffSpell`, `tierScalingAreaSpell`, `dualNatureSpell`, `targetCountSpell`, `autoHitAreaSpell`, and feat kinds `spellshape`, `spellstrike`), `"item"` (candidates that activate an item; the worker enumerates which candidate types carry an item activation and records them in the table with a test that fails on an unclassified new type), and for `manipulate-action` the traits of the action's source item (`itemId` looked up on the actor; a missing item is not dropped, a missing trait list is not dropped). The worker lists the types it found in the PR.
- **Breath weapons and NPC abilities** are neither spells nor items: they are dropped by `manipulate-action` only when their item carries `attack` or `manipulate`.
- **Execution guard:** a candidate chosen before the form began (assumed earlier this turn) is refused at execution the way #1077 refuses a Strike: `{ skipped: "in a form that cannot <what>" }`.
- **Immunity rule element** is the system's `Immunity` rule (`{ key: "Immunity", type: ["precision"] }`); `buildFormEffectData` passes `rules` through unchanged, so no change there beyond the validator, plus a test that the effect carries it.
- **Physical resistance:** `Resistance` is already allowed; Sand Form's `{ key: "Resistance", type: "physical", value: 10 }` uses it. The worker confirms the exact physical-damage resistance shape (`type: "physical"` or the list of bludgeoning, piercing, slashing) against the pf2e rules and records it.

## Review Focus

- A form with `cast-spell`: spell, area-spell, spellshape and spellstrike candidates all vanish; Strikes, movement and NPC abilities without the `attack`/`manipulate` trait remain.
- A form with `manipulate-action`: a Strike (which carries `attack`) vanishes; an NPC ability with the `manipulate` trait vanishes; one without it remains; Dismiss and moves remain.
- A form with `activate-item`: item-activation candidates vanish, spells remain.
- Existing Crystalline Dust Form and Vapor Form: identical candidate lists before and after.
- A candidate chosen before the form began is refused at execution.
- An immunity type outside the closed list: the table is rejected with a clear problem; `precision` accepted.
- A changed Sand Form description disables only that entry.
- Dismiss (cost 1) and the 5-minute expiry both end the form; combat end ends it (existing #1077 behavior).

---

### Task 1: `Immunity` rule key and the new restriction values

**Files:**
- Modify: `scripts/npc-prose-table.mjs` (`PROSE_EFFECT_RULE_KEYS`, new exported `PROSE_IMMUNITY_TYPES = ["precision"]`, `FORM_RESTRICTS`, validator checks at the rule and `restricts` sites)
- Test: `tests/npc-prose-table.test.mjs` (add cases)

**Interfaces:**
- Produces: `PROSE_IMMUNITY_TYPES`, `FORM_RESTRICTS = ["melee-attack", "ranged-attack", "cast-spell", "activate-item", "manipulate-action"]`.

- [ ] **Step 1: Write failing tests:** a step with `{ key: "Immunity", type: ["precision"] }` validates; `type: ["fire"]` and a missing `type` are rejected with a problem naming the type; `restricts: ["cast-spell", "activate-item", "manipulate-action"]` validates and `["fly"]` is rejected.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-prose-table.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** in `npc-prose-table.mjs`; the Immunity check applies in both rule-validation sites (lines 67 and 107).
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: Immunity rule key and new form restrictions in the prose table (Refs #1554)"
```

### Task 2: Form restriction filters

**Files:**
- Modify: `scripts/form-state.mjs` (`formDropsCandidate`, `formRestrictionOf(candidate, itemOf)`, the candidate-type class table, extended `formNote`), `scripts/dungeon-combat.mjs` (`dropFormRestricted` wrapper at the choke point near 15022; the execution guard near 26228)
- Test: `tests/form-state-restrictions.test.mjs`, `tests/dungeon-combat-form-restrictions.test.mjs` (new)

**Interfaces:**
- Produces: `formDropsCandidate(actor, candidate, itemOf): boolean`; `dropFormRestricted(candidates, actor): candidate[]`; `formNote(actor)` lists every restriction.

- [ ] **Step 1: Write failing tests:** the Review Focus restriction cases for each of the three values; the class table fails on a candidate type it does not classify (a test enumerating the types `agent-candidates.mjs` emits); Crystalline Dust Form and Vapor Form lists unchanged (snapshot); the execution guard refuses a stale candidate; `formNote` for Sand Form names the three restrictions.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/form-state-restrictions.test.mjs tests/dungeon-combat-form-restrictions.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command plus the #1077 tests (`tests/form-state*.test.mjs`, `tests/npc-prose*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: forms can forbid spells, item activation and manipulate/attack actions (Refs #1554)"
```

### Task 3: Sand Form entry

**Files:**
- Modify: `data/npc-prose-abilities.json` (the `sand-form|mummy-prophet-of-set` entry, with `limitations`, `summary`, `reviewer` and the `fixture` hash), `tests/fixtures/npc-transformation-audit.json` (Sand Form to modeled; Cloud of Giggles listed with its missing mechanics)
- Test: `tests/npc-prose-sand-form.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** the real item matches the entry (name, cost 2, once-per-day frequency) and a one-word change does not; executing it records the form with the three restrictions and builds the effect with `Immunity precision`, the physical resistance 10, fly 40, 5-minute duration and Dismiss cost 1; while in the form, spells and Strikes are dropped (through Task 2) and moves remain; the audit rows are correct.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-prose-sand-form.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Take the real text and hash from the pf2e pack (pinned 8.7.2; see #1909); the worker confirms the resistance shape per the decisions above.
- [ ] **Step 4: Run to verify pass:** same command plus the prose and audit tests (`tests/npc-prose*.test.mjs`, `tests/npc-transformation-audit*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add data tests
git commit -m "feat: NPCs use Sand Form (Refs #1554)"
```

### Task 4: Architecture check, full suite, version, PR

- [ ] **Step 1:** Run `update-architecture-docs`; commit its output only if it changes `docs/architecture.md`.
- [ ] **Step 2:** `npx vitest run` Expected: PASS.
- [ ] **Step 3:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 4: PR.** Body says "Refs #1554" (no closing keyword) and lists the candidate types found and the resistance shape confirmed. It needs a live check (a Mummy Prophet of Set in Sand Form cannot cast, Strike or use manipulate actions, and ignores precision damage), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs scripts data tests module.json
git commit -m "chore: bump version for #1554"
```

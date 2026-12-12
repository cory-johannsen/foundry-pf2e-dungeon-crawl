# Kineticist Impulse-State Audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each of the 14 `impulse-state` kineticist rows carries its own reason in the audit, and Elemental Transformation is modelled: a kineticist whose kinetic gate is deactivated can use it once a day to gain Elemental Form of its element at a rank up to half its level rounded up.

**Architecture:** A new closed predicate `gateDeactivated` (the aura is off) in `kinetic-requires.mjs`; per-row reasons in the audit classifier; one reviewed entry that applies the system's own `Spell Effect: Elemental Form` to the kineticist with its element and rank preset. Task 2 opens with a review gate that decides whether the modelled row exists at all.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-kineticist-impulse-state-audit-design.md` (#1857; follow-up from #1120)

## Global Constraints

- Text (pf2e 8.7.2 `elemental-transformation`, feats-srd, 1 action, kineticist/polymorph/primal, frequency once per day, Requirements "Your kinetic gate is deactivated."): "You're affected by an Elemental Form spell with the same trait as your kinetic element. You can heighten it to any spell rank up to half your level rounded up." The worker pins the text by hash like the other reviewed entries (a changed text disables it).
- Predicate: `{ type: "gateDeactivated" }`, true when `kineticState` reports `isKineticist` and `auraActive === false`. Closed-world: not a kineticist or no state is false. The closed Requirements phrase "your kinetic gate is deactivated" (trailing period optional) parses to it. It joins `KINETIC_PREDICATE_TYPES` and `validateKineticRequires`.
- Effect: the system item `Spell Effect: Elemental Form` (`spell-effects/spell-effect-elemental-form`, level 5, duration 1 minute) created on the kineticist with its `ChoiceSet` preset to the kinetic element (the first element when it has two; Elemental Form's choices are air, earth, fire, metal, water, wood, which match the kinetic elements) and its `system.level` set to the chosen rank, the highest rank up to `ceil(actor level / 2)` (the effect's BattleForm brackets start at rank 5, so a rank below 5 is not heightened to; the worker caps the rank at 10 and floors it at the lowest bracket the effect supports, 5; below that the row is not offered).
- The 13 other rows stay `impulse-state`, each with its own recorded reason (spec section 3) and its follow-up ticket in the reason text where one exists: #2166 (Imperious Aura, Effortless Impulse; turn-start trigger shape), #2167 Clear as Air, #2168 Walk Through the Conflagration, #2169 Two-Element Infusion, #2170 Fresh Produce; reason only: Crawling Fire, Igneogenesis, Rattle the Earth, Drowning Mist, Eternal Torch, Omnikinesis, Extract Element (not in the 8.7.2 packs by name; the audit entry is the reference).
- Foundry 14 only. Deployment impact: `scripts/` only, world reload on the GM client after the update, no restart. Architecture impact: none (existing files). Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL). The ticket goes to `verification` after merge.

## Review Focus

- Aura on: not offered; aura off: offered; not a kineticist: never (Task 1).
- Once per day: a second use the same day is refused (the item's own frequency) (Task 2).
- Level 1-8 kineticist: the heightened rank would be below the effect's first bracket (5), so the row is not offered rather than casting a wrong-rank form (Task 2).
- A form already active (the creature is in another module form, #1077, or already in Elemental Form): not offered, no stacking (Task 2).
- A changed feat text disables the entry (Task 2).
- Every `impulse-state` row has a non-empty, row-specific reason; the audit counts add up (Task 3).

## Planner findings

- **Review gate (spec section 2), answered in advance and re-checked in Task 2.** `scripts/` has no spell-cast-on-self path that applies Elemental Form, but it does not need one: the module already creates a system effect item with a `ChoiceSet` pre-answered (`presetChoices`, used at `dungeon-combat.mjs:23935-23950` and by the prose executor), and the spell's own effect item does the transformation (it carries ten rule elements; six `BattleForm` rules, one per element, bracketed by `@item.level`, with damage dice rules keyed by `@item.level`). The unknown the worker must settle first is whether the system's `BattleForm` rule accepts the actor: PF2e's rule element is written for `character` actors, and a kineticist the module controls is one; an NPC-type actor would not transform. So Task 2 Step 1 checks the actor type the AI kineticists use in the module's own run fixtures and the rule element's own validation; if either fails, the row stays `impulse-state` with that reason and a follow-up ticket, and the modelled list is empty (the spec's legitimate outcome).
- **Form-state conflict.** `form-state.mjs` tracks the module's own #1077 forms (`currentForm`), not system battle forms. Elemental Transformation is refused while `currentForm(actor)` is set or while the actor already has an effect with the slug `spell-effect-elemental-form`, and its own use is not recorded as a #1077 form.
- **Parse path.** The row has a frequency block, which the targeted-feat parser refuses (`feat-action-shapes.mjs:322`, "has a frequency"), so the entry is a reviewed `FEAT_STATE_META` entry that the parser consumes the way a state `requires` is (`:325-337`), with a new shape `spellEffectSelf` (descriptor `{ shape, effectUuid, choiceFlag, element, rankFor(level) }`). The worker follows how `FEAT_STATE_META` entries reach `featStateMeta` and adds the frequency handling the existing once-per-day feats use (`spendTargetedFeatUse`).
- **Where the reasons live.** `classifyImpulseState` (`kinetic-state.mjs:151`) returns one of three generic reasons; the per-row reasons go in a table keyed by slug beside it, emitted by `tools/audit-archetype-feats.mjs`, and `tests/fixtures/kineticist-feat-audit.json` regenerates.

---

### Task 1: The `gateDeactivated` predicate

**Files:**
- Modify: `scripts/kinetic-requires.mjs` (type list, validator, `STATE_REQUIREMENT_PHRASES`, `kineticRequiresHold` case, header comment)
- Test: `tests/kinetic-requires.test.mjs` (extend)

**Interfaces:**
- Produces: `{ type: "gateDeactivated" }`; `kineticRequiresHold([{ type: "gateDeactivated" }], { state })` true iff `state.isKineticist && state.auraActive === false`; `parseStateRequirement("Your kinetic gate is deactivated.")` returns `[{ type: "gateDeactivated" }]`.

- [ ] **Step 1: Write failing tests:** holds with the aura off, fails with it on, fails for a non-kineticist and missing state, validator accepts it, the phrase parses with and without the period, "Your kinetic aura is active." still parses to `auraActive`.
- [ ] **Step 2: Run** `npx vitest run tests/kinetic-requires.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** as listed.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1857: gateDeactivated kinetic predicate`.

### Task 2: Elemental Transformation (gated)

**Files:**
- Modify: `scripts/feat-action-allowlist.mjs` (`FEAT_ALLOWLIST.kineticist`, `FEAT_STATE_META["elemental-transformation"]`), `scripts/feat-action-shapes.mjs` (the `spellEffectSelf` shape and frequency handling), `scripts/dungeon-combat.mjs` (executor: create the effect with the preset choice and level), `scripts/kinetic-state.mjs` (rank helper)
- Test: `tests/kinetic-elemental-transformation.test.mjs` (new), `tests/feat-action-allowlist.test.mjs` (update the kineticist expectation)

**Interfaces:**
- Produces: `elementalFormRank(actorLevel: number): number | null` (`ceil(level / 2)` capped at 10, null below 5); descriptor `{ shape: "spellEffectSelf", cost: 1, requires: [{ type: "gateDeactivated" }], element, rank }`.

- [ ] **Step 1: The gate (record the result in the PR).** Read how the module's AI kineticists are built (their actor type in run fixtures) and PF2e's `BattleForm` rule element validation in the installed system; confirm a character-type actor accepts it. If it cannot be shown, stop this task: skip Steps 2-5, leave the row `impulse-state` with that reason, file the follow-up through the reporter, and go to Task 3.
- [ ] **Step 2: Write failing tests:** `elementalFormRank(9)` is 5, `(20)` is 10, `(8)` is null; offered with the aura off at level 10, not with it on, not at level 8; the created effect carries the element choice (fire kineticist gets fire; a two-element kineticist gets its first) and `system.level` 5; once a day (second use refused); refused while `currentForm` is set or Elemental Form is active; the pinned text disables the entry when changed; Elemental Transformation is not recorded as a #1077 form.
- [ ] **Step 3: Run** `npx vitest run tests/kinetic-elemental-transformation.test.mjs tests/feat-action-allowlist.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** as listed; the executor creates the effect from the compendium item with `presetChoices` and the level override, spends the frequency once, and posts the usual feat card.
- [ ] **Step 5: Run** the same command plus `npx vitest run tests/kinetic*.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `#1857: Elemental Transformation`.

### Task 3: Reasons, audit and release

**Files:**
- Modify: `scripts/kinetic-state.mjs` (per-slug reasons table; `classifyImpulseState` uses it), `tests/fixtures/kineticist-feat-audit.json` (regenerate via `tools/audit-archetype-feats.mjs`), `tests/audit-kinetic-spellshape.test.mjs` and `tests/feat-population-audit.test.mjs` (counts), `module.json`

- [ ] **Step 1: Write failing tests:** every remaining `impulse-state` row has a reason that is not one of the three generic strings and names its follow-up ticket where spec section 3 has one; the 14 slugs are exactly the reasons table's keys (one row, Elemental Transformation, moves out when modelled); counts in the fixture add up.
- [ ] **Step 2: Run** `npx vitest run tests/audit-kinetic-spellshape.test.mjs tests/feat-population-audit.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the table and regenerate the fixture; review its diff (only reasons, and Elemental Transformation's outcome if modelled).
- [ ] **Step 4: Run** `npx vitest run`. Fix only failures this change causes. Expected: PASS.
- [ ] **Step 5:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#1857: kineticist impulse-state audit (vX.Y.Z)`; merge with `Refs #1857`, no closing keyword; the ticket goes to `verification` (needs a kineticist whose aura is off) unless Task 2 stopped at its gate, in which case it closes with the audit.

### Gate

- `npx vitest run` green. World reload on the GM client after the update; no restart.
- Live check by the verifier: a kineticist NPC with its aura off uses Elemental Transformation: it becomes an Elemental Form of its element once, at the heightened rank, and is not offered it again that day.

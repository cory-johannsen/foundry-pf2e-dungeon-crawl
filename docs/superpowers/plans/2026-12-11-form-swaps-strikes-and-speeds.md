# Form Swaps That Replace Strikes and Speeds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs use Change Shape (Quasit, Barrow Quasit, Greater Barghest), Fold Form (Kinzaruk) and Metabolize Mutagen (Darius), with the form's Strikes, Speeds, senses and size applied while it lasts and the creature's own Strikes dropped.

**Architecture:** `assumeForm` steps gain a `forms` list (one candidate per form, the existing per-option candidate shape), module-built rules including a validated `Strike` rule element, and a `replacesStrikes` option stored on the form record. `formRestrictsStrike` honours it, so exit is just clearing the record (#1556's stale-record sweep already does that). A small pure module `scripts/form-strikes.mjs` holds the own-Strike test, the Speed-delta rules and the form expansion. Metabolize Mutagen needs two new ops (`heal`, `endEffect`) because removing the Darius's own "Effect: Active Mutagen" yields exactly the described changes.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-form-swaps-strikes-and-speeds-design.md` (#1931; split from #1743; Change Characters is #2130)

## Global Constraints

- Real texts (8.7.2, pinned per item by `descriptionHash`, each entry its own key): Quasit (pathfinder-bestiary) forms Bat (Echolocation 40 ft; Speed 15, fly 30; fangs +7 1d4-1 piercing; wing +7 agile 1d4-1 bludgeoning), Centipede (Speed 10, climb 10; mandibles +7 poison, 1 piercing + 1d4 poison), Toad (imprecise scent 30; Speed 5; jaws +7, 1 bludgeoning), Wolf (Medium; imprecise scent 30; Speed 40, climb 10; jaws +7 1d10-1 piercing plus Knockdown). Barrow Quasit (pfs-season-2-bestiary, its item has no rules): same forms and Speeds, attack +10, fangs 1d8 piercing, wing agile 1d6 bludgeoning, mandibles 2 piercing + 1d6 poison, toad jaws 2 bludgeoning, wolf jaws 2d6 piercing plus Knockdown. The worker re-reads every number from the real item before writing it.
- Greater Barghest (pathfinder-bestiary; also the plain Barghest shares the text, see Task 4): goblinoid form: loses jaws and claw Strikes, Small if a goblin, land Speed 20; wolf form: Speed 40 and jaws gain Knockdown (the system's `Effect: Wolf Shape`, bestiary-effects, rules BaseSpeed land 40 + GrantItem Knockdown + a jaws Note). One goblinoid form and one wolf form per individual.
- Kinzaruk (rage-of-elements-bestiary): Fold Form clones the system's `Effect: Fold Form` (bestiary-effects; ChoiceSet `fold-form` with nine choices, BaseSpeeds and `Strike` rules at attack +11, damage bonus +3; its Razor's Edge is +11, 1d10+3, so the attack bonus is unchanged); the form replaces all its own Strikes; returns on a second use of the action (Dismiss) or when it falls Unconscious.
- Darius (one-shot-bestiary/a-fistful-of-flowers): Metabolize Mutagen, 1 action, concentrate and manipulate; heals 2d6; requires his `Effect: Active Mutagen` (its rules: jaws and claw `Strike` rules, Athletics +2, AC -1, Reflex -2). Ending that effect removes jaws and claw, Athletics -2, AC +1 and Reflex +2 exactly as the text says. One-way, no Dismiss.
- `Strike` rule elements are allowed only inside an `assumeForm` step's `rules`/`forms` (never in `applyEffect`), with a validated shape: `{key:"Strike", slug, label, attackModifier, damage:{base:{damageType, dice, die, modifier}}, traits?, category?, range?}`; the rest of the closed `PROSE_EFFECT_RULE_KEYS` stays as is.
- `replacesStrikes`: `"all"` or a non-empty list of Strike slugs (`["jaws","claw"]`); anything else fails validation. A creature's own Strike = an action whose item is embedded on the actor; the form's `Strike` rules are synthetic and stay usable.
- Foundry 14 only. Deployment impact: `scripts/` and `data/`: world reload on the GM client after the update, no restart. Architecture impact: one new `scripts/form-strikes.mjs`, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL).

## Review Focus

- **Do `Strike` rules on a module-built effect make Strikes on an NPC?** The system's own `Effect: Fold Form` (applied to Kinzaruk) and Darius's `Effect: Active Mutagen` do exactly that, so it works for NPC actors. Task 2 Step 1 still checks live that the synthetic Strike appears in `actor.system.actions` and is rollable, before the entries depend on it.
- A deleted form effect, a stale record at load, Dismiss, combat end and Unconscious all give back the creature's own Strikes (Task 2 tests); no Strike is ever left dropped without a live record.
- Speeds: `BaseSpeed` can only raise or add a Speed, so a form's lower or missing Speeds need computed `FlatModifier` deltas (Task 1 `formSpeedRules`); a Toad Quasit must not keep fly 35.
- A form whose item text changed (hash mismatch) is disabled and reported, not guessed; a Barghest with no readable goblinoid form is not offered that form.
- Two forms never stack: entering another form leaves the first (`enterForm` already does), so Bat then Wolf has the Wolf's Strikes only.

## Planner findings

- **Sources of truth read at plan time (8.7.2 packs):** the Quasit's own item already carries system rules (a toggleable `change-shape` RollOption plus `Strike` rules predicated on it); they stay inactive unless the GM toggles it, so they do not collide with the module's effect. The Barrow Quasit's and Greater Barghest's items carry no rules, hence module-built rules. Monster Core's Barghest (humanoid/dog, rules already on the item) is a different text and stays unmodeled.
- **`replacesStrikes` is a filter, not an item mutation.** The creature's own Strike items are never deleted or disabled; `formRestrictsStrike` (`form-state.mjs:288`, reached through `strikeUsable`, `dungeon-combat.mjs:10372`) hides them while the record names them. Exit = record gone, so the spec's "restore by the same sweep as #1556" reduces to `currentForm`'s existing stale-record cleanup; no new sweep is written. A GM clicking an own Strike on the sheet is not blocked (same as the existing restrictions).
- **Per-form choice reuses the shape of #1701's per-option candidates, not its code** (`chooseOneEntries` builds debilitation save options). `buildNpcProseVocabulary` (`npc-prose-abilities.mjs`) emits one `npcSelf` prose candidate per form, `slug: "<item slug>:on:<formSlug>"`, `formSlug` on the candidate, the way Direct Halo emits one per square.
- **Barghest's form record.** Nothing on the actor says which goblinoid a given barghest is. The plan reads the flag `flags.pf2e-dungeon-crawl.changeShapeGoblinoid` (`"goblin" | "hobgoblin" | "bugbear"`, GM-set, like #1673's bond record); without it the goblinoid form is not offered (the spec's "not offered"), and the wolf form, which needs no individual data, is. Generated encounters do not set the flag today, so goblinoid form is practically GM-enabled until a follow-up sets it: flagged for the owner in the PR.
- **Metabolize Mutagen's "confronted by a stealthy party before he drinks" case is an encounter-start trigger, not an AI action,** so it is not modeled; a GM can delete the effect by hand for the same result. Left out and said so in the entry's `limitations` and the PR (owner may want a ticket).
- **Unconscious ends Fold Form** through the existing `createItem` hook (`module.mjs:1218`/`1222`): a new small handler `onFormConditionCreated(item)` ends the form when the created item is the `unconscious` condition and the record has `endsOnUnconscious: true`.
- **Ordering with other tickets:** this edits `data/npc-prose-abilities.json`, `scripts/npc-prose-table.mjs` and `tests/npc-transformation-coverage.test.mjs`, as #2082 does; and the transformation audit fixture regenerates in #1909's chain (#2081/#2082 first). Start only after #2082 has merged; the new entries turn their groups `table-clean` in the regenerated fixture, so if #1909's regeneration has not landed yet, the coverage test keeps the new keys tolerant exactly as #2082's Task 1 does and the worker lists them for the regeneration PR.

---

### Task 1: Table grammar and the pure helpers

**Files:**
- Create: `scripts/form-strikes.mjs`, `tests/form-strikes.test.mjs`
- Modify: `scripts/npc-prose-table.mjs` (validator: `forms`, `replacesStrikes`, `Strike` rule shape inside `assumeForm`, ops `heal` and `endEffect`, requirement `hasEffect:<slug>`), `data/schema/` prose schema if one exists for the table (the test file `ajvValidate` shows which), `tests/npc-prose-table.test.mjs`

**Interfaces:**
- Produces in `form-strikes.mjs`:
  - `isOwnStrike(actor, action): boolean` — true when `action.item` is an embedded item of `actor` (`actor.items.get(action.item.id) === action.item`); an unreadable action is `false` (fail open: never hide what cannot be identified).
  - `strikeReplaced(record, actor, action): boolean` — `record.replacesStrikes` is `"all"` or lists `action.item.slug ?? action.slug`, and `isOwnStrike`.
  - `formSpeedRules(actorSpeeds: {land:number, fly?:number, swim?:number, climb?:number, burrow?:number}, formSpeeds: same shape): rule[]` — `BaseSpeed` rules for speeds the form has above the actor's own (or the actor lacks) and `FlatModifier` (`selector: "<type>-speed"`, `type: "untyped"`, negative value) for every own Speed the form lowers or lacks; no rule when equal.
  - `expandForms(step, actor): { slug, name, step }[]` — the step's `forms` filtered by each form's optional `when: { flag, equals }` (read from the actor's module flags), each carrying a normal single-form `assumeForm` step (`base` or `rules`, plus the form's `replacesStrikes`, `restricts`, `suspends`, `selections`, `endsOnUnconscious`). A step with no `forms` expands to itself.
- Validator additions: `assumeForm.forms[]` entries need `slug`, `name`, exactly one of `base`/`rules`, optional `when`, `replacesStrikes`, `selections`; a step has exactly one of `forms` and its own `base`/`rules`. `heal`: `{ op:"heal", target:"self", formula:"2d6" }`; `endEffect`: `{ op:"endEffect", target:"self", slug }` (the effect's slug on the actor). Requirement regex gains `hasEffect:<kebab slug>`.

- [ ] **Step 1: Write failing tests:** `isOwnStrike` (embedded item true; synthetic item not on `actor.items` false; missing item false); `strikeReplaced` for `"all"`, a named list, a name not in the list, and a synthetic form Strike never replaced; `formSpeedRules` for Toad vs Quasit speeds (land 15, fly 35 to land 5: one FlatModifier -10 on land, one -35 on fly), Wolf (land 40 BaseSpeed, climb 10 BaseSpeed, fly -35), Bat (fly 30: -5), equal speeds no rules; `expandForms` with and without `when`; validator accepts a valid `forms` step and rejects: `replacesStrikes` of `"some"`, an empty list, a `Strike` rule in an `applyEffect` step, a `Strike` rule missing `attackModifier`, both `forms` and `rules`, `heal` with a non-dice formula, `hasEffect:Bad Slug`.
- [ ] **Step 2: Run** `npx vitest run tests/form-strikes.test.mjs tests/npc-prose-table.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers (pure, no Foundry globals) and the validator additions; extend the schema file in step.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1931: form grammar (forms, replacesStrikes, Strike rules) and pure helpers`.

### Task 2: Runtime: candidates, execution, Strike replacement, Unconscious

**Files:**
- Modify: `scripts/npc-prose-abilities.mjs` (one candidate per expanded form; `hasEffect` requirement), `scripts/npc-prose-execute.mjs` (assumeForm picks `candidate.formSlug`, builds `FlatModifier`/`BaseSpeed` deltas with `formSpeedRules` from the actor's current speeds, stores `replacesStrikes` and `endsOnUnconscious` on the record; ops `heal` and `endEffect`), `scripts/form-state.mjs` (`formRestrictsStrike` also true when `strikeReplaced`; `onFormConditionCreated`), `scripts/module.mjs` (call the new handler from the existing `createItem` registration; no new hook), `scripts/dungeon-combat.mjs` (pass `formSlug` through the prose candidate/dispatch; only if the dispatch drops unknown fields)
- Test: `tests/dungeon-combat-form-strikes.test.mjs` (new), `tests/npc-prose-forms.test.mjs` (new); existing `tests/npc-prose-turn-to-mist.test.mjs` and the form tests stay green

**Interfaces:**
- Consumes: Task 1's helpers and grammar.
- Produces: record fields `replacesStrikes`, `endsOnUnconscious`, `formSlug`; `formRestrictsStrike(actor, action)` unchanged signature, true also for a replaced own Strike; `onFormConditionCreated(item, deps): Promise<void>`.

- [ ] **Step 1: Live check, then write failing tests.** First, in a scratch world (or from the `Effect: Fold Form` on Kinzaruk), confirm a `Strike` rule from a module-built effect appears in `actor.system.actions` of an NPC and rolls; record the result in the PR (the system's own NPC effects already rely on it). Tests: one candidate per form (`:on:bat` .. `:on:wolf`), a form hidden by `when`, the record carries `replacesStrikes`, the creature's own `claw` action is unusable (`strikeUsable` false) while the form lasts and usable again after Dismiss, after the effect is deleted by hand (record read as stale and cleaned), and after combat end; the form's synthetic Strike stays usable; entering a second form replaces the first's rules; `heal` raises HP by the rolled amount (capped at max); `endEffect` removes the named effect and is a no-op when absent; `onFormConditionCreated` ends a form with `endsOnUnconscious` on an `unconscious` condition and ignores other conditions and forms without the flag.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-form-strikes.test.mjs tests/npc-prose-forms.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** as listed; the Speed deltas are computed once at assume time from `actor.system.attributes.speed` (`value`, `otherSpeeds`) and baked into the effect's rules.
- [ ] **Step 4: Run** the new tests plus `tests/npc-prose-turn-to-mist.test.mjs`, `tests/dungeon-combat-npc-prose-execution.test.mjs` (or the closest existing prose execution/form tests found by `grep -l assumeForm tests`). Expected: PASS.
- [ ] **Step 5: Commit** `#1931: forms replace Strikes and Speeds at runtime`.

### Task 3: Quasit and Barrow Quasit entries

**Files:**
- Modify: `data/npc-prose-abilities.json` (two entries: `change-shape|quasit`, `change-shape|barrow-quasit`), `tests/npc-prose-change-shape-quasit.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** each entry validates and is hash-pinned to the real item's `descriptionHash` (computed from the real 8.7.2 item, never copied from this plan); four forms each; Bat/Centipede/Toad/Wolf rules produce the Speeds, senses, size and `Strike` rules from Global Constraints (assert the Strike attack modifier, dice, die, modifier, damage type and traits per form; Centipede's extra poison damage as a `DamageDice` rule on `mandibles-damage`; Wolf's Knockdown as a `Note` or the system glossary item as the Quasit's own rules do); every form has `replacesStrikes: "all"`; the two creatures' entries differ in numbers; the transformation audit group for each hash is table-clean (tolerant until #1909 regenerates, as #2082).
- [ ] **Step 2: Run** `npx vitest run tests/npc-prose-change-shape-quasit.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Write both entries** (key, name, source, cost 1, requirements `[]`, one `assumeForm` step with the four `forms`, a Dismiss `dismissCost: 1` as the vampire entry, `limitations`, `summary`, `reviewer` quoting each form's numbers, `fixture`).
- [ ] **Step 4: Run** the new test and `npx vitest run tests/npc-transformation-coverage.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1931: Quasit and Barrow Quasit Change Shape`.

### Task 4: Greater Barghest entry

**Files:**
- Modify: `data/npc-prose-abilities.json` (`change-shape|greater-barghest`; the plain Barghest of the Bestiary carries the identical text, so it shares the entry if its hash matches, else gets its own), `tests/npc-prose-change-shape-barghest.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** forms `goblin` (when `changeShapeGoblinoid` equals goblin: `CreatureSize` sm, land Speed delta to 20, `replacesStrikes ["jaws","claw"]`), `hobgoblin` and `bugbear` (same without the size rule), `wolf` (base `Effect: Wolf Shape`, Speed 40; keeps its Strikes); no flag: only the wolf form is offered; an unknown flag value offers no goblinoid form; the Greater Barghest's jaws and claw are unusable in goblinoid form and usable in wolf form.
- [ ] **Step 2: Run** `npx vitest run tests/npc-prose-change-shape-barghest.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Write the entry** (real hash from the item).
- [ ] **Step 4: Run** it and `npx vitest run tests/npc-transformation-coverage.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1931: Greater Barghest Change Shape`.

### Task 5: Fold Form (Kinzaruk)

**Files:**
- Modify: `data/npc-prose-abilities.json` (`fold-form|kinzaruk`), `tests/npc-prose-fold-form.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** one form per `Effect: Fold Form` choice (ape, bear, bull, canine, cat, deer, frog, shark, snake; read from the 8.7.2 effect, not this plan), each `base: { pack: "pf2e.bestiary-effects", name: "Effect: Fold Form" }` with `selections: { "fold-form": <choice> }`, `replacesStrikes: "all"`, `endsOnUnconscious: true`, `dismissCost: 1`; the built effect keeps only that choice's BaseSpeed and `Strike` rules active (the ChoiceSet is baked, as Rushed Transformation's is); Razor's Edge is unusable while folded and usable after; falling Unconscious ends the form (Task 2's handler).
- [ ] **Step 2: Run** `npx vitest run tests/npc-prose-fold-form.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Write the entry.**
- [ ] **Step 4: Run** it and `npx vitest run tests/npc-transformation-coverage.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1931: Kinzaruk Fold Form`.

### Task 6: Metabolize Mutagen (Darius)

**Files:**
- Modify: `data/npc-prose-abilities.json` (`metabolize-mutagen|darius`), `tests/npc-prose-metabolize-mutagen.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** requirement `hasEffect:active-mutagen` (the effect's real slug, read from the item) gates the ability; steps `heal 2d6` then `endEffect active-mutagen`; with Darius's real item data, after the steps jaws and claw are gone, Athletics is 2 lower, AC 1 higher and Reflex 2 higher than before (compute from the effect's rules); a second use is not offered (no effect left); no Dismiss; the stealthy-party case is listed in `limitations` as not modeled.
- [ ] **Step 2: Run** `npx vitest run tests/npc-prose-metabolize-mutagen.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Write the entry.**
- [ ] **Step 4: Run** it. Expected: PASS.
- [ ] **Step 5: Commit** `#1931: Darius Metabolize Mutagen`.

### Task 7: Audit rows, architecture and release

**Files:**
- Modify: `tests/npc-transformation-coverage.test.mjs` and the prose/transformation audit expectations only where the new entries change a group from unmodeled to table-clean (list each in the PR; the fixture regeneration stays #1909's), `docs/architecture.md` (via `update-architecture-docs`), `module.json`

- [ ] **Step 1:** Run `npx vitest run`; fix only failures caused by this change (a count ratchet gets a `// #1931` comment).
- [ ] **Step 2:** Run `update-architecture-docs` (new `scripts/form-strikes.mjs` and its imports).
- [ ] **Step 3:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#1931: form swaps that replace Strikes and Speeds (vX.Y.Z)`; merge with `Refs #1931` and `Refs #1743`, no closing keyword; comment the PR's list of left-out rows (Monster Core Barghest, the other ~68 Change Shape stat blocks, the stealthy-party case) on #1931.

### Gate

- `npx vitest run` green. World reload (F5) on the GM client after the update; no restart.
- Live check by the verifier: a Quasit uses Change Shape into Wolf (Speed 40, climb 10, Medium, fangs gone, only the jaws Strike usable), Dismisses back and its claw returns; a Greater Barghest with the flag set to goblin loses jaws and claw and becomes Small, Speed 20; Kinzaruk folds into a bear and uses claw and jaws at +11, then drops back when knocked Unconscious; Darius Metabolizes his mutagen, heals, and loses jaws and claw.

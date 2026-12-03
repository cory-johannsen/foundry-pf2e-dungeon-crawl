# Transformation and Form-Change Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend #984's reviewed prose-ability table with a transform primitive built on PF2e effects and rule elements, a recorded **current form** (so an `inForm` requirement works), generated **Dismiss** entries, a Strike restriction for forms that can't attack, and a ranked audit that adds the clean transformation abilities by frequency -- starting with *Rushed Transformation*, *Revert Form* and *Crystalline Dust Form*.

**Architecture:** New `scripts/form-state.mjs` (the `flags.pf2e-dungeon-crawl.form` record: `currentForm`, `enterForm`, `leaveForm`). `scripts/npc-prose-table.mjs` gains three ops (`assumeForm`, `leaveForm`, `grantLinkedEffect`), wider allowed rule keys for form effects, and `inForm` / `notInForm` requirements; `scripts/npc-prose-execute.mjs` executes them and `scripts/npc-prose-abilities.mjs` generates Dismiss entries from the form record. Expiry/removal cleanup hooks the effect item's deletion. The Strike candidate builder consults the form's `restricts`. `tools/audit-transformations.mjs` classifies the "transformation" rows of the existing #984 audit fixture and a ratchet test guards the table.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 + PF2e 8.5 effect items and rule elements, Vitest, Node audit tool.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-transformation-abilities-design.md`

## Global Constraints

- **Texts to read first (Task 5 step 1):** the real items for *Rushed Transformation* (dragons, 3 actions, `occult polymorph`, once per hour: "reshapes the body into a generic humanoid figure with the effects of Humanoid Form, except it lasts 1 minute and no +4 Deception bonus; can Dismiss; leaves scraps of conjured flesh when it ends"), *Revert Form* (ugothol, free action, requirement "in an assumed form"; resumes true form and until the start of its next turn gains a +2 status bonus to attack rolls, damage rolls, saving throws and skill checks, linked `bestiary-effects` item "Effect: Revert Form"), *Crystalline Dust Form* (axiomite, 1 action, polymorph: cloud of crystalline dust, fly 40 ft, fits through tiny apertures like vapor form, can cast spells but can't make melee or ranged attacks, Dismiss returns to humanoid form). Read them from the #984 audit fixture `tests/fixtures/npc-prose-audit.json` (category `transformation`) or the pf2e packs; entries are matched by **name plus the description's fixture hash** (`matchProseEntry`), so a changed text disables exactly that entry.
- **Form record:** `flags.pf2e-dungeon-crawl.form = { slug, source, entryKey, effectUuid, enteredAtWorldTime, expiresAtWorldTime: number | null, dismissCost: 0 | 1, restricts: ("melee-attack" | "ranged-attack")[] }`. `currentForm(actor)` returns it only when the effect item `effectUuid` still exists on the actor (a record with no effect is treated as not in form and cleaned: `leaveForm`); `enterForm` and `leaveForm` are idempotent; entering a form while in one first leaves the old form (effect removed). `inForm` is true when a valid record exists; `inForm:<slug>` tests that form; `notInForm` is the negation.
- **Effects:** an `assumeForm` step builds a PF2e effect item from either `base: { pack, name }` (a spell-effect item such as `Spell Effect: Humanoid Form`, looked up by name in the pack index; missing -> entry not offered) with `removeRules: [{ key, selector }]` stripped (Rushed Transformation strips the Deception `FlatModifier`), or inline `rules` (Crystalline Dust Form: `BaseSpeed` fly 40, `CreatureSize` tiny); allowed keys extend `PROSE_EFFECT_RULE_KEYS` with `BaseSpeed`, `CreatureSize`, `ActorTraits`, `Weakness` (still closed; `BattleForm` is never allowed). The effect is tagged `agentSelfEffect` (#914) with a finite `durationSeconds` (Rushed Transformation 60) or none (unlimited until Dismiss/combat end), created through the existing `createTimedEffectFromRules`/`agentSelfEffectSource` machinery (**discover** which accepts a cloned compendium item with edited rules; use that).
- **Revert Form:** requirement `inForm`; steps: `leaveForm` (removes the current form effect and flag), then `grantLinkedEffect { uuid: <Effect: Revert Form> }` (created like #981's ally effects: tagged, origin the creature, ends at the start of its next turn via the effect's own duration); cost 0.
- **Dismiss entries:** while `currentForm(actor)` has `dismissCost` set, `buildNpcProseVocabulary` adds `{ type: "npcSelf", family: "prose", mode: "dismiss", slug: "<ability slug>:dismiss", cost: form.dismissCost, summary: "dismiss <form name>: return to true form" }` (hidden when the table entry's own Revert entry would do the same? no -- both may be offered; they differ in the +2 bonus). Executing it runs `leaveForm` and the side effects (scraps).
- **Scraps (Rushed Transformation):** whenever the form ends (expiry, Dismiss, Revert, combat end) post a public chat line "`<name>` leaves behind scraps of magically conjured flesh." once per form record (guard on the record). No token marker (planning-time decision: chat note only).
- **Strike restriction:** the form's `restricts` removes melee and/or ranged Strike candidates (spells remain): implement `formRestrictsStrike(actor, action)` and apply it where the module builds the ready Strike lists and `strikeUsable` callers (`dungeon-combat.mjs`, the `strikeUsable` sites added by #1051, `readyActions` assembly for `buildCandidateList`); the candidate context states "in dust form: cannot Strike" via a `formNote` string on the turn context entry the model sees (`agent-candidates.mjs`).
- **Cleanup:** the effect item's `deleteItem` (expiry or manual delete) calls `leaveForm` (+ scraps if the form had them); combat end removes tagged leftovers via the existing agent self-effect cleanup and clears the form flag; creating the effect fails -> no flag written and the action is unspent.
- **Frequency:** `frequency` stays on the item and is spent by the existing prose executor (`finish`).
- **Audit and growth:** `tools/audit-transformations.mjs` reads the `transformation` rows of `tests/fixtures/npc-prose-audit.json` (the #984 audit; no pack access needed), classifies each as `table-clean` (a spell-effect base or a short list of allowed rule elements captures it whole), `needs-battleform` or `unsupported`, ranks by `creaturesSharingName x encounterFrequency` (the same definition as #1048's plan: `data/creature-environments.json`; `any` counts as every environment), and writes `tests/fixtures/npc-transformation-audit.json`. **Planning-time cap:** this PR adds the three named entries plus up to **27** further `table-clean` rows in rank order (30 total); the remainder stay listed with reasons for a later batch. Each entry is hand-written data reviewed by the implementer against the real text (`reviewer` field names the book) -- the audit proposes, it does not generate.
- **Ratchet:** `tests/npc-transformation-coverage.test.mjs` asserts every `table-clean` row up to the cap has a matching table entry (by name + hash), the table never loses a transformation entry (`MIN_TRANSFORM_ENTRIES`, only increasing), and a deliberately stale hash disables its entry.
- **Out of scope:** `BattleForm` / wholesale stat-block replacement, player-character transformations, illusory disguises without mechanical change.
- **Architecture impact:** new modules `scripts/form-state.mjs` and `tools/audit-transformations.mjs`; run the `update-architecture-docs` skill in the same PR (Task 7).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side data and code; the audit is dev-only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.21 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A form whose effect item was deleted by hand (or expired) must read as "not in form" and be cleaned, not leave `inForm` true (Task 1/3 tests).
- Assuming a second form while in one removes the first effect and never stacks two (Task 1/3 tests).
- A creature in dust form is offered **no** Strike candidates but keeps its spells, and gets them back the moment the form ends (Task 4 test).
- Revert Form is not offered to a creature in its true form, and its +2 bonus ends at the start of its next turn (Task 2/5 tests).
- A changed compendium text (stale hash) disables only that entry and the creature simply isn't offered the ability (Task 5/6 test).

---

### Task 1: Form state

**Files:**
- Create: `scripts/form-state.mjs`
- Test: `tests/form-state.test.mjs` (new)

**Interfaces:**
- `currentForm(actor) -> record | null` (validates the effect item still exists via `actor.items.get(effectId)` / `fromUuidSync`-free lookup by the stored item id; stale -> `null`), `enterForm(actor, record) -> Promise` (leaves any existing form first), `leaveForm(actor, { reason } = {}) -> Promise<record | null>` (removes the effect item if present, unsets the flag, returns the removed record; idempotent), `formRequirementHolds(requirement, actor) -> boolean` for `inForm`, `inForm:<slug>`, `notInForm`, `formRestrictsStrike(actor, action) -> boolean` (`restricts` includes `melee-attack` for a melee action or `ranged-attack` for a ranged one).

- [x] **Step 1: Write failing tests** (fake actor with `getFlag/setFlag/unsetFlag`, `items`): enter/leave/idempotence; stale record (effect missing) -> `null` and cleaned; entering a second form removes the first effect; each requirement string; restriction by action kind.
- [x] **Step 2: Run** `npx vitest run tests/form-state.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/form-state.mjs tests/form-state.test.mjs
git commit -m "#1077: record and read an actor's current form"
```

---

### Task 2: Table and schema extension

**Files:**
- Modify: `scripts/npc-prose-table.mjs` (`PROSE_OPS`, `PROSE_EFFECT_RULE_KEYS`, `REQUIREMENT_RE`, `validateStep`, `validateProseEntry` for `transform` data), `data/npc-prose-abilities.schema.json`, `scripts/npc-prose-abilities.mjs` (`proseRequirementHolds` delegates `inForm*`/`notInForm` to `formRequirementHolds`)
- Test: `tests/npc-prose-table.test.mjs` (extend; the existing tests run the hand validator and the JSON schema over the shipped data)

**Interfaces:**
- New ops: `{ op: "assumeForm", slug, name, base?: { pack, name }, removeRules?: [{ key, selector }], rules?: [...], durationSeconds?: number, dismissCost?: 0 | 1, restricts?: [...], scraps?: boolean }` (exactly one of `base` / `rules`), `{ op: "leaveForm" }`, `{ op: "grantLinkedEffect", uuid }` (a `Compendium.pf2e.bestiary-effects.Item.<id>` uuid). Requirements regex accepts `inForm`, `inForm:<slug>`, `notInForm` in addition to the condition forms.
- Validators reject: both/neither of `base` and `rules`, a disallowed rule key (incl. `BattleForm`), `dismissCost` outside 0/1, non-bestiary-effects uuids, `restricts` values outside the closed list.

- [x] **Step 1: Write failing tests**: valid examples of each op pass both validators (hand + schema); each rejection above fails with a specific problem text; an entry using `inForm` validates; `proseRequirementHolds("inForm", actor)` delegates.
- [x] **Step 2: Run** `npx vitest run tests/npc-prose-table.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the validator and schema changes.
- [x] **Step 4: Run** `npx vitest run tests/npc-prose*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-prose-table.mjs scripts/npc-prose-abilities.mjs data/npc-prose-abilities.schema.json tests
git commit -m "#1077: transform ops, form requirements and rule keys in the prose table"
```

---

### Task 3: Execute forms; Dismiss entries; expiry cleanup

**Files:**
- Modify: `scripts/npc-prose-execute.mjs` (`runStep` ops, `finish` scraps/dismiss), `scripts/npc-prose-abilities.mjs` (`buildNpcProseVocabulary` generates Dismiss entries), `scripts/dungeon-combat.mjs` (`proseDeps` supplies `buildFormEffect`, `createLinkedEffect`; the combat-end cleanup calls `endForms`), `scripts/module.mjs` (`deleteItem` hook -> `onFormEffectDeleted`)
- Test: `tests/npc-prose-execute-form.test.mjs` (new), `tests/npc-prose-vocabulary-form.test.mjs` (new)

**Interfaces:**
- `assumeForm` step: build the effect (base clone with removed rules, or inline rules), tag, create on the actor, `enterForm(actor, { slug, source: item.name, entryKey, effectUuid, enteredAtWorldTime, expiresAtWorldTime, dismissCost, restricts })`; failure -> no flag, step reported failed, the action unspent (add `assumeForm` to `ABORTS_ACTION`).
- `leaveForm` step -> `leaveForm(actor)`; `grantLinkedEffect` -> create the tagged linked effect on the actor.
- `candidate.mode === "dismiss"` handled in `executeNpcProseCandidate`: `leaveForm`, scraps if the record's entry has `scraps`, usage text "returns to its true form", no frequency spend.
- `onFormEffectDeleted(item)` (GM client): if the deleted item is a recorded form effect, `leaveForm` + scraps; `endForms(combat)` at combat end for every combatant.
- `scraps` line: public chat once per record (`record.scrapsPosted` guard).

- [x] **Step 1: Write failing tests** (mocked deps): Rushed Transformation entry (base clone minus Deception rule, 60 s duration) creates the effect, writes the record, spends frequency; effect creation failure leaves no record and `performed: false`; Dismiss entry offered only while in form and with the right cost; Dismiss/expiry/combat end each clear the record and post scraps exactly once; Revert Form not offered out of form, offered in form, ends the form and creates the linked effect; assuming a second form removes the first effect.
- [x] **Step 2: Run** `npx vitest run tests/npc-prose-execute-form.test.mjs tests/npc-prose-vocabulary-form.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/npc-prose*.test.mjs tests/dungeon-combat*.test.mjs tests/form-state.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1077: execute transformations, Dismiss entries, scraps and expiry cleanup"
```

---

### Task 4: Strike restriction in forms

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the sites that assemble ready Strikes and the `strikeUsable` callers), `scripts/agent-candidates.mjs` (`formNote` in the context)
- Test: `tests/dungeon-combat-form-restriction.test.mjs` (new)

**Interfaces:**
- A Strike candidate/vocabulary source filters out any action for which `formRestrictsStrike(actor, action)` holds; spells, movement and the creature's other abilities are unaffected; `formNote: "in <form name>: cannot Strike"` appears in the candidate context entry for the actor while the restriction is active.

- [x] **Step 1: Write failing tests**: in dust form (`restricts` both) no melee or ranged Strike candidates and a ready spell candidate remains; after `leaveForm` the Strikes return; melee-only restriction keeps ranged Strikes; the context note text.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-form-restriction.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (discover every Strike-assembly site with `grep -n "strikeUsable\|a.type === \"strike\"" scripts/dungeon-combat.mjs`).
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/agent-candidates*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1077: forms can restrict Strikes (dust form cannot attack)"
```

---

### Task 5: The three named entries

**Files:**
- Modify: `data/npc-prose-abilities.json`
- Test: `tests/npc-transformation-entries.test.mjs` (new)

**Interfaces:** three table entries per real text variant (a separate entry for each distinct description hash among the creatures that carry the ability), each `{ key, name, source, cost, requirements, steps, limitations, summary, reviewer, fixture: { name, cost, descriptionHash } }` with the steps from Global Constraints (`assumeForm`, `leaveForm` + `grantLinkedEffect`, `assumeForm` with inline `BaseSpeed fly 40` and `CreatureSize tiny`, `restricts: ["melee-attack","ranged-attack"]`, `dismissCost: 1`).

- [x] **Step 1: Read** the real items (Rushed Transformation across the six dragons, Revert Form, Crystalline Dust Form) from the audit fixture or the packs, list the distinct hashes, and record each entry's `reviewer` note (book, what was verified: the linked effect id, rule elements, durations).
- [x] **Step 2: Write failing tests**: every shipped transformation entry validates (both validators); each real item matches its entry by hash and a one-character-edited copy is stale; `limitations` records anything not modeled (e.g. Humanoid Form's other effects that the cloned spell effect covers, the "fits through tiny apertures" note beyond size).
- [x] **Step 3: Run** `npx vitest run tests/npc-transformation-entries.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** the data entries.
- [x] **Step 5: Run** `npx vitest run tests/npc-prose*.test.mjs tests/npc-transformation-entries.test.mjs`. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add data/npc-prose-abilities.json tests/npc-transformation-entries.test.mjs
git commit -m "#1077: Rushed Transformation, Revert Form and Crystalline Dust Form entries"
```

---

### Task 6: Audit, ranked growth and ratchet

**Files:**
- Create: `tools/audit-transformations.mjs`, `tests/fixtures/npc-transformation-audit.json` (generated), `tests/npc-transformation-coverage.test.mjs`
- Modify: `data/npc-prose-abilities.json` (the additional entries), `tests/audit-transformations.test.mjs` (new)

**Interfaces:**
- `classifyTransformation(item) -> { cls: "table-clean" | "needs-battleform" | "unsupported", reason, proposal? }` (pure; `table-clean` only when every sentence maps to the closed vocabulary -- a spell-effect base or allowed rule elements, a duration, an optional Dismiss -- and the text contains no BattleForm-style stat replacement), `rankTransformations(rows, { environments }) -> ranked[]` (grouped by name+hash, `creaturesSharingName`, encounter frequency summed, `score` product, ties by name), CLI writes the fixture `{ source, counts, groups: [{ name, hash, cls, reason, score, creatures, proposal? }] }` deterministically (no timestamps).

- [x] **Step 1: Write failing tests**: classifier on inline snippets of each class (Humanoid Form-like, dust form, a battle-form-like "uses the statistics of", an unsupported prose); ranking order and tie-break; deterministic output; the coverage ratchet (every `table-clean` group within the cap has an entry, `MIN_TRANSFORM_ENTRIES` never drops, stale hash test).
- [x] **Step 2: Run** `npx vitest run tests/audit-transformations.test.mjs tests/npc-transformation-coverage.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the tool, generate the fixture, post the counts (per class, top 30) on the issue, hand-write the additional entries (rank order, cap 27 beyond the named three) and set `MIN_TRANSFORM_ENTRIES`.
- [x] **Step 4: Run** `npx vitest run tests/npc-*.test.mjs tests/audit-transformations.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add tools/audit-transformations.mjs tests data/npc-prose-abilities.json
git commit -m "#1077: transformation audit, ranked growth and coverage ratchet"
```

---

### Task 7: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [x] **Step 1:** Run the `update-architecture-docs` skill (new module `form-state.mjs` and its importers; the audit tool); add one sentence on the form record and the transform ops to the prose-table paragraph.
- [ ] **Step 2:** (deferred to the caller) Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [x] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [x] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1077: docs and version for transformation abilities"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A conspirator dragon uses Rushed Transformation: a humanoid-form effect (no Deception bonus) appears for a minute, a Dismiss option is offered, and when it ends (or is dismissed) the scraps line posts; frequency shows used. An ugothol in an assumed form offers Revert Form (free), reverts, and shows the +2 status bonus effect until its next turn; a creature in its true form is not offered Revert Form. An axiomite in dust form has fly 40 and is offered no Strikes but can still cast; Dismiss restores it.

## Self-review

- Spec coverage: form state and `inForm` predicates (Tasks 1-2); transform primitive on native effects/rule elements, no BattleForm (Tasks 2-3); the three named entries (Task 5); Dismiss generation, restricted Strikes, frequency, scraps (Tasks 3-4); error handling (missing base item, creation failure, expiry, manual effect deletion) (Tasks 1, 3); ranked audit and ratchet (Task 6); docs (Task 7).
- Deviations (planning-time): the audit reads the existing #984 audit fixture rather than rescanning packs; 30 entries (3 named + up to 27) per PR as a bounded first batch with the rest listed; scraps is a chat line, not a token marker; entries are per distinct description hash, hand-written from the audit's proposals.
- Names consistent: `form-state.mjs`, `currentForm`, `enterForm`, `leaveForm`, `formRequirementHolds`, `formRestrictsStrike`, `assumeForm`, `grantLinkedEffect`, `onFormEffectDeleted`, `endForms`, `classifyTransformation`, `rankTransformations`, `MIN_TRANSFORM_ENTRIES`.

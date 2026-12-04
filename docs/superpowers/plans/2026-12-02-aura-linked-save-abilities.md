# Aura-Linked Save Abilities (Focus Beauty, Focus Gaze) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the "already affected" save abilities run automatically: Medusa/Evangelist/Thanadaemon *Focus Gaze*, Giylea's *Focus Gaze* (counteracts a disguise), and the four nymph queens' *Focus Beauty* -- each rolls its save, applies the normal outcome, and applies a *greater* outcome when the target was already affected (a condition, or the queen's beauty aura), with once-per-turn-per-target limits, GM notes for unmodelable pieces, and a Dismiss for lasting beauty effects.

**Architecture:** A reviewed table `scripts/npc-aura-linked-abilities.mjs` (the #935 override-table pattern: matched by name + verified text, structured-cloned out) holds `priorState`, normal/`greater` blocks, `oncePerTurnPerTarget`, `counteract`, `dismissible`; a pure evaluator in `scripts/aura-linked-save.mjs` (`evaluatePriorState`, `pickBlock`, `oncePerTurnGuard`); `parseNpcAbility` (`npc-ability-parse.mjs`) returns the table's descriptor (instead of `reportOnly`) and the save executor `executeNpcAbilityCandidate` (`dungeon-combat.mjs`) runs the guard, the prior-state read, the counteract and the greater/normal outcome through the existing `applyOutcomeEffects`.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-aura-linked-save-abilities-design.md`

## Global Constraints

- **Existing facts (verified):** the #935 override table `NPC_ABILITY_OVERRIDES` (`scripts/npc-ability-overrides.mjs`) supplies an entry's `degrees`/`immuneSeconds`/`targetFilter`/`shape` while the save, DC, traits, cost, frequency come from the item's enrichers; an entry applies only while every `verifiedText` string is still in the item's plain text (`findNpcAbilityOverride(item, plainText, saveType)`, consumed at `npc-ability-parse.mjs` ~line 1042) and `tests/npc-ability-overrides.test.mjs` fails on text drift; `applyOutcomeEffects(ctx, effects)` (`save-outcome-effects.mjs`) is the effect applier; the save executor is `executeNpcAbilityCandidate(combat, combatant, candidate)` in `dungeon-combat.mjs` (~line 16931); the fixture rows are in `tests/fixtures/npc-save-ability-slice.json` (Focus Beauty: dryad queen DC 30, naiad queen DC 23, lampad queen DC 33, hesperid queen; Focus Gaze: Medusa, Evangelist, Thanadaemon, Giylea, Ostiarius/Augur/Eremite-style others stay `reportOnly`).
- **Table entry shape (spec):** `{ name, save, verifiedText[], descriptor }` (as #935) where `descriptor` adds `priorState`, `degrees` (normal), `greater: { failure, criticalFailure? }`, `oncePerTurnPerTarget`, `counteract?`, `dismissible?`; `OutcomeBlock` = #987's `{ none, conditions[], penalties[], durationSeconds, immuneSeconds, effects[] }` plus `gmNote?: string`. `priorState` = `{ kind: "condition", slug }` or `{ kind: "auraEffect", auraSlug: "nymphs-beauty" }` (source = the acting creature; matched on the aura effect's `origin`/module flag `auraSourceTokenUuid`).
- **Entries (reviewed against the real texts in the slice fixture; each `verifiedText` is a distinctive sentence from the text, `reviewer` comment names the book):**
  - *Medusa* Focus Gaze: Fortitude DC 25 vs petrifying gaze; normal: failure Slowed 1 (read the real normal degrees from the text); `priorState condition slowed`; greater failure: Petrified (permanent, `durationSeconds: null`; PF2e condition).
  - *Evangelist* Focus Gaze: Will DC 21; `priorState condition frightened`; greater failure: the evangelist is Concealed from the creature while it stays frightened -> an effect on the **target** noting `gmNote` ("evangelist is concealed from this creature while it remains frightened") because Concealed-from-one-creature is unmodelable; `immuneSeconds` until the evangelist's next turn start.
  - *Thanadaemon* Focus Gaze: conditional: if not already Frightened, Will DC 33 vs terrifying gaze (Frightened per text); if already Frightened, failure -> Fleeing 1d4 rounds (incapacitation: the existing incapacitation handling in the save pipeline applies; keep the trait from the item).
  - *Giylea* Focus Gaze: Will DC 37; `counteract: { rank: 8, modifier: 29, targets: "disguise" }`; `immuneSeconds: "untilSourceNextTurn"` (see below).
  - *Dryad Queen* Focus Beauty: normal failure applies the nymph's beauty aura effect; greater failure: marker effect `hostileActionBlock` against the queen, 1 hour, `gmNote` that enforcement is the GM's. *Naiad Queen*: greater failure: Blinded with an `untilVisionRestored` unlimited marker (GM removes), `dismissible: true`. *Lampad Queen* and *Hesperid Queen*: normal failure applies the aura; greater block is **gmNote only** (the real text, pending #1214).
  - Each queen: `oncePerTurnPerTarget: true`; the aura effect created by a failed save carries the queen as origin and `dismissible: true`.
  - **Discover** the exact normal-degree text for every entry and encode what the text says; an entry whose normal outcome is partly unparsable keeps only the pieces that map, with a `gmNote` for the rest (spec decision 3: this table is a scoped exception to #935's all-or-nothing `mode` rule; document that in the table's header comment and keep the rule intact everywhere else).
- **Prior state before the save:** `evaluatePriorState(target, priorState, source) -> boolean`: condition -> `target.actor.hasCondition(slug)` / the existing condition read helper (grep `hasCondition|getCondition` in `dungeon-combat.mjs`); auraEffect -> the target has an effect item with slug `auraSlug` whose origin is the source. An error -> `false` plus a GM whisper "prior-state lookup failed" (never apply a greater effect by mistake). Recorded on the use **before** rolling.
- **Once per turn per target:** state on the agent turn record: `usedOnTargets: { [abilityName]: string[] }` (**discover** the shape of `getAgentTurnState`/`setAgentTurnState` in `dungeon-combat.mjs`; add the field there with a default of `{}` and clear it at turn start). A repeat use on the same target the same turn is refused and reported ("already focused on X this turn"); the candidate list excludes targets already used (`oncePerTurnGuard(state, name, targetId)`).
- **Temporary immunity:** reuse #935's `immuneSeconds` window machinery; add the symbolic value `"untilSourceNextTurn"` resolved to "expires at the start of the source's next turn" (used by Giylea, Evangelist and Lampad per their texts) -- **discover** how #935 stores the window (grep `immuneSeconds` in `dungeon-combat.mjs`) and extend it minimally.
- **Counteract (Giylea):** before the save, if the target has a disguise/shape-change effect, `rollCounteract({ modifier: 29, dc: <that effect's DC>, counteractorRank: 8, targetRank: counteractRank(effect) })`; **discover** how to identify a disguise effect (PF2e effect items with the `polymorph`/`illusion` trait or slugs such as `spell-effect-disguise-*`; choose traits first, slugs second, record in a comment); none found -> a note and no counteract; success removes the effect item.
- **Dismiss:** `dismissible` aura effects carry `flags.pf2e-dungeon-crawl.dismissible = { sourceTokenUuid }`; AI candidate `dismissBeauty` (cost 1, concentrate) is offered only when the source has a live dismissible effect on an **ally or neutral** creature (ending an effect on an enemy would only help the enemy), as a pure `shouldDismiss(effect, source)`; plus a GM context action on the effect (reuse the effect-action mechanism #1095 discovers, or a chat-card button).
- **Hooks never throw into the combat turn**; a missing referenced entry/unparsable text keeps the ability `reportOnly` with the verbatim text whispered (existing behavior).
- **Referenced-entry resolver (spec):** the plan implements the **table-first** path: the resolver `resolveReferencedAura(actor, name)` looks for the creature's own aura item by name ("nymph's beauty" / the item whose slug is `nymphs-beauty`) to supply the aura effect rule elements for the *normal failure* application; if it is absent the aura is applied as a plain named marker effect and the GM is told. Full grammar-parsing of aura entries is not attempted (the table carries the reviewed outcomes).
- **Audit:** the golden audit gains an `auraLinked` counter and a list of `gmNote`d pieces (`tests/fixtures/npc-save-ability-slice.json` expectations: the nine named rows -> `auto`; Ostiarius/Augur/Eremite and other Focus Gaze rows stay as they are; a near-miss text stays `reportOnly`).
- **Out of scope:** #1214 (Lampad confusion rule, Hesperid departure), enforcing the Dryad block, prose interpretation, un-tabled creatures' aura abilities.
- **Architecture impact:** new modules `scripts/npc-aura-linked-abilities.mjs` and `scripts/aura-linked-save.mjs`, imported by `npc-ability-parse.mjs`/`dungeon-combat.mjs`; run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.26 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A failed save by a target that was **not** already affected gets the normal outcome and the aura applied, never the greater one; a prior-state lookup error behaves the same (Task 2 tests).
- A second Focus Beauty on the same target in the same turn is refused (and does not roll a save or spend the action), but a different target or the next turn works (Task 3 test).
- A critical success or success never applies the greater block, and a Thanadaemon incapacitation immunity still works (Task 2 test).
- Giylea with no disguise effect on the target still rolls the save and notes that nothing was countered (Task 3 test).
- An entry whose text drifted is disabled and the ability falls back to `reportOnly`, not a stale outcome (Task 1 test).

---

### Task 1: The reviewed table and its loader

**Files:**
- Create: `scripts/npc-aura-linked-abilities.mjs`
- Modify: `scripts/npc-ability-parse.mjs` (consult `findAuraLinkedAbility(item, plainText, saveType)` next to the #935 override lookup, ~line 1042; an entry yields a descriptor with `priorState`, `greater`, `oncePerTurnPerTarget`, `counteract`, `dismissible` passed through)
- Test: `tests/npc-aura-linked-abilities.test.mjs` (new), `tests/npc-ability-parse*.test.mjs` (extend; `ls tests | grep npc-ability-parse`), `tests/npc-save-outcome-audit*.test.mjs` / the slice fixture test (`grep -ln npc-save-ability-slice tests`)

**Interfaces:**
- `AURA_LINKED_ABILITIES` (frozen), `findAuraLinkedAbility(item, plainText, saveType) -> descriptor | null` (fresh copy; same matching contract as `findNpcAbilityOverride`), `auraLinkedAuditRows() -> [{ name, creatures, gmNotes }]`.

- [x] **Step 1: Write failing tests**: each named entry matches its real fixture item and returns a descriptor with the expected `priorState`, normal and greater blocks; changing one `verifiedText` string disables the entry (falls back to `reportOnly`); callers cannot mutate the table; a near-miss item with the same name but different text stays `reportOnly`; the golden fixture expectations move to `auto` for the nine rows.
- [x] **Step 2: Run** `npx vitest run tests/npc-aura-linked-abilities.test.mjs tests/npc-ability-parse*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (hand-write the entries against the fixture texts; add the reviewer comments).
- [x] **Step 4: Run** `npx vitest run tests/npc-aura-linked-abilities.test.mjs tests/npc-ability*.test.mjs tests/npc-save*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1097: reviewed table of aura-linked save abilities"
```

---

### Task 2: Prior state, greater-vs-normal outcome and notes

**Files:**
- Create: `scripts/aura-linked-save.mjs`
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcAbilityCandidate`: evaluate prior state before the save, choose the block, apply it, whisper `gmNote`s), `scripts/save-outcome-effects.mjs` (new marker kinds `hostileActionBlock` and `untilVisionRestored` through `createMarker`)
- Test: `tests/aura-linked-save.test.mjs` (new), `tests/dungeon-combat-npc-save-outcomes.test.mjs` (extend)

**Interfaces:**
- `evaluatePriorState({ target, priorState, source }) -> { affected: boolean, error?: string }`, `pickBlock({ descriptor, degree, affected }) -> OutcomeBlock | null` (greater only for `failure`/`criticalFailure` when `affected` and a greater block exists; else the normal degree block), `collectGmNotes(block) -> string[]`.

- [x] **Step 1: Write failing tests**: condition and aura predicates (right/wrong origin, missing effect, thrown error -> not affected + error string); `pickBlock` matrix (failure with/without prior state, success never greater, critical failure falls back to the failure greater block when no critical one is defined); executor (stubbed degrees): Medusa on a Slowed target petrifies on failure, not on an unaffected one (Slowed applied instead); queen failure without the aura applies the aura effect and with it applies the greater effect; notes whispered with the exact text; the marker effects are created; **regression**: abilities with no `priorState` run exactly as before.
- [x] **Step 2: Run** `npx vitest run tests/aura-linked-save.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/aura-linked-save.test.mjs tests/dungeon-combat*.test.mjs tests/save-outcome*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1097: apply the greater effect when the target was already affected"
```

---

### Task 3: Once-per-turn guard, temporary immunity and Giylea's counteract

**Files:**
- Modify: `scripts/aura-linked-save.mjs` (`oncePerTurnGuard`, `resolveImmuneUntil`, `findDisguiseEffect`, `runCounteractStep`), `scripts/dungeon-combat.mjs` (agent turn state `usedOnTargets`; candidate target filtering; executor wiring; the `"untilSourceNextTurn"` window)
- Test: `tests/aura-linked-save-turn.test.mjs` (new)

**Interfaces:**
- `oncePerTurnGuard(state, abilityName, targetId) -> { allowed: boolean }`, `recordUse(state, abilityName, targetId) -> state`, `resolveImmuneUntil(value, { combat, source }) -> { worldTime? , roundTurn? }`, `findDisguiseEffect(actor) -> effect | null`, `runCounteractStep({ source, target, counteract, deps }) -> { performed, removed, note }`.

- [x] **Step 1: Write failing tests**: second use same target same turn refused with no save rolled; different target allowed; cleared on the next turn; candidate list omits an already-used target; immunity `"untilSourceNextTurn"` set after the save and expiring at the source's next turn start; temporary-immune target not offered; Giylea counteracts a disguise effect (injected rng) and removes it on success, leaves it on failure, notes "nothing to counteract" without one, and still proceeds to the save.
- [x] **Step 2: Run** `npx vitest run tests/aura-linked-save-turn.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/aura-linked-save*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1097: once-per-turn limit, source-turn immunity and Giylea's counteract"
```

---

### Task 4: Dismiss for lasting beauty effects

**Files:**
- Modify: `scripts/aura-linked-save.mjs` (`shouldDismiss`, `dismissCandidates`, `executeDismiss`), `scripts/dungeon-combat.mjs` (candidate list + execute branch), `scripts/module.mjs` (GM action, reusing the effect-action mechanism discovered for #1095/#1096 if merged, else a chat-card button)
- Test: `tests/aura-linked-dismiss.test.mjs` (new)

**Interfaces:**
- `dismissCandidates(combatant, combat) -> candidate[]` (`{ id: "dismissBeauty", type: "dismissBeauty", cost: 1, effectIds, summary }`, offered per Global Constraints), `executeDismiss(combatant, candidate, deps) -> Promise<{ performed, text }>` (deletes the effects, announces, respects `concentrate`), `gmDismiss(effect)`.

- [x] **Step 1: Write failing tests**: candidate only for a Naiad-style `dismissible` effect on an ally/neutral target, never one on an enemy (dismissing would only help the enemy); executes and removes it; GM action removes any dismissible effect; non-dismissible effects untouched.
- [x] **Step 2: Run** `npx vitest run tests/aura-linked-dismiss.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/aura-linked*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1097: Dismiss for lasting aura effects"
```

---

### Task 5: Audit counters, docs and version

**Files:**
- Modify: the golden audit test/tool for save abilities (`grep -ln "npc-save-ability-slice" tests tools` for the owner; add the `auraLinked` counter and the `gmNote` list), `docs/architecture.md`, `module.json`

- [x] **Step 1:** Add the `auraLinked` counter and `gmNote`d pieces list to the audit output and assert both in its test.
- [x] **Step 2:** Run the `update-architecture-docs` skill (new modules and the `npc-ability-parse.mjs` import); add one sentence on aura-linked save abilities to the save-ability paragraph.
- [x] **Step 3:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [x] **Step 4: Run** the full suite `npx vitest run`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add docs/architecture.md module.json tests tools
git commit -m "#1097: audit counters, docs and version for aura-linked save abilities"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A medusa's Focus Gaze on a Slowed target petrifies on a failed save; on a non-Slowed target it Slows instead. A nymph queen's Focus Beauty applies the aura on the first failure and the greater effect on the second, and a second use on the same target in the same turn is refused. Giylea strips a disguise spell from the target. A Naiad Queen's Dismiss ends a lasting effect on an ally.

## Self-review

- Spec coverage: per-ability link and table with normal/greater blocks (Tasks 1-2); prior-state evaluation before the save and error default (Task 2); GM notes and the scoped all-or-nothing exception (Tasks 1-2); once-per-turn and immunity (Task 3); Giylea's counteract (Task 3); Dismiss (Task 4); referenced-entry resolver (table-first, deviation below); audit counters (Task 5); error handling and regression (Tasks 2-3).
- Deviations (planning-time): the referenced-entry resolver does not parse arbitrary aura entries -- the reviewed table is authoritative and only the aura item itself is read for its rule elements, with a plain marker fallback; Dismiss is offered only where it would help the AI (ally/neutral target); the `"untilSourceNextTurn"` immunity value extends #935's windows.
- Names consistent: `npc-aura-linked-abilities.mjs`, `AURA_LINKED_ABILITIES`, `findAuraLinkedAbility`, `auraLinkedAuditRows`, `aura-linked-save.mjs`, `evaluatePriorState`, `pickBlock`, `collectGmNotes`, `oncePerTurnGuard`, `recordUse`, `resolveImmuneUntil`, `findDisguiseEffect`, `runCounteractStep`, `dismissCandidates`, `executeDismiss`, `gmDismiss`, `shouldDismiss`, `resolveReferencedAura`, `usedOnTargets`, `hostileActionBlock`, `untilVisionRestored`.

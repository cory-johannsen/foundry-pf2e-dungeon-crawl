# Energy Ablation Spellshape Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI uses Energy Ablation (wizard 2 spellshape): a single `selfResistance` spellshape kind, pinned to the feat's text hash, applied after a successful energy-damage cast by copying the pack's Effect: Energy Ablation with the type and rank picks set.

**Architecture:** The seventh member of `MODIFICATION_KINDS` (six today, `scripts/spellshape-state.mjs:19`): `ENERGY_ABLATION_PIN_HASH` (like `CHAOTIC_SPELL_PIN_HASH`) in `classifySpellshape` yields `{ kind: "selfResistance", types: [the eight energy types], effectUuid }`; `validateModification`, `EXECUTABLE_KINDS` (`spellshape-pending.mjs:18`), `sameModification`, `describeModification` and `applies()` (`spellshape-pending.mjs:185`) learn it; `applyModificationToCast` (`spellshape-pending.mjs:241`) returns `{ selfResistance: { type, rank }, label }`; the spell executor creates the effect after a cast that started. The rank comes from #3337's cast stamp (`scripts/cast-derived-choices.mjs`, merged in #4037; `ENERGY_TYPES`, `lastCastFacts`, `dealtEnergy`) and the effect copy follows #3359's `applyChoice`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-energy-ablation-spellshape-design.md` (Refs #4038, #3337, #3359, #1120). It replaces the Energy Ablation section of `2026-12-26-cast-spell-derived-choices-design.md` (its `lastSpellCastInstead` mode); #3337's plan (`2026-12-26-cast-spell-derived-choices.md`) must therefore not be extended for Energy Ablation: Task 1 confirms what #4037 already allow-listed for the feat and removes any entry the new kind replaces.

**Depends on:** nothing unresolved: #3337's code is on `main`.

## Global Constraints

- **Text (pf2e 8.7.2):** Energy Ablation (wizard 2, spellshape, 1 action): "If your next action is to Cast a Spell that deals at least one type of energy damage (acid, cold, electricity, fire, force, sonic, vitality, or void), you gain resistance to an energy damage type of your choice equal to the spell's rank. The resistance lasts until the end of your next turn. You get the resistance regardless of whether or not your spell dealt damage."
- **The pack has the resistance:** `Effect: Energy Ablation` (feat-effects) has ChoiceSets `energyAblationType` and `energyAblationRank` and a `Resistance` rule using both; duration 1 round, expiring at turn end. The AI path copies it and sets the two picks; it builds no resistance by hand. **Pack discrepancy:** the feat's own `ItemAlteration` that links the effect to a spell card omits fire; the text is the source of truth, so the AI path includes fire. A player's fire cast getting no card link is outside this ticket (goes to the reporter).
- **Pin and kind:** the hash by a throwaway script from the pack text, never typed; a drifted text is ignored. One entry carrying the eight types, not eight entries.
- **selfEffect carve-out:** `scripts/feat-action-shapes.mjs:324` refuses a feat with a `selfEffect`; let this one pinned feat past it (by slug and hash), nothing else.
- **Which spells:** `applies()` keeps a spell candidate only when its `damageTypes` (Set or Array: Task 1) include one of the eight; a non-energy spell is filtered out. No damage has to land.
- **At cast time:** after a SUCCESSFUL cast (not a failed start: `spellshapeCastFailed`, `dungeon-combat.mjs:3741`, keeps the pending record and creates nothing), the executor creates the effect copy on the caster with type and rank set. Rank = the cast rank from #3337's stamp; a cantrip uses its auto-heightened rank.
- **Type pick (the specifier's call, flagged for the owner):** the energy type the opponents are most known to deal (counting their Strikes' and spells' damage types), ties by table order; with none known, the cast spell's own type.
- **Offer policy (the specifier's call, flagged for the owner):** offered only when a ready energy-damage spell candidate exists, at least 2 actions remain, and at least one opponent is known to deal an energy type; once per turn, as every spellshape.
- **Left out:** a player's casts; per-type entries; a `createChatMessage` cast-time hook.
- **Ratchet/audit:** the feat's audit row moves from "candidate: query" (Task 1 names the file); the stance-choice-review fixture is untouched unless Task 1 finds the feat there.
- Tests use made-up names. `dungeon-combat.mjs` frozen (#2388): the cast executor change lives in the spell executors (`combat-spell-executors.mjs`/`combat-strike-executors.mjs`, Task 1 names it); a one-line call there only if unavoidable, then the source-pin tests run. Agents never bump `module.json`.
- Architecture impact: none expected (existing modules; Task 2 checks imports). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| candidate `damageTypes` | Set vs Array on a ready spell candidate; rank | Task 1 |
| effect picks | the copy's `rulesSelections` once `energyAblationType`/`energyAblationRank` are set | Task 1 |
| cast options | where the executor consumes `applyModificationToCast`'s result | Task 1 |
| meta row | what `FEAT_STATE_META` needs for a new row | Task 1 |
| cast stamp | `rank` on #3337's stamp (`lastCastFacts`) | merged #4037 |

## Review Focus

- Energy spells (including a fire one) are kept; a non-energy spell is filtered out.
- A cast creates the effect with the chosen type and the cast rank and the resistance shows on the actor; a failed cast creates nothing and keeps the record.
- A heightened cast and a cantrip give their own ranks; the type pick follows the opponents' damage; a drifted text is ignored.
- The other six kinds, Chaotic Spell's table, and other spellshape feats are unchanged.

## File Structure

- Create `tests/energy-ablation-spellshape.test.mjs`, and `tools/gen-energy-ablation-pin.mjs` only if the pin is not a constant like `CHAOTIC_SPELL_PIN_HASH` (it is: a constant, generated once by a throwaway script).
- Modify `scripts/spellshape-state.mjs`, `scripts/spellshape-pending.mjs`, `scripts/feat-action-shapes.mjs`, the spell executor Task 1 names, the `FEAT_STATE_META` file, the feat's audit/allow-list row.

---

### Task 1: Live reads (read-only; the live part by the ops-verifier in the zz scratch scope)

**Files:** none; findings go in the PR body.

- [ ] **Step 1:** Read the live shape of a spell candidate's `damageTypes` and rank; how the effect copy's `rulesSelections` are stored once the picks are set; where the spell executor consumes the cast options (`grep -n "applyModificationToCast\|chaotic\|rider" scripts/combat-spell-executors.mjs scripts/combat-strike-executors.mjs`); what `FEAT_STATE_META` needs for a new row; whether #4037 added any Energy Ablation allow-list or fixture entry.

### Task 2: The kind, the executor and the policy

**Files:** the Modify list above, plus the test.

**Interfaces:**
- Produces: `ENERGY_ABLATION_PIN_HASH`; modification `{ kind: "selfResistance", types: string[], effectUuid: string }`; `applyModificationToCast` result `{ selfResistance: { type, rank }, label }`; `pickResistanceType(opponents, spell): string`; `createAblationEffect(actor, { type, rank }, deps): Promise<Item|null>`.
- Consumes: `ENERGY_TYPES`, `lastCastFacts` (`cast-derived-choices.mjs`); `applyChoice` (#3359); `spellshapeCastFailed`.

- [ ] **Step 1: Write the failing tests** (a live wizard with the real feat and spells): the Review Focus lines, plus the offer policy (no ready energy spell, under 2 actions, no known energy-dealing opponent: not offered).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/energy-ablation-spellshape.test.mjs tests/spellshape-state.test.mjs tests/feat-action-shapes.test.mjs` (name the spellshape tests that exist via `grep -ln "spellshape" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the signatures above in the files named; generate the hash by a throwaway script from the pack text.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), and the feat audit tests the grep finds. Expected: PASS.
- [ ] **Step 5: Architecture check** (`update-architecture-docs`): only if imports changed.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch wizard with Energy Ablation casts a fire spell: the resistance effect appears with the right type and the cast rank.
- [ ] **Step 7: Commit** `git commit -m "feat(#4038): Energy Ablation as a selfResistance spellshape"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: none expected, checked in Step 5.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: pin and kind (Task 2); the selfEffect carve-out; which spells; cast-time creation and failed-cast case; rank; type pick; offer policy; tests (Review Focus); Task 1's reads.
- Found beyond the spec: `MODIFICATION_KINDS` has six members today; #3337's code is merged, so no `blocked`, and the Energy Ablation section of its plan is superseded, so Task 1 removes any entry it added for the feat; the dispatch of the self effect lives in the spell executors, not `dungeon-combat.mjs`.
- Left to the live read: damageTypes shape, `rulesSelections`, the executor site.
- Types: `selfResistance`, `ENERGY_ABLATION_PIN_HASH`, `pickResistanceType`, `createAblationEffect` named the same in every task.

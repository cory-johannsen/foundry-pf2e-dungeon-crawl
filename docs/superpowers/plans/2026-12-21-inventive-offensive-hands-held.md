# The item:hands-held Atom and Admitting Inventive Offensive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI can use Inventive Offensive: the `item:hands-held` atom becomes readable, the feat is admitted with its trait lists filtered per weapon, and a new module ends the effect on the weapon's first damaging hit, on unwield and at combat end.

**Architecture:** Three layers. `scripts/feat-effect-choices.mjs` gets the atom (reader and a compendium-shape fallback) and a per-weapon trait filter. The allow-list entry and review row admit the feat. New leaf `scripts/inventive-offensive.mjs` owns the ending and the one-weapon rule.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-inventive-offensive-hands-held-design.md` (Refs #3360, #3214, #3334, #3348).

**Depends on:** #3348 (NPC skill rank "not met", plan `docs/superpowers/plans/2026-12-21-npc-skill-rank-source.md`, merged as a plan, code unmerged): without it the second-trait set's `gte skill:crafting:rank 4` throws for an NPC and the whole ChoiceSet is dropped. The ticket carries `blocked` until #3348's code merges.

## Global Constraints

- No invented rule: the atom follows pf2e's own formula (`handsHeld = carryType === "held" ? equipped.handsHeld ?? 1 : 0`, pf2e.mjs:47563; `item:hands-held:<n>` is emitted only when `> 0`).
- `scripts/dungeon-combat.mjs` is frozen (#2388): nothing there.
- `inventive-offensive.mjs` never imports `dungeon-combat.mjs`; hooks register through `safeRegister` in `scripts/module.mjs`.
- The effect is `endsWithCombat: true` (the allow-list flag), one weapon at a time.
- Agents never bump `module.json`. Deployment impact world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| item roll options | `item.getRollOptions("item")` is an Array holding `item:melee` and `item:hands-held:1` or `:2` for a held weapon; a non-held weapon has no hands-held option (missing means 0) | no `getRollOptions`; `system.equipped = { carryType, handsHeld? }` | pf2e.mjs:47563 (spec); `itemRollOptions` fallback |
| chosen weapon | the effect's `flags.pf2e.rulesSelections.inventiveOffensiveWeapon` is the weapon's item id (string); the pick `value` of the first set is `item.id` | n/a | pack rules `{item\|flags.system.rulesSelections.inventiveOffensiveWeapon}` |
| weapon traits | `item.system.traits.value` Array of strings (`trip`, `deadly-d8`, `versatile-p`) | same | pack |
| first-trait roll option | `rollOption: "inventive-offensive"` makes `inventive-offensive:<value>` after the first pick (`priorPicks`, #3214) | same | pack rules |
| damage card | `message.flags.pf2e.context.type === "damage-roll"` with options `item:type:weapon`/`item:type:melee`; the weapon item id from `message.item` / origin | n/a | `handleDamageRollForWound` (combat-leaves.mjs:3113) |

## Review Focus

- A weapon that already has `trip`: neither trait list offers `trip`; a weapon with `deadly-d10`: `deadly-d6` is dropped (the whole `deadly-*` family).
- A held two-handed weapon (`item:hands-held:2`) and a one-handed (`:1`) both qualify; a stowed weapon, a ranged weapon and an NPC melee with no `getRollOptions` behave as spec'd (compendium shape: `carryType "held"` gives `:1` when `handsHeld` is absent).
- An NPC: only the first trait pick (second set skipped by #3348); never a dropped ChoiceSet.
- A second use while the first effect exists: the first is deleted first (one weapon at a time), not stacked.
- A damaging hit by a different weapon, or by the same weapon on a fumbled/missed attack (no damage card): the effect stays.
- Unwield (`handsHeld` or `carryType` falling to 0) ends it; a re-hold later does not bring it back.

## File Structure

- Modify `scripts/feat-effect-choices.mjs`: `COMPARABLE_ATOMS`, `itemRollOptions`, the weapon-trait filter in `legalChoices`, the allow-list entry.
- Create `scripts/inventive-offensive.mjs`; modify `scripts/module.mjs` (import, `safeRegister`).
- Modify `tests/fixtures/stance-choice-review.json`, `tests/stance-choice-review.test.mjs`, `tests/choice-granted-item-effects-coverage.test.mjs`, `tests/feat-effect-choices.test.mjs`; create `tests/inventive-offensive.test.mjs`.
- Modify `docs/architecture.md` and the `GROUPS` entry in `tools/generate-architecture-graph.mjs`.

---

### Task 1: The `item:hands-held` atom

**Files:**
- Modify: `scripts/feat-effect-choices.mjs`
- Test: `tests/feat-effect-choices.test.mjs`

**Interfaces:**
- Produces: the comparable atom `item:hands-held` (reader returns the `:n` found; 0 when the options hold some `item:*` option but none for hands-held; throws when no item options were supplied at all); `itemRollOptions(item)` additionally returns `item:hands-held:<n>` for a held item and `item:melee` for a weapon with no `system.range`.

- [ ] **Step 1: Write the failing tests** (live shape: a weapon stub whose `getRollOptions("item")` returns `["item:melee", "item:hands-held:1"]`; compendium shape: `{ type: "weapon", system: { equipped: { carryType: "held", handsHeld: 2 }, range: null } }` and one with `carryType "stowed"`):
  - `testPredicate({ gt: ["item:hands-held", 0] }, new Set(["item:melee","item:hands-held:1"]))` true; with `:2` true; with only `item:melee` false; with an empty set throws.
  - `legalChoices` on the real Inventive Offensive pack effect (`it.skipIf(pf2e.missing)`) with a character owning one held and one stowed melee weapon (both shapes) offers only the held one in the first set; a ranged weapon is not offered.
  - `itemRollOptions` for the compendium shapes: held with `handsHeld 2` gives `item:hands-held:2`, held without `handsHeld` gives `:1`, stowed gives none.

- [ ] **Step 2: Run to verify failure**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/feat-effect-choices.test.mjs`
Expected: new cases FAIL.

- [ ] **Step 3: Implement** the atom in `COMPARABLE_ATOMS` with a reader that scans for `item:hands-held:(\d+)`, returns 0 if any option starts with `item:` and none matched, else throws "unreadable" (so a rule-level use on an actor's options, which have no `item:*`, still drops the ChoiceSet). Extend `itemRollOptions` with pf2e's formula and `item:melee`. Update the doc comment above `numericOptionReader`.

- [ ] **Step 4: Run to verify pass** (same command, plus `tests/choice-effect-code-groups.test.mjs`). Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/feat-effect-choices.mjs tests/feat-effect-choices.test.mjs
git commit -m "feat(#3360): the item:hands-held atom for ChoiceSet predicates"
```

### Task 2: Admit Inventive Offensive with per-weapon trait lists

**Files:**
- Modify: `scripts/feat-effect-choices.mjs`, `tests/fixtures/stance-choice-review.json`
- Test: `tests/feat-effect-choices.test.mjs`, `tests/stance-choice-review.test.mjs`, `tests/choice-granted-item-effects-coverage.test.mjs`

**Interfaces:**
- Consumes: Task 1's atom; `priorPicks` of `legalChoices` (#3214).
- Produces: allow-list entry `inventive-offensive` (`allowDays: false`, `requiresRaging: false`, `endsWithCombat: true`, `note`); config flag `dropWeaponTraits: true`; `traitFamily(trait): string` (`"deadly-d6"` gives `"deadly"`, `"versatile-p"` gives `"versatile"` is NOT used: only `deadly-*` and `fatal-*` collapse, every other trait is its own family).

- [ ] **Step 1: Write the failing tests:**
  - an allow-list entry exists with `endsWithCombat: true` and a note over 20 characters; the review row for Inventive Offensive moves from off to its route (see the fixture, #3334 group 1) and the `choice-granted-item-effects-coverage` REVIEWED map gains `"inventive-offensive": { effect: "Effect: Inventive Offensive", status: "supported" }`.
  - with the chosen weapon holding `trip` (`priorPicks: [{ ruleIndex: 0, value: <weapon id> }]`), neither the first nor the second trait set offers `trip`; a weapon with `deadly-d10` drops `deadly-d6`; a weapon with no listed traits keeps all eight values.
  - an NPC (marker from #3348) gets the first set only; a character with Crafting rank 4 gets both; the second set still hides the first pick (the pack's own `inventive-offensive:<value>` predicate).
  - `choiceCombinations` cap: the offered combination count stays at most `CHOICE_ENTRIES_PER_FEAT_CAP` after `restrictChoices` (the plan keeps the cap; the picker keeps the first eight).

- [ ] **Step 2: Run to verify failure**, **Step 3: Implement.** In `legalChoices`, after a set's options are computed and when `config?.dropWeaponTraits`, find the chosen weapon (the prior pick whose rule has `choices.ownedItems`, item looked up in `actor.items`) and remove options whose `traitFamily(value)` equals a family in the weapon's `system.traits.value`. Add the allow-list entry with note citing the text ("add up to two traits to a held weapon until it deals damage, you stop wielding it or the encounter ends"). Update the review row and the coverage map. **Step 4: Run** the three test files plus `tests/choice-effects-audit-ratchet.test.mjs` and `tests/scripts-parse.test.mjs`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/feat-effect-choices.mjs tests/fixtures/stance-choice-review.json tests/feat-effect-choices.test.mjs tests/stance-choice-review.test.mjs tests/choice-granted-item-effects-coverage.test.mjs
git commit -m "feat(#3360): admit Inventive Offensive with per-weapon trait lists"
```

### Task 3: The ending (`inventive-offensive.mjs`) and docs

**Files:**
- Create: `scripts/inventive-offensive.mjs`; Modify: `scripts/module.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`
- Test: `tests/inventive-offensive.test.mjs`

**Interfaces:**
- Produces: `inventiveEffectsOf(actor): item[]` (effects whose slug is `effect-inventive-offensive`, name `Effect: Inventive Offensive`); `chosenWeaponId(effect): string | null` (`flags.pf2e.rulesSelections.inventiveOffensiveWeapon`, read with the same fallback to `flags.system.rulesSelections` as #3214's tests); `endOnDamage(message, deps?)`, `endOnUnwield(item, changes, deps?)`, `replacePrevious(actor, keepId)`; `registerInventiveOffensiveHooks(): void`.

- [ ] **Step 1: Write the failing tests** (live-shaped: unlinked NPC actor, effect item with the rulesSelections flag, damage card with `context.type "damage-roll"` and the weapon item):
  - a damage card from the chosen weapon deletes the effect; from another weapon, or an attack card with no damage, leaves it.
  - `updateItem` on the chosen weapon with `system.equipped.carryType` going to `"stowed"` or `handsHeld` going to 0 deletes it; an unrelated field change does not.
  - `replacePrevious` called when a second effect is created deletes the older one on the same actor.
  - combat end: `endsWithCombat` is the allow-list flag, so `tests/combat-end-effect-guard.test.mjs` still passes; no extra hook is needed (state this in a comment).
  - Handlers run on the active GM client only, once per message id.

- [ ] **Step 2: Run to verify failure**, **Step 3: Implement** the module (leaf, imports `isActiveGmClient` from `combat-primitives.mjs`; reads `getFlag`-style, deletes through `effect.delete()`), register `createChatMessage`, `updateItem` and `createItem` (the replace) in `registerInventiveOffensiveHooks`, add `safeRegister("registerInventiveOffensiveHooks", ...)` beside the other leaf registrations in `module.mjs`. Whether the AI's own Strike damage posts a pf2e damage card the handler sees: the worker confirms with the ops-verifier in Step 5; if the AI path posts none, call `endOnDamage`'s logic from the existing own-damage seam in a leaf module, never in `dungeon-combat.mjs`.

- [ ] **Step 4: Run to verify pass**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/inventive-offensive.test.mjs tests/combat-end-effect-guard.test.mjs tests/feat-effect-choices.test.mjs tests/scripts-parse.test.mjs tests/socket-registration-ready.test.mjs`
Expected: PASS. Then the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the shared lock.

- [ ] **Step 5: Architecture docs** via the `update-architecture-docs` skill: a paragraph for `inventive-offensive.mjs` (never imports `dungeon-combat.mjs`; imports `combat-primitives.mjs`) and the `GROUPS` entry; do not edit the Mermaid block.

- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`).** A scratch fighter with a held weapon uses Inventive Offensive on it (weapon gains the trait), hits it (effect removed), and the AI-damage-card question above is answered; report `item.getRollOptions("item")` for a held weapon.

- [ ] **Step 7: Commit**

```bash
git add scripts/inventive-offensive.mjs scripts/module.mjs docs/architecture.md tools/generate-architecture-graph.mjs tests/inventive-offensive.test.mjs
git commit -m "feat(#3360): Inventive Offensive ends on the weapon's damaging hit, unwield and combat end"
```

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green; #3348's code is merged first.
- **Deployment impact:** world reload.
- Architecture: `docs/architecture.md` and `GROUPS` updated in the same PR (spec's Architecture impact).
- Ops-verifier live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: atom, 0-when-missing and compendium fallback (Task 1); admission, `endsWithCombat`, trait lists filtered per weapon by family (Task 2); the ending by damage, unwield and combat end, replacement (Task 3); review row (Task 2); tests as listed.
- Unresolved, owned by the live check: whether the AI's own Strike damage emits a pf2e damage card (it does for pf2e `strike.damage`; `handleDamageRollForWound` already reads such cards for AI Strikes, which is the evidence).
- Types: `traitFamily`, `chosenWeaponId`, `inventiveEffectsOf` named once and reused.

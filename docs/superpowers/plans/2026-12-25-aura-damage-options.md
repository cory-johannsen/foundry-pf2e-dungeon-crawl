# Aura Damage: Carry the `|options:` Tail of @Damage and @Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An aura whose pack text reads `@Damage[6d10[bludgeoning]|options:area-damage]` with `@Check[fortitude|dc:43|basic|options:area-effect]` parses (#3636, Avatar of Yig's Erosion Aura) and its sibling-linked basic damage forwards only the roll options the text states (#3635).

**Architecture:** One new Foundry-free leaf `scripts/damage-link-options.mjs` that reads the `@Damage` and basic `@Check` enrichers with an optional `|options:` tail; `parseErosionAura` (`iwr-adjustments.mjs`), `siblingDamageOf` (`npc-aura-linked-abilities.mjs`) and the two `npc-move-parse.mjs` patterns call it; `basicDamage` gains `rollOptions`, which `applyAuraBasicDamage` forwards to `applyBasicSaveDamage`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-23-aura-damage-options-design.md` (Refs #3635, #3636, #3385, #1795).

**Depends on:** nothing unmerged: PR #3632 (#3385) has merged. Its `applyAuraBasicDamage` (`dungeon-combat.mjs:16222`) now calls `applyBasicSaveDamage(roll, outcome, target)` with no options and a comment that #3635 carries them, so there is no unconditional `area: "emanation"` call to replace.

## Global Constraints

- **Pack text decides (read from the pack, never from memory):** Guthallath's Erosion Aura reads `@Damage[6d6[bludgeoning]]` (no tail); Avatar of Yig's (`vaultlines-bestiary/chapter-9-rotten-to-the-core/avatar-of-yig.json`) reads `@Damage[6d10[bludgeoning]|options:area-damage]` and `@Check[fortitude|dc:43|basic|options:area-effect]`.
- **The leaf's grammar (everything else stays strict and fails closed):** `@Damage[<formula>[<type>](|options:<o1,o2…>)?]` (one dice term with an optional `+/-N`, one lowercase damage type; formula in parentheses allowed as `npc-move-parse.mjs` does at ~897) and `@Check[(fortitude|reflex|will)|dc:N|basic(|options:…)?]`. An `options:` tail with an empty list, a second `|options:`, or an unknown extra segment returns null. Options are trimmed, deduplicated and returned in text order.
- **`options:area-effect` on the `@Check` is parsed so the pattern matches, not forwarded** to `applyBasicSaveDamage` (it is a save option; `resolveBaseSave` at `npc-aura-linked-abilities.mjs:799` already filters it). Task 3 verifies live that pf2e's save roll reads it from the text.
- **Pass only what the text says:** `applyAuraBasicDamage` forwards `basic.rollOptions` and never adds `area-damage` itself; `areaDamageOptionsFor` (`area-damage-option.mjs`) is unchanged and is not used for this path. An aura with no tail yields `rollOptions: []` (Guthallath behaves as before).
- `dungeon-combat.mjs` is frozen (#2388): one line only (`applyAuraBasicDamage`'s call). Source-pin tests `readFileSync` it: run them after the edit. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| aura text | `item.system.description.value` an HTML string (live and compendium alike) | same | pack read at planning; `erosion-aura.test.mjs` fixtures |
| `basicDamage` | `{ formula, damageType }` today (`siblingDamageOf`, `npc-aura-linked-abilities.mjs:736`); gains `rollOptions: string[]` | n/a | npc-ability-parse.mjs:1142 |
| `parseErosionAura` result | `{ radiusFeet, damage: "6d6[bludgeoning]", save, dc }`; gains `rollOptions` | n/a | iwr-adjustments.mjs:27 |
| erosion damage call | `applyBasicSaveDamage(roll, outcome, creature, bearer, { rollOptions: areaDamageOptionsFor({ item }) })`: the item text is read already | n/a | dungeon-combat.mjs:6806 |
| `applyBasicSaveDamage` | 5th arg `{ bypass, skipIWR, rollOptions: string[] | null, iwrBypass }` | n/a | dungeon-combat.mjs:10815 |

## Review Focus

- Guthallath's text (no tail) yields no options and still parses exactly as before; `tests/erosion-aura.test.mjs` keeps passing unchanged.
- Yig's text parses (#3636) and its damage rolls with the `area-damage` option, so an area-damage weakness or resistance applies.
- A malformed tail (`|options:` empty, a stray segment, an unclosed bracket, a second `@Damage` in a different shape) returns null, never a guessed value.
- A multi-option tail (`options:area-damage,sinful-bite`) keeps both; a tail on a `@Check` that carries `area-effect` does not leak into the damage options.
- An aura-linked ability whose sibling damage has a tail forwards it; one without forwards `[]` (or nothing), never `area-damage` invented.
- The `npc-move-parse.mjs` charge and strafe patterns still treat a sentence outside their grammar as unparsed.

## File Structure

- Create `scripts/damage-link-options.mjs`, `tests/damage-link-options.test.mjs`, `tests/aura-damage-options.test.mjs`.
- Modify `scripts/iwr-adjustments.mjs`, `scripts/npc-aura-linked-abilities.mjs`, `scripts/npc-move-parse.mjs`, `scripts/dungeon-combat.mjs` (one line), `tests/erosion-aura.test.mjs` (Yig case), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: The leaf, `parseErosionAura` and the move-parse patterns (#3636)

**Files:** Create `scripts/damage-link-options.mjs`, `tests/damage-link-options.test.mjs`; Modify `scripts/iwr-adjustments.mjs`, `scripts/npc-move-parse.mjs`, `tests/erosion-aura.test.mjs`; Test `tests/npc-move-parse.test.mjs`.

**Interfaces:**
- Produces: `parseDamageLink(text): { formula: string, damageType: string, rollOptions: string[] } | null` (the FIRST `@Damage` enricher of `text` that fits the grammar; null otherwise); `parseBasicCheckLink(text): { save: "fortitude"|"reflex"|"will", dc: number, options: string[] } | null`; `DAMAGE_LINK_PATTERN` and `BASIC_CHECK_LINK_PATTERN` (the two global regexes, exported so `npc-move-parse.mjs` reuses them).
- Consumes: nothing (a leaf; it imports nothing and never `dungeon-combat.mjs`).

- [ ] **Step 1: Write the failing tests:** `parseDamageLink` on Guthallath's real HTML returns `{ formula: "6d6", damageType: "bludgeoning", rollOptions: [] }`; on Yig's real HTML returns `rollOptions: ["area-damage"]`; `options:area-damage,sinful-bite` returns both in order; a duplicated option is returned once; `|options:` empty, `|options:a|options:b`, an unclosed bracket and a multi-term formula (`2d6+1d4`) return null. `parseBasicCheckLink` on Yig's `@Check[fortitude|dc:43|basic|options:area-effect]` returns `{ save: "fortitude", dc: 43, options: ["area-effect"] }`; a non-basic check returns null. `parseErosionAura(yigItem)` (fixture = Yig's real description HTML) now returns `{ radiusFeet: 120, damage: "6d10[bludgeoning]", save: "fortitude", dc: 43, rollOptions: ["area-damage"] }` (replaces the `toBeNull()` at `erosion-aura.test.mjs:172`); Guthallath's result gains `rollOptions: []` and is otherwise equal. `npc-move-parse.mjs`: a Flaming Strafe-style text with `@Damage[6d6[fire]|options:area-damage]` parses to the same plan as without the tail; a malformed tail leaves the ability unparsed.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/damage-link-options.test.mjs tests/erosion-aura.test.mjs tests/npc-move-parse.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf; in `parseErosionAura` replace the two literal patterns (`iwr-adjustments.mjs:30-31`) with the leaf calls and return `damage: ${formula}[${damageType}]` (the existing string form) plus `rollOptions`; in `npc-move-parse.mjs` change the `@Damage[...]` patterns at ~839 and ~897 to accept an optional `(?:\|options:[^\]|]*)?` tail via the leaf's exported pattern, dropping the tail from the flattened text and keeping everything else strict.
- [ ] **Step 4: Run to verify pass:** the same files plus `tests/iwr-adjustments.test.mjs`, `tests/iwr-adjustments-view.test.mjs`, `tests/npc-move-parse-coverage.test.mjs`, `tests/npc-move-parse-optional-strike.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3636): the aura damage patterns accept the options tail"`.

### Task 2: Carry the options to the sibling-linked basic damage (#3635)

**Files:** Modify `scripts/npc-aura-linked-abilities.mjs` (`siblingDamageOf`), `scripts/dungeon-combat.mjs` (`applyAuraBasicDamage`, one line), `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/aura-damage-options.test.mjs`, extend `tests/npc-aura-linked-abilities.test.mjs`.

**Interfaces:**
- Consumes: `parseDamageLink(text)` (Task 1).
- Produces: `basicDamage: { formula, damageType, rollOptions: string[] }` from `siblingDamageOf`; `applyAuraBasicDamage(basic, outcome, target)` passes `{ rollOptions: basic.rollOptions ?? [] }` as `applyBasicSaveDamage`'s options argument (a call with an empty list equals today's behaviour).

- [ ] **Step 1: Write the failing tests:** `siblingDamageOf` (export it for the test, or test through `resolveSiblingCheck`) on Yig's sibling aura returns `rollOptions: ["area-damage"]`; on a sibling with no tail returns `rollOptions: []`; the unreadable-damage path still returns null (`siblingNoDamage`). A source-pin test on `dungeon-combat.mjs` asserts `applyAuraBasicDamage` passes `basic.rollOptions` and does not contain `area-damage` or `"emanation"`. Run `applyAuraBasicDamage` through an injected `applyBasicSaveDamage` spy where the module allows it (else the source pin carries it): a descriptor with options forwards exactly them; one without forwards `[]`.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/aura-damage-options.test.mjs tests/npc-aura-linked-abilities.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement:** `siblingDamageOf` uses `parseDamageLink` on each sibling's text and returns `{ formula, damageType, rollOptions }` (the leaf's one-term formula grammar must still accept what `#1795` accepted: `2d6`, `(3d8+6)` is NOT needed; keep the existing lowercase-hyphen damage-type set); the one line in `applyAuraBasicDamage` (`dungeon-combat.mjs:~16230`): `await applyBasicSaveDamage(roll, outcome, target, null, { rollOptions: basic.rollOptions ?? [] });` (replacing the "not-area ... (#3635)" comment).
- [ ] **Step 4: Run to verify pass:** the two files, `tests/aura-linked-*.test.mjs`, `tests/npc-aura-*.test.mjs`, `tests/area-damage-option.test.mjs`, the `dungeon-combat.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS. Also list the other `@Damage` consumers in the PR body (`grep -rn "@Damage\[" scripts`): this plan changes none beyond the four above.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the leaf imported by `iwr-adjustments.mjs`, `npc-aura-linked-abilities.mjs` and `npc-move-parse.mjs`, importing nothing (no cycle); prose beside the #1795 / #979 paragraphs and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Commit** `git commit -m "feat(#3635): the sibling-linked aura damage carries the text's options"`.

### Task 3: Live check

**Files:** none.

- [ ] **Step 1: Ops-verifier (zz scratch scope, `noRewards`, `holdAi`; read-only first):** read the live save roll's options for a Yig `@Check[...|options:area-effect]` (does pf2e take `area-effect` from the text, so nothing needs forwarding); then with a scratch Avatar of Yig and a scratch creature with area-damage resistance in its aura at turn start: the erosion damage applies (parse no longer null) and the area-damage resistance reduces it; a Guthallath scratch behaves as before.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3); both tickets go to `verification`.

## Self-review

- Spec coverage: the leaf and grammar (Task 1); `parseErosionAura` and the two move-parse patterns (Task 1, #3636); `rollOptions` on `basicDamage` and the forwarding (Task 2, #3635); `area-effect` parsed not forwarded and verified live (constraint, Task 3); the five spec tests (Tasks 1-2); the scan of other consumers (Task 2 Step 4).
- Found beyond the spec: the Erosion Aura turn-start damage (`applyErosionAuraTurnStart`) already reads the item text through `areaDamageOptionsFor({ item })`, so for Yig only the parse (#3636) was missing; the `applyAuraBasicDamage` gap (#3635) is the sibling-linked path through `siblingDamageOf`, which has its own pattern. PR #3632 has merged and left no unconditional `area` call to replace.
- Left to code reads at implementation: the exact `npc-move-parse.mjs` replacement regexes (the two patterns differ: a multi-part list at ~839, a parenthesised single term at ~897) and whether `siblingDamageOf` is test-reachable without an export.
- Types: `parseDamageLink`, `parseBasicCheckLink`, `rollOptions` and `basicDamage` are named the same in every task.

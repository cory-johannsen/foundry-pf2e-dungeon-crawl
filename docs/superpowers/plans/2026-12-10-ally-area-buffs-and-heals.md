# Buffs and Heals for Allies in an Area Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI actors use Dire Warning, No Quarter!, Battle Cry, Reminder of Doom, Call to Action, Call to Blood, Lantern of Hope, Recount Epic, Enraging Whistle, Inspired Recitation and Healing Pulse.

**Architecture:** A reviewed table `data/npc-ally-area-effects.json` (pinned per item by `descriptionHash`) whose entries produce the existing `allyEffectArea` descriptor (`{ family, params: { shape: "emanation", distanceFeet, includeSelf, filters, effectUuid }, conditions: [] }`), so `resolveAllyBuffTargets`, the candidate builder (`dungeon-combat.mjs` near line 9047) and `applyNpcAllyEffect` (near line 20868) carry them unchanged. The table is consulted in `parseSelfAbility` (`npc-self-parse.mjs:575`) before the regex parser, by name and hash. Three new filter types are added to `allyMatchesBuffFilter` (`dungeon-combat.mjs:8163`); two optional entry extras (`immunityWindow`, `heal`) are handled in the executor.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-ally-area-buffs-and-heals-design.md` (#1758)

## Global Constraints

- Eleven abilities; each entry has the radius, `includeSelf`, filters, the linked effect and optional extras, pinned by `descriptionHash` (a changed description disables the entry). The regex parser is unchanged; the table wins by name and hash.
- New filter types, evaluated in `allyMatchesBuffFilter`, unreadable data means false: `hears` (reuses `hearsAndUnderstands`, `scripts/hear-and-understand.mjs:13`; Battle Cry, Recount Epic), `alignmentTrait` (Lantern of Hope's "good allies"), and a named-trait group read from the ally's traits (Call to Action's guild member). `levelAtMost` already exists (No Quarter!). If the guild-member group is not readable from traits, that entry is left out and listed in the audit.
- Inspired Recitation: the linked effect carries `TempHP`; after an ally benefits it gets an `abilityImmunity` window (#1056) for the ability.
- Healing Pulse: a heal of 5d8 to the turtle and each living ally within 10 ft, including those normally immune to electricity, a 1-minute self-lockout and a temporary-immunity window.
- Completeness rule: an entry is accepted only when its linked effect plus its own fields cover every benefit in the text; anything else is left out and listed in the audit with the missing part.
- Effects keep the ally-buff path's tagging (`agentSelfEffect`) and combat-end cleanup; unlimited-duration effects (Lantern of Hope) are swept at combat end as in #981.
- Not here: Song of the Skies and Living Shields (#1945); Stay in the Fight!, Cleansing Earth, Prepare Fangs, Body Shield, Bark Orders, Call Dancers (#1946); Inspiring Display (#1759).
- Each offered entry is described to the model with its radius, filters and the allies it would affect; the rows leave `unmodeledTarget`; the audit fixture fails on a new unreviewed variant.
- Foundry 14 only. Deployment impact: none.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Table loader is a new file:** `scripts/npc-ally-area-table.mjs` (pure: `validateAllyAreaTable`, `loadAllyAreaTable`, `getAllyAreaTable`, `setAllyAreaTable`, `allyAreaEntryFor(item, table)`, `descriptorFromEntry(entry)`), following `npc-prose-table.mjs` (`descriptionHash` export at line 36, reused rather than copied). `npc-self-parse.mjs` imports it, so Task 4 runs `update-architecture-docs`. Architecture impact: one new `scripts/` file and one import edge.
- **Hash source:** `descriptionHash(item.system.description.value)` from `npc-prose-table.mjs`; the table entry stores the 14-hex hash.
- **Descriptor extras:** the descriptor's `params` gain optional `immunityWindow: { seconds }` and `heal: { formula, includeSelf, ignoreImmunity: true }`. A table entry with a `heal` is dispatched to `applyNpcAllyEffect`'s new heal step (not a new family), so a descriptor with only `effectUuid` behaves exactly as before.
- **`hears` filter:** `{ type: "hears" }` is evaluated with the same inputs as the `hearCommandQuickened` branch of `resolveHearCommandTargets` (`dungeon-combat.mjs:8316`: distance, `actorIsSilenced(user)`, user and ally languages, ally Deafened) but with `rangeFeet` = the descriptor's `distanceFeet`; the filter function needs the combatant (for distance), so `allyMatchesBuffFilter` gains an optional fourth argument `ctx = { combatant, ally, gridSize, gridDistanceFt }` passed from `resolveAllyBuffTargets`. Existing callers pass nothing and are unchanged.
- **`alignmentTrait`:** reads the ally's alignment traits (`good`) from `system.traits.value`; PF2e remaster NPCs may carry none, in which case the filter is false and the worker lists Lantern of Hope's affected set limits in the PR.
- **Immunity window** reuses the #1056 flag `abilityImmunity[slug] = worldTime + seconds` written at `dungeon-combat.mjs:21065`, and `resolveAllyBuffTargets` skips allies with an unexpired window via the existing `hasAbilityImmunity` (`:8229`) when the descriptor has `immunityWindow`.
- **Healing Pulse heal** reuses `applyNpcSelfHeal`'s roll-and-`applyDamage({ damage: -total })` mechanics (`dungeon-combat.mjs:20996`) once per target, with the actor's electricity immunity bypassed by healing, which PF2e applies as healing and not damage; the worker confirms that against the real ability text. The 1-minute self-lockout is the existing `setAbilityRecharge`/frequency path, or the `abilityImmunity` flag on the turtle itself if the item has no recharge field.

## Review Focus

- An ally outside the radius or without line of sight, one that does not hear (Deafened, no shared language, caster Silenced): excluded.
- Unreadable languages, conditions or traits: the ally is excluded, never included by guess.
- A changed description for any of the eleven: that entry alone is disabled and the regex parser result (if any) applies.
- An entry the table lists as complete but whose linked effect lacks a benefit named in the text is rejected by the validator and listed in the audit.
- Inspired Recitation to an ally inside an unexpired window: not given again; after the window: allowed.
- Healing Pulse never heals past max HP; heals a lightning-immune ally; a dead or dying ally is excluded.
- Existing allyEffectArea abilities (Dero and others from #981) still match through the regex path with identical descriptors.

---

### Task 1: Table module, schema and audit fixture

**Files:**
- Create: `scripts/npc-ally-area-table.mjs`, `data/npc-ally-area-effects.json`, `data/schema/npc-ally-area-effects.schema.json`, `tests/fixtures/npc-ally-area-slice.json` (the real items), `tests/fixtures/npc-ally-area-audit.json`
- Test: `tests/npc-ally-area-table.test.mjs`, `tests/npc-ally-area-audit.test.mjs`

**Interfaces:**
- Produces: `validateAllyAreaTable(raw): { entries, problems }`, `loadAllyAreaTable()`, `getAllyAreaTable()`, `setAllyAreaTable(entries)`; `allyAreaEntryFor(item, table): entry | null`; `descriptorFromEntry(entry): { family: "allyEffectArea", params, conditions: [] }`. Entry: `{ key, name, descriptionHash, distanceFeet, includeSelf, filters: [{ type, value? }], effectUuid, immunityWindow?: { seconds }, heal?: { formula, includeSelf, ignoreImmunity }, heldBy: [] }`.

- [ ] **Step 1: Write failing tests:** every real item in the slice matches its entry and a one-word change does not; `descriptorFromEntry` equals the regex parser's descriptor shape for an entry that mirrors an existing ability; the validator rejects an unknown filter type and an entry with no `effectUuid` and no `heal`; the audit test fails for an unreviewed variant and lists the entries left out with the missing part.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-ally-area-table.test.mjs tests/npc-ally-area-audit.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Build the slice and the table from the pf2e packs (pinned 8.7.2, see #1909), checking each linked effect's rule elements against the completeness rule.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/npc-ally-area-table.mjs data tests
git commit -m "feat: reviewed ally-area effect table (Refs #1758)"
```

### Task 2: Parser precedence and the new filters

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (`parseUnsafe`: consult `allyAreaEntryFor` before the ally-area regexes), `scripts/dungeon-combat.mjs` (`allyMatchesBuffFilter` gains `hears`, `alignmentTrait` and the named-trait group, plus the optional `ctx` argument; `resolveAllyBuffTargets` passes it and honors `immunityWindow`)
- Test: `tests/npc-ally-area-parse.test.mjs`, `tests/dungeon-combat-ally-area-filters.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1. Produces: `allyMatchesBuffFilter(filter, allyActor, actor, ctx?)` with the three new types.

- [ ] **Step 1: Write failing tests:** the table descriptor is returned for a matching item and the regex result for an item the table does not list; `hears` is false for Deafened, no shared language, caster Silenced and unreadable data, true otherwise (via `hearsAndUnderstands`); `alignmentTrait` good vs not and unreadable; the named-trait group; `levelAtMost` unchanged; an ally inside an `immunityWindow` is excluded by `resolveAllyBuffTargets`.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-ally-area-parse.test.mjs tests/dungeon-combat-ally-area-filters.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command plus the #981 tests (`tests/npc-self-parse*.test.mjs`, `tests/dungeon-combat-ally-buff*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: table-driven ally-area descriptors and hears/alignment/trait filters (Refs #1758)"
```

### Task 3: Extras (Inspired Recitation window, Healing Pulse heal)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyNpcAllyEffect`: write the `abilityImmunity` window for each ally that received the effect; heal step for descriptors with `params.heal`)
- Test: `tests/dungeon-combat-ally-area-extras.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** Inspired Recitation creates the effect (assert `TempHP` rule element present) and writes `abilityImmunity` with the entry's seconds only for allies that received it; Healing Pulse heals the turtle and each living ally within 10 ft by one 5d8 roll each, capped at max HP, including an electricity-immune ally, excludes dying allies, and starts the 1-minute self-lockout; a failed creation for one ally never stops the others and adds a GM note.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-ally-area-extras.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command plus Task 2's. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: Inspired Recitation window and Healing Pulse heal (Refs #1758)"
```

### Task 4: Vocabulary, audit, architecture, version, PR

- [ ] **Step 1:** The description for each offered entry names its radius, filters and the allies it would affect (existing `allyEffectArea` branch in `describeNpcSelfAbilityBase`, `npc-self-parse.mjs:784`, plus the heal and window wording); add `tests/npc-ally-area-vocabulary.test.mjs` asserting the text for the eleven entries.
- [ ] **Step 2:** Regenerate the self-ability audit fixture rows (`unmodeledTarget` to modeled for the entries accepted; the ones left out keep their class with the recorded missing part) and review the diff.
- [ ] **Step 3:** Run `update-architecture-docs` (new `scripts/npc-ally-area-table.mjs`, imported by `npc-self-parse.mjs`) and commit its output.
- [ ] **Step 4:** `npx vitest run` Expected: PASS.
- [ ] **Step 5:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 6: PR.** Body says "Refs #1758" (no closing keyword) and lists any entry left out. It needs a live check (a Battle Cry with a deaf ally; a Healing Pulse), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs scripts data tests module.json
git commit -m "feat: ally-area vocabulary, audit rows, architecture; bump version for #1758"
```

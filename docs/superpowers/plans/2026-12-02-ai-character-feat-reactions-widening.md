# Widening Character Feat Reactions With #961's Grammar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI-controlled party characters can react with character reaction feats beyond #962's curated five, recognized by #961's trigger/effect grammar plus a reviewed character override table, gated by four world settings (class, ancestry, archetype allowlist, general/skill) and character-side eligibility, with a golden-file coverage ratchet.

**Architecture:** A new pure `scripts/character-reaction-feats.mjs` classifies a character's reaction feat (group gate, #961's `classifyReactionItem`, a reviewed override table, closed-world Requirements via `parseFeatRequirements`). `buildDerivedReactionDefs` (#961) is extended to also derive defs from `feat` reaction items of `agentControlled` characters. Because #961 can *execute* only the `counterStrike` shape on six wired triggers, the plan adds exactly one new executable shape that existing seams support (`saveBonus`, a retroactive circumstance bonus to a save, modeled on Nimble Dodge's `acBonus`) so the spec's headline example (Leshy Superstition) is real; everything else the grammar recognizes but cannot execute is *recognized, counted by the audit, and never offered*.

**Tech Stack:** Vanilla JS (ESM), Node audit script, Foundry VTT + PF2e system data, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-character-feat-reactions-widening-design.md`

## Global Constraints

- **All-or-nothing:** a reaction with an unparsed trigger, an unmodeled effect, an unparseable/unsupported Requirements block (`parseFeatRequirements(...) === null`), or a requirement the module cannot evaluate is *not offered*; one `console.warn` per item per session.
- Only `agentControlled` characters ever react through derived character defs (`isReactionActor` is unchanged; human characters are never touched). #962's curated rows keep priority: a feat matched by a hand-written `REACTION_DEFS` row is never also derived (`reactionItemsFor`'s existing `claimed` set already guarantees this -- assert it in a test).
- Groups and gates: `class` = feat item whose traits include a class in `FEAT_ACTION_CLASS_SET` (exported from `scripts/feat-action-shapes.mjs`: fighter, rogue, champion, swashbuckler, monk, ranger, barbarian, investigator, thaumaturge); `ancestry` = `system.category === "ancestry"`; `general-skill` = `system.category` of `"general"` or `"skill"`; `archetype` = the item has the `archetype` trait **and** its slug is in `ARCHETYPE_REACTION_ALLOWLIST` (reviewed, may start empty -- no wholesale parsing). An item matching no enabled group is never classified.
- Settings: four world settings `characterReactionsClass`, `characterReactionsAncestry`, `characterReactionsArchetype`, `characterReactionsGeneralSkill` (Boolean, default `true`, `config: true`, localized name/hint keys `PF2EDC.Settings.CharacterReactions.<Group>.Name|Hint`). They gate only the vocabulary; #963's interception kill switch stays separate.
- Cost/eligibility: Focus Point cost, Hero Point cost, frequency other than the module's per-round reaction use, or any requirement outside the closed predicate set => not offered. The policy never spends a Hero Point. (Focus-Point-costed reactions are therefore not offered in this slice -- recorded in the audit as `reason: "focus-cost"`.)
- The Trigger/Effect grammar in `scripts/npc-reaction-triggers.mjs` is reused unchanged; any new phrasing a character feat needs is added there (shared with NPCs) together with a test in `tests/npc-reaction-triggers.test.mjs`.
- Not in scope: reactions needing an enemy's choice or ally rescue (#1030), counteract-style reactions, wholesale archetype parsing, reactions needing untracked state, a "statistic resolver" for class DC/spell DC text (no offered shape needs it in this slice; add it with the first shape that does).
- **Architecture impact:** new files `scripts/character-reaction-feats.mjs` and `scripts/character-reaction-overrides.mjs` (imports `npc-reaction-triggers.mjs`, `marked-target-requirements.mjs`, `feat-action-shapes.mjs`, `npc-reaction-text.mjs`); `npc-reaction-triggers.mjs` imports `character-reaction-feats.mjs` -> **this is a cycle risk**: keep the derived-def builder for characters *inside* `character-reaction-feats.mjs` and have `npc-reactions.mjs` (`reactionItemsFor`) import it, so `npc-reaction-triggers.mjs` gains no new import. Run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; the audit tool and fixture are dev-only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.129.20 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`. Generating the golden file needs a local pf2e install (`PF2E_SYSTEM_PACKS_DIR`, see README).

## Review Focus

- A reaction feat whose Requirements text is outside the closed set (e.g. "You have a shield raised" is *not* in the set unless added) must be classified `notOffered` with `reason: "requirements"`, never offered with the requirement ignored (Task 1 test).
- A human-controlled character with the same feat gets no derived def and no prompt (Task 3 test).
- Disabling a group setting removes that group's feats from `reactionItemsFor` immediately (settings read per call, not cached at module load) (Task 3 test).
- A feat claimed by a curated #962 row (Reactive Strike, Shield Block, Nimble Dodge, Retributive Strike, Flash of Grandeur) is not double-registered (Task 3 test).
- The ratchet fails when an item that was offered stops being offered or a new regression lowers the offered count; it must not fail merely because the pf2e packs have more items than the fixture (the fixture is the source of truth, not the live packs) (Task 2 test).

---

### Task 1: Classification, group gates and the override table (pure)

**Files:**
- Create: `scripts/character-reaction-feats.mjs`, `scripts/character-reaction-overrides.mjs`
- Test: `tests/character-reaction-feats.test.mjs` (new)

**Interfaces:**
- Consumes: `classifyReactionItem`, `splitReactionText` from `./npc-reaction-triggers.mjs`; `parseFeatRequirements` from `./marked-target-requirements.mjs`; `FEAT_ACTION_CLASS_SET` from `./feat-action-shapes.mjs`; `stripHtml` from `./npc-reaction-text.mjs`.
- Produces:
  - `character-reaction-overrides.mjs`: `ARCHETYPE_REACTION_ALLOWLIST` (`Set<string>`, initially empty, comment: "reviewed per #1031; add a slug only with a fixture test"); `CHARACTER_REACTION_OVERRIDES` (`Map<lowercase item name, entry>`) where an entry is `{ verifiedAgainstSubstring, trigger: {kind, params}, effect: {shape, params}, executable?: boolean }` exactly like #961's (`NPC_REACTION_OVERRIDES`), plus `findCharacterReactionOverride(item) -> entry | null` (same literal-substring verification). Initial entries (each with the real text of the item from the pf2e packs, verified by the worker against `PF2E_SYSTEM_PACKS_DIR`): **Leshy Superstition** -> trigger `{ kind: "saveVsSpell", params: {} }`, effect `{ shape: "saveBonus", params: { bonus: 1, type: "circumstance" } }` (executable once Task 4 lands; text: "+1 circumstance bonus to the triggering saving throw against a spell"/as in the pack -- copy the exact substring); **Call on Ancient Blood** (a save-bonus reaction; the worker records its real trigger wording from the pack and, if it does not fit `saveBonus` exactly, marks the entry `executable: false` so the audit still counts it).
  - `character-reaction-feats.mjs`: `CHARACTER_REACTION_GROUPS = ["class","ancestry","archetype","general-skill"]`; `characterReactionGroup(item) -> group | null` per the group rules above; `classifyCharacterReaction(item, { enabledGroups = new Set(CHARACTER_REACTION_GROUPS) } = {}) -> { group, trigger, effect, requirements, executable, reason }` where `reason` is `null` when offered, else one of `"group"`, `"disabled-group"`, `"trigger"`, `"effect"`, `"requirements"`, `"focus-cost"`, `"not-executable"`. Order: group -> enabled -> Focus/Hero cost text (`/\bFocus Point\b|\bHero Point\b/i` in the Requirements/Cost lines) -> override-or-`classifyReactionItem` (override table first, then #961's) -> requirements (`parseFeatRequirements(description)`; `null` => `"requirements"`; an empty array is fine; **stateful predicates** (`STATEFUL_PREDICATE_TYPES`) are accepted only if the shape's executor can evaluate them -- in this slice none, so they yield `"requirements"`) -> executable (`WIRED_TRIGGERS` + `EXECUTABLE_SHAPES` extended with `"saveBonus"` and the new wired trigger names from Task 4, via a local `isExecutable(trigger, effect)` so `npc-reaction-triggers.mjs` stays untouched). `requirements` is the parsed predicate array (`[]` when none).
  - `buildCharacterDerivedReactionDefs(actor, { enabledGroups }) -> def[]`: for each `feat` item with `actionType.value === "reaction"` on a **character** actor whose classification is offered, a registry-shaped def `{ id: "character-derived-<item.id>", label: item.name, match: new RegExp(`^${escapeRegExp(item.name)}$`, "i"), itemId: item.id, triggers: [trigger.kind], kind: <"strike" for counterStrike | "saveBonus" for saveBonus>, priority: 5, policy: <always for strike; Task 4's policy for saveBonus>, derived: true, characterDerived: true, group, requirements, ...shape params }` (mirror the fields `buildDerivedReactionDefs` sets). Built fresh each call.

- [x] **Step 1: Write failing tests** with fixtures built from real item text (copy the exact HTML of 4 items from the pf2e packs into `tests/fixtures/character-reaction-samples.json`: one class counterStrike-shaped reaction, Leshy Superstition, one reaction with a Focus Point cost, one with a requirement outside the closed set): (a) `characterReactionGroup` for each group, an item of an unlisted class (e.g. wizard) -> `null`, an archetype feat not in the allowlist -> `null`, in the allowlist (inject via a test-only parameter or by temporarily adding to the Set in the test) -> `"archetype"`; (b) `classifyCharacterReaction` reasons: disabled group -> `"disabled-group"` with `enabledGroups` excluding it; Focus cost -> `"focus-cost"`; unsupported requirement -> `"requirements"`; unparsed trigger -> `"trigger"`; trigger parsed but effect not -> `"effect"`; recognized-but-unwired -> `"not-executable"`; the class counterStrike sample -> offered (`reason: null`, `executable: true`); (c) override entry applies only when its `verifiedAgainstSubstring` is literally present (a variant wording is not given the descriptor); (d) `buildCharacterDerivedReactionDefs` returns defs only for `character` actors, only for offered items, with `itemId` pinned and distinct ids for two similarly named feats; an NPC actor returns `[]`.
- [x] **Step 2: Run** `npx vitest run tests/character-reaction-feats.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** both files per Interfaces. Re-read each override entry's item text from the packs and paste only the minimal literal substring needed.
- [x] **Step 4: Run** it plus `npx vitest run tests/npc-reaction-triggers.test.mjs tests/npc-reaction-other-coverage.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/character-reaction-feats.mjs scripts/character-reaction-overrides.mjs tests/character-reaction-feats.test.mjs tests/fixtures/character-reaction-samples.json
git commit -m "#1031: character reaction feat classification, group gates and override table"
```

---

### Task 2: Audit tool, golden file, ratchet

**Files:**
- Create: `tools/audit-character-reactions.mjs`, `tests/fixtures/character-reaction-audit.json` (generated), `tests/character-reaction-coverage.test.mjs`
- Modify: `package.json` (script `audit:character-reactions`)

**Interfaces:**
- `tools/audit-character-reactions.mjs`: exports `auditCharacterReactions(items, { enabledGroups }) -> { rows, counts }` (pure; `rows` = `{ item, group, trigger: kind|null, effect: shape|null, offered: boolean, reason }`, sorted by `item`; `counts` = `{ total, byGroup, offered, offeredByGroup, byReason }`), and a CLI entry (same `fileURLToPath(import.meta.url) === process.argv[1]` guard as `tools/audit-feat-requirements.mjs`) that reads every pf2e pack JSON/LevelDB-source file under `process.env.PF2E_SYSTEM_PACKS_DIR` for `feats`/`actions` items with `actionType.value === "reaction"` (the existing art/pack tools show how the packs dir is read: `tools/build-creature-art-pack.mjs`), runs the audit, and writes the fixture JSON `{ generatedFrom: "pf2e <version>", counts, rows: [{ item, group, html, trigger, effect, offered, reason }] }` (the real `html` is stored so the ratchet test needs no packs, as `npc-other-reaction-audit.json` does). `--check` mode exits 1 when the recomputed offered count falls below the fixture's.
- `tests/character-reaction-coverage.test.mjs` (mirror `tests/npc-reaction-other-coverage.test.mjs`): (a) every fixture row still classifies to its recorded `{trigger, effect, offered, reason}`; (b) recorded counts match rows; (c) `MIN_OFFERED` ratchet where `MIN_OFFERED` equals the generated `counts.offered` **at generation time** (the worker sets the constant from the first generation; it may only go up); (d) every offered row's trigger is wired/executable and its shape is `counterStrike` or `saveBonus`; (e) no offered row is outside an enabled group.

- [x] **Step 1: Write failing tests**: unit tests for `auditCharacterReactions` on 5 inline fake items (one per outcome class, including each `reason`) in `tests/character-reaction-audit.test.mjs`; the coverage test is written against the fixture produced in Step 3 (it fails until the fixture exists).
- [x] **Step 2: Run** `npx vitest run tests/character-reaction-audit.test.mjs tests/character-reaction-coverage.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the tool; run `PF2E_SYSTEM_PACKS_DIR=<local pf2e packs> node tools/audit-character-reactions.mjs` to generate `tests/fixtures/character-reaction-audit.json`; set `MIN_OFFERED` from `counts.offered`; commit the fixture (it is real pack text, like #961's). Record the measured counts (`total`, `offered`, by group) in the PR description. If `counts.offered` is `0` for a group, leave that group enabled in settings but note it in the PR description (the machinery exists; the data decides).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add tools/audit-character-reactions.mjs tests/character-reaction-audit.test.mjs tests/character-reaction-coverage.test.mjs tests/fixtures/character-reaction-audit.json package.json
git commit -m "#1031: character reaction audit tool, golden file and coverage ratchet"
```

---

### Task 3: Wire derived character defs into the registry, with settings

**Files:**
- Modify: `scripts/npc-reactions.mjs` (`reactionItemsFor` ~line 589, after the #961 derived-defs block), `scripts/module.mjs` (four `game.settings.register` calls next to `playerReactionTimeoutSeconds`, ~line 207), `lang/en.json`
- Test: `tests/npc-reactions-character-derived.test.mjs` (new)

**Interfaces:**
- `reactionItemsFor(actor)` additionally, when `actor?.type === "character"`: reads the four settings via a small `enabledCharacterReactionGroups(settingsGet = (k) => game.settings.get(MODULE_ID, k)) -> Set<group>` (exported from `character-reaction-feats.mjs`, each read in a try/catch defaulting to `true` so tests and early load never throw), calls `buildCharacterDerivedReactionDefs(actor, { enabledGroups })`, and appends `{ def, item }` for each def whose item is unclaimed (same `claimed` set as #961). `npc-reactions.mjs` imports `character-reaction-feats.mjs` (see the cycle note in Global Constraints).
- Settings: the four Booleans from Global Constraints; lang keys `PF2EDC.Settings.CharacterReactions.{Class,Ancestry,Archetype,GeneralSkill}.{Name,Hint}` (alphabetical).
- The existing collector/eligibility path is unchanged: `isReactionActor` still requires `agentControlled`, the per-round `getReactionUsed` gate applies, `def.policy(ctx)` decides.

- [ ] **Step 1: Write failing tests**: (a) an `agentControlled`-flagged character with a derivable class counterStrike feat -> `reactionItemsFor` includes the derived def; the same actor with `characterReactionsClass` false -> excluded; (b) an NPC actor with the same item gets only #961's own derived defs, not character-derived ones; (c) the collector (existing `collectAllyProtectionOptions`/other collectors) with a human-controlled character (not `agentControlled`) offers nothing for the derived def; (d) a feat claimed by a curated #962 row (use Retributive Strike) appears exactly once; (e) settings reads are per call: flipping the setting between two `reactionItemsFor` calls changes the result; (f) `lang/en.json` has the eight keys and parses; (g) `module.mjs` source registers all four setting keys.
- [ ] **Step 2: Run** `npx vitest run tests/npc-reactions-character-derived.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/npc-reactions*.test.mjs tests/dungeon-combat*.test.mjs tests/character-reaction*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/npc-reactions.mjs scripts/module.mjs lang/en.json tests/npc-reactions-character-derived.test.mjs
git commit -m "#1031: register derived character reaction defs behind per-group settings"
```

---

### Task 4: The `saveBonus` shape (Leshy Superstition, Call on Ancient Blood)

**Files:**
- Modify: `scripts/character-reaction-feats.mjs` (executability + policy), `scripts/npc-reactions.mjs` (nothing structural; `kind: "saveBonus"` rows route like `acBonus`), `scripts/dungeon-combat.mjs` and/or `scripts/reaction-intercept.mjs` (the save-roll seam: the same place `handleSaveRollForReactions` / #963's save phase evaluates reactions -- find with `grep -n "handleSaveRollForReactions\|rollSaveWithReactions" scripts/*.mjs`), mirroring how Nimble Dodge's `acBonus` is applied retroactively at the attack-roll seam
- Test: `tests/character-reaction-save-bonus.test.mjs` (new)

**Interfaces:**
- New trigger kind `saveVsSpell` (and `saveVsEffect` only if Task 1's real wording for Call on Ancient Blood needs it): emitted by the save seam with ctx `{ saveSlug, dc, total, degree, isSpell, incapacitation }` when a *character agentControlled* combatant is the one rolling a save. Executable shape `saveBonus` with params `{ bonus, type }`.
- `saveBonusPolicy(ctx, params) -> boolean` (pure, exported from `character-reaction-feats.mjs`): true iff `total + bonus` crosses a degree boundary in the character's favor (`total < dc && total + bonus >= dc`, or `total < dc + 10 && total + bonus >= dc + 10`, mirroring `acBonusTurnsHitToMiss`; nat-1/nat-20 adjustment as the existing helper does -- reuse it, do not re-derive), so the reaction is never spent on a save it cannot change.
- Execution: mark the reaction used, apply the circumstance bonus to the already-rolled total (retroactive re-evaluation at the save seam, the way Nimble Dodge re-evaluates the AC result), post the chat note with the new degree, and return the adjusted result to the caller; only `agentControlled` characters react (human players' own reaction choices are never touched).

- [ ] **Step 1: Write failing tests**: `saveBonusPolicy` boundary table (total 14 vs DC 15 bonus 1 -> true; 13 -> false; already success -> false; crit boundary +10; bonus 0 -> false); the save seam, with an agentControlled character holding the (derived) Leshy Superstition def, adds +1 and flips a failure to a success, spends the reaction once and reports; with the reaction already used it does nothing; a human-controlled character's save is untouched; a non-spell save (for a spell-only feat) does not trigger it.
- [ ] **Step 2: Run** `npx vitest run tests/character-reaction-save-bonus.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the trigger emission at the save seam, the executor and the policy; wire `isExecutable` in `character-reaction-feats.mjs` to include `saveBonus` and `saveVsSpell`. Regenerate the Task 2 fixture (`node tools/audit-character-reactions.mjs`) and raise `MIN_OFFERED` to the new count in the same commit.
- [ ] **Step 4: Run** `npx vitest run` (full suite). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests tools
git commit -m "#1031: saveBonus reaction shape for Leshy Superstition and Call on Ancient Blood"
```

---

### Task 5: Architecture docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill: regenerate the import graph (`npm run architecture:graph`) so `character-reaction-feats.mjs` / `character-reaction-overrides.mjs` and the `npc-reactions.mjs -> character-reaction-feats.mjs` edge appear (and confirm there is **no** cycle), and add a paragraph near the #961/#962 reaction sections describing the character widening, the four group settings and the audit/ratchet.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1031: architecture docs and version for widened character reactions"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). With an `agentControlled` Leshy character holding Leshy Superstition: an enemy spell save that the character would fail by exactly 1 is turned into a success, the reaction is spent once and the chat note names the new degree; the same save at a margin the +1 cannot change does not spend it. With an AI fighter/ranger holding an offered class reaction (see the audit's offered list in the PR description): the matching trigger fires the counter-Strike. A human-controlled character with the same feats is never prompted or auto-reacted. Toggle each group setting off and confirm that group's reactions stop being offered.

## Self-review

- Spec coverage: recognition = #961 grammar reused + override table + group gates (Task 1); closed-world requirements (Task 1); archetype allowlist, empty by default (Task 1); eligibility/human characters unaffected (Task 3); decision policy/no Hero Point spend (Global Constraints, Task 4 policy); interception/execution for one real new shape (Task 4); audit tool, golden file, monotonic ratchet (Task 2); per-group settings (Task 3); testing groups (parser, eligibility, overrides, golden, execution) and live verification covered.
- Honest scope vs the spec: #961 as built executes only `counterStrike` on six wired triggers, so "one reaction per shape (Strike, save, defensive bonus, condition)" is not achievable in one slice; this plan makes the offered set whatever the grammar+executable shapes yield (measured by the audit) plus the new `saveBonus` shape. A statistic resolver (class DC, spell DC text) is deferred until a shape needs it, and Focus-Point-costed reactions are recorded but not offered.
- Names consistent: `characterReactionGroup`, `classifyCharacterReaction`, `buildCharacterDerivedReactionDefs`, `enabledCharacterReactionGroups`, `ARCHETYPE_REACTION_ALLOWLIST`, `CHARACTER_REACTION_OVERRIDES`, `saveBonusPolicy`, `auditCharacterReactions`.

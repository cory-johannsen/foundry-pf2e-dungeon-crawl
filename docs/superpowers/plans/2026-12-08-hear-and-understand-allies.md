# Allies Who Hear and Understand a Command Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offer and run two NPC abilities that act on "allies who hear and understand": Bellowing Command (each ogre ally within 60 ft gets a restricted Quickened) and Tactician of Cocytus (each allied evil creature in the Gelugon's telepathy range takes an immediate free Stride).

**Architecture:** A pure filter module (`scripts/hear-and-understand.mjs`) decides who qualifies from plain data. A recognizer (`scripts/npc-hear-command-parse.mjs`), wired into `parseSelfAbility`, turns the two reviewed items into two new `npcSelf` families (`hearCommandQuickened`, `telepathicStride`), following the `allyHeal` (#1056) pattern end to end: recognizer, vocabulary entries in `computeNpcSelfEntries`, executor dispatched from `executeNpcSelfCandidate`. Bellowing's restricted extra action rides on an effect item on the ally; the ally's own turn seeds `turnState.extraActions` (#978) from that effect. Tactician calls the existing turn-agnostic `strideByPosture` for each ally.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-hear-and-understand-allies-design.md` (#1772)

## Global Constraints

- Bellowing Command: range 60 ft (the specifier's call; the text states none), ogre allies only, not Deafened, user not silenced, shared language, no line of sight needed. Effect: Quickened until the end of that ally's next turn, extra action only for Step or Stride. An ally already carrying the effect is skipped.
- Tactician of Cocytus: range = the user's telepathy range; needs only range (no language, no Deafened check); allies must be evil; a free Stride (or Burrow, Climb, Fly, Swim for a creature whose best Speed is that); costs the Gelugon one action and the allies none.
- Offered only when at least one ally would benefit. A missing or unreadable language list, Deafened state or telepathy range excludes that ally (or the ability) rather than guessing.
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).
- PF2e rules as written; Bark Orders stays under #1758 and is not touched.

## Deployment impact

None. Module code only; no `tools/agent-service/` change, no `ops` ticket. Because this changes live AI combat behaviour (out-of-turn movement, a restricted extra action), the worker moves #1772 to `verification` (open) after merge: merge with explicit `--subject/--body` containing only "Refs #1772", apply `verification`, release `in progress` and `claimed`.

## Architecture impact

Two new files, `scripts/hear-and-understand.mjs` and `scripts/npc-hear-command-parse.mjs`, so `docs/architecture.md` needs a refresh in the same merge (Task 7, via the `update-architecture-docs` skill).

## Planner decisions

- **Tactician's Stride, checked against the code.** `strideByPosture(combat, combatant, posture, target, { mode, ... })` in `scripts/dungeon-combat.mjs` (~13631) takes any combatant and does no turn gating (it reads the combatant's token, speed for `mode`, and the board), so an immediate out-of-turn Stride is feasible and is planned directly. The next-turn fallback is NOT pre-built; if a live check finds the immediate Stride unsafe, the worker comments on #1772 and the specifier decides.
- **Which Stride:** `posture: "approach"` toward the nearest standing opponent of the ally (smallest `pf2eDistanceFeet`); an ally already within melee reach of any opponent, or with no opponent on the board, is skipped (an offer needs at least one ally that would really move). `mode` = the ally's fastest Speed among `land, fly, swim, climb, burrow` (ties prefer that order). Reactions stay on (RAW: a Stride triggers them).
- **Telepathy range** is read from `system.details.languages.details` ("telepathy 100 feet" on the Gelugon), not from senses. No match means Tactician is not offered.
- **Evil** = the `evil` trait in `system.traits.value`. **Ogre** = the `ogre` trait, or the `giant` trait together with the word "ogre" in the actor's name (the compendium ogres carry only `giant` and `humanoid`; "Ogre Spider" has no `giant` trait so is excluded).
- **Silenced:** PF2e has no stock `silenced` condition. The user counts as silenced when it carries a condition or effect slug `silenced` (so a table that adds one is honored); stock play reads false.
- **Restricted Quickened is module-side.** The AI turn loop does not read the Quickened condition, so the effect carries `flags.pf2e-dungeon-crawl.restrictedQuickened = { restrictTo: ["step","stride"], round }`, where `round` is the combat round of the ally's next turn (the grant round if the ally acts later in the same round, else the next round; computed from `combat.turns` order at grant time). On that round `getAgentTurnState` seeds `extraActions: [{ count: 1, restrictTo, expiresAt: { round, turn } }]` for that ally. No reliance on PF2e's effect-expiry timing. The AI has no Step candidate, so only the Stride candidate consumes the extra action (`extraActionPermits` already matches `stride`).
- **Descriptor shapes:** `hearCommandQuickened` params `{ rangeFeet: 60, traitFilter: "ogre", restrictTo: ["step","stride"] }`; `telepathicStride` params `{ telepathic: true, traitFilter: "evil" }`.

## Review Focus

- Deafened ally, silenced user, foreign-language ally, or a missing language list: not buffed (Task 1 tests).
- An ogre ally that already has the Bellowing effect is not offered it again; a non-ogre giant is skipped (Tasks 3, 4).
- Gelugon with no readable telepathy range: ability not offered (Task 2, 3 tests).
- A Tactician ally already adjacent to an opponent, or with no opponent on the board, does not count as a beneficiary and is not moved (Tasks 3, 5 tests).
- The extra action applies only on the ally's one next turn and never reseeds on later rounds (Task 6 test).

### Task 1: The filter

**Files:**
- Create: `scripts/hear-and-understand.mjs`
- Test: `tests/hear-and-understand.test.mjs`

**Interfaces:**
- Produces:
  - `export function hearsAndUnderstands(input: { distanceFeet: number, rangeFeet: number, telepathic?: boolean, userSilenced?: boolean, userLanguages?: string[] | null, allyDeafened?: boolean | null, allyLanguages?: string[] | null }): boolean`: false when `distanceFeet > rangeFeet`; telepathic: true on range alone; otherwise requires `userSilenced === false` (undefined counts as false), `allyDeafened === false` (null/undefined is unreadable, so false), and a non-empty case-insensitive overlap of the two language lists (a null/empty list on either side is false).
  - `export function parseTelepathyRangeFeet(details: unknown): number | null`: `/telepathy\s+(\d+)\s*(?:feet|ft)/i`.
  - `export function isOgre(actor: { name?: string, system?: { traits?: { value?: string[] } } }): boolean` and `export function isEvil(actor): boolean` per the planner decisions.

- [ ] **Step 1: Write the failing tests:** in range with a shared language qualifies; 61 ft vs 60 does not; Deafened `true` excluded; `allyDeafened: null` excluded; user silenced excluded; no shared language excluded; `allyLanguages: null` and `[]` excluded; language compare is case-insensitive; telepathic ignores languages, Deafened and silence but still needs range; `parseTelepathyRangeFeet("telepathy 100 feet")` is 100, `""`, `undefined` and `"darkvision"` are null; `isOgre` true for `{ name: "Ogre Warrior", traits: ["giant","humanoid"] }`, true for a `ogre` trait, false for `{ name: "Ogre Spider", traits: ["animal"] }` and for `{ name: "Hill Giant", traits: ["giant"] }`; `isEvil` true only with the `evil` trait.
- [ ] **Step 2: Run** `npx vitest run tests/hear-and-understand.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the four functions in `scripts/hear-and-understand.mjs` (pure, no Foundry globals).
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `git add scripts/hear-and-understand.mjs tests/hear-and-understand.test.mjs && git commit -m "#1772: hears-and-understands filter"`

### Task 2: Recognizer and wiring into parseSelfAbility

**Files:**
- Create: `scripts/npc-hear-command-parse.mjs`, `tests/fixtures/npc-hear-command-items.json` (the two real items: name, `type`, `system.actionType`, `system.actions`, `system.traits`, `system.description.value` copied verbatim from `pathfinder-monster-core/ogre-boss.json` "Bellowing Command" and `pathfinder-bestiary/gelugon.json` "Tactician of Cocytus", each with the actor's `languages` and `traits` for later tasks)
- Modify: `scripts/npc-self-parse.mjs` (an early return beside the `parseCheckHeal` one in `parseUnsafe`, and the `describeNpcSelfAbility` family cases near line 764)
- Test: `tests/npc-hear-command-parse.test.mjs`

**Interfaces:**
- Produces: `export function recognizeHearCommand(item, { renderPlain }): { family: "hearCommandQuickened" | "telepathicStride", cost: 1, params } | null`. Matching is by item name plus every `verifiedText` string being in `renderPlain(description)` (lowercased, whitespace collapsed): Bellowing "Each ogre ally who hears and understands this command becomes Quickened until the end of that ally's next turn but can use the extra action only to Step or Stride."; Tactician "telepathically send a tactical repositioning to its allies" and "all commanded or allied evil creatures in the range of its telepathy to immediately Stride". A changed text returns null. `parseSelfAbility(item)` returns the full descriptor `{ family, cost: 1, frequency: null, requirements: [], rechargeFormula: null, crossRecharge: null, glowRider: false, corpse: null, conditions: [], params }`, the shape of the `checkHeal` early return. `describeNpcSelfAbility` returns e.g. "commands N ogre allies to hasten (Quickened, Step or Stride only)" and "telepathically repositions N allies (free Stride)", taking `allyNames` like the other ally families.

- [ ] **Step 1: Write the failing tests:** each fixture item parses to its family and params (Bellowing `{ rangeFeet: 60, traitFilter: "ogre", restrictTo: ["step","stride"] }`; Tactician `{ telepathic: true, traitFilter: "evil" }`); a one-word change in either description returns null; an unrelated item returns null; Bark Orders' real text (from `tests/fixtures/npc-prose-audit.json`) still parses to null; `describeNpcSelfAbility` names the allies.
- [ ] **Step 2: Run** `npx vitest run tests/npc-hear-command-parse.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the recognizer and the two wiring points.
- [ ] **Step 4: Run** the new test plus `tests/npc-self-parse.test.mjs tests/npc-self-parse-coverage.test.mjs` → PASS (the slice has no Bellowing or Tactician row, so its counts do not change).
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1772: recognize Bellowing Command and Tactician of Cocytus"`

### Task 3: Vocabulary entries

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new exported `resolveHearCommandTargets`, new branches in `computeNpcSelfEntries` beside the `allyHeal` branch ~7957/8035); `scripts/agent-candidates.mjs:1830` (rank: treat both new families like `allyEffectArea`, i.e. `1 + (entry.tier ?? 2)`, so no change is needed if the default applies; confirm and add only if they would otherwise sort wrongly)
- Test: `tests/dungeon-combat-npc-hear-command-vocabulary.test.mjs` (mirror `tests/dungeon-combat-npc-ally-heal-vocabulary.test.mjs`)

**Interfaces:**
- Consumes: `hearsAndUnderstands`, `parseTelepathyRangeFeet`, `isOgre`, `isEvil` (Task 1); the descriptors (Task 2); `combatantAllies`, `pf2eDistanceFeet`, `actorHasCondition`, `actorAlreadyHasEffectFrom`.
- Produces: `export function resolveHearCommandTargets(combat, combatant, descriptor): Combatant[]`: standing allies (not unconscious/dying, not the user) passing the family's filter (ogre + `hearsAndUnderstands` at 60 ft for Bellowing; evil + telepathy range for Tactician, additionally excluding allies already within melee reach of any standing opponent and returning `[]` when the user has no readable telepathy range); for Bellowing also excludes allies carrying an effect with `flags.pf2e-dungeon-crawl.restrictedQuickened`. One vocabulary entry per ability with `affectedIds` and a summary naming the allies; no entry when the list is empty.

- [ ] **Step 1: Write the failing tests** (board built like the ally-heal vocabulary test): Bellowing offered with two ogre allies in range sharing Jotun (`affectedIds` both); not offered when the only ogre is Deafened, is beyond 60 ft, shares no language, the user is silenced, or already carries the effect; a non-ogre giant is skipped; Tactician offered with an evil ally in telepathy range; not offered when the user's `languages.details` has no telepathy, when allies are not evil, when the only ally is adjacent to an opponent, or when no opponent is on the board.
- [ ] **Step 2: Run** the file → FAIL.
- [ ] **Step 3: Implement** `resolveHearCommandTargets` and the two `computeNpcSelfEntries` branches (each `continue`s after pushing its entry, like `allyHeal`).
- [ ] **Step 4: Run** the file → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1772: offer Bellowing Command and Tactician of Cocytus"`

### Task 4: Bellowing Command executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new `applyNpcHearCommandQuickened`, dispatched in `executeNpcSelfCandidate` beside `allyHeal` ~19791); `scripts/npc-ambush.mjs` is NOT touched
- Test: `tests/dungeon-combat-npc-hear-command-execute.test.mjs`

**Interfaces:**
- Produces: `async function applyNpcHearCommandQuickened(combat, combatant, item, descriptor, candidate): { performed, text, tone, gmNote? }`. Re-resolves targets with `resolveHearCommandTargets` (nothing spent when empty). For each target creates one effect item from a new pure `export function restrictedQuickenedSource({ name, abilityName, restrictTo, round }): object` (in `scripts/hear-and-understand.mjs`): type `effect`, tagged `agentSelfEffect: true`, `rules: [{ key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.Quickened", inMemoryOnly: true }]`, duration `{ value: 1, unit: "rounds", expiry: "turn-end", sustained: false }`, and `flags.pf2e-dungeon-crawl.restrictedQuickened = { restrictTo, round }`; origin context as `agentSelfEffectSource` does. `round` = `combat.round` if the target's index in `combat.turns` is greater than the Ogre Boss's, else `combat.round + 1`. One failed creation never stops the others and adds a GM note; `performed` only when at least one effect was created.

- [ ] **Step 1: Write the failing tests:** two ogre allies get one effect each with the right flag and `round`; an ally acting later this round gets the current round, one acting earlier gets `round + 1` (assert both); one failing `createEmbeddedDocuments` still buffs the other and reports a GM note; nothing created and `performed: false` when no target qualifies at execution time (an ally moved out of range after the vocabulary was built); `restrictedQuickenedSource` has the GrantItem Quickened rule and no other rule.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1772: Bellowing Command grants a restricted Quickened"`

### Task 5: Tactician of Cocytus executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new `applyNpcTelepathicStride`, dispatched beside the others)
- Test: `tests/dungeon-combat-npc-telepathic-stride-execute.test.mjs`

**Interfaces:**
- Consumes: `resolveHearCommandTargets` (Task 3), `strideByPosture` (existing).
- Produces: `async function applyNpcTelepathicStride(combat, combatant, item, descriptor, candidate)` and an exported pure `export function bestMoveMode(speeds: Record<string, { value: number } | undefined>): string | null` in `scripts/hear-and-understand.mjs` (fastest of `land, fly, swim, climb, burrow`, ties in that order, null when none > 0). For each target in order: pick the nearest standing opponent, call `strideByPosture(combat, target, "approach", opponent, { mode })`; collect the status per ally. `performed` is true when at least one ally returned `"moved"` or `"disrupted"`; skipped statuses (`"no-speed"`, `"no-route"`, `"already-in-reach"`, ...) get a GM-visible line, never an error; a thrown stride for one ally is caught and logged and the rest continue.

- [ ] **Step 1: Write the failing tests** (stub `strideByPosture` through the same module-mock style the existing stride tests use): each qualifying ally is strided once toward its nearest opponent with the mode from `bestMoveMode`; a flyer-only ally uses `"fly"`; an ally that throws does not stop the next; nothing spent (`performed: false`) when every ally is skipped; the Gelugon itself is never moved; `bestMoveMode` returns `land` on a tie, `fly` when fly is fastest, null with no speeds.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1772: Tactician of Cocytus free Stride for allied evil creatures"`

### Task 6: Seed the restricted extra action on the ally's turn

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`getAgentTurnState`, the `: initAgentTurnState()` fallback ~9373)
- Test: `tests/dungeon-combat-restricted-quickened-seed.test.mjs`

**Interfaces:**
- Produces: `export function seedRestrictedExtraActions(combat, combatantId, turnState): turnState`: for the combatant's actor effects carrying `restrictedQuickened` whose `round === combat.round`, appends `{ count: 1, restrictTo: [...restrictTo], expiresAt: { round: combat.round, turn: combat.turn } }` to `turnState.extraActions`; effects for another round are ignored. `getAgentTurnState` applies it to the fresh state only (a stored state keeps its own `extraActions`).

- [ ] **Step 1: Write the failing tests:** an ally with an effect for the current round gets one entry on its first state read; the same ally in the next round gets none; an effect with no flag adds nothing; a stored turn state is returned unchanged (no second seeding after the extra action was spent); with the seeded state, `buildCandidateList` at `actionsRemaining: 0` offers Stride candidates and `endTurn` only (uses the existing `candidatesFromExtraActions` path).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1772: seed the restricted Quickened extra action on the ally's turn"`

### Task 7: Audits, docs and gate

**Files:**
- Modify: `tests/fixtures/npc-prose-audit.json` (the two rows leave the inexpressible inventory), `tests/fixtures/npc-prose-long-tail-audit.json` (regenerated), `tools/audit-prose-long-tail.mjs` and `tests/audit-prose-long-tail.test.mjs` (#1194's `SENSE_SCREEN`), `tests/npc-ally-buff-coverage.test.mjs` if its offered-count ratchet reads real slice items (it should not change), `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Remove the `Bellowing Command` and `Tactician of Cocytus` rows from the prose inventory: with `PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e`, run `node tools/audit-prose-abilities.mjs` and confirm `git diff --stat` shows only those two rows and the counts changed; if other rows drift, revert and delete just the two rows and fix `counts` by hand. Then run `node tools/audit-prose-long-tail.mjs > /dev/null` (twice: the second run leaves no diff).
- [ ] **Step 2:** In `tools/audit-prose-long-tail.mjs` delete the two `T(1772)` entries from `SENSE_SCREEN`; in `tests/audit-prose-long-tail.test.mjs` update the "28 entries" test to 26 entries with per-ticket counts `{ 1758: 1, 1773: 11, 1774: 3, 1761: 1 }` (1772 absent), keep its other assertions, and change the Bellowing-row classification test to use a different mapped row (Bark Orders, `171eadf1ecc6e6`, ticket 1758).
- [ ] **Step 3:** Invoke the `update-architecture-docs` skill; the graph shows `hear-and-understand.mjs` (no imports) and `npc-hear-command-parse.mjs` (imported by `npc-self-parse.mjs`; imports `hear-and-understand.mjs` only if the builder shares the verified-text helper, otherwise nothing), `dungeon-combat.mjs` importing `hear-and-understand.mjs`; add a short subsystem paragraph.
- [ ] **Step 4:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s.
- [ ] **Step 5: Gate:** full `npx vitest run` → PASS (including `tests/audit-prose-long-tail.test.mjs`, `tests/npc-prose-long-tail-coverage.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`, `tests/npc-ally-buff-coverage.test.mjs`).
- [ ] **Step 6: Commit** `git add -A && git commit -m "#1772: audits, architecture docs and version bump"`; open the PR "Refs #1772" and merge with explicit `--subject/--body`; apply `verification` and release `in progress` and `claimed`; the live check is an Ogre Boss with two ogre allies (Quickened lands, the extra action only Strides) and a Gelugon with allied devils (they Stride when it acts).

# Generated Dungeon Quests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each generated dungeon gets a seeded main quest (3-4 story beats on its narrative and puzzle rooms, an extra reward in the boss room that scales with the beats gathered) and scaled-count side quests (four goal types) paid on completion, shown in the dungeon panel and in chat cards.

**Architecture:** A new pure leaf `scripts/quests.mjs` builds the plan from the seed and the room sequence using its own seeded stream (`splitmix32(seedFromString(seed + ":quests"))`), so existing room layouts do not change. The plan is stored once in run state (`state.quests`, beside `objective`) by `createRun` and never regenerated. Detection hooks call small pure reducers in the leaf (`recordQuestEvent`) from the places that already know a room resolved, a foe died, an item was taken. Rewards come from the existing depth-scaled treasure functions (`lootGpForTreasureRoom`) through the existing loot path. The panel (`templates/dungeon-tracker.hbs`, `scripts/ui/dungeon-app.mjs`) and chat cards display it.

**Tech Stack:** ESM `scripts/*.mjs`, `data/`, Handlebars, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-generated-dungeon-quests-design.md` (#4270, PR #4273). Milestone 1.1 (Narrative expansion).

## Global Constraints

- Room layouts for existing seeds are unchanged: `buildRoomSequence` is not modified; quests use their OWN stream derived from the run seed and a fixed salt; a test pins the room sequence for fixed seeds before and after.
- Plan shape (`state.quests`): `{ version: 1, main: { title, giver, story, beats: [{ id, roomId, text, gathered: false }], rewardPaid: false }, side: [{ id, type: "foe"|"ally"|"puzzle"|"item", roomId, text, done: false, paidGp: null }] }`. 3 or 4 beats (3 when fewer than 5 narrative+puzzle rooms), each bound to a distinct narrative or puzzle room. Side quests: `floor(realRoomCount / 4)`, at least 1 when `realRoomCount >= 8`, none below 4 rooms; each bound to a non-boss, non-entry, non-rest room that is neither hidden nor an optional-room (hidden or optional goals are left out); at most one side quest per room; goal type by seeded pick among those the room kind supports (combat: `foe`; narrative with an `ally` setpiece: `ally`; puzzle or a trap room: `puzzle`; treasure or any non-boss room: `item`).
- Detection reuses events the module already emits; every hook is wrapped so a throw never blocks the room (log `#4270` and continue). Beat gathered: its room resolves successfully (narrative Continue; puzzle solved). Foe: the named creature is defeated. Ally: an `ally` narrative room resolves. Puzzle/trap: its successful resolution. Item: taken from that room's loot or behind its puzzle.
- Rewards (module-controlled, never from the model): gp via `lootGpForTreasureRoom({ partyLevel, rank, maxRank, isGoal })` through the existing loot path. Main reward = full treasure-table gp at the boss room's depth times `beatsGathered / beatsTotal`, rounded down to a whole gp, nothing extra at 0; paid in the boss room once the boss is defeated. Side reward = half the main figure at the room's own depth (round down, minimum 1 gp), paid on completion, never reduced. Each is paid once (`rewardPaid` / `paidGp` recorded).
- Display: the panel shows the main quest (title, each beat gathered or not by room-found rule) and each side quest open or done; the main quest title becomes the objective line when the narrative `goal` archetype has not set one. Chat cards (public-safe): quest given, beat gathered, side quest complete, main reward paid. Players see only what they have found: a side quest's goal room is not revealed before they reach it (the panel lists an undiscovered side quest only as "a rumour", with no room or goal).
- Text: structure and rewards are deterministic. With the agent service on, the model may write title, giver and story from the structure within the "never invent mechanics" guardrail; with it off, reviewed templates in `data/quest-templates.json` supply the text. Text is only flavour: nothing in the plan, detection or reward reads it.
- Named foe: Task 1 decides. Default (budget-neutral, RAW-safe): the quest names ONE existing creature of the room (a quest flag `flags.pf2e-dungeon-crawl.questFoe` on its token and a display name suffix) and changes no statistic. The module has no elite application today, and in PF2e an Elite creature counts as one level higher for encounter XP (Monster Core / GM Core "Elite and Weak Adjustments"), so making it elite would grow the room's budget. Elite is applied only if the owner approves it on the ticket.
- Not in scope: hidden or optional side branches, journal entries, quest persistence between dungeons, player-authored quests. Real-play scenes only: a scratch scene (`isScratchScene`) gets no quests and the hooks no-op there.
- `scripts/dungeon-combat.mjs` is not edited (#2388); hooks into combat code are one-line calls. New `module.mjs` lines obey the module-load test. Foundry 14 only; agents never bump `module.json`. Fixtures use made-up names.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Rooms | `state.rooms: [{ id, kind: "safe_entry"\|"combat"\|"puzzle"\|"narrative"\|"treasure"\|"safe_rest", isGoal, setpieceId, outcomeSlotId, locationTag, artVariant }]`; boss room `isGoal: true`; `hiddenEdges` / `stubEdges` mark hidden rooms | `dungeon-deck.mjs` ~298, `createRun` |
| Run state | `getRunState(sceneId)` returns the object `createRun` persisted (`seed`, `rooms`, `history`, `objective`, `levels?`); `persist` writes the `dungeonRuns` setting | `dungeon-runner.mjs` |
| History | `[{ roomId, kind, outcome: "succeeded"\|"failed", effectKey, resolvedAt }]` appended by `markRoomOutcome` | same |
| Loot path | `lootGpForTreasureRoom({ partyLevel, rank, maxRank, isGoal })`, price budget via `lootPriceBudget`-style helper in `dungeon-deck.mjs` ~190; delivery through `encounter-loot.mjs` / `loot-to-stash.mjs` | Task 1 confirms the delivery function |
| Seed stream | `splitmix32(seedFromString(str))` and `shuffle(array, rand)` from `scripts/prng.mjs` | read |

Fixtures use these live shapes (rooms array, history, hidden edges as objects keyed by room id).

## Review Focus

- A fixed seed gives the same plan twice and the same room sequence as before this change (Task 2).
- A dungeon of 2-3 rooms gets a main quest with the beats it can bind (no crash, 1-2 beats) and no side quests (Task 2).
- The reward is paid once even if the boss-defeat hook fires twice, and a reload never repays (Task 5).
- A failed or skipped beat room is never gathered and scales the reward down (Task 3, 5).
- A scratch scene or a run with no `state.quests` (an old run) behaves exactly as before (Tasks 2, 3).

## File Structure

- Create `scripts/quests.mjs` (leaf, imports only `prng.mjs`): `buildQuestPlan`, `recordQuestEvent`, `mainRewardGp`, `sideRewardGp`, `questPanelView`, `questCards`.
- Create `data/quest-templates.json` (reviewed flavour text: titles, givers, story lines, beat and goal lines; made-up names).
- Modify `scripts/dungeon-runner.mjs` (`createRun` stores the plan; an `applyQuestEvent` persist helper), the hook sites found in Task 1, `scripts/ui/dungeon-app.mjs`, `templates/dungeon-tracker.hbs`, `lang/en.json`, `styles/dungeon.css`, `docs/architecture.md` and `GROUPS`.
- Tests: `tests/quests-plan.test.mjs`, `tests/quests-events.test.mjs`, `tests/quests-rewards.test.mjs`, `tests/quests-wiring.test.mjs`, `tests/quests-panel.test.mjs`.

### Task 1: Read the hook points and the elite rule (read-only, recorded)

- [ ] **Step 1: Hook inventory.** Read and record on #4270 the exact function, file and event for each detection: narrative room resolved with Continue (`ensureNarrativeState`/`clearNarrativeState`, `narrative-mechanics.mjs`, and the `markRoomOutcome` caller in `ui/dungeon-app.mjs`), puzzle solved and trap disarmed (`recordPuzzleStageAttempt`, `puzzle.mjs`, `applyTrapRoomState`), creature defeated (`applyDefeatIfReducedToZero` / `updateCombatant` defeat path: pick the one-line seam, never `dungeon-combat.mjs` internals), boss defeated (`markRoomOutcome` for `isGoal` / `goal_cleared`), item taken (loot delivery: `encounter-loot.mjs`, `treasure.mjs`), room entered and revealed (`advanceToRoom`) for the panel's "found" rule.
- [ ] **Step 2: Loot delivery.** Name the function that gives gp or items to the party in the boss room and in a treasure room, its inputs, and whether it posts its own chat card (so a quest reward reuses it rather than adding a second delivery path).
- [ ] **Step 3: Elite rule.** Read the rule in the pack text or Archives of Nethys (Monster Core / GM Core "Elite and Weak Adjustments") and `grep -rn -i elite scripts/`; record: what Elite changes, that it raises the creature's effective level for XP, and that the module applies no elite today. Post on #4270 that the default is "named, flagged, no stat change" and that elite needs the owner's approval; do not build elite.
- [ ] **Step 4: Agent service text path.** Read how narrative customization asks the agent for text (`getPendingNarrativeCustomization` / `applyNarrativeCustomization`) and record whether quest text can reuse it as another customization kind. If it cannot without agent-service changes (`tools/agent-service`), Task 6 ships templates only and a File request goes to the reporter through the dispatcher.

### Task 2: The plan leaf and `createRun`

**Files:**
- Create: `scripts/quests.mjs`, `data/quest-templates.json`
- Modify: `scripts/dungeon-runner.mjs` (`createRun`)
- Test: `tests/quests-plan.test.mjs`

**Interfaces:**
- Produces: `buildQuestPlan({ seed, rooms, templates, scratch = false }): QuestPlan | null` (null for scratch or fewer than 2 real rooms); the plan shape above.

- [ ] **Step 1: Write the failing tests:** deterministic for a seed (deep-equal twice) and different for another seed; `buildRoomSequence` output for 5 fixed seeds equals a pinned snapshot recorded from `origin/main` before the change (the room sequence is untouched); beat count 3 or 4 and each bound to a distinct narrative or puzzle room; no beat on the entry, rest, treasure or boss room; side count `floor(n/4)` with the 8-room minimum of 1 and none for fewer than 4 rooms; side rooms are distinct, non-boss, non-entry, non-rest, non-hidden; goal type matches the room kind; scratch gives `null`; text comes from the templates and is a pure function of the structure; `createRun` stores `state.quests` and an old run without it still loads; the plan never changes after a reload (`getRunState` round trip).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/quests-plan.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and templates (at least 6 titles, 6 givers, 6 story lines, 4 side-goal line sets per type, all made up) and the one `createRun` line `quests: buildQuestPlan({ seed: runSeed, rooms, templates })` (templates loaded the way `dungeon-setpieces.json` is). Hidden rooms: derive from the run's `hiddenEdges`/stub data as `createRun` has it at creation; a room not yet known hidden is treated as normal.
- [ ] **Step 4: Run** the test, `tests/dungeon-deck.test.mjs`, `tests/dungeon-runner-*.test.mjs`, `tests/module-load-safety.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4270): the seeded quest plan and its run state`.

### Task 3: Detection

**Files:**
- Modify: `scripts/quests.mjs`, `scripts/dungeon-runner.mjs` (`applyQuestEvent(sceneId, event)`), the hook sites from Task 1
- Test: `tests/quests-events.test.mjs`, `tests/quests-wiring.test.mjs`

**Interfaces:**
- Produces: `recordQuestEvent(quests, event): { quests, changes: Change[] }` pure, with `event` one of `{ type: "roomResolved", roomId, succeeded }`, `{ type: "foeDefeated", roomId, tokenId }`, `{ type: "puzzleSolved" | "trapDisarmed", roomId }`, `{ type: "itemTaken", roomId, itemId }`, `{ type: "bossDefeated" }`; `Change` is `{ kind: "beat" | "side" | "main", id }`. `applyQuestEvent(sceneId, event, { settingsRef })` persists the result and returns the changes; a no-op for a run without `state.quests`.

- [ ] **Step 1: Write the failing tests:** each event type marks the right beat or side quest once; a repeated event changes nothing (`changes: []`); a failed room resolution never gathers its beat; an unrelated room's event is ignored; the named foe flag is set on exactly one creature of the bound combat room and never on a boss; wiring tests drive each hook site's real function with a fake run and assert one `applyQuestEvent` call and that a throwing `applyQuestEvent` does not stop the room resolving.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/quests-events.test.mjs tests/quests-wiring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the reducer and one try-wrapped call at each hook site from Task 1 (one-line calls only; the named foe is chosen when the combat room's encounter is populated: the flag and display suffix are written by the populate step through a one-line call).
- [ ] **Step 4: Run** the new tests, the tests of every edited hook file, their source-pin tests (`grep -ln "readFileSync" tests/*.test.mjs` naming them), `tests/combat-module-cycles.test.mjs` and the scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4270): quest beats and side goals are detected`.

### Task 4: Rewards

**Files:**
- Modify: `scripts/quests.mjs`, `scripts/dungeon-runner.mjs`, the loot delivery function from Task 1
- Test: `tests/quests-rewards.test.mjs`

**Interfaces:**
- Produces: `mainRewardGp({ partyLevel, rank, maxRank, beatsGathered, beatsTotal }): number` and `sideRewardGp({ partyLevel, rank, maxRank }): number` (both call the injected `lootGp`, `lootGpForTreasureRoom` in production); `payQuestRewards(sceneId, changes, deps)` pays through the loot path from Task 1 and records `rewardPaid` / `paidGp`.

- [ ] **Step 1: Write the failing tests:** all beats gathered pays the full figure; 2 of 4 pays exactly half rounded down; 0 of 3 pays nothing and posts no reward card; a side reward is half the main figure at the room's depth, minimum 1 gp, unchanged by anything missed; each is paid once (a second call with the same change pays nothing; a reload with `rewardPaid: true` pays nothing); the main reward waits for `bossDefeated` and does not pay on the last beat alone; payment failure logs and leaves `rewardPaid` false so it can retry once; a scratch scene pays nothing.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/quests-rewards.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the arithmetic in the leaf (pure) and the payment in `dungeon-runner.mjs` through the Task 1 loot function; `partyLevel` as the existing treasure path reads it.
- [ ] **Step 4: Run** the test, the loot and treasure tests (`grep -ln "lootGpForTreasureRoom\|encounter-loot" tests/*.test.mjs`) and the scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4270): quest rewards from the treasure tables`.

### Task 5: Panel and chat cards

**Files:**
- Modify: `scripts/quests.mjs` (`questPanelView`, `questCards`), `scripts/ui/dungeon-app.mjs`, `templates/dungeon-tracker.hbs`, `lang/en.json`, `styles/dungeon.css`
- Test: `tests/quests-panel.test.mjs`

**Interfaces:**
- Produces: `questPanelView(quests, { foundRoomIds }): { main: { title, beats: [{ text, gathered }], gatheredCount, total } | null, side: [{ text, done } | { rumour: true }] }`; `questCards(changes, quests): [{ html }]` (public-safe: no room ids, no undiscovered goals).

- [ ] **Step 1: Write the failing tests:** the view lists beats with their gathered state and hides an undiscovered side quest as `{ rumour: true }`; the main title is the objective line only when no narrative objective was set; cards for quest given (at run start), beat gathered, side complete and main reward paid, each containing only found information; no quests gives an empty view and no panel block; the template renders the block and the lang keys exist.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/quests-panel.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the view and cards, the template block (the dungeon tracker's objective area), and post cards from the `applyQuestEvent` callers.
- [ ] **Step 4: Docs.** Run the `update-architecture-docs` skill: `quests.mjs` (imports `prng.mjs`; imported by `dungeon-runner.mjs`, the UI and the hook sites) in the prose and `GROUPS`; do not edit the generated graph.
- [ ] **Step 5: Run** the new tests, `tests/dungeon-app*.test.mjs`, `tests/module-load-safety.test.mjs`, the whole-`scripts/` scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4270): the quest panel and chat cards`.

### Task 6: Quest text from the agent (optional, per Task 1 Step 4)

- [ ] **Step 1:** If Task 1 found that quest text can reuse the narrative customization path without an agent-service change, add a `questText` customization kind that sends the structure (not the rewards) and applies title, giver and story from the reply, falling back to the templates when the service is off or the reply fails; add tests for both paths and that no reward or detection field changes with the text. If not, skip this task and note on #4270 that text ships from templates only (the dispatcher asks the reporter for the agent-service ticket).
- [ ] **Step 2: Run** its tests and `tests/agent-*.test.mjs` for the touched modules, same `flock` command. **Step 3: Commit** `feat(#4270): model-written quest text with template fallback`.

## Gate

- All the test files above pass; the source-pin tests of every edited hook file, the cycle test, the module-load test and the scan guards pass.
- **Architecture impact:** one new leaf (`quests.mjs`); Task 5 Step 4 updates the prose and `GROUPS` (never the generated graph).
- **Deployment impact:** `scripts/`, `data/` and templates change, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4270, stays open"); milestone 1.1.
- **Live check (ops-verifier, scratch scope; owner confirmation):** quests do not appear in a scratch dungeon (by design), so the live run is a real-play dungeon the owner starts: the quest card posts at start, beats gather as narrative and puzzle rooms resolve, a side goal pays on completion, the boss room's extra reward scales with the beats, and a reload repays nothing.

## Self-review

- **Spec coverage:** own seeded stream and unchanged layouts (Task 2); main quest with 3-4 beats and scaled boss-room reward (Tasks 2, 4); four side goal types scaled by size, hidden/optional rooms left out (Task 2); detection reusing existing events, never blocking (Task 3); rewards through the existing tables and loot path, paid once (Task 4); panel and chat cards, no journal (Task 5); text via templates with optional model text (Tasks 2, 6); named foe checked against PF2e (Task 1 Step 3, Constraints); scratch scenes excluded (Constraints, Tasks 2, 4); tests as listed.
- **Decisions beyond the spec:** side reward is half the main figure (spec: smaller, my call); the named foe defaults to name and flag with no stat change because Elite raises XP for the room, pending owner approval; beats are 3 when fewer than 5 narrative and puzzle rooms exist; an undiscovered side quest shows as a rumour with no room; Task 6 is conditional on what the agent path allows.
- **Type consistency:** `state.quests`, `buildQuestPlan`, `recordQuestEvent`, `applyQuestEvent`, `mainRewardGp`, `sideRewardGp`, `questPanelView`, `questCards` and the event type names are used the same in every task.
- **Proportion:** six tasks for a feature with a model, detection, rewards and UI; Task 1 is read-only.

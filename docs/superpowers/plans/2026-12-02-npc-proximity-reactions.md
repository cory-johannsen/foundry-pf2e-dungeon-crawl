# NPC Proximity-Triggered Reactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fire the three proximity reaction triggers (`proximityApproach`, `proximityEndTurn`, `proximityStartTurn`) from real combat events and offer the proximity items whose effect is a counter-Strike: Biting Snakes (3 items) and Telekinetic Defense (1 item), raising the audit's offered count from 15 to 19.

**Architecture:** The parser already returns the three kinds. This adds them to `REACTION_TRIGGERS` / `WIRED_TRIGGERS`, widens the counter-Strike effect grammar to accept "against the creature" (Biting Snakes' wording), adds one collector `collectProximityReactionOptions` beside `collectStrikeReactionOptions`, and three emitters feeding the unchanged `resolveReactions` dispatcher and `executeCounterStrikeReaction`: approach inside `walkWithMoveReactions`, end of turn / start of turn in the `updateCombat` handler, and end of turn also from the end-of-Stride seam with a per-turn dedupe.

**Tech Stack:** Foundry VTT v13 module, ES modules, Vitest (node environment, stubs).

**Spec:** `docs/superpowers/specs/2026-12-02-npc-proximity-reactions-design.md` (issue #1344). This plan adds two findings the spec did not call out: the effect-grammar gap (Task 1) and the per-turn dedupe mechanism (Task 4).

## Global Constraints

- Only the counter-Strike effect shape is executable; Slink (a Stride) and the seven Glance saves stay not offered. No new effect shapes, no hand-enumerated registry rows: offered items stay derived per actor by `buildDerivedReactionDefs`. (spec Non-goals, Offering items)
- Proximity reactions fire only for AI-controlled reactors (`agentControlled`), through the existing gates: reaction unused this round, reactor not defeated/downed and has a token, reactor observed the triggering creature (detection matrix `canTargetState`), line of sight, and a ready melee Strike (the def's limb) in reach of the triggering creature's position via `strikeReactionAt`. (spec Event sources)
- Approach fires only when the path's first square is beyond `rangeFeet` of the reactor, at the FIRST square within range, in path order. A creature already within range at the start of its move never fires approach. (spec Anti-goals, Edge cases)
- End-of-turn adjacency is Chebyshev distance <= 1 square (diagonals count). Start-of-turn requires distance <= `rangeFeet` AND line of sight. Distances use `chebyshevSquares(...) * gridDistanceFt`, the convention `collectOtherTriggeredOptions` already uses. (spec Event sources)
- The reaction-used economy, initiative ordering, `decideReaction`, announcements and the dispatcher's mover-still-in-the-fight check are unchanged. (spec Unchanged)
- The `updateCombat` emitters run on the active GM client only (the guard `game.users?.activeGM?.isSelf ?? game.user?.isGM`), once per turn change, and complete BEFORE `autoPlayCombatantTurnIfDue` so a reaction resolves before the next AI turn plays. Handlers never throw: catch and `console.error("pf2e-dungeon-crawl | #1344: ...")`.
- Player-controlled reactors are out of scope (#1386). (spec Non-goals)
- Bump `module.json` `version` (patch) from the current `origin/main` value at merge time, never reuse a number. Run `update-architecture-docs`; no new module is expected. (CLAUDE.md)
- Work in a git worktree off `origin/main`; `npm ci`, never symlink `node_modules`. Run `npx vitest run` before each commit. (CLAUDE.md)

## Review Focus

- Biting Snakes' effect text ("The medusa makes a snake fangs Strike against the creature.") does not match today's counter-Strike grammar (`TARGET` requires "the triggering creature"/"the attacker"/...); without Task 1's widening the audit would show 16, not 19. (Task 1)
- Only the four expected rows flip to offered; no other audited row changes trigger, effect or offered flag. (Task 1)
- A Stride that ends adjacent to a reactor and is then followed by turn end fires end-of-turn at most once per reactor per turn, even if the reactor declined at the Stride. (Task 4)
- Approach: starts within range = no fire; leaves and re-enters in one move = one fire at the first crossing. (Tasks 2, 3)
- Poltergeist's "telekinetic object" Strike must be a melee action with reach covering the trigger square for `strikeReactionAt` to match; the builder checks the real item data and records the finding on the issue if it is ranged (then it is not offered by this path). (Task 3)

---

### Task 1: Wire the trigger kinds and widen the counter-Strike grammar

**Files:**
- Modify: `scripts/npc-reactions.mjs` (`REACTION_TRIGGERS` ~L60, docblock above it)
- Modify: `scripts/npc-reaction-triggers.mjs` (`WIRED_TRIGGERS`, `TARGET` ~L108, file header comment)
- Modify: `tests/fixtures/npc-other-reaction-audit.json`, `tests/npc-reaction-other-coverage.test.mjs`
- Test: `tests/npc-reaction-triggers.test.mjs`

**Interfaces:**
- Produces: `REACTION_TRIGGERS` gains `"proximityApproach"`, `"proximityEndTurn"`, `"proximityStartTurn"`; `WIRED_TRIGGERS` gains the same three; `TARGET` also accepts `the creature` (exactly that phrase, as the final noun phrase of the Strike sentence). `parseReactionEffect` of the Biting Snakes text yields `{ shape: "counterStrike", params: { limb: "snake fangs", penalty: null, onHitRetroactivePenalty: null } }`.

- [x] **Step 1: Write failing tests** in `tests/npc-reaction-triggers.test.mjs`: the three kinds are in `WIRED_TRIGGERS` and `REACTION_TRIGGERS`; `classifyReactionItem` of a Biting Snakes item (trigger "A creature ends its turn adjacent to the medusa.", effect "The medusa makes a snake fangs Strike against the creature.") is `executable` with limb `snake fangs`; Telekinetic Defense ("...approaches within 10 feet of the poltergeist" / "...telekinetic object Strike against the triggering creature.") is `executable` with limb `telekinetic object`; Slink and Petrifying Glance remain NOT executable; an effect sentence "The X makes a Strike against the creature and then Strides" stays `null` (all-or-nothing). Update the existing "wired triggers" assertions that listed exactly three kinds.
- [x] **Step 2: Run** `npx vitest run tests/npc-reaction-triggers.test.mjs` — expect FAIL.
- [x] **Step 3: Implement** the three list additions and the `TARGET` widening. Then regenerate the audit fixture: re-run the parser over the fixture's own `html` rows (the fixture holds real text) with a small throwaway script in the scratchpad that rewrites each row's `trigger`/`effect`/`offered` and `counts`; commit only the fixture, not the script. Confirm by diff that exactly four rows changed (Medusa, Phomandala, Whispering Way Medusa Biting Snakes -> effect `counterStrike`, offered; Poltergeist Telekinetic Defense -> offered) and `counts.offered` is 19. Update `tests/npc-reaction-other-coverage.test.mjs`: `MIN_OFFERED = 19`, and the "only wired triggers" allowed list includes the three proximity kinds.
- [x] **Step 4: Run** both test files and the full suite — expect PASS.
- [x] **Step 5: Commit** `#1344: wire proximity triggers and widen counter-Strike grammar`.

### Task 2: Pure geometry helpers

**Files:**
- Modify: `scripts/npc-reactions.mjs` (beside `moveTriggerIndex`, ~L545)
- Test: `tests/npc-reaction-proximity.test.mjs` (new)

**Interfaces:**
- Produces:
  - `approachTriggerIndex(inRange: boolean[]): number` — `-1` when `inRange[0]` is true (already within range) or no square is within range; otherwise the index of the first `true`.
  - `withinFeet(distanceSquares, rangeFeet, gridDistanceFt): boolean` — `distanceSquares * gridDistanceFt <= rangeFeet`.
  - `isAdjacentSquares(distanceSquares): boolean` — `distanceSquares <= 1`.

- [x] **Step 1: Write failing tests:** `approachTriggerIndex([false,false,true,true])` is `2`; `[true,true]` is `-1`; `[false,false]` is `-1`; leaves and re-enters `[false,true,false,true]` is `1`; `[]` is `-1`. `withinFeet(2, 10, 5)` true, `(3, 10, 5)` false, `(2, 10, 10)` false. `isAdjacentSquares(1)` true (diagonal is distance 1 under Chebyshev), `(2)` false, `(0)` true.
- [x] **Step 2: Run** `npx vitest run tests/npc-reaction-proximity.test.mjs` — expect FAIL.
- [x] **Step 3: Implement** the three pure functions.
- [x] **Step 4: Run** the file and the full suite — expect PASS.
- [x] **Step 5: Commit** `#1344: proximity geometry helpers`.

### Task 3: `collectProximityReactionOptions`

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new function beside `collectStrikeReactionOptions` ~L2696; export it for tests)
- Test: `tests/dungeon-combat-npc-proximity-reactions.test.mjs` (new; follow the stub style of `tests/dungeon-combat-npc-other-reactions.test.mjs`)

**Interfaces:**
- Produces: `collectProximityReactionOptions(combat, subject, event, gridSize, gridDistanceFt): [{ reactor, def, ctx }]` where `event = { trigger, path?, skipReactorIds? }` and `trigger` is one of the three proximity kinds. For each opponent-of-`subject` reactor that is `agentControlled`, not defeated/downed, has an actor and token, passes the economy (`getReactionUsed`), the detection gate (`canTargetState(stateFor(matrix, subject.id, reactor.id))`) and is not in `skipReactorIds`; for each `reactionItemsFor(reactor.actor)` row with `def.derived && def.triggers[0] === event.trigger`:
  - `proximityApproach`: `params.rangeFeet`; `inRange = path.map(pos => withinFeet(chebyshevSquares(reactor.token, pos, gridSize), rangeFeet, gridDistanceFt) && hasLineOfSight(combat, reactor.token, pos))`; `triggerIndex = approachTriggerIndex(inRange)`; skip when `< 0`; `point = path[triggerIndex]`.
  - `proximityEndTurn`: `point = subject.token`; require `isAdjacentSquares(chebyshevSquares(reactor.token, subject.token, gridSize))` and line of sight.
  - `proximityStartTurn`: `point = subject.token`; require `withinFeet(..., params.rangeFeet, ...)` and line of sight (the parser's "can see" is the sight gate).
  - then `matched = strikeReactionAt(reactor, def.limb, point, gridSize, gridDistanceFt)`; skip when null; push `{ reactor, def, ctx: { item, actionSlug: matched.slug, triggerIndex, point } }` (`triggerIndex` is `null` for the two turn kinds).

- [x] **Step 1: Write failing tests:** approach — path starting beyond range and entering fires with the right `triggerIndex`; path starting within range does not fire; leaves-and-re-enters fires once at the first crossing; no line of sight at the entering square does not fire. End of turn — adjacent (orthogonal and diagonal) fires; two squares away does not. Start of turn — in range and seen fires; in range with no line of sight does not; out of range does not. Shared gates — reaction already used this round, defeated reactor, non-agent reactor, reactor that has not observed the subject, and a reactor whose limb Strike does not reach `point` each yield no option; a def with a different trigger kind (`attackedInReach`) never appears; `skipReactorIds` is honored. Two reactors both qualify and both are returned.
- [x] **Step 2: Run** — expect FAIL.
- [x] **Step 3: Implement.** Reuse `strikeReactionAt`, `canTargetState`, `stateFor`, `hasLineOfSight`, `chebyshevSquares`, `combatantOpponents`, `isDownedCharacter` exactly as `collectStrikeReactionOptions` and `collectOtherTriggeredOptions` do. Before finishing, read the real Poltergeist `Telekinetic Defense` strike in the installed pf2e pack (`PF2E_SYSTEM_PACKS_DIR`, see README) and confirm its "telekinetic object" Strike is a melee action whose reach covers 10 ft; if it is ranged or short-reach, leave the collector as is and comment on #1344 with the finding (the item then simply never matches `strikeReactionAt`).
- [x] **Step 4: Run** the file and the full suite — expect PASS.
- [x] **Step 5: Commit** `#1344: proximity reaction collector`.

### Task 4: Emitters

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`walkWithMoveReactions` ~L6202; `offerReactiveStrikesAgainst`/stride-end seam ~L3522, L6340, L9197; new exported `resolveProximityTurnReactions`)
- Modify: `scripts/module.mjs` (`updateCombat` handler, before `autoPlayCombatantTurnIfDue(combat)`)
- Test: `tests/dungeon-combat-npc-proximity-reactions.test.mjs`

**Interfaces:**
- Produces:
  - **Approach:** in `walkWithMoveReactions`, collect `collectProximityReactionOptions(..., { trigger: "proximityApproach", path, skipReactorIds })` next to the existing `collectStrikeReactionOptions` call and concatenate; both are resolved at the same `triggerIndex` through `resolveReactions`. The executor passed to `resolveReactions` dispatches on `chosen.def.derived`: derived defs use `executeCounterStrikeReaction`, registry defs keep `executeStrikeReaction` (the existing `move` path is otherwise unchanged; a derived counter-Strike result has no `disrupted`, so no disruption handling applies).
  - **`resolveProximityTurnReactions(combat, subject, { trigger })`** (exported): collects with the turn-kind trigger (`point = subject.token`), resolves through `resolveReactions(combat, { trigger, mover: subject, options }, (chosen, decision) => executeCounterStrikeReaction(combat, chosen, subject, decision))`, never throws. Per-turn dedupe for `proximityEndTurn`: a module-level `Map<string, Set<reactorId>>` keyed `${combat.id}:${combat.round}:${turnIndexOrCombatantId}` records reactors already offered the end-of-turn trigger for this subject this turn; options for a reactor already in the set are dropped, and every reactor offered is added (so a reactor that declined at the Stride end is not re-offered at turn end). The map entry is deleted when the turn changes.
  - **End of turn:** called with `trigger: "proximityEndTurn"` from (a) the `updateCombat` handler for the combatant whose turn just ended (derive from the update: when `changes.turn !== undefined || changes.round !== undefined`, the previous combatant is the one that was current before the change — use `combat.previous` if the system provides it, else the stored previous turn/round tracked in a module-level variable updated at the end of each handler run; the builder picks the reliable one and pins it with a test) and (b) the end-of-Stride seam, right after the existing `offerReactiveStrikesAgainst(combat, combatant, { trigger: "strideEnd" })` calls at L6340 and L9197 (the parser maps "ends its movement adjacent" to the same kind).
  - **Start of turn:** in the same `updateCombat` handler, after the end-of-turn pass, `resolveProximityTurnReactions(combat, combat.combatant, { trigger: "proximityStartTurn" })`, skipped for a defeated or missing combatant.
  - All emitters guarded by `isModuleCombat(combat)` and the active-GM check; the whole handler addition wrapped in `try/catch`.

- [x] **Step 1: Write failing tests:** approach emitter — a stubbed walk whose path enters a Biting-Snakes-free poltergeist's 10 ft fires `executeCounterStrikeReaction` once at the entering square and the walk then continues; a path starting inside range fires nothing; a registry Reactive Strike still routes to `executeStrikeReaction`. `resolveProximityTurnReactions` end-of-turn — adjacent reactor fires once; the second call for the same subject/turn (Stride end then turn end) does not re-offer the reactor, including after a decline; the dedupe set is cleared on the next turn; two adjacent reactors resolve in initiative order, one reaction each; the economy blocks a reactor that already reacted this round; a defeated subject (killed by the first reactor) ends the event. Start-of-turn — seen and in range fires; unseen does not. Handler wiring — the `updateCombat` addition runs only on the active GM, only for module combats, and before `autoPlayCombatantTurnIfDue` (assert call order with spies); a throwing collector is logged and does not break the rest of the handler.
- [x] **Step 2: Run** — expect FAIL.
- [x] **Step 3: Implement.** Keep the `module.mjs` change to a few lines that call one exported function (`runProximityTurnReactions(combat, changes)`) so the previous-combatant logic is unit-testable in `dungeon-combat.mjs`.
- [x] **Step 4: Run** the file and the full suite — expect PASS (including `tests/dungeon-combat-npc-other-reactions.test.mjs`, `tests/dungeon-combat-npc-reactions.test.mjs`, `tests/npc-reaction*.test.mjs`).
- [x] **Step 5: Commit** `#1344: emit proximity reaction triggers`.

### Task 5: Version bump, ship and verification

**Files:**
- Modify: `module.json`

- [ ] **Step 1: Bump** `module.json` `version` by one patch from the value on current `origin/main`. Run `update-architecture-docs`; expected no change (refresh `docs/architecture.md` in the same PR if an import was added).
- [ ] **Step 2: Run** `npx vitest run` — expect PASS.
- [ ] **Step 3: PR** with an explicit `gh pr merge --squash --subject/--body` and no closing keyword. After merge: apply `verification`, remove `in progress` and `claimed`, keep #1344 open (children #1402/#1403 stay separate).
- [ ] **Step 4: Live check:** an AI creature ends its turn adjacent to a medusa and Biting Snakes fires once; a creature approaches within 10 feet of a poltergeist and Telekinetic Defense fires once; a creature that starts its move already in range does not trigger it; a creature that ends a Stride adjacent and then ends its turn triggers one reaction, not two; a second trigger in the same round is blocked by the economy. Close #1344 only after this passes.

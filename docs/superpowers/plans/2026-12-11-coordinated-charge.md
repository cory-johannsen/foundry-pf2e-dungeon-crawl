# Coordinated Charge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Coordinated Charge is an AI-usable feat action: a Stride and a melee Strike; when the Strike hits and damages an enemy, each ally within 60 feet who saw it can use a reaction to Stride closer to that creature (AI allies through the reaction framework, player-character allies through the existing reaction prompt). Fated Duel stays out (#2175).

**Architecture:** A reviewed sequence entry (Stride, Strike) in `FEAT_ACTION_OVERRIDES`. After the sequence resolves, `executeSequenceFeat` raises a new reaction trigger `coordinatedCharge` through `resolveReactions` with one option per qualifying ally, built from a new registry def that is granted by the event and needs no item on the ally. The ally's Stride reuses the module's own movement path.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-coordinated-charge-and-fated-duel-design.md` (#1859; follow-up from #1118)

## Global Constraints

- Text (pf2e 8.7.2 `coordinated-charge`, Marshal archetype, 2 actions, visual): "You Stride up to your Speed and make a melee Strike. If your Strike hits and damages an enemy, each ally within 60 feet who saw you hit can use a reaction to Stride, but they each must end their Stride closer to the creature you hit than where they started." The worker reads the real item and pins the sentences in `verifiedText`; `reviewer` names this ticket.
- Entry params: `{ steps: [{ kind: "stride", toward: "target", endAdjacent: true }, { kind: "strike", weaponRequirement: { melee: true }, onHit: [] }] }`, no `approximate` list, no GM-note rider (the owner declined it).
- Trigger fires only from the strike step's own result: the Strike hit (success or critical success) and `damaged > 0` on an enemy (an ally, a miss and a hit that did no damage raise nothing).
- Qualifying ally: an ally of the user (not the user), not defeated, with a token, within 60 feet of the user (`pf2eDistanceFeet`), line of sight to the user, a reaction available this round (`getReactionUsed`), and at least one reachable free space within its Speed that is strictly closer to the struck creature than its current space. Each ally reacts at most once per use.
- AI allies decide through `decideReaction` (policy `always` unless the hybrid decision, 5 s timeout, says otherwise); player-character allies are routed through `requestPlayerReactionDecision` (#1386: a card with Use and Decline, whispered to their owners and the GMs, timeout from the world setting), which already exists, so no new prompt UI is built; no connected owner means no reaction. Using it spends the reaction (`markReactionUsed`).
- The ally's Stride ends closer to the struck creature than it started, through the module's normal move path (`stepToward`/`walkNpcMoveSteps`, terrain, walls, occupancy), and provokes as any Stride does; a disrupted Stride stops where it stopped.
- `MIN_OVERRIDE_ENTRIES` becomes 3 (or the count #1855's merged state requires; the worker uses the table's own length) and `tests/fixtures/feat-action-override-audit.json` is regenerated with it.
- Foundry 14 only. Deployment impact: `scripts/` only, world reload on the GM client after the update, no restart. Architecture impact: none (edits to existing files plus one trigger kind). Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL). The ticket goes to `verification` after merge.

## Review Focus

- A miss, a hit on an ally, a hit that deals 0 damage: no reaction offered to anyone (Task 2).
- An ally at 65 ft, one without line of sight, one whose reaction is spent, one boxed in with no closer space: not offered (Task 2).
- Two allies react in initiative order, each once; a second Coordinated Charge in the same round does not re-offer a spent reaction (Task 2).
- A player-character ally gets exactly one prompt; ignoring it (timeout) does nothing and the reaction stays unspent (Task 3).
- The Strike's first step failing (no route, target gone) raises nothing and the action is unspent as today (Task 1).
- Fated Duel is not in the table (Task 1 asserts it) and the plan adds nothing for it.

## Planner findings

- **The prompt already exists.** The spec says player-character allies get a "one-button whisper prompt". `resolveReactions` (`dungeon-combat.mjs:4569`) already routes a non-agent reactor through `requestPlayerReactionDecision` (`:4675`, a Use/Decline card, #1386), gated by `livePlayerReactionOwners`, which admits a player reactor only for an AI-origin trigger, which is exactly this case (the user is the AI). The plan reuses it rather than adding a second prompt; the card's effect line comes from `promptEffectText` (`:4659`), which gets one branch for the new def kind.
- **A def with no item.** Every registry def is matched to an item on the reactor (`reactionItemsFor`, `npc-reactions.mjs:787`), but `resolveReactions` only needs `{ reactor, def, ctx }`. Coordinated Charge's reaction is granted by the feat on the user, so the collector builds options directly from the event (as the champion collectors do for derived defs, `collectChampionOptions`, `:5815`) with a def that carries no `match`. The worker confirms `REACTION_DEFS` consumers (`reactionDefById`, the registry tests) tolerate a def with `match: null`, or marks it `granted: true` and skips it in `reactionItemsFor`.
- **Where to hook.** The sequence's strike step returns `strikeOutcomes` and records; `executeSequenceFeat` (`:~27610`) gets the `runSequence` result back, so the emit goes there, only for the `coordinated-charge` slug, reading the final strike's outcome and damaged amount (the same fields `buildEvent` reads, `creature-events.mjs:56`). The sequence runner stays generic.
- **Trigger registry.** `REACTION_TRIGGERS` (`npc-reactions.mjs:65`) gets `"coordinatedCharge"`; its comment documents the event shape `{ user, struck, userCell }`.
- **Display.** The AI action log and `agent-action-display.mjs` need no change; the reaction card text is the def's label and effect line.

---

### Task 1: The sequence entry

**Files:**
- Modify: `scripts/feat-action-overrides.mjs` (`COORDINATED_CHARGE_PARAMS`, table entry, header comment, `MIN_OVERRIDE_ENTRIES`), `tests/fixtures/feat-action-override-audit.json` (regenerate)
- Test: `tests/feat-action-overrides.test.mjs` (extend)

**Interfaces:**
- Produces: table entry `coordinated-charge` `{ shape: "sequence", params, verifiedText, reviewer }`; params pass `validateSequence`.

- [x] **Step 1: Write failing tests:** the entry loads from the real item, parses to a 2-step sequence, has no `approximate`, and a changed description disables it; `"fated-duel"` is not in the table; the ratchet equals the golden file's `minEntries`.
- [x] **Step 2: Run** `npx vitest run tests/feat-action-overrides.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the entry and regenerate the golden file (the test names its update env var).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1859: Coordinated Charge sequence entry`.

### Task 2: The trigger and the AI allies' reaction

**Files:**
- Modify: `scripts/npc-reactions.mjs` (`REACTION_TRIGGERS`, def `coordinated-charge`, kind `allyStride`), `scripts/dungeon-combat.mjs` (`collectCoordinatedChargeOptions`, `executeCoordinatedChargeReaction`, the emit in `executeSequenceFeat`, `promptEffectText` branch)
- Test: `tests/dungeon-combat-coordinated-charge.test.mjs` (new)

**Interfaces:**
- Produces: `collectCoordinatedChargeOptions(combat, user, struck): { reactor, def, ctx: { struck, summary } }[]`, one per qualifying ally, in initiative order; `executeCoordinatedChargeReaction(combat, chosen, struck)` spends the reaction, Strides closer, returns `{ performed, disrupted? }`.

- [x] **Step 1: Write failing tests (fake combat and scene):** hit-and-damage on an enemy offers the reaction to each qualifying ally and a miss, an ally target and a 0-damage hit offer none; allies at 65 ft, without line of sight, with `getReactionUsed` true or with no closer reachable space are not offered; an AI ally that takes it ends strictly closer to the struck creature, spends its reaction and cannot react again that round; two allies both react once, in initiative order; a disrupted Stride stops and does not throw; the user's first step failing raises nothing; the user itself is never an option.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-coordinated-charge.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the collector, executor and emit; `resolveReactions(combat, { trigger: "coordinatedCharge", mover: user, options }, execute)`.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/npc-reactions*.test.mjs tests/dungeon-combat-reaction*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1859: allies' Coordinated Charge reaction`.

### Task 3: Player-character allies and release

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`promptEffectText`: "Stride toward <creature>, ending closer to it." for the def kind), `module.json`
- Test: `tests/dungeon-combat-coordinated-charge.test.mjs` (extend)

- [ ] **Step 1: Write failing tests:** a player-character ally (not agent-controlled) goes through `requestPlayerReactionDecision` (stubbed) and gets exactly one prompt whose option label and effect text name the struck creature; Use runs the Stride and spends the reaction; Decline and timeout do nothing and leave the reaction unspent; no connected owner means no prompt and no reaction; an AI ally never gets a prompt.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-coordinated-charge.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the card text; the routing already exists.
- [ ] **Step 4: Run** `npx vitest run`. Fix only failures this change causes (override-table counts, trigger-list snapshot tests). Expected: PASS.
- [ ] **Step 5:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#1859: Coordinated Charge (vX.Y.Z)`; merge with `Refs #1859`, no closing keyword; the ticket goes to `verification`.

### Gate

- `npx vitest run` green. World reload on the GM client after the update; no restart.
- Live check by the verifier with an AI user, an AI ally and a player-character ally: the user charges and hits; the AI ally Strides closer using its reaction; the player-character ally gets one Use/Decline card and, on Use, Strides closer; a miss offers nothing.

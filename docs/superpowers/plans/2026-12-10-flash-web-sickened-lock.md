# Flash Web Sickened Lock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A creature that fails Flash Web cannot reduce its Sickened until it Escapes (DC 20); AI creatures can Escape, and so can player characters.

**Architecture:** #1612's Frightened lock (`scripts/unveil-secret.mjs`) becomes a lock on any named condition, read from a marker effect's `lockedCondition`. A new `scripts/flash-web.mjs` owns the Flash Web marker (`flashWeb` save-outcome kind), the AI `escapeWeb` candidate (reusing `executeEscapeMist`) and a GM-side `createChatMessage` handler that frees a player who succeeds at the system Escape action. The Flash Web override loses its GM note.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-flash-web-sickened-lock-design.md` (#1663)

## Global Constraints

- Flash Web text (pinned by the override's `verifiedText`, unchanged): on a failure the target is Immobilized, exposed to numbing toxin and "Sickened 1 and can't reduce its sickened condition until it Escapes (DC 20)". The text has no critical-failure block, so a failure and a critical failure are the same.
- The lock blocks lowering Sickened (`preUpdateItem`) and deleting it for a non-GM user (`preDeleteItem`); a GM is never blocked and deleting the marker is the GM's escape hatch. Unveil Secret behaves exactly as before.
- A repeat Flash Web by the same source replaces its stale marker. No timer on the marker.
- A successful Escape removes Immobilized and the marker; Sickened keeps its value and can then be reduced.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/flash-web.mjs` and new import edges, so the last task runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **`check-roll-install.mjs` cannot see the Escape outcome.** It installs a pre-roll `Check.roll` wrapper (`intercept` and `rerollDecider` run before the dice; nothing observes the result). The established post-roll pattern is a `createChatMessage` handler on the active GM's client reading `message.flags.pf2e.context` (`outcome`, `options`): #1094's `onCreate` in `scripts/action-restriction-install.mjs:139` does exactly this for escape saves. The system's Escape roll carries the roll option `action:escape` (pf2e 8.7.2 `pf2e.mjs:115477`). So the player side is a `createChatMessage` handler, not the wrapper. The worker confirms live that a player's Escape card has `context.options` containing `action:escape` and `context.outcome`; if not, the fallback is the marker's description telling the player and the GM deleting the marker (state which on the PR).
- **Marker reads.** `markerOf(actor, { condition })` in `unveil-secret.mjs` reads only the `unveilSecret` flag, and `check-roll-intercept.mjs:11` imports it for the Unveil reveal; it must keep finding only Unveil markers. The lock therefore gets its own reader over both flags.
- **Only Frightened decays in the module** (`decayFrightenedAtEndOfTurn`, `dungeon-combat.mjs:20395`); the system does not decay Sickened and the module has no Sickened decay. So "the module's own decay checks the lock" needs no Sickened change; the `preUpdateItem` lock covers the system's Retch and the condition badge.
- **Escape plumbing to copy:** `escapeRuneCandidates`/`executeEscapeRune` (`area-move.mjs:729-736`) over `executeEscapeMist(combatant, deps, { subject })`; offered in `computeNpcSummonEntries` beside `escapeRune` (`dungeon-combat.mjs:9379-9381`), executed at `dungeon-combat.mjs:26575`, ranked in `npc-summon-vocabulary.mjs` (`TYPE_RANK`, `candidateIdOf`), displayed in `agent-action-display.mjs` (lines 131 and 252). `mistDeps(combat).rollSkill` is the roll.
- Existing tests to update, not delete: `tests/dungeon-combat-npc-save-outcomes.test.mjs:494` (Flash Web expects the GM note) and `tests/npc-ability-parse-coverage.test.mjs` (the gmNoted piece list and golden counts).

## Review Focus

- Sickened lowered by a non-GM user, by the condition badge, or by Retch while the marker lives: cancelled. The same with no marker: unchanged. GM: never blocked.
- Frightened lock (Unveil Secret) with no Flash Web marker, and a creature with both markers: each condition locked only by its own marker.
- Flash Web hits a creature already holding a Flash Web marker from the same source: one marker. From a different source: both stay (each source's lock is separate).
- The marker is deleted by the GM: Sickened can be reduced again at once; Immobilized stays.
- An AI creature with neither Athletics nor Acrobatics: Escape reports it cannot, spends the action, stays held.
- A player's Escape against some other Immobilized source (no marker): the handler ignores it. A failed Escape and a different action roll: ignored.
- The web's source is defeated or combat ends: the marker has no timer, so combat-end cleanup of module markers (as Unveil Secret's has, if any) must also clear it; confirm and test.

---

### Task 1: Generalize the condition lock

**Files:**
- Modify: `scripts/unveil-secret.mjs` (the lock section, lines 33-100), `scripts/dungeon-combat.mjs:20403` (keep `isFrightenedLocked`)
- Test: `tests/unveil-secret-lock.test.mjs` (extend the existing Unveil lock tests; find them with `grep -l isFrightenedLocked tests/*.mjs`)

**Interfaces:**
- Produces in `unveil-secret.mjs`:
  - `LOCK_MARKER_FLAGS = ["unveilSecret", "flashWeb"]` (frozen).
  - `lockMarkerOf(actor, condition: string): Effect | null`: a live (not expired) effect on the actor whose flag under either name has `lockedCondition === condition`.
  - `isConditionLocked(actor, condition): boolean`; `isFrightenedLocked(actor)` stays as `isConditionLocked(actor, "frightened")`.
  - `shouldBlockConditionChange({ item, changes, markerLive, condition })` and `shouldBlockConditionDelete({ item, markerLive, isGm, condition })`: as the Frightened versions with the slug compared to `condition`; the two Frightened exports stay as wrappers.
  - `handlePreUpdateItem` and `handlePreDeleteItem` look up `item.slug`'s lock through `isConditionLocked(actor, item.slug)` for any condition item (the signatures `module.mjs:1534-1535` call are unchanged).
- `markerOf` is unchanged.

- [ ] **Step 1: Write failing tests:** a `flashWeb` marker with `lockedCondition: "sickened"` cancels lowering a Sickened value and a non-GM delete, and never a GM delete; it does not lock Frightened; an Unveil marker still locks only Frightened; an expired marker locks nothing; the existing Frightened tests pass unchanged; `markerOf(actor)` ignores a `flashWeb` marker.
- [ ] **Step 2: Run** `npx vitest run tests/unveil-secret-lock.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the lock generalization per the Interfaces block.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/check-roll-intercept*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1663: condition lock generalized from Frightened`.

### Task 2: The Flash Web marker and outcome

**Files:**
- Create: `scripts/flash-web.mjs`
- Modify: `scripts/save-outcome-effects.mjs` (`applyOne`, near line 524; the header comment), `scripts/npc-save-outcome-parse.mjs` (the kind list comment near line 38 and `describeOutcomeEffect` near line 381), `scripts/npc-ability-overrides.mjs:176-183`
- Test: `tests/flash-web.test.mjs` (new), `tests/dungeon-combat-npc-save-outcomes.test.mjs:494`, `tests/npc-ability-parse-coverage.test.mjs`, `tests/npc-save-outcome-parse.test.mjs:142`

**Interfaces:**
- Produces in `flash-web.mjs`: `FLASH_WEB_FLAG = "flashWeb"`; `flashWebMarkerOf(actor): Effect | null`; `applyFlashWeb(ctx, effect, { createEffect }): Promise<Effect>`: removes this source's stale markers (matched by `sourceTokenId`, as `applyUnveilSecret` does), then `createEffect(ctx.combatant, ctx.item, ctx.target, [], null, { name: "Flash Web", description, flags })` with `flags[MODULE_ID] = { agentSelfEffect: true, saveOutcome: { kind: "flashWeb" }, flashWeb: { sourceTokenId, sourceActorUuid, sourceCombatantId, lockedCondition: "sickened", escapeDc: effect.escapeDc } }`. The description tells the player: Sickened can't be reduced until you Escape (DC 20); on success the GM or the Escape action frees you.
- Outcome effect shape: `{ kind: "flashWeb", escapeDc: 20 }`; `describeOutcomeEffect` text: `"can't reduce Sickened until it Escapes (DC 20)"`.
- The override's `failure` and `criticalFailure` degrees drop `gmNote` and add `{ kind: "flashWeb", escapeDc: 20 }` to `effects` beside the exposure.

- [ ] **Step 1: Write failing tests:** `applyFlashWeb` creates one marker with the flag fields above and replaces a stale one from the same source and keeps one from another source; a failure and a critical failure of the real Shriezyx item produce Immobilized, Sickened 1, the exposure and the marker, a success none; the shipped override has no `gmNote` and still matches its `verifiedText`; the coverage golden no longer lists Flash Web's gmNote; update the two existing tests named above to the new expectation.
- [ ] **Step 2: Run** `npx vitest run tests/flash-web.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs tests/npc-ability-parse-coverage.test.mjs tests/npc-save-outcome-parse.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the module, the `applyOne` case (`createEffect: createTimedEffectFromRules`, as Unveil Secret), the describer, the doc comments and the override edit.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1663: Flash Web marker and flashWeb outcome`.

### Task 3: Escape for AI and player creatures

**Files:**
- Modify: `scripts/flash-web.mjs`, `scripts/dungeon-combat.mjs` (entries near 9379, dispatch near 26575, a `webDeps(combat)` beside `runeDeps` at 9448), `scripts/npc-summon-vocabulary.mjs` (`TYPE_RANK`, `candidateIdOf`), `scripts/agent-action-display.mjs` (the two type lists), `scripts/module.mjs` (register the handler on the active GM)
- Test: `tests/flash-web-escape.test.mjs` (new)

**Interfaces:**
- Produces in `flash-web.mjs`:
  - `escapeWebCandidates(combatant, deps): Candidate[]`: `[]` without a marker, else one `{ type: "escapeWeb", slug: "escape-the-web", name: "Escape the web", cost: 1, dc: marker.escapeDc, summary: "Escape the web (Athletics or Acrobatics vs DC N)" }`; `deps.markerOf(combatant)` returns `{ escapeDC }` (the field name `executeEscapeMist` reads).
  - `executeEscapeWeb(combatant, deps)`: `executeEscapeMist(combatant, deps, { subject: "the web" })`.
  - `freeFromWeb(actor)`: deletes the Flash Web marker and removes Immobilized (`decreaseCondition("immobilized", { forceRemove: true })`); idempotent, never throws.
  - `onEscapeMessage(message, { isActiveGm, free = freeFromWeb }): Promise<void>`: when `isActiveGm()`, the message's `flags.pf2e.context.options` includes `action:escape`, its `outcome` is `success` or `criticalSuccess`, the speaker's actor has a Flash Web marker: `free(actor)`. Anything else is ignored; never throws.
- `webDeps(combat)` in `dungeon-combat.mjs`: `{ markerOf: (c) => { const m = flashWebMarkerOf(c.actor); return m ? { escapeDC: m.flags[MODULE_ID].flashWeb.escapeDc } : null }, free: (c) => freeFromWeb(c.actor), rollSkill: mistDeps(combat).rollSkill }`.

- [ ] **Step 1: Write failing tests:** the candidate is offered only while marked and costs 1; executing with a successful roll frees (marker gone, Immobilized gone), a failed roll leaves both and reports it, no skills reports it cannot; `onEscapeMessage` frees on a success card from the marked actor, ignores a failure, a non-escape action, an unmarked actor and a non-GM client; the vocabulary ranks `escapeWeb` after `escapeRune` and `candidateIdOf` returns `"escapeWeb"`; marker cleanup at combat end (see Review Focus) is covered if the module has one for Unveil markers.
- [ ] **Step 2: Run** `npx vitest run tests/flash-web-escape.test.mjs tests/npc-summon-vocabulary.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per the Interfaces block; register `Hooks.on("createChatMessage", (m) => onEscapeMessage(m, { isActiveGm }))` beside the other GM hooks in `module.mjs`.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/area-move*.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1663: Escape the web for AI and players`.

### Task 4: Architecture, audit, release

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 2:** Run the `update-architecture-docs` skill (new `flash-web.mjs`; imports from `unveil-secret.mjs`, `area-move.mjs`; `save-outcome-effects.mjs` and `dungeon-combat.mjs` import it); fetch `origin/main`; bump `module.json` (patch); commit `#1663: Flash Web sickened lock (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1663`, no closing keyword. Live check by the verifier: a Shriezyx's Flash Web on a player character fails, Sickened cannot be lowered or removed by that player, the player's Escape action at DC 20 (or the GM deleting the marker) frees them; a Whisper Dragon's Unveil Secret still locks Frightened only.

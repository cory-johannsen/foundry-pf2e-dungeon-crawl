# Player Reaction Prompts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an AI-controlled actor's action fires a reaction trigger for a party actor owned by a connected, non-GM player, that player gets a chat card with **Use** / **Decline** buttons; the AI action awaits the answer (30 s GM-set timeout, timeout = decline) and the existing dispatcher then runs the reaction.

**Architecture:** A new module `scripts/player-reactions.mjs` holds everything testable without Foundry: `playerReactionOwners`, an injectable-timer prompt registry (open / answer / expire / cancel, idempotent), the answer-authorization check and the card HTML builder. `decideReaction` gains an optional `requestPlayerDecision`. Each reaction collector's `agentControlled` gate is replaced by a shared `isReactionActor(reactor, { allowPlayers })`, with `allowPlayers` passed only by awaitable AI-origin trigger paths; synchronous hook paths keep today's behavior (default `false`). `resolveReactions` (the one dispatcher) routes a player reactor through the registry. The GM client posts the card and holds the pending promise; a player's click reaches it over the existing module socket channel.

**Tech Stack:** Foundry VTT v13 module, ES modules, Vitest (node environment, stubs and fake timers).

**Spec:** `docs/superpowers/specs/2026-12-01-player-reaction-prompts-design.md` (issue #1386).

## Global Constraints

- A prompted reactor is a party actor (in `partyActorIds`), not AI-controlled (not `isAgentEligible`, not `agentControlled`), with at least one active non-GM user holding OWNER permission, and the trigger source is an AI-controlled actor's action. Player-on-player triggers never prompt. `isGmLess` does not disable prompting. (spec Who is a prompted reactor)
- A player-controlled reactor with no connected owner is never prompted and never auto-reacts. A reaction is never used without an explicit **Use**. (spec Anti-goals, Resolved decision 3)
- The AI action waits on the card, bounded by the `playerReactionTimeoutSeconds` world setting (default 30, min 5); timeout = decline = `choice: null`, reaction-used flag untouched. The AI-side `REACTION_DECISION_TIMEOUT_MS` is unchanged. (spec Resolved decision 2, Setting)
- Only reactions from `reactionItemsFor(actor)` are offered, with each collector's existing trigger predicates unchanged. One card per reactor per trigger lists the eligible reactions as separate **Use** buttons plus **Decline**; one reaction per round still holds (`getReactionUsed` re-check in the dispatcher). (spec Widening the collectors, Edge cases)
- Only a user who owns the reactor actor, or a GM, can answer; the first valid answer wins; later clicks and post-timeout answers are no-ops. (spec Answering)
- Paths that cannot await a human (`preCreateChatMessage` / `preCreateItem` handlers: AC-bonus reactions on an incoming attack roll, condition negation) do NOT use the player prompt; their collectors keep `allowPlayers` false. The async `applyDamage` wrapper path (Shield Block) may wait. (spec Synchronous hooks)
- A pending prompt resolves as a decline when its reactor is defeated or its combat ends/is deleted, and the card is closed. (spec Edge cases)
- AI-controlled actors' reactions, the reaction-used economy, initiative ordering, move-disruption rules and the GM confirm card for player-driven attackers are untouched. (spec Unchanged)
- Chat HTML is escaped (`escapeReactionHtml`); user-visible strings are localized under `PF2EDC.Dungeon.Combat.` / `PF2EDC.Settings.` in `lang/en.json`.
- A new `scripts/` module with imports means running the `update-architecture-docs` skill and committing the refreshed `docs/architecture.md` in the same PR. Bump `module.json` `version` (patch) from the current `origin/main` value at merge time, never reuse a number. (CLAUDE.md)
- Work in a git worktree off `origin/main`; `npm ci`, never symlink `node_modules`. Run `npx vitest run` before each commit. (CLAUDE.md)

## Review Focus

- No synchronous-hook path ever gains a player reactor: every collector call site not on the awaitable list leaves `allowPlayers` false. A ratchet test pins the list. (Task 3)
- Double answer (two owners, or click plus timeout), non-owner click, answer after the combat ended: exactly one outcome. (Tasks 1, 5)
- A pending prompt is never left dangling when the combat is deleted or the reactor is defeated. (Task 5)
- An AI-controlled party actor and an offline-owner actor behave exactly as today. (Tasks 1, 3)
- The reaction-used flag is set only by the executor on **Use**, never on decline/timeout. (Tasks 2, 4)

---

### Task 1: Pure core — `player-reactions.mjs`

**Files:**
- Create: `scripts/player-reactions.mjs`
- Test: `tests/player-reactions.test.mjs` (new)

**Interfaces:**
- Produces (no Foundry globals; clocks and ids injected):
  - `playerReactionOwners(actor, { users, aiControlledIds, isGmLess, partyIds, sourceIsAi = true }): User[]` — active, non-GM users with OWNER on `actor` (via `actor.testUserPermission(u, "OWNER")`); `[]` when the actor is not in `partyIds`, is in `aiControlledIds`, `sourceIsAi` is false, or has no such user. `isGmLess` is accepted but does not change the result.
  - `canAnswerReactionPrompt(user, ownerIds): boolean` — `user.isGM || ownerIds.includes(user.id)`.
  - `createPromptRegistry({ setTimeout, clearTimeout, randomId })`: `open({ combatId, reactorId, ownerIds, optionIds, timeoutMs }): { promptId, promise }` where `promise` resolves `{ choiceId: string | null, source: "player" | "declined" | "timeout" | "cancelled", answeredBy?: string }`; `answer(promptId, choiceId | null, user): boolean` (true only for the first authorized answer; `choiceId` must be one of `optionIds`, `null` = decline); `cancel(promptId, reason)`; `cancelWhere(predicate, reason)`; `get(promptId)` (pending record or null). Timeout resolves `{ choiceId: null, source: "timeout" }`. Settled prompts are removed.
  - `reactionPromptHtml({ reactorName, triggerText, options: [{ id, label, effect }], timeoutSeconds, esc, format })`: pure HTML with one `<button data-pf2edc-prompt-choice="<optionId>">` per option plus `<button data-pf2edc-prompt-choice="decline">`; all interpolated text escaped.
  - `reactionPromptActionFor(message, { userId, isGM, ownerIds })`: `{ combatId, promptId, enabled }` from `flags[MODULE_ID].reactionPrompt`, or `null`.

- [ ] **Step 1: Write failing tests:** `playerReactionOwners` — connected owner returns it; offline owner `[]`; GM-only owner `[]`; AI-controlled party actor `[]`; non-party actor `[]`; `sourceIsAi: false` `[]`; GM-less run with a connected owner still returns it; two connected owners both returned. Registry with fake timers — an authorized answer resolves `{choiceId, source:"player"}` and a second answer returns false; `null` answer resolves `declined`; a choice id not in `optionIds` is rejected (returns false, prompt still pending); an unauthorized user is rejected; advancing the timer resolves `timeout` with `choiceId: null` and a late answer returns false; `cancel` resolves `cancelled` with `choiceId: null`; `cancelWhere` cancels only matching prompts; the timer is cleared on a normal answer. `reactionPromptHtml` escapes a `<script>` reactor name and renders N+1 buttons. `reactionPromptActionFor` enabled for an owner and a GM, disabled for others, `null` without the flag, disabled once `resolved`.
- [ ] **Step 2: Run** `npx vitest run tests/player-reactions.test.mjs` — expect FAIL.
- [ ] **Step 3: Implement** the module (pure; imports nothing from `dungeon-combat.mjs`).
- [ ] **Step 4: Run** the file and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1386: player reaction prompt core`.

### Task 2: `decideReaction` player source

**Files:**
- Modify: `scripts/npc-reactions.mjs` (`decideReaction`, ~L642)
- Test: `tests/npc-reactions-player-decision.test.mjs` (new)

**Interfaces:**
- Produces: `decideReaction(options, { reactorId, requestDecision, timeoutMs, describe, requestPlayerDecision = null })`. When `requestPlayerDecision` is a function it is used for ANY option count (including one): it receives `{ candidates }` (the same candidate list shape, ids `reactionCandidateId(def.id, reactorId)`, plus the `decline` candidate) and resolves `{ choiceId: string | null, source }`. Result: a known id -> `{ choice: option, source: "player", rationale: null }`; `null`/`"decline"` -> `{ choice: null, source: "declined" }`; `source: "timeout"` or a thrown/rejected request or an unknown id -> `{ choice: null, source: "timeout" | "declined" }`. It NEVER falls back to `fallbackReaction` or `safePolicy` for a player reactor. Without `requestPlayerDecision` the function is byte-for-byte today's.

- [ ] **Step 1: Write failing tests:** one option + Use returns that option with `source:"player"`; one option + decline returns `choice: null`; several options + a specific id returns that option; timeout source returns `choice: null` `source: "timeout"`; a rejected request returns `choice: null` (not a fallback); unknown id returns `choice: null`; with `requestPlayerDecision` absent the existing single-option policy and multi-option fallback behaviors are unchanged (existing tests stay green).
- [ ] **Step 2: Run** the new file — expect FAIL.
- [ ] **Step 3: Implement.** Do not call `withTimeout` here: the registry owns the timeout.
- [ ] **Step 4: Run** the new file, `npx vitest run tests/npc-reactions*.test.mjs` and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1386: decideReaction player decision source`.

### Task 3: Widen the collectors and the dispatcher

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (collectors ~L2696, 2945, 3076, 3280, 6646, 6788, 6957, 7352; `resolveReactions` ~L2800; call sites listed below)
- Modify: `scripts/spell-intercept.mjs` (L68: no change; asserted by the ratchet)
- Test: `tests/dungeon-combat-player-reactions.test.mjs` (new)

**Interfaces:**
- Produces:
  - `isReactionActor(reactor, { allowPlayers = false, sourceIsAi = true, ownersOf } = {}): boolean` — true when `reactor.getFlag(MODULE_ID, "agentControlled")`; otherwise true only when `allowPlayers && sourceIsAi && ownersOf(reactor).length > 0`. `ownersOf` defaults to `playerReactionOwners` bound to live `game.users`, `partyActorIds()` and the run's `aiControlledActorIds`/GM-less state. Replaces the inline `!reactor.getFlag?.(MODULE_ID, "agentControlled")` check in each collector listed under Files; each collector gains an optional `allowPlayers` input (inside its existing `event`/`ctxBase` argument where one exists, else a trailing options object) and computes `sourceIsAi` from its own mover/attacker/subject (`!!source?.getFlag?.(MODULE_ID, "agentControlled")`).
  - In `resolveReactions`: before `decideReaction`, for a group whose reactor is NOT `agentControlled`, compute owners; empty owners -> `continue` (never auto-react); otherwise pass `requestPlayerDecision` (Task 4) to `decideReaction` and skip the AI `requestDecision` for that group. AI reactors take the existing path unchanged.
  - Awaitable call sites that pass `allowPlayers: true` (builder verifies each is on an async path that already awaits `resolveReactions` and whose trigger source is an AI action): the move trigger (~L6236), strike/attack-triggered Strike reactions (`resolveStrikeReactions`), other-triggered options (~L3076/3213), enemy-damages-ally / reduced-to-zero / death collectors (~L6788/6876), and the `applyDamage` wrapper damage-step Shield Block path (~L3494 and ~L3874-3888 when the attacker is AI). Every other collector call site, in particular everything reached from `reaction-intercept.mjs`, `check-roll-install.mjs`, `spell-intercept.mjs`, save and condition `preCreate*` hooks, keeps the default `false`.

- [ ] **Step 1: Write failing tests:** `isReactionActor` — an `agentControlled` combatant is always true; a party combatant with a connected owner is true only with `allowPlayers` and `sourceIsAi`; an offline-owner party combatant is false; a non-party non-agent combatant is false. Collectors with a stub combat: a Shield Block-equipped player combatant is included by `collectDefensiveReactionOptions(..., { allowPlayers: true })` for an AI attacker and excluded for a player attacker and when `allowPlayers` is omitted; a player actor without the reaction item is never included. `resolveReactions` with a prompted player reactor calls the injected player-decision source, runs `execute` only on **Use**, and does not call it when there are no owners. **Ratchet test:** a list in the test file of every collector call site that passes `allowPlayers: true` (match by grep over `scripts/dungeon-combat.mjs`, `scripts/reaction-intercept*.mjs`, `scripts/spell-intercept.mjs`, `scripts/check-roll-install.mjs`); the test fails when a new `allowPlayers: true` appears elsewhere, forcing a conscious edit.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement.** Do the audit as the first sub-step: list every call of `collect*ReactionOptions` / `collectStrikeReactionOptions` / `collectOtherTriggeredOptions` and `findReactiveStrikeOpportunities`, mark each awaitable or synchronous, and record the table as a comment above the ratchet list in the test. If a call site is not clearly awaitable, leave `allowPlayers` false and note it in the table (a player simply is not prompted there; it never auto-reacts).
- [ ] **Step 4: Run** the new file, `npx vitest run tests/dungeon-combat-*reactions*.test.mjs tests/reaction-intercept*.test.mjs tests/npc-reaction*.test.mjs` and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1386: collectors and dispatcher support player reactors`.

### Task 4: Setting, card posting and the player decision request

**Files:**
- Modify: `scripts/module.mjs` (settings registration, near `agentServiceUrl` ~L180)
- Modify: `scripts/dungeon-combat.mjs` (new `requestPlayerReactionDecision`, a module-level registry instance)
- Modify: `lang/en.json`
- Test: `tests/dungeon-combat-player-reactions.test.mjs`

**Interfaces:**
- Produces:
  - World setting `playerReactionTimeoutSeconds` (`Number`, `default: 30`, `config: true`, `scope: "world"`, `range: { min: 5, max: 300, step: 1 }`), name/hint keys `PF2EDC.Settings.PlayerReactionTimeout.Name/.Hint`. A pure `playerReactionTimeoutMs(raw)` clamps to >= 5 s and falls back to 30 s on a non-number.
  - `requestPlayerReactionDecision(combat, reactor, owners, { candidates, trigger, mover, effectLines })`: opens a registry prompt (timeout from the setting), posts ONE chat card (`ChatMessage.create`) whispered to the owners and every GM, with `flags[MODULE_ID].reactionPrompt = { combatId, promptId, reactorId, ownerIds }`, built with `reactionPromptHtml` (reaction label, triggering creature, one-line effect per option from the existing `describe` / the confirm-card effect text, timeout note), awaits the registry promise, then edits the card to its final state (`flags...reactionPrompt.resolved = true`, buttons removed, outcome line: used / declined / timed out / cancelled). Returns the `{ choiceId, source }` that `decideReaction` consumes. Never throws (a card failure resolves as a decline and logs `console.error("pf2e-dungeon-crawl | #1386: ...")`).
  - Lang keys under `PF2EDC.Dungeon.Combat.`: `ReactionPromptCard`, `ReactionPromptUse`, `ReactionPromptDecline`, `ReactionPromptTimeoutNote`, `ReactionPromptUsed`, `ReactionPromptDeclined`, `ReactionPromptTimedOut`, `ReactionPromptCancelled`.

- [ ] **Step 1: Write failing tests:** `playerReactionTimeoutMs` (default, 5 s floor, bad input); `requestPlayerReactionDecision` with a stubbed `ChatMessage`/registry: posts exactly one card with the right whisper recipients (owners + GMs) and flags, resolves `{choiceId: "reaction:shield-block:<id>", source:"player"}` when the stub answers, resolves a decline on timeout and edits the card to the timed-out state, and a `ChatMessage.create` rejection resolves a decline without throwing.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** and wire `requestPlayerReactionDecision` into the `resolveReactions` branch added in Task 3 (`requestPlayerDecision: ({ candidates }) => requestPlayerReactionDecision(combat, reactor, owners, { candidates, trigger: event.trigger, mover: event.mover ?? event.subject })`).
- [ ] **Step 4: Run** the file and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1386: reaction prompt card and timeout setting`.

### Task 5: Answering, relay and cleanup

**Files:**
- Modify: `scripts/module.mjs` (`renderChatMessageHTML` binding next to the #931 reaction-confirm binding ~L702; `deleteCombat` and `updateCombatant` hooks; socket registration)
- Modify: `scripts/dungeon-combat.mjs` (exported `answerPlayerReactionPrompt`, `cancelPlayerReactionPrompts`)
- Modify: `scripts/dungeon-remote.mjs` or `scripts/player-choice.mjs` socket handler (whichever already owns the shared `module.pf2e-dungeon-crawl` channel; add one message `type: "reaction-prompt-answer"` handled only on the GM client)
- Test: `tests/dungeon-combat-player-reactions.test.mjs`

**Interfaces:**
- Produces:
  - `answerPlayerReactionPrompt(promptId, choiceId | null, user)` — on the GM client: validates with `canAnswerReactionPrompt` against the prompt's recorded `ownerIds`, then `registry.answer(...)`; returns boolean.
  - Click binding: `reactionPromptActionFor(message, { userId, isGM, ownerIds })` decides whether buttons are enabled; a click on `button[data-pf2edc-prompt-choice]` disables all buttons, then: GM client -> `answerPlayerReactionPrompt` directly; player client -> `game.socket.emit(SOCKET, { type: "reaction-prompt-answer", promptId, choiceId, userId: game.user.id })`. The GM-side socket handler ignores messages when `!game.user.isGM`, resolves the user from `msg.userId` (never trusts a client-supplied permission claim) and calls `answerPlayerReactionPrompt`. Following the existing dungeon-remote pattern: handler is registered once, guards `msg?.type`, errors are caught and logged.
  - `cancelPlayerReactionPrompts(combatId, reason)` — `registry.cancelWhere(p => p.combatId === combatId, reason)`; called from the `deleteCombat` hook and from the `updateCombatant` handler when a combatant becomes defeated (cancels prompts whose `reactorId` is that combatant).

- [ ] **Step 1: Write failing tests:** `answerPlayerReactionPrompt` accepts the owner and a GM, rejects another player and an unknown prompt id, and is idempotent; a socket message with a forged `userId` that does not own the reactor is rejected; `cancelPlayerReactionPrompts("c1")` resolves only that combat's prompts as `cancelled` and closes their cards; a defeated reactor cancels only its own prompt; the click binding disables buttons after one click (stub DOM like `tests/reaction-intercept-html.test.mjs`).
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement.** Confirm the socket channel owner by reading `player-choice.mjs`'s `registerChoiceSocket` and `dungeon-remote.mjs`'s `registerDungeonActionSocket`; extend the one that fits and register nothing twice.
- [ ] **Step 4: Run** the file and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1386: answer, relay and cleanup for reaction prompts`.

### Task 6: Architecture docs, version bump, ship and verification

**Files:**
- Modify: `docs/architecture.md` (via `update-architecture-docs`), `module.json`

- [ ] **Step 1: Run** the `update-architecture-docs` skill (new module `player-reactions.mjs` and its importers) and commit the regenerated `docs/architecture.md`.
- [ ] **Step 2: Bump** `module.json` `version` by one patch from the value on current `origin/main`.
- [ ] **Step 3: Run** `npx vitest run` — expect PASS.
- [ ] **Step 4: PR** with an explicit `gh pr merge --squash --subject/--body` and no closing keyword. After merge: apply `verification`, remove `in progress` and `claimed`, keep #1386 open.
- [ ] **Step 5: Live check** (Foundry, a connected player owning a party actor): an AI actor moves out of the player's reach and the player is offered Reactive Strike; an AI actor attacks and the player is offered Shield Block before damage is applied; **Decline** and a 30 s timeout both let the AI proceed and leave the reaction unused; a second owner or the GM clicking after the answer does nothing; an offline owner's actor is not prompted and does not react; an AI-controlled party actor still reacts on its own; deleting the combat mid-prompt closes the card. Close #1386 only after this passes.

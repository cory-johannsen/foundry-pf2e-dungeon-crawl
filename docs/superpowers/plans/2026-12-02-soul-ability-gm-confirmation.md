# Optional GM Confirmation for Soul-Devouring Abilities Against Dying PCs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a world setting `soulAbilitiesOnPcs` (`automatic` default | `confirm` | `never`) controlling whether Drain Soul / Trap Soul may be used on dying **player characters**: `confirm` posts a GM card (stakes text; Allow / Decline / Allow for the rest of this combat) before the action is spent, a decline or timeout makes the AI re-decide with that (ability, target) pair excluded, GM-less runs hide the entries when not `automatic`, and the confirmation is recorded in the AI action history.

**Architecture:** A pure `soulAbilityPolicy({ mode, targetIsPc, gmPresent, alwaysAllowed })` and `targetIsPc(actor, party)` in `scripts/npc-dying-abilities.mjs` (#1064's module) gate the `npcDyingTarget` vocabulary; a new `scripts/soul-confirm.mjs` builds the card (stakes text, buttons) and owns the pending record helpers on top of #931's `pendingReactions` flag map; `dungeon-combat.mjs` adds the `requestSoulConfirm` hold in the executor, an `answerSoulConfirm` resolver (Allow -> run #1064's execution; Decline/timeout -> exclude and re-decide), a per-turn `excludedCandidates` field, and a fallback-timer guard; `module.mjs` registers the two settings and binds the card's buttons through the same `renderChatMessageHTML` family as #931.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 chat/settings, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-soul-ability-gm-confirmation-design.md`

## Global Constraints

- **Prerequisite (check first, stop if missing):** #1064's implementation (`scripts/npc-dying-abilities.mjs`, families `dyingDrain`/`dyingTrap`, the `npcDyingTarget`-style entries built in the `dungeon-combat.mjs` npcSelf vocabulary, executors `applyNpcDrainSoul`/`applyNpcTrapSoul`) must be on `origin/main` -- at planning time only #1064's *plan* (`docs/superpowers/plans/2026-12-02-ai-npc-dying-creature-abilities.md`) is merged. If the module/executors are absent, stop and tell the dispatcher rather than recreating them; names below follow that plan -- reconcile any rename at implementation time.
- **Existing facts (verified):** #931's confirm card: `postReactionConfirmCard(combat, chosen, attacker, decision, ...)` (`dungeon-combat.mjs` ~line 4958) writes `pendingReactions[confirmId]` through `updatePendingReactionMap`, posts a `ChatMessage` with `whisper: ChatMessage.getWhisperRecipients("GM")` and `flags.pf2e-dungeon-crawl.reactionConfirm = { combatId, confirmId }`, returns `{ confirmPending: true, confirmId }`; `answerReactionConfirm(combatId, confirmId, accept, { cardMessage })` (~line 5137; GM-only; status `pending` -> `used|declined`; edits the card: strips `.pf2edc-reaction-confirm` and appends `ReactionConfirmResolved`); the button binding is the `renderChatMessageHTML` hook in `module.mjs` (~line 795) using `reactionConfirmActionFor(message, { isGM })` and `button[data-pf2edc-reaction]` with `accept`/`decline` values; `isGmLessCombat(combat)` exported (~line 4928); `AGENT_TIMEOUT_MS = 45000` (line 1563) and `armAgentTimeout` falls back to the heuristic if the per-turn-state `counter` is unchanged when it fires; the per-turn state is enumerated in **three places** (`initAgentTurnState` in `agent-candidates.mjs`, `getAgentTurnState` and `setAgentTurnState` in `dungeon-combat.mjs`); world settings are registered in `module.mjs` with `game.settings.register(MODULE_ID, key, { scope: "world", config: true, ... })` next to `actionPaceDelayMs` (~line 266); the party is `game.actors.party.members`.
- **Settings:** `soulAbilitiesOnPcs` (world, config, `choices: { automatic, confirm, never }` with localized labels, default `"automatic"`, hint "How monsters may use Drain Soul and Trap Soul on dying player characters.") and `soulAbilityConfirmTimeoutS` (world, config, Number, default 120, range 15-900, hint "How long the GM confirmation card waits before counting as a decline."); add all four localization strings (and the card strings, Task 2) to `lang/en.json`; a missing/malformed value reads as `automatic` / 120.
- **`soulAbilityPolicy({ mode, targetIsPc, gmPresent, alwaysAllowed }) -> "offer" | "confirm" | "hide"` (pure, the spec's table):** non-PC target -> `offer` in every mode; PC + `automatic` -> `offer`; PC + `confirm`: GM present -> `alwaysAllowed ? "offer" : "confirm"`, GM-less -> `hide`; PC + `never` -> `hide`; unknown mode -> treated as `automatic`. `targetIsPc(actor, partyMembers)` = `actor.type === "character"` and the actor is a party member (human- or AI-controlled alike); NPC allies and monsters are never gated. `gmPresent` = `!isGmLessCombat(combat)` and an active GM user exists (`game.users.activeGM`; **discover** how the hosted run's always-connected Agent account appears as a GM user -- the existing `isGmLessCombat` is the authority, per #931's comment). `alwaysAllowed` = `combat.getFlag(MODULE_ID, "soulAlwaysAllowed")?.[abilitySlug] === true`.
- **Vocabulary gate:** where #1064's builder produces a Drain Soul / Trap Soul entry per eligible dying target, call the policy per (ability, target): `hide` drops the entry; `confirm` keeps it with `needsConfirm: true` and appends " -- requires GM confirmation" to the deterministic summary; `offer` unchanged. **`automatic` output must be byte-for-byte #1064's** (regression test).
- **Confirm card (`scripts/soul-confirm.mjs`):** `buildSoulStakesText({ ability, target, dc, degrees })` deterministic from the real descriptors/DCs (read the DC and save from #1064's descriptor, **never hard-code 25/38**): Drain Soul -> "raises `<name>`'s Doomed by 1-3 on a failed Will DC `<dc>` save (currently dying `<n>`, Doomed `<m>`); a death from it can't be undone short of an 8th-rank spell or ritual"; Trap Soul -> "on a failed Fortitude DC `<dc>` save `<name>`'s soul is trapped and the body turns to dust; on a success `<name>` is Drained 2"; `soulConfirmCardHtml({ confirmId, actorName, targetName, abilityName, stakes, esc })` with three buttons `data-pf2edc-soul="allow" | "decline" | "always"`, all text escaped; the record `pendingReactions[confirmId] = { kind: "soulAbility", abilitySlug, actorId, targetId, candidateId, round, turn, status: "pending", expiresAt }` (same map, so combat cleanup of `pendingReactions` covers it; **verify** no existing code iterates `pendingReactions` assuming a reaction `defId` -- guard with `kind`), `expiresAt = Date.now() + timeoutS * 1000`.
- **Hold in the executor:** in `applyAgentDecision` (and the loop in `runAgentDecisionLoop`) a chosen `needsConfirm` candidate calls `requestSoulConfirm(combat, combatant, candidate)` **before** the cost is spent or any save rolled; it re-checks the policy against the **live** setting and flags (mode changed to `automatic` -> proceed; to `never` -> exclude), posts the card, stores `turnState.pendingConfirm = confirmId`, and returns `{ confirmPending: true, confirmId }`. A card that fails to post: log a GM-visible console error, add the pair to `excludedCandidates` for the turn, action unspent (the safe direction).
- **Turn flow while a card is pending (the one real design decision here):** the agent loop must **stop deciding** (return) while `turnState.pendingConfirm` is set, and the 45 s `armAgentTimeout` fallback must **not** play the heuristic over it: in `armAgentTimeout`, if the stored turn state has `pendingConfirm` whose record is still `pending` and not past `expiresAt`, re-arm and return instead of falling back (test with a fake clock past 45 s and past the confirm timeout); when the confirm timeout elapses the same timer path resolves the record as `timedOut`. `answerSoulConfirm` resumes by **clearing `pendingConfirm`**, then (Allow) executing the stored candidate through the normal executor with a `confirmed: true` marker so the gate does not re-prompt, or (Decline/timeout) adding `{ abilitySlug, targetId }` to `excludedCandidates`, clearing `pendingConfirm`, and re-running the decision loop for that combatant (`runAgentDecisionLoop` entry used for the turn start).
- **Resolution:** Allow -> re-check the target is still dying and adjacent/visible (stale -> action unspent, card edited with the reason, then re-decide); run #1064's execution unchanged; the status becomes `allowed`. "Allow for the rest of this combat" sets `combat` flag `soulAlwaysAllowed[abilitySlug] = true` then behaves as Allow (status `alwaysAllowed`); the flag is cleared with the combat (it lives on the combat document). Decline -> status `declined`, card edited "Declined", pair excluded, action unspent. Timeout -> `timedOut` (= decline, "Timed out"). Combat end/deletion or the GM gone with a pending card -> `expired`, nothing executes (**discover** the existing combat-end cleanup hook and add the expiry there). A click by a non-GM is ignored; a click on a closed/unknown `confirmId` is ignored with `ui.notifications.info`. Card editing reuses the #931 pattern (`cardMessage.update({ content, flags.pf2e-dungeon-crawl.soulConfirm.resolved: true })`).
- **`turnState.excludedCandidates`:** array of `{ abilitySlug, targetId }`, new per-turn field (default `[]`; add to all **three** enumeration points; cleared with the rest of the turn state because the state is keyed to round/turn); a pure `isExcluded(candidate, excluded)` and one post-filter applied where the candidate list is assembled for the turn (`getPendingAgentTurn`, where the vocabulary entries are turned into candidates -- **find the join point** and filter there so every builder is covered, rather than editing each). **Collision note:** #1120 (planned) also adds a field to these same three places -- whichever lands second must rebase; tests assert each field's default independently.
- **AI history (#925/#953):** the record gains `confirmation: { requested: true, answer: "allowed"|"declined"|"timedOut"|"alwaysAllowed"|"expired", answeredBy?, ms }`; a declined candidate leaves a record noting the excluded `(ability, target)`; the formatter appends "GM allowed" / "GM declined -- re-decided" (**find** the formatter in `ai-history-pages.mjs`/`ui/ai-action-log-view.mjs`); the GM page shows the full record; public pages show nothing new (GM-only data, like the decision details).
- **Errors:** every failure path errs toward not using the ability; hooks and the executor never throw into the combat turn; if the target stops being dying before the answer, the allowed action aborts unspent and the card says why.
- **Out of scope:** other permanent-consequence abilities (Devour a Soul etc. can adopt the policy later), changing #1064's default, confirming anything on NPC/monster targets.
- **Architecture impact:** new module `scripts/soul-confirm.mjs` imported by `dungeon-combat.mjs`/`module.mjs`; `npc-dying-abilities.mjs` gains the policy -- run the `update-architecture-docs` skill in the same PR (Task 4).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; no `tools/agent-service/` change -- `needsConfirm` rides in the summary text -- no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.41 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- While a card is pending the 45 s fallback does **not** play the heuristic over the turn, and after the confirm timeout the pending record resolves as `timedOut` and the AI re-decides without the pair (Task 3 test with a fake clock).
- Declining (or timing out) never spends the action, and the same (ability, target) is never re-offered later in the **same turn** but is offered again on the next turn (Task 2 + 3 tests).
- Changing the setting from `confirm` to `automatic`/`never` between listing and execution is honored at execution time; a PC that stops dying before the answer aborts unspent (Task 3 test).
- GM-less run + `confirm`: the PC entries are hidden and **non-PC** dying targets are still offered; AI-controlled party members count as PCs, NPC allies do not (Task 1 test).
- A second Drain Soul candidate for a different dying PC after "Allow for the rest of this combat" posts no card; the flag does not leak to the next combat (Task 2 + 3 tests).

---

### Task 1: Settings, policy and the vocabulary gate

**Files:**
- Modify: `scripts/module.mjs` (two settings), `lang/en.json`, `scripts/npc-dying-abilities.mjs` (`soulAbilityPolicy`, `targetIsPc`), `scripts/dungeon-combat.mjs` (gate in the dying-target vocabulary builder, `needsConfirm` + summary)
- Test: `tests/npc-dying-abilities.test.mjs` (extend), `tests/dungeon-combat-dying-abilities*.test.mjs` (extend; `ls tests | grep dying`)

**Interfaces:**
- `soulAbilityPolicy({ mode, targetIsPc, gmPresent, alwaysAllowed }) -> "offer"|"confirm"|"hide"`, `targetIsPc(actor, partyMembers) -> boolean`, `readSoulMode(getSetting) -> "automatic"|"confirm"|"never"`.

- [x] **Step 1: Write failing tests**: every row of the policy table (including `alwaysAllowed`, GM-less, non-PC, unknown mode); `targetIsPc` for human-owned and AI-controlled party characters, NPC allies, monsters and non-party characters; settings registered with the right defaults/ranges/choices; `readSoulMode`/timeout read fallbacks; the vocabulary: `hide` removes entries, `confirm` marks `needsConfirm` and annotates the summary, `automatic` output **identical** to #1064's (deep-equal against the pre-change fixture), non-PC targets untouched in all modes.
- [x] **Step 2: Run** `npx vitest run tests/npc-dying-abilities.test.mjs tests/dungeon-combat-dying-abilities*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "#1188: soul-ability setting, policy and vocabulary gate"
```

---

### Task 2: Confirm card and pending record

**Files:**
- Create: `scripts/soul-confirm.mjs` (`buildSoulStakesText`, `soulConfirmCardHtml`, `soulConfirmRecord`, `soulConfirmActionFor(message, { isGM })`)
- Modify: `scripts/module.mjs` (button binding next to #931's), `lang/en.json` (card strings)
- Test: `tests/soul-confirm.test.mjs` (new)

**Interfaces:**
- `buildSoulStakesText({ ability, target, dc, dying, doomed }) -> string`, `soulConfirmCardHtml(args) -> string`, `soulConfirmRecord({ abilitySlug, actorId, targetId, candidateId, round, turn, timeoutS, now }) -> record`, `soulConfirmActionFor(message, { isGM }) -> { combatId, confirmId, enabled } | null`.

- [x] **Step 1: Write failing tests**: stakes text per ability with the DC from the descriptor and the target's current dying/Doomed values (a different DC changes the text); card HTML has the three buttons with `data-pf2edc-soul` values, escapes hostile names, and contains no GM-only data outside the whisper; the record shape and `expiresAt` from the timeout setting; `soulConfirmActionFor` enabled only for the GM and unresolved; the binding ignores #931's cards (different flag) and vice versa (**regression**: `reactionConfirmActionFor` unchanged).
- [x] **Step 2: Run** `npx vitest run tests/soul-confirm.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/soul-confirm.test.mjs tests/npc-reactions*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "#1188: GM confirmation card for soul abilities"
```

---

### Task 3: Hold, resolution, exclusions and the fallback guard

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`initAgentTurnState` + `isExcluded`), `scripts/dungeon-combat.mjs` (`getAgentTurnState`/`setAgentTurnState` fields `pendingConfirm`, `excludedCandidates`; `requestSoulConfirm`, `answerSoulConfirm`, the post-filter, the loop stop, the `armAgentTimeout` guard, expiry at combat end), `scripts/soul-confirm.mjs` (`answerSoulConfirm` core if kept pure-ish)
- Test: `tests/dungeon-combat-soul-confirm.test.mjs` (new), existing turn-state tests (extend)

**Interfaces:**
- `requestSoulConfirm(combat, combatant, candidate) -> Promise<{ confirmPending: true, confirmId } | { proceed: true } | { excluded: true }>`, `answerSoulConfirm(combatId, confirmId, answer, { cardMessage }) -> Promise<"allowed"|"declined"|"timedOut"|"alwaysAllowed"|"expired"|null>`, `isExcluded(candidate, excluded) -> boolean`.

- [x] **Step 1: Write failing tests (mocked loop, fake timers)**: a `needsConfirm` candidate posts the card and holds (action unspent, no save rolled, `pendingConfirm` stored); Allow runs #1064's execution once (with `confirmed`), Decline excludes the pair and re-decides with the action unspent, timeout behaves as Decline; Allow-for-combat sets the flag, stops further prompts for that ability this combat and is gone with the combat; the 45 s fallback does not fire while pending and does after the record is closed; non-GM click ignored, closed/unknown id ignored with a notice; setting changed mid-wait honored; target no longer dying aborts unspent; card post failure excludes the pair; combat end expires pending cards; the three turn-state points default `excludedCandidates: []`/`pendingConfirm: null` and stored state from before this change reads those defaults; **regression**: `automatic` mode never posts a card and #931's reaction cards, `answerReactionConfirm` and the fallback timer behave as before.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-soul-confirm.test.mjs tests/agent-candidates*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/agent*.test.mjs tests/soul-confirm.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1188: hold soul abilities for GM confirmation and re-decide on decline"
```

---

### Task 4: AI history, docs and version

**Files:**
- Modify: the AI history record builder and formatters (**find**: `recordAgentAction`/`decisionDetailFields` region of `dungeon-combat.mjs`, `ai-history-pages.mjs`, `ui/ai-action-log-view.mjs`), `docs/architecture.md`, `module.json`
- Test: `tests/ai-history*.test.mjs` / `tests/ai-action-log*.test.mjs` (extend)

- [ ] **Step 1: Write failing tests**: the `confirmation` field is recorded for each answer, the formatter clauses ("GM allowed", "GM declined -- re-decided"), the GM journal page shows the full record, a declined record shows the excluded `(ability, target)`, public/non-GM views show none of it, records without `confirmation` render as before.
- [ ] **Step 2: Run** `npx vitest run tests/ai-history*.test.mjs tests/ai-action-log*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4:** Run the `update-architecture-docs` skill (new module and edges); bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts docs module.json tests
git commit -m "#1188: record soul-ability confirmations in the AI history"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). With `confirm`, a soul eater's Drain Soul against a dying PC posts the card; Decline leads to a different action; Allow runs the save; leaving the card unanswered past the timeout re-decides; with no GM the entry is not offered; `never` hides it for PCs; "Allow for the rest of this combat" stops repeat prompts.

## Self-review

- Spec coverage: three-mode setting and timeout setting (Task 1); policy table and PC definition (Task 1); vocabulary gate with `needsConfirm` summary (Task 1); card with stakes text and three buttons (Task 2); hold before spending, Allow/Decline/timeout/always-allow/expiry resolution and exclusion re-decide (Task 3); AI history confirmation record (Task 4); error handling throughout.
- Deviations (planning-time): the spec's open question on `excludedCandidates` is resolved as a new per-turn state field filtered at the candidate join point; the spec is silent on the fallback timer racing the pending card, so the plan adds an explicit `armAgentTimeout` guard; the plan depends on #1064's code (only its plan is merged) and says to stop if it is absent; the card buttons use a distinct `data-pf2edc-soul` attribute and flag so #931's binding is unaffected.
- Names consistent: `soulAbilitiesOnPcs`, `soulAbilityConfirmTimeoutS`, `soulAbilityPolicy`, `targetIsPc`, `readSoulMode`, `soul-confirm.mjs`, `buildSoulStakesText`, `soulConfirmCardHtml`, `soulConfirmRecord`, `soulConfirmActionFor`, `requestSoulConfirm`, `answerSoulConfirm`, `isExcluded`, `excludedCandidates`, `pendingConfirm`, `soulAlwaysAllowed`, `needsConfirm`, `kind: "soulAbility"`, `confirmation`.

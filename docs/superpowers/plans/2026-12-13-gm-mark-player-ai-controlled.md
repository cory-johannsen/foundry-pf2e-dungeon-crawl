# GM Mark Player AI-Controlled Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM can mark a party member AI-controlled (and back) for the run, from the Combat Tracker context menu and a token HUD button; the AI then plays the character, reaction prompts for it are skipped and the marching order follows it.

**Architecture:** A new writer `setActorAiControlled(sceneId, actorId, on)` in `scripts/dungeon-runner.mjs`, beside `setMarchingOrder` (~972), adds or removes the actor in the run's `aiControlledActorIds` (the list `isAgentEligible`, `livePlayerReactionOwners` and `effectiveMarchingOrder` already read). A Foundry-facing wrapper in `scripts/combat-leaves.mjs` next to `toggleAgentControlled` (~258) applies it to the running combats' combatants, posts the whispers and the GM notice; the two surfaces call it.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-gm-mark-player-ai-controlled-design.md` (#2321, owner request 2026-12-12); builds on #20 (`docs/superpowers/specs/2026-09-21-offline-player-ai-control-design.md`).

## Global Constraints

- `setActorAiControlled(sceneId, actorId, on, { settingsRef } = {}) => state | null`: the **only** writer of this list besides run creation. `on: true` appends `actorId` (no duplicate) to `aiControlledActorIds` and to the end of `marchingOrder`; `on: false` removes it from both; a missing run returns `null` and writes nothing; it throws on a non-string `actorId`. It persists through the existing `persist`, so the world setting `dungeonRuns` keeps its shape and the marching-order permutation invariant `setMarchingOrder` checks holds afterwards.
- Guards (refused with a GM notice, nothing written): a non-GM user (`game.user.isGM` false); an actor that is not a party member (`partyActorIds()`); a GM-less run (`isGmLessRunState(run)`, whose list is computed differently); no run for the scene.
- Per run, nothing stored on the actor. A new run recomputes the list from who is logged in (`computeAiControlledActorIds`, unchanged).
- Running combats: for every module combat on the scene (`isModuleCombat`), turning **on** sets `agentControlled: true` on the actor's combatants; if it is that combatant's turn the agent takes the remaining actions (the existing agent turn runner reads the flag). Turning **off** clears the flag **when that combatant's current turn ends**, never mid-turn: if `combat.combatant?.id` is the combatant and an agent turn is in progress, the clear is deferred to the combatant's `pf2e.endTurn`; otherwise it clears at once. With no running combat only the run list changes (combatants pick it up at creation through `createCombat`, `combat-leaves-2.mjs` ~106, which already tests the list).
- The player: sheet, ownership and permissions untouched; no client lock. A whispered chat card goes to the owning (non-GM) users of the actor both ways ("<name> is now AI-controlled" / "is back under your control"), and the same line to the GM chat; no pop-up dialog.
- Both surfaces are GM-only and show the current state ("Mark AI-controlled" / "Return to player").
- Foundry 14 only. Runtime change (`scripts/`, `lang/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2321, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| run state | n/a | `getRunState(sceneId)` returns the world-setting object `{ aiControlledActorIds: [id...], marchingOrder: [id...], hostUserId, completed, ... }` (a plain Array, not a Set); printed live in Task 1 Step 1 |
| party | n/a | `partyActorIds()` (a Set of actor ids from `game.actors.party.members`); the actor is a member when its id is in the Set |
| combatant flag | n/a | `combatant.getFlag(MODULE_ID, "agentControlled")` boolean; a combatant's `actor.id` matches the list's ids |
| owners | n/a | `actor.ownership` map of user id to level; the owning player users are the non-GM users with level 3 (`CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER`), as `playerReactionOwners` finds them |
| GM user | n/a | `game.user.isGM`; `game.users.activeGM` for the GM's own whisper |
| tracker menu | legacy `{ name, icon, condition(li), callback(li) }` entries | `combatantContextEntries()` in `module.mjs` (~1857) adapted per core version (#1630); the entry's `condition` currently hides party members |
| token HUD | n/a | `Hooks.on("renderTokenHUD", (app, element))`, `app.object.document` the token document, `element` an HTMLElement or jQuery; the same shape `handleSwallowCorpseHud` handles |

Type branches: on vs off; party vs non-party actor; GM vs player user; a GM-less run; no run; no combat vs combat with the actor's combatant present, its turn in progress and not in progress; owned vs unowned actor; the list already holding or not holding the id. Each is in the tests, with a live-shaped run state, party Set and combatant beside a hand-written shape.

## Review Focus

- A player user, a non-party actor and a GM-less run are refused and nothing is written (Task 1).
- Turning on twice does not duplicate the id; turning off removes it from `aiControlledActorIds` and `marchingOrder`, leaving a valid permutation (Task 1).
- Turning on in a running combat sets the flag on that actor's combatants and the AI takes the turn; turning off never interrupts an agent turn in progress (Task 2).
- Reaction prompts skip a marked character and resume when it is returned to the player (Task 2).
- The owning player gets a whisper both ways and their sheet and ownership are unchanged (Task 2).

## Planner findings

- `toggleAgentControlled` is not changed: it still refuses a party member (its guard is deliberate and tested). The context-menu entry's `callback` calls the new wrapper for a party member and `toggleAgentControlled` for everyone else, and its `condition` stops hiding party members.
- The Combat Tracker context-menu and token HUD hooks are already used by this module in Foundry 14 shapes (`combatantContextEntries()` adapted for core v14 by #1630; `renderTokenHUD` with `handleSwallowCorpseHud`), so Task 2 reuses those two patterns rather than inventing a hook; Task 2 Step 1 confirms them live (the owner-review point).
- `createCombat` already flags a combatant from the run list at creation, so a combat started after the toggle needs no extra code.

---

### Task 1: The writer and its guards

**Files:**
- Modify: `scripts/dungeon-runner.mjs` (`setActorAiControlled`)
- Create: `scripts/gm-ai-control.mjs` (pure `aiControlGuard({ isGm, isParty, isGmLessRun, hasRun }) => { ok: boolean, reason: string | null }`, `ownerUserIds(actor, users) => [userId]`)
- Test: `tests/dungeon-runner-ai-control.test.mjs` (new), `tests/gm-ai-control.test.mjs` (new)

**Interfaces:**
- Produces: `setActorAiControlled(sceneId, actorId, on, { settingsRef })` (above); `aiControlGuard(...)` returning the first failing reason (`not-gm`, `not-party`, `gm-less`, `no-run`) in that order; `ownerUserIds(actor, users)` returns the non-GM users with OWNER level (3) in `actor.ownership`.

- [ ] **Step 1 (live gate, worker, read-only):** print a live run's `aiControlledActorIds` and `marchingOrder` and `isGmLessRunState(run)`; confirm the actor ids in the list are actor ids (not token ids); record on the ticket.
- [ ] **Step 2: Write the failing tests:** `setActorAiControlled` adds once and not twice, appends to `marchingOrder`, removes from both on off (the remaining `marchingOrder` is a valid permutation per `isMarchingPermutation`), returns null with no run and throws on a non-string id; `aiControlGuard` for each reason and the order; `ownerUserIds` returns the owner users and never the GM or an observer. Fixtures carry a live-shaped run (Arrays) beside a hand-written one.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-runner-ai-control.test.mjs tests/gm-ai-control.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass,** then the marching-order neighbours (`ls tests | grep -i "marching\|dungeon-runner"`). PASS.
- [ ] **Step 6: Commit** `feat(#2321): setActorAiControlled and its guards`.

---

### Task 2: The wrapper, the two surfaces, architecture and version

**Files:**
- Modify: `scripts/combat-leaves.mjs` (`setPartyMemberAiControlled(actor, on)`: guards, the writer, the running combatants' flags with the deferred clear, whispers), `scripts/module.mjs` (extend the tracker context entry at ~1857: show for a party member and route it; register `renderTokenHUD` for the new button), `scripts/dungeon-combat.mjs` (the deferred clear on `pf2e.endTurn`, beside the other end-of-turn work), `lang/en.json` (entry and notice text), `docs/architecture.md` (via `update-architecture-docs`), `module.json` (`version`, `download`)
- Test: `tests/combat-leaves-ai-control.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `setPartyMemberAiControlled(actor, on) => { ok, reason? }`; `handleAiControlHud(app, element)` (GM only; one button with `data-action="pf2edc-ai-control"`, labelled with the current state; re-render removes and re-adds it); a `pendingAiClear` set of combatant ids cleared by the `pf2e.endTurn` hook.

- [ ] **Step 1 (live gate, worker, read-only):** on a scratch world confirm the Combat Tracker context menu entry shows for a party combatant after the `condition` change and that `renderTokenHUD` receives `(app, element)` with the token document; confirm the agent turn runner reads `agentControlled` at the start of each decision (so a flag set mid-turn takes effect at once) and not once per turn; record on the ticket.
- [ ] **Step 2: Write the failing tests:** a non-GM, a non-party actor and a GM-less run are refused with a notice and write nothing; on writes the run list and sets the flag on the actor's combatants in two combats; on during that combatant's turn sets the flag at once; off clears the flag at once when it is not that combatant's turn, and defers to its turn end when it is (the flag stays until `pf2e.endTurn` fires for it, then clears); `livePlayerReactionOwners` returns `[]` for a marked character and its owners again after off; the owning player gets one whisper each way and the GM one line, no dialog; the HUD button appears for the GM only and shows the right label; the tracker entry routes a party member to the wrapper and a non-party combatant to `toggleAgentControlled`. Fixtures use live shapes.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/combat-leaves-ai-control.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass,** then `npx vitest run tests/dungeon-runner-ai-control.test.mjs tests/gm-ai-control.test.mjs tests/combat-leaves-ai-control.test.mjs tests/module-manifests.test.mjs` plus the neighbours (`ls tests | grep -i "agent-control\|toggle-agent\|player-reaction"`). PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md`.
- [ ] **Step 7: Commit** `feat(#2321): GM control to mark a player token AI-controlled (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2321, stays open").

---

## Gate

- **Architecture impact:** a new `scripts/gm-ai-control.mjs`, imported by `combat-leaves.mjs`; Task 2 runs `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `lang/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** as GM, mark a present player's character AI-controlled from the tracker menu and from the token HUD: its combatant shows as AI-controlled, the AI plays its turn, the player gets no reaction prompt and a whisper; return it to the player mid-turn: the agent finishes that turn, then the player has control and a whisper; a player user sees neither control.
- **Owner-review points:** (1) turning off takes effect when the agent's current turn ends (the spec's call); (2) the tracker and HUD hooks are the module's existing Foundry 14 patterns (Task 2 Step 1 confirms them live).

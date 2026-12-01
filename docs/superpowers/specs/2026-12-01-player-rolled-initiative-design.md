# Player-Rolled Initiative

**Issue:** #1327 — player-controlled actors roll their own initiative before combat begins; only AI actors autoroll.

**Builds on:** `scripts/dungeon-combat.mjs` (`createCombat`, `startCombat`, `rollStealthInitiativeAndDetect`, `stageCombatForEncounterId`, `isAgentEligible`, `partyActorIds`), `scripts/npc-reactions.mjs` (`isGmLessRunState`), `scripts/module.mjs` (`updateCombatant` hooks), `scripts/encounter-generator.mjs` (automatic vs staged start), `scripts/dungeon-scene.mjs` (`startCombatForRoom`).

**Status:** Draft for owner approval. The design was agreed in a foreground session with the owner on 2026-12-01. Items marked *(my call)* are the specifier's choices and were not discussed.

## Summary

Today `startCombat` creates the Combat, autorolls initiative for every combatant (party included) in one call, and immediately starts it. This spec makes the party's own players roll their own initiative. AI-controlled combatants still autoroll. The combat is created and waits; it starts automatically once every waiting player has rolled, or when the GM forces it.

## Goals

- Player-owned party combatants with a connected owning player are not autorolled; their players roll before combat begins.
- AI-controlled combatants (hostiles, allies, anyone autorolled today) still autoroll at creation.
- Combat starts automatically when the last waiting player has rolled.
- The GM can force-start a combat that is waiting (autorolling whoever is missing).
- Applies to both automatic-start paths: dungeon room combats (`startCombatForRoom`) and encounter-builder combats started automatically (`startCombatForEncounterId`).

## Non-goals

- Manual-start encounter scenes (#1296 staged path): the GM already begins those from Foundry's tracker, so initiative there is already native. Unchanged.
- Changing how Stealth-for-initiative is computed or how the detection matrix is built.
- Per-player rolling UIs beyond the chat prompt and Foundry's own combat tracker.
- Combatants added to a combat after it has started.

## Anti-goals

- A combat that never starts because a player is absent, disconnected, or has no owner.
- GM-less (Agent-GM) dungeon runs stalling for a roll nobody makes.
- Starting the combat twice when two players roll at the same moment.
- Changing behavior when no player needs to roll (AI-only party, GM-less run): that case stays byte-for-byte today's single `rollInitiative` call plus `startCombat`.

## Resolved decisions (owner)

1. **Shape:** the combat is created with AI actors already rolled and the party's rolls pending; a chat prompt asks the players to roll; the combat begins automatically when every waiting party member has rolled; the GM can force-start early, which autorolls whoever is missing.
2. **Both paths:** dungeon room combats and automatic-start encounter-builder combats.
3. **GM-less runs:** party members with no connected owning player (including the whole party in a GM-less run) are still autorolled. Only party actors with a connected, non-GM owning player wait.

## Approaches

1. **Staged combat plus auto-start hook (chosen).** `startCombat` autorolls the non-waiting combatants and leaves the combat un-started when anyone is waiting. An `updateCombatant` hook starts it when the last waiter has an initiative. Reuses Foundry's native tracker roll, so players roll with their own sheet bonuses and dialogs.
2. **A custom roll dialog or button that rolls for the player.** Rejected: duplicates the tracker's initiative roll, bypasses its per-statistic handling, and needs its own permission checks.
3. **Start immediately and let players roll late.** Rejected by the owner: combat order would be wrong when it starts.

## Design

### Partitioning (`scripts/dungeon-combat.mjs`)

- New pure, exported `partitionInitiativeRollers(combatants, { partyIds, isGmLess, ownerOnline })` returns `{ waiting, autoroll }`.
  - A combatant waits only if its actor is in `partyIds`, `isGmLess` is false, and `ownerOnline(actor)` is true.
  - `ownerOnline(actor)` is true when some active (connected) non-GM user has OWNER permission on the actor (`game.users.some(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"))`). Injected for tests.
  - Everything else (non-party, GM-less, no connected owner) goes to `autoroll`.
- `isGmLess` is `isGmLessRunState(getRunState(scene.id))`, as `isGmLessCombat` does today.

### Starting (`startCombat`)

- After `createCombat`, partition `combatants`.
- `waiting` empty: unchanged path (`rollStealthInitiativeAndDetect(combat, combatants, { partyIds })`, `combat.startCombat()`, `unpauseIfGmLessRun`).
- `waiting` non-empty:
  1. Autorolls `autoroll` combatants through `rollStealthInitiativeAndDetect` restricted to that subset, so AI actors, offline owners, and non-waiting party sneakers behave as today.
  2. Records the waiting combatant ids on the combat (`flags[MODULE_ID].awaitingInitiative`, array of combatant ids).
  3. Posts one public chat prompt (below).
  4. Does **not** call `combat.startCombat()` and returns the combat.

### Stealth *(my call)*

A waiting party member who is Avoiding Notice (the same `avoidingNoticeActorIds` test the current code uses) is told in the prompt to roll **Stealth**, not Perception. When all waiters are in, a single post-roll step `finishPendingInitiative(combat)` runs the existing detection-matrix code for the sneakers using their rolled initiative values (refactor the matrix part of `rollStealthInitiativeAndDetect` into a function both paths call; the sneaker roll itself remains an autoroll for non-waiting sneakers). Detection is computed once, after all initiatives exist.

### Auto-start hook (`scripts/module.mjs`)

- A GM-side `updateCombatant` handler (the file already has two): when a combatant's `initiative` changes from null to a number, and its combat carries `awaitingInitiative`, remove its id from the flag; if the flag is then empty, call `finishPendingInitiative(combat)`.
- Only the active GM client acts (use the existing `game.user.isGM` / first-active-GM guard pattern in this file) so the handler runs once.
- Idempotent: `finishPendingInitiative` clears `awaitingInitiative` before starting and no-ops if the flag is absent, so simultaneous last rolls cannot start the combat twice.
- Starting means: detection step, `combat.startCombat()`, `unpauseIfGmLessRun(scene.id)`.

### Chat prompt and GM force-start

- Prompt text (localized): "Roll initiative: {names}. Combat begins when everyone has rolled." For sneakers: "{name} (roll Stealth)".
- The same message carries a **Start now** button, visible and usable only by the GM (`game.user.isGM` check in the click handler; the button is rendered for everyone but ignored by non-GMs *(my call, matches how chat buttons are handled elsewhere in the module; builder to confirm and follow the existing pattern)*). Clicking runs `forceStartPendingInitiative(combat)`: autoroll every id still in `awaitingInitiative` (Stealth for sneakers), then `finishPendingInitiative`.
- A GM using Foundry's own tracker (roll all, begin combat) still works: starting the combat by hand with `awaitingInitiative` set simply leaves a stale flag, which is cleared when the combat starts (`combat.startCombat` hook or the next `updateCombat` round change) *(my call: clear in the existing `updateCombat` handler)*.

### Edge cases

- A waiting player disconnects: the GM's **Start now** handles it.
- A waiting player is removed from the combat (token deleted): the hook drops ids no longer in the combat; if none remain, it finishes.
- Combatants added later are not waited on.
- A combat with only waiting party members and no AI: it waits as above.
- A staged (manual-start) encounter never sets `awaitingInitiative`.

## Testing

Unit tests in `tests/` (new `dungeon-combat-player-initiative.test.mjs`, pure-function style used by the neighboring `dungeon-combat-*.test.mjs`):

- `partitionInitiativeRollers`: online owner waits; offline owner autorolls; GM-less autorolls all; non-party autorolls; actor with no non-GM owner autorolls; empty waiting returns all in `autoroll`.
- The no-waiters path produces exactly one `rollInitiative(allIds)` call and one `startCombat()` (regression for the unchanged case).
- Waiting path: `startCombat()` is not called, `awaitingInitiative` holds the waiter ids, only the non-waiting ids were rolled.
- Hook logic as a pure function `markInitiativeRolled(flagIds, combatantId)`: removes the id, reports "all in" when empty, is a no-op for an unknown id.
- `finishPendingInitiative` called twice starts the combat once.
- `forceStartPendingInitiative` rolls only the missing ids.

Live check (verification ticket after merge): with a connected player, trigger a dungeon room combat and an automatic encounter; confirm the prompt, that the AI actors are already rolled, that combat starts when the player rolls, that **Start now** works with the player not rolling, and that a GM-less run and a no-player table still start immediately.

## Architecture impact

None. No `scripts/` or `tools/agent-service/` imports are added, removed, or rewired (`npc-reactions.mjs` and `module.mjs` imports already exist in the files touched); `docs/architecture.md` is unchanged. The builder confirms with `update-architecture-docs` when implementing.

## Deployment impact

None. Client-side module code and lang strings only; no container or host needs a rebuild or restart. A world reload picks up the new module version. `module.json` needs a version bump on merge (per CLAUDE.md).

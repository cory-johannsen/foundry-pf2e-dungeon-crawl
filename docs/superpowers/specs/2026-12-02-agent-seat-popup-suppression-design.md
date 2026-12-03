# GM-less Mode: Suppress Popups on the Agent GM Seat

**Issue:** #1269 — in GM-less mode, suppress all GM-facing popups (dialogs, prompts, notification toasts) so the agent GM's screen stays clean.

**Builds on:** `scripts/npc-reactions.mjs` (`isGmLessRunState`), `scripts/dungeon-combat.mjs` (`isGmLessCombat`, `unpauseIfGmLessRun`), `scripts/dungeon-permissions.mjs` (`decideGmLessBroadcast`), `scripts/choice-prompts.mjs`, `scripts/encounter-forces-dialog.mjs` (`chooseEncounterForces`), `scripts/room-description.mjs`, `scripts/player-choice.mjs`. Related: #897 (auto-picks treasure choices), #93 (removed blocking GM approvals), #1267 (player-visible description popup, which must not stall GM-less runs).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

In a GM-less run the GM seat is an automated "Agent" user (the browser session the relay drives). Nobody is there to read or dismiss popups, and they clutter that screen. This spec identifies the Agent seat by a **designated user**, gates **every toast** on that seat through one wrapper on `ui.notifications`, and routes **the dialogs that can open there** through a small wrapper that auto-resolves or skips them. A suppressed prompt always resolves with a value or is information only, so a run never waits on the seat.

## Investigation findings

Confirmed against the repo.

- **GM-less detection exists but does not name the seat.** `isGmLessRunState(run)` is true when a run has a `hostUserId` and is not completed; `isGmLessCombat` wraps it. The Agent account is itself a GM user, so the user list cannot tell it from a human GM, and `hostUserId` is the player hosting the run.
- **Toasts:** 54 `ui.notifications` calls (`module.mjs` 21, `ui/dungeon-app.mjs` 9, `dungeon-scene.mjs` 7, `encounter-generator.mjs` 6, plus a few in other files). All are informational; none needs an answer.
- **Dialogs:** ten `DialogV2` sites: `choice-prompts.mjs` (four: choose ability, choose option, choose many, keep one), `encounter-forces-dialog.mjs`, `room-description.mjs`, `trait-picker.mjs`, `ui/dungeon-app.mjs` (the abandon-run confirm), and the player-facing `ui/puzzle-stage-dialog.mjs`, `ui/trap-disable-dialog.mjs` and `ui/skill-challenge-dialog.mjs`.
- **Which can open on the seat:**
  - `chooseEncounterForces` (`encounter-generator.mjs`) opens whenever the standalone "Generate Encounter" macro runs without `skipThemeDialog`, including when the relay drives it. This is a real stall risk.
  - The room-description popup (#1267) is broadcast to clients and is information only.
  - The card prompts (`choice-prompts`) are asked of whoever resolves a card: a player through the `player-choice` socket, or the GM.
  - The puzzle, trap and skill-challenge dialogs open only on a player's token click, and the abandon confirm only on a button click, so neither opens on the seat unprompted.
- **Precedent:** `defensiveReactionMode` already skips confirmation cards in GM-less mode, and #897 auto-picks treasure choices.

## Resolved decisions

1. **Seat identification (owner):** a designated Agent user. A world setting `agentUserId`, empty by default meaning the user named "Agent". A human GM who joins is never the seat and keeps their popups.
2. **Toast scope (owner):** suppress **all** toasts on the seat, including those from PF2e, Foundry and other modules. The console keeps everything.
3. **Mechanism (proposed, approved):** one wrapper on `ui.notifications` at `ready`, and a `seatDialog` wrapper at the dialog sites that can reach the seat.
4. **Auto-resolution (proposed, approved):** the encounter forces dialog returns its own default (untouched fields); the card prompts return the first option, deterministically and logged. If the plan finds a flow where that default would be harmful, that flow goes to the owning player through `player-choice`.
5. **Logging (proposed, approved):** console only; nothing is added to the AI action log.

## Approaches considered

- **A central toast wrapper plus a dialog wrapper at the few reachable sites (chosen).** One install covers all 54 toast sites and other modules; ten dialog sites are classified once.
- **Route this module's toasts through a helper at every call site.** Leaves Foundry, PF2e and other modules' toasts on the screen, and means editing 54 sites.
- **A per-browser flag set by the relay launch.** Exact, but it needs changes to how the Agent session starts. Rejected for the designated-user setting.

## Design

### Seat test (`scripts/agent-seat.mjs`, pure)

```js
isAgentSeat({ user, agentUserId, gmLessRunActive }) → boolean
```

- True only when `gmLessRunActive` is true and `user` is the designated Agent user. `agentUserId` empty means the user whose name is "Agent" (case-insensitive).
- A human GM, a player, no user, or no active GM-less run all give false.
- Evaluated **at each call**, never cached, because a GM-less run can start after the page loads. The run test reuses `isGmLessRunState` through the active hosted run.

### Setting

- `agentUserId`: a world setting registered in `scripts/settings.mjs`, presented as a select of the world's users with an empty "the user named Agent" choice.

### Toast gate

- At `ready`, on every client, `ui.notifications.info`, `warn` and `error` are wrapped. The wrapper calls the original unless `isAgentSeat` is true. On the seat it writes `[pf2e-dungeon-crawl] suppressed toast (warn): <text>` to the console and returns, with the same return shape callers already ignore.
- This covers all module call sites and other modules' toasts.

### Dialog gate

- `seatDialog(config, { autoResult })` in `scripts/agent-seat.mjs` replaces the direct `DialogV2` call at the sites that can reach the seat. Off the seat it behaves exactly as today. On the seat it does not render: it logs the auto-resolution and returns `autoResult`.
- `chooseEncounterForces` returns the dialog's own default (untouched fields), so a relay-driven "Generate Encounter" proceeds.
- The four `choice-prompts` dialogs return the first option (for choose-many, the first N); the plan confirms which of their flows can reach the seat and moves any harmful default to the owning player.
- The room-description popup is not shown on the seat (information only).
- The puzzle, trap and skill-challenge dialogs and the abandon confirm are left alone; they open only on a user's own click.

## Error handling

- A failure inside the gate falls through to the original behavior (toast shown or dialog rendered); suppression never throws.
- An unreadable run state or an unresolved Agent user reads as "not the seat", so a human is never silenced by mistake.
- A suppressed dialog always resolves with a value or is information only; nothing awaits the seat.

## Testing

- **Seat test (pure table):** matching user; default "Agent" name; a human GM; a player; no run; a run that starts later; an empty or unknown `agentUserId`.
- **Toast wrapper:** passes through when not the seat; suppresses and logs on the seat; covers info, warn and error.
- **Dialog wrapper:** auto-resolves with each `autoResult` on the seat and renders normally elsewhere; the forces dialog and the card prompts return their defaults on the seat.
- **Live verification:** on the Agent session during a GM-less run, no toast or popup appears and the run proceeds; a human GM joined to the same world still sees toasts and dialogs.

## Architecture impact

Adds `scripts/agent-seat.mjs`, imported by `scripts/module.mjs`, `scripts/settings.mjs` and the dialog files (`choice-prompts.mjs`, `encounter-forces-dialog.mjs`, `room-description.mjs`). The plan runs the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Foundry module code only (`scripts/`, `lang/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- Chat-card whispers to the GM.
- Suppression for a human GM, or on player clients.
- An audit trail in the AI action log.
- Changing which flows prompt a player.
- The player-facing puzzle, trap and skill-challenge dialogs and the abandon confirm.

## Left to the plan

Which `choice-prompts` flows can reach the seat and whether any first-option default is harmful; the exact wording and placement of the setting; the wrapper's return shape; how the seat test reads the active hosted run on the client.

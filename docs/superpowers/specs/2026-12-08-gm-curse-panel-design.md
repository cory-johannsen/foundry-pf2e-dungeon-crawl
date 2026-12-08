# GM Curse Panel (#1209)

**Issue:** #1209 — a GM-facing list of active curses with a one-click remove. Deferred from #1096. Related: #1210 (curse immunity windows), #1208 (curse item icons), #1211 (portrait).

**Builds on:** `docs/superpowers/specs/2026-10-09-curse-suppression-and-removal-design.md` (#1096), `scripts/curse.mjs` (`findCurses`, `curseOf`, `removeCurse`, `gmRemoveWish`, `isUnlimitedCurse`), `scripts/ui/marching-order-app.mjs` (the scene-control tool and ApplicationV2 pattern).

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: list every creature on the current scene plus the party, not combat only.

## Summary

Curses are visible and removable only through the curse chat card. This adds a GM-only window listing every active curse (target, source ability, counteract level and DC, remaining duration) with a one-click remove.

## Intent and why

A lingering curse such as Curse of Darkness has an unlimited duration and outlives the encounter. The GM needs one place to see what is cursed and to remove a curse without hunting the chat log.

## Goals, non-goals, anti-goals

- **Goals:** a live GM-only list of curses on the current scene and the party; a Remove that goes through the existing removal path; a confirmation for Wish-only curses.
- **Non-goals:** applying curses; a counteract roller in the panel; other afflictions (`afflictions.mjs`); a player-facing view.
- **Anti-goals:** a curse vanishing from the list when combat ends; removing a Wish-only curse with one careless click; showing the panel to players.

## Findings

The curse API already has `findCurses(actor)`, `removeCurse`, `gmCounteractCurse` and `gmRemoveWish`. Each curse effect carries a record (`flags.pf2e-dungeon-crawl.curse`: source ability, counteract level and DC, suppression, `removableOnlyBy`) and a duration; `isUnlimitedCurse` marks curses meant to outlive combat. The marching order app shows the pattern for a scene-control tool that opens a singleton ApplicationV2 window.

## Approaches

1. **Current scene plus the party (chosen).** Covers every combatant in a fight and keeps an unlimited curse listed afterward.
2. Combat combatants only. The literal reading, but a lingering curse vanishes when the encounter ends. Rejected by the owner.
3. Every actor in the world. Broadest, but scans everything and lists creatures the GM is not thinking about. Rejected.

## Design

1. **Opening.** A GM-only tool in the scene controls opens one ApplicationV2 window; a second click re-focuses it. Never shown to players.
2. **Rows.** Every curse effect (`findCurses`) on the actor of every token on the current scene plus the party members. Columns: target name, source ability, counteract level and DC, remaining duration ("unlimited" for Curse of Darkness), and a status note ("suppressed until round N", "removable only by Wish"). Sorted by target name, then ability. An empty state when there are none.
3. **Remove.** Each row has a Remove button, a GM override that deletes the curse through the existing `removeCurse` path with the reason "removed by GM" (which also clears the token filter and any granted item). A Wish-only curse asks for a one-line confirmation first. Each row has an "open actor" link. The counteract and Wish chat-card flows are unchanged.
4. **Live updates.** The window re-renders when a curse effect is created, updated or deleted and when the scene changes. No polling.

## Error handling and edge cases

- A token with no actor, or an unreadable record, is skipped.
- A removal that fails is reported in the window and logged; the row stays.
- A token present on the scene twice for one linked actor lists the curse once.

## Testing

A pure collector over a mix of tokens, party members and an actor with none; rows carry the right fields and duration reads "unlimited"; Remove calls the existing path; Wish-only needs the confirmation; hidden for non-GMs; a scene change refreshes.

## Architecture impact

A new UI file and a scene-control wiring: `docs/architecture.md` needs a refresh in the same merge.

## Deployment impact

None.

## Left to the builder

The file name, window layout and wording; how the remaining duration is read from the effect (including rounds versus seconds).

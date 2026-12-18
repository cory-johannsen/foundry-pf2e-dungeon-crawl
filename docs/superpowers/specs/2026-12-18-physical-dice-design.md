# Physical dice for player-controlled actors (#2863)

Refs #2863, stays open as the tracker. Owner request 2026-12-18: some players use physical dice. Foundry 14 only; no Foundry 13 fallbacks.

**Builds on:** Foundry 14's per-user dice configuration (to be verified live by the plan), the socket request pattern in `scripts/player-choice.mjs` (`askPlayer`), and the module's rolls (`new Roll(...).evaluate()` in about 24 files under `scripts/`).

## Problem

A player who rolls physical dice cannot enter them. Foundry's per-user dice setting applies on the client that evaluates a roll, and the module evaluates its own rolls for a player's character on the active GM's client, so a player's setting never applies to them.

## Design

1. **Opt-in per player.** A per-player client setting, "Roll my characters' dice by hand", on top of Foundry 14's own dice configuration. The plan verifies live (a read-only query of the per-user dice settings and `CONFIG.Dice.fulfillment`) and reuses the built-in method where it already prompts the player's own client. Nothing is added at table level.
2. **Module-run rolls.** A single seam, a "roll for actor" helper, replaces the module's `new Roll(...).evaluate()` calls for player-controlled actors. It finds the actor's owning player; if that player is online and opted in it sends the roll to that player's client over the socket (as `askPlayer` does). The player enters the physical result through Foundry's own entry dialog and the helper returns an evaluated roll built from those values, so degree of success, damage and effects are unchanged. If the player is offline, not opted in, or the actor is AI-controlled, the roll stays digital on the GM's client.
3. **Which rolls.** Every module-run roll for a player-controlled actor goes through the helper (saves, recharge-style rolls, damage, checks, initiative); the plan migrates calls file by file, most used paths first. Rolls a player makes from their own sheet use the built-in setting.
4. **No answer.** The prompt times out after a table-wide wait (default 60 seconds, a module setting) and the roll falls back to digital, with a chat line saying so. The GM sees a pending prompt on the tracker and can override it with a digital roll.
5. **Validation.** An entered value outside the die's range is refused in the dialog.
6. **Fairness.** The physical result is final, as at a real table; a hand-rolled result is marked in chat.
7. **Left out.** Rolls with no actor owner, module-internal random choices (ids, shuffles, injectable test rngs), and requiring a physical roll (it stays opt-in).

## Owner-review points

The 60-second default with a digital fallback, and the file-by-file migration, are this spec's calls.

## Testing

A helper call for an opted-in online player sends a prompt and returns the entered values; an AI actor, an offline player or a non-opted-in player rolls digitally; a timeout falls back with the chat line; an out-of-range entry is refused; the GM override works. Fixtures carry the live shape of roll terms (`results`, `active`) and of the user's settings as well as any compendium shape.

## Architecture impact

A new helper module and its socket channel: the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

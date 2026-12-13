# GM control to mark a player token as AI-controlled (#2321)

Refs #2321, stays open as the tracker. Owner request (2026-12-12): "add a GM control to mark a player token as AI-controlled, similar to the existing control for marking a token in combat."

**Builds on:** the offline-player AI mechanism (#20: `computeAiControlledActorIds` in `scripts/dungeon-runner.mjs`, the run's `aiControlledActorIds`), `isAgentEligible` and `toggleAgentControlled` in `scripts/dungeon-combat.mjs`, `playerReactionOwners` (reaction prompts) and `effectiveMarchingOrder` (#181). Spec for the original mechanism: `docs/superpowers/specs/2026-09-21-offline-player-ai-control-design.md`.

## Problem

The Combat Tracker context-menu entry calls `toggleAgentControlled`, which flips the combatant's `agentControlled` flag. By design it does nothing for a party member, because `isAgentEligible` refuses any party actor not in the run's `aiControlledActorIds`, so a GM does not switch a real player on by accident. A GM who wants the AI to play a present player's character, or an absent player's character the run did not already flag, has no way to do it.

## Approaches

1. **Add or remove the actor in the run's `aiControlledActorIds`, from the tracker menu and a token HUD button, for the run (chosen).** Every downstream behavior already reads that list.
2. A flag on the actor that persists across runs. Easy to leave on by mistake, and nothing else reads it. Rejected.
3. Only the combatant flag. The player would still be prompted for reactions and the marching order would not follow, so both would act. Rejected.
4. Lock the player's token and sheet while it is on. Needs client hooks for movement and rolling and could leave a player stuck. Rejected.

## Design

1. **What it does.** A GM-only control that adds or removes a party actor in the run's `aiControlledActorIds`. A new `setActorAiControlled(sceneId, actorId, on)` in `scripts/dungeon-runner.mjs` is the only writer, next to `setMarchingOrder`. The AI plays the character's turns, reaction prompts for it are skipped and the marching order follows it.
2. **Surfaces.** The existing Combat Tracker context-menu entry, extended so it works for a party member through this path, and a token HUD button for use before combat starts. No actor-sheet control. Both are visible to the GM only and show the current state.
3. **Lifetime.** Per run: until the GM turns it off or the run ends. A new run recomputes the list from who is logged in. Nothing is stored on the actor.
4. **In a running combat.** Turning it on also sets `agentControlled` on that actor's combatant in each running combat, since combatants take the flag when created. If it is that actor's turn, the agent takes the remaining actions. Turning it off clears the flag but never interrupts an agent turn in progress: it takes effect when that turn ends. With no running combat only the run list changes, and combatants pick it up when they are created.
5. **The player.** Their sheet, token ownership and permissions are unchanged, and a player can still roll from the sheet or move the token, since the module does not lock their client. The tracker shows the character as AI-controlled. They get no reaction prompts. A whispered chat card goes to the owning player when it is turned on or off, with the same line in the GM's chat; no pop-up.
6. **The AI.** The same agent service path as for any party member an absent player leaves behind, with the player's sheet unchanged.
7. **Guards.** The control is hidden and refused for a non-GM user, refused for an actor that is not a party member, and refused with a notice on a GM-less run, whose AI list is computed differently (`isGmLessRunState`).
8. **Display.** A notice to the GM names the actor and the new state.
9. **Left out.** A persistent per-actor setting, an actor-sheet control and any lock on the player's client.

## Owner-review points

The rule that turning it off takes effect when the agent's current turn ends is this spec's call. The plan confirms the Combat Tracker context-menu and token HUD hooks for Foundry 14.

## Testing

The control is offered to the GM and not to a player; turning it on adds the actor to the run's list and sets the combatant flag, the AI takes the next (or current) turn, reaction prompts skip the character and the marching order includes it; turning it off removes the actor and clears the flag after any agent turn in progress finishes. A non-party actor and a GM-less run are refused. The owning player gets the whisper both ways, and their sheet and ownership are unchanged. A new run recomputes the list. Fixtures carry the live shape of the run state, the combatant flags and the party membership as well as a hand-written shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` (and likely `lang/` and `templates/`) changes, so a world reload after the update; no restart.

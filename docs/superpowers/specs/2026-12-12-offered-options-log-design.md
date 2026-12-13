# Log the options offered for an AI decision (#2143)

Refs #2143, stays open as the tracker. Refs #1701 (stays at verification until this lands).

**Builds on:** the reaction dispatcher `resolveReactions` and its `onDecision` hook (#1878) in `scripts/dungeon-combat.mjs`, `emitOwnEvent` in `scripts/npc-own-event.mjs`, the AI action log (#925: `appendAgentActionRecord`, `renderAgentTurnCard`, `recordAgentAction`) and GM-only records (#1188).

## Problem

On #1701's live check the ops-verifier could not tell whether the Wicked Bite options were offered and declined by the service's model, or never offered. Nothing in `agentLog` or the turn cards records which options a decision offered.

## Approaches

1. **GM-only `agentLog` record per dispatcher decision (chosen).** Visible in the AI Action Log window and the GM part of the turn card, survives a reload, covers every decision through one hook.
2. Own-event decisions only. Smaller, but leaves reactions with the same blind spot. Rejected.
3. Console log only. Lost on reload, not visible to the ops-verifier. Rejected.

## Design

1. **Where.** One GM-only record in the combat's `agentLog` for each decision made through `resolveReactions` (reactions, own-event options, the Cover Fire duck). Players never see it.
2. **Content.** One line plus the option names as data: `Wicked Bite: offered Debilitate (Clumsy), Debilitate (Enfeebled), Drain; chose Drain (model)`; `offered ...; declined (model)`; `offered ...; none chosen (timeout)`. Sources are the dispatcher's own: model, player, timeout, declined, fallback. A single option that ran without a decision reads `offered X; ran X`.
3. **Not offered.** When a creature has a free row for the trigger and no option survived its gates, `emitOwnEvent` logs `<ability>: not offered (no option passed its gates)`. A creature with no row for the trigger logs nothing.
4. **Wiring.** A helper is called from the dispatcher's `onDecision` path and from `emitOwnEvent`'s empty-options branch. It writes through `appendAgentActionRecord` and re-renders the turn card. A failure is logged and never stops the reaction. Visibility uses the same GM-only handling as a declined soul-ability record (#1188).
5. **Left out.** A player-facing line, and decisions made outside the dispatcher; the reporter files them if the owner wants them.
6. **Verification.** After merge #1701 re-runs its live check steps 1 to 5; this ticket goes to `verification`.

## Owner-review points

Every dispatcher decision adds a record, so busy fights add `agentLog` entries; the plan measures the flag's size and reports it.

## Testing

A decision with several options logs all names and the chosen one with its source; a decline, a timeout and a fallback each log their source; a single option logs as ran. A row whose options all fail their gates logs "not offered"; a creature with no row logs nothing. The record is GM-only and absent from a non-GM's visible records. A failing write never stops the reaction. Fixtures carry the live shape of the option objects and agentLog records as well as the compendium shape.

## Architecture impact

Likely a small import from the own-event file to the log helper; the plan refreshes `docs/architecture.md` if so.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

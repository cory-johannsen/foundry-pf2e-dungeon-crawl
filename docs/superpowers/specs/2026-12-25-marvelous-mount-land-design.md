# Marvelous Mount (5th rank): the owner's AI lands the mount (#3643)

Refs #3643, #3614, #3256, #983. Date 2026-12-25.

## What the pack and code say (pf2e 8.7.2)

- **Spell text, 5th rank:** "It also has a fly Speed of 60 feet, but it must end its turn on a surface or fall." The mount is the target's minion.
- **Fly action (1 action):** "If you Fly to the ground, you don't take falling damage. You can use an action to Fly 0 feet to hover in place. If you're airborne at the end of your turn and didn't use a Fly action this round, you fall." Landing is a Fly action ending on the ground: 1 action, no fall damage.
- **The AI never offers it today.** `hoverLandFor` (`scripts/flyer-fall.mjs`) is offered only to an NPC flyer acting on its own turn. A ridden Phantom Mount never takes its own turn (#983), and `executeCommandMinionCandidate` skips minions flagged `mountOf`. So the owner's AI cannot land the mount, and the #3614 turn-end fall (`groundMountsAtEndOfTurn`) always fires.

## Design (owner approved 2026-12-25)

1. **Cost: 1 action of the owner, no fall damage.** The mount is a minion, so any action it takes is paid by its owner's command; landing is one Fly action (RAW), the same cost as the existing Land candidate.
2. **A new `landMount` candidate for the owner's AI**, in a new leaf `scripts/mount-land.mjs`: `{ type: "stride", posture: "landMount", cost: 1, summary: "Land the mount (no fall damage; otherwise it falls at your turn end)" }`.
   - Offered when the owner has an action left and a live minion carries the actor flag `flyEndsOnSurface` and is airborne.
   - Executes through `executeHoverOrLand`'s land path (elevation 0, records the Fly), re-reading everything at execution time so a stale offer costs nothing.
   - `dungeon-combat.mjs` gets only a one-line call-through at the hover/land site (~8219) (#2388).
3. **When the AI chooses it.** The model picks it like any other candidate; the module does not force it. The summary says the mount falls otherwise. The #3614 turn-end fall stays as the fallback.
4. **PC and GM-driven owners get no offer.** They land the mount by moving its token to elevation 0 from their own controls; the turn-end fall still applies to them (#3614). Nothing is added there.
5. **No change to what the fall does** (`dropFlyer`, the damage, the landing rules stay as in #3614).
6. **The plan's first task is a live read** of how a ridden mount's token moves during the owner's turn (whether the mount acts through the owner, and where the elevation write goes), recorded before any code, since `mountOf` minions are skipped by commands.

## Tests (live-shaped)

An unlinked owner with a rank 5 mount (actor flag `flyEndsOnSurface`, mount token at elevation):

- The offer appears only when the mount is airborne, flagged and live, and the owner has an action.
- Executing it sets elevation 0, spends 1 action and deals no damage.
- A mount already on the ground gets no offer; a stale offer costs nothing.
- A rank 6 mount (no flag) gets no offer; a PC owner gets no offer.
- A mount left airborne still falls at the owner's turn end.

## Left out

Other flyers that must end a turn on a surface (the plan's scan lists them).

## Architecture impact

New `scripts/mount-land.mjs` importing `flyer-fall.mjs` and `npc-summon.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.

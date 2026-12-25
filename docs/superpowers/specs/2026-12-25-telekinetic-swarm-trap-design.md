# Telekinetic Swarm Trap: per-part state for the parts mechanism (#3581)

Refs #3581, #3451, #3447, #3452, #3251. Date 2026-12-25.

## What the pack says (pf2e 8.7.2, Telekinetic Swarm Trap, level 12)

- Three decorations, one actor: AC 33, hardness 22, 88 HP "per telekinetic cloud". Its one Strike, `Objects`, is a melee attack at +24 for 2d12+10 bludgeoning.
- **Routine (9 actions):** each decoration uses 3 actions per turn, and the trap loses 3 actions for every disabled decoration. A decoration's actions: move its cloud up to 200 feet; Strike with the objects; add more objects, increasing the damage by 1d12 (to a maximum of 4d12+10, and at maximum it does nothing with the third action).
- **A destroyed cloud is rebuilt, not lost:** "the decoration instead spends its first action to create a new cloud of objects inside the room (using the starting damage value) and then its second and third actions to have the cloud move and attack."
- **Agitate:** the creatures in the room when it triggers become the trap's targets, even if they leave or others enter. "Each decoration targets a different creature if possible." A target at least 1 mile from the trap ceases to be one, and "the decoration designates a new target."
- **Disable:** Thievery DC 27 (take apart a cloud), Thievery DC 32 (disable a decoration), or Dispel Magic (6th rank, counteract DC 30). The GM runs these.

## Gap against the shipped parts mechanism (#3451)

`scripts/hazard-parts.mjs` loses a part at 0 HP or when flagged `hazardPartDisabled`. Here a destroyed cloud is rebuilt and only a disabled decoration is lost. The Strike damage grows per part, the Strike goes at a designated creature rather than the nearest, and nothing stores per-part state.

## Design (owner approved 2026-12-25)

1. **A part is one cloud token.** The GM places three unlinked tokens of the actor (as for the Mannequins), so each cloud has its own 88 HP. A decoration is lost only when the GM flags its token `hazardPartDisabled`. A row field `parts.lostWhen: "disabled"` keeps 0 HP from dropping a part (the default stays "at 0 HP or disabled").
2. **Per-part state in one token flag, `hazardPartState`:** `{ extraDice, targetId, home }`. `extraDice` is 0 to 2 (damage 2d12+10 up to 4d12+10); `targetId` is the designated creature; `home` is the token's position at join, standing for its decoration.
3. **New per-part steps** (valid inside `perPart`, like `move` and `trigger`):
   - `rebuild`: runs first when the cloud is at 0 HP. Restores the token to 88 HP at `home`, clears the defeated state, resets `extraDice` to 0 and spends the part's first action. Move and Strike then run; the grow action is lost that turn, since the text gives the rebuild the first action and the move and attack the other two.
   - `grow`: adds 1d12 up to the cap; at the cap it does nothing.
   - `trigger` gains `damageDice: "extra"`: the Strike rolls the base damage plus the part's `extraDice` d12. The plan reads how the Strike runner takes its damage (live shape) before choosing the override.
4. **A designated target kind.** `move` gets `towardDesignated` (up to 200 feet) and `trigger` gets `targets: "designated"`.
   - Designation: when the hazard joins, the creatures in its module room become its target set; each part is designated one, round-robin, a different creature each if there are enough.
   - A target is dropped when it dies or is 1 mile (5,280 ft by the scene's grid distance) or more from the trap. The part then designates another from the same set not already taken, or any member if none is free.
   - An empty set hands over to the existing #3452 deactivate-and-reset (10 minutes after no targets).
5. **The Strike goes only at the designated target, and only if it is in reach after the move** (specifier call: "each decoration targets a different creature" read literally). Reach is 5 ft (the Objects Strike has no reach trait).
6. **Stays with the GM:** the disable checks, the counteract, and choosing which decoration to disable.
7. **Row and audit:** a hash-pinned row for the Telekinetic Swarm Trap; `tests/fixtures/hazard-routine-audit.json` moves it from `gmCard` to `entered`.

## Tests (live-shaped)

An unlinked hazard actor with three unlinked tokens:

- Each part Moves, Strikes the designated creature and grows to the cap; a cloud at the cap does nothing with its third action.
- A destroyed cloud is rebuilt first with its starting damage, then moves and Strikes without growing; a disabled decoration costs its 3 actions.
- Designation gives different creatures to different parts; a target gone past 1 mile is replaced.
- Fewer tokens than the row says, or a changed hash, leaves it a GM card.

## Left out

Auto-placing part tokens (#3688), a disable control (#3689) and random spawn (#3690). This spec assumes the GM places the tokens, as the Mannequins row does.

## Architecture impact

`scripts/hazard-parts.mjs` gains the steps and state, with a small change in `scripts/hazard-turn.mjs` and the target kind in `scripts/hazard-move.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.

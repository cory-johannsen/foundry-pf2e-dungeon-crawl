# Taljjae's Exit Stage (#2458)

Refs #2458, #1931, #2130, stays open as the tracker. Text is from pf2e 8.7.2 (identical in all eight Taljjae stat blocks).

**Builds on:** #2130's cycle record (`scripts/change-characters.mjs`, `scripts/change-characters-logic.mjs`: `{ worn, wornThisCycle, broken }`, `markActorMaskBroken`) and #959's death-triggered reactions (`scripts/npc-reactions.mjs`, `executeDeathReaction` in `scripts/dungeon-combat.mjs`).

## Real text

Exit Stage (reaction), trigger: Taljjae is reduced to 0 Hit Points. Effect: Taljjae retains 1 Hit Point and teleports to an empty space within 30 feet. One of its masks remains behind and is broken. (Change Characters: it can't don a broken mask, and the cycle needs all unbroken masks worn.)

## Design

1. **A reaction row.** `exit-stage`, matched by name and pinned to the 8.7.2 text with `descriptionHash`, on the `reducedToZero` trigger, always automatic (as Ferocity), a real reaction that spends Taljjae's reaction for the round. A changed text disables it.
2. **Keep 1 HP.** It sets Taljjae to 1 HP and cancels the defeat through the same path as Ferocity's `cancelDefeat`. Unlike Ferocity it adds no Wounded, because the text does not.
3. **Teleport within 30 feet.** It moves Taljjae's token to an empty space within 30 feet with the module's scripted teleport (`{ teleport: true }` and the #932 destination helper, which needs no path). The AI picks the empty square farthest from enemies within 30 feet. If no empty space exists it still keeps 1 HP and breaks the mask, and a GM note says it could not move.
4. **Which mask breaks.** The text says only "one of its masks". The AI breaks, in order of preference: an unbroken mask already removed this cycle (least useful to it, and it shortens the cycle), then any other unbroken mask it is not wearing, then the mask it is wearing. The choice is recorded with `markActorMaskBroken`. A broken worn mask leaves Taljjae without that persona's items until its next Change Characters, which the cycle logic already handles.
5. **The plain Taljjae.** The plain stat block has the same text; it breaks any unbroken mask in the same order.
6. **Every use.** It runs whenever Taljjae is reduced to 0 and has a reaction; once all masks are broken it keeps 1 HP and teleports but breaks nothing, with a GM note.
7. **Display.** The chat card names the destination and the broken mask.
8. **Left out.** A player choosing the mask, and the broken mask's equipment leaving the token's items (the cycle record is the source of truth).

## Dependencies

#2130 (at verification) and #959's reaction machinery.

## Owner-review points

The preference order for the broken mask and the farthest-square teleport are this spec's calls, since the text leaves both open.

## Testing

A hit that drops Taljjae to 0 leaves it at 1 HP with no Wounded, moves it within 30 feet to an empty square, breaks the preferred mask and spends the reaction; no empty square still keeps 1 HP; with all masks broken nothing more breaks; a changed text is not offered; a second drop in the same round (no reaction) leaves it defeated. Fixtures carry the live shape of the actor flag record and the token position as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

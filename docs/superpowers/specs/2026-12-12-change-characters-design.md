# Taljjae's Change Characters (#2130)

Refs #2130, stays open as the tracker. Split from #1931.

**Builds on:** the AI NPC self-ability families (`scripts/npc-self-parse.mjs`, `parseSelfAbility`), the frequency tracking used by other once-per-round abilities, and the free-action trigger path used by start-of-turn abilities.

## Problem

Change Characters (1 action, stance, frequency once per round): Taljjae removes its current mask and dons a new one, restoring 25 Hit Points. Once it has removed a mask it can't change back to it until it has worn all of its unbroken masks at least once, after which the cycle starts again. It can't don a broken mask. It gains access to the new mask's listed abilities; items tied to the previous mask disappear and fresh ones appear for the new mask; effects of mask abilities already active persist; removing and reapplying a mask doesn't restore limited-use abilities. Second Act (free, trigger: its turn begins, requirement: 200 or fewer HP) makes it Change Characters. Nothing models this; the mask contents are not in the ability text.

## Approaches

1. **Pack-driven swap (chosen).** Each mask maps to the pf2e pack stat block of the same persona (Beast, General, Grandmother, Hermit, Hero, Nobleman, Wanderer); the swap removes the old persona's flagged items and adds the new one's.
2. Hand-written per-mask table in `data/`. More work, can drift from the pack. Rejected.
3. All seven personas' items on the actor at once, toggled usable. Carries every attack and spell at once; "items disappear" would be cosmetic. Rejected.

## Design

1. **Who.** Any NPC with a Change Characters action and Taljjae's Mask items: the seven personas and the plain Taljjae. The cycle comes from the masks in the creature's own items.
2. **Cycle record.** One flag per token: mask now worn, masks worn this cycle, broken masks. It starts with the persona the token was built from as the mask worn; that mask counts as worn once a change leaves it.
3. **Next mask.** Candidates are the unbroken masks not yet worn this cycle. When every unbroken mask has been worn, the worn list resets and the candidates are the unbroken masks other than the one now worn. The AI picks the candidate whose persona has the most usable options this turn, first in mask order on a tie. Broken masks are never chosen. With no candidate the ability is not offered.
4. **The change.** 1 action, stance trait, once per round via the existing frequency tracking. Restores 25 HP, never above max. Removes the items the module added for the old mask and adds the new persona's items from the pack stat block (strikes, actions, spells, weapons); persona items carry a flag so only they are removed, and the shared abilities (Exit Stage, Jelly Sense, Jelly Gluttony, Change Characters, Prop Master, Second Act) stay. Effects already active persist.
5. **Limited use.** Use counts and recharge timers belong to the ability name and persist across swaps; re-adding a mask's items does not reset them.
6. **Second Act.** Free action at the start of its turn at 200 or fewer HP; runs the same change, ignoring the action cost and the once-per-round frequency, since its text says it Changes Characters.
7. **Exit Stage.** When Exit Stage fires, one mask is marked broken in the record. Exit Stage itself (keep 1 HP, teleport within 30 feet, a mask is left broken) is not modelled anywhere in the module today; the reporter files that ticket (see the ticket comment). This spec only defines the record's broken list and reads it.
8. **Left out.** PC understudy mask effects and daily mask repair; filed by the reporter if the owner wants them.

## Owner-review points

Choosing the next mask by "most usable options" is this spec's rule (the text leaves the choice open). Whether the stance trait should stop another stance the same turn.

## Testing

First change leaves the starting mask worn and picks an unworn unbroken mask; no repeat until all unbroken masks have been worn, then the cycle restarts; broken masks never chosen; nothing to choose means not offered. Healing capped at max HP. Old persona items removed and new added, shared abilities kept. Active effects persist; use counts persist across a swap. Second Act at 200 HP and below, not above. Once-per-round blocks a second change in a round but not Second Act. Fixtures carry the live shape of the actor's items and flags as well as the compendium shape.

## Architecture impact

A new file with imports from the combat and self-ability files; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.

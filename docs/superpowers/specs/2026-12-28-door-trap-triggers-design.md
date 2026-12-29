# Real triggers for door-bound traps (#4140)

Refs #4140, #4138, #2311. Stays open as the tracker.

## Problem

#4138 places door-bound traps (Electric Latch Rune, Hallucination Powder Trap, Pharaoh's Ward, Hammer Of Forbiddance, Poisoned Lock) on a door's room-side mouth cell, and they fire only when a party token walks onto it (`handleTrapTokenMove`, footprint overlap). A party member inside the room can step on that cell without touching the door, and the rules triggers (latch, opening, seal, lock) never fire.

## What exists

- `updateWall` already fires on every door state change (`ds`); `handleDungeonDoorOpened` and `followLeaderOnDoorOpened` hang off it. It carries the wall and the acting user id, not the token.
- The module has no pick-lock flow: a locked door (#740 rooms) opens when its room resolves. pf2e marks a Pick a Lock check with the roll option `action:pick-a-lock` (`pf2e.mjs:118329`). `hazard-reaction-runtime.mjs` already reads chat cards (`skillCheckFailed`), so a card trigger has a precedent.
- `walkOverKinds` (`trap-combat.mjs`) already turns the walk trigger off for a hazard whose reaction fires from its own event (#2311).

## Mapping (trigger texts from each hazard's action item, pf2e 8.7.2)

| Trap | RAW trigger | `trigger` | Event |
|---|---|---|---|
| Electric Latch Rune | "A creature grasps the door latch directly or with a tool" | `open` | door CLOSED to OPEN |
| Hallucination Powder Trap | "The latch is opened or the tube is broken." | `open` | door CLOSED to OPEN (tube breaking: named limit) |
| Pharaoh's Ward | "The seal on the tomb is broken from the outside." | `outsideOpen` | CLOSED to OPEN, opener on the side away from the trap's room (my call; side unknown means any opener) |
| Hammer Of Forbiddance | "A creature attempts to enter through the entrance." | `walk` | keeps the #4138 mouth-cell walk trigger, which matches the text |
| Poisoned Lock | "A creature tries to unlock or Pick the Lock." | `pickLock` | an `action:pick-a-lock` card from a party actor within 5 ft of the linked locked door, fired before the check resolves; the module's own room-resolution unlock does not fire it |

## Design

1. **Table.** `data/trap-placement.json` (#4138) entries gain `trigger` (`open | outsideOpen | pickLock | walk`), under the same descriptionHash pin and ratchet, so a changed pack text fails.
2. **Link.** At placement #4138 stamps the trap token with `trapDoorWallId` (the wall it sits on). A door that cannot be found means the trap is not placed there.
3. **Hooks.** New leaf `door-trap-triggers.mjs`, wired by one-line call-throughs: from the `updateWall` hook in `module.mjs`, and from a `createChatMessage` handler beside the hazard-reaction ones.
4. **Walk off.** `walkOverKinds` reports no walk-over for `open`, `outsideOpen` and `pickLock` traps; `walk` traps are unchanged.
5. **Firing.** Reuse the existing path (`triggerTrap` strike and basic-save branches, otherwise announce plus a GM card): extract the post-decision part of `handleTrapTokenMove` into one helper both paths call. Once-only through the existing `trapTriggered` flag.
6. **Who counts (my call, flagged).** The trigger creature is the party token that opened the door: the acting user's controlled or owned party token nearest the door within two squares. A GM open with no party token near fires nothing. A non-party creature opening it fires nothing and whispers the GM a "resolve by hand" card, as the walk trigger is party-only.
7. **Named limits.** Breaking the powder tube; grasping "with a tool" versus by hand; reset-on-shut for Pharaoh's Ward (the once-only latch applies).

## Live data shape (plan Task 1)

Read live, read-only: the `updateWall` arguments and `userId`; a real Pick a Lock card's `flags.pf2e.context.options`; whether trap detection (the proximity roll in `handleTrapTokenMove`) still runs for a trap whose walk trigger is off; the wall id carried through #4138's placement.

## Tests

Live-shaped fixtures. Opening fires Electric Latch and Hallucination; opening from inside does not fire Pharaoh's Ward and from outside does; a Pick a Lock card beside a locked linked door fires Poisoned Lock; a GM-only open fires nothing; a non-party open whispers the GM; stepping on the mouth cell fires none of the event traps and does fire Hammer; once-only holds; the ratchet covers `trigger`.

## Approaches considered

(a) A table-driven `trigger` plus one event leaf (chosen: the reviewed-table pattern and the #2311 precedent). (b) Per-trap hooks (rejected: five branches). (c) Keep walking only (rejected: contradicts the rules text).

## Architecture impact

A new leaf and hook wiring; `docs/architecture.md` GROUPS refreshed in the same merge.

## Deployment impact

World reload (module scripts and data only).

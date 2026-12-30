# Live countdown on player dialogs that time out

**Issue:** #4376 (owner request). Refs #4376, stays open as the tracker.
**Builds on:** `scripts/player-reactions.mjs` (`createPromptRegistry`, `reactionPromptHtml`, #1043-era reaction prompts), `scripts/roll-for-actor.mjs` (#2863 physical-dice prompt), `scripts/player-choice.mjs` (`askPlayer`), `scripts/item-destruction-dialog.mjs` (#1610).
**Status:** Design approved by the owner on 2026-12-30.

## Problem

A player is told only a static "No answer in {seconds} s counts as Decline." on a reaction card, and nothing at all on the other timed dialogs, so they cannot see how long they have.

## Dialogs in scope

| Dialog | Timer today | Text at zero |
|---|---|---|
| Reaction prompt (chat card) | `createPromptRegistry.open` `setTimeout`, setting `playerReactionTimeoutSeconds` (min 5 s, default 30 s); posted at `combat-leaves-2.mjs` ~712 and `combat-leaves.mjs` ~1223 | Time's up: counts as Decline |
| Physical-dice prompt | `roll-for-actor.mjs` ~199, its own setting, then a digital roll | Time's up: rolled digitally |
| Player choice | `player-choice.mjs` `askPlayer`, 120 s, then back to the GM | Time's up: the GM decides |
| Item destruction | `item-destruction-dialog.mjs`, 5 min, then nothing is destroyed | Time's up: nothing is destroyed |

Out of scope: the save-reroll hold (3 s, not a dialog), NPC reaction decisions (no player), and the GM-side unveil-secret hold.

## Design

1. **One deadline.** New leaf `scripts/dialog-deadline.mjs`: `makeDeadline(timeoutMs, now = Date.now())` returns an epoch-ms `deadline`. The same value arms the timer (`deadline - now`) and is what is shown. The reaction registry record, the physical-dice pending entry, the `askPlayer` pending entry and the destruction dialog each store it. The markup or request carries it (`data-pf2edc-deadline`; the socket request carries `deadline`). A timer is never armed from a second, separately computed duration.
2. **Display.** A client-side ticker in the same leaf finds every `[data-pf2edc-deadline]` in the chat log and open dialogs and, about every 250 ms, writes `m:ss` into the element's `.pf2edc-countdown` from `deadline - Date.now()`. The last 10 s get an urgent style. The figure never goes below 0:00. The ticker runs only while one such element exists.
3. **Re-rendered cards.** The figure is computed from the deadline in the markup, so a re-rendered card, a card scrolled back into view, or one on a client that joined late shows the true remaining time and never restarts.
4. **At zero.** The element shows the table's text for that dialog; a reaction card's buttons are disabled on the client. The authoritative settle stays on the GM's registry. When a prompt settles (answered, declined or timed out) the card is rewritten without the deadline, so the ticker stops. A late click is already refused by the registry.
5. **Replaces the static note.** `ReactionPromptTimeoutNote` is replaced by the countdown line (the countdown carries the same information); the lang key is renamed to a countdown label with a zero-state label per dialog.
6. **Clock skew (my call).** Each client uses its own `Date.now()` against the GM's epoch deadline. `game.time.serverTime` was read live and is not an epoch time, so it cannot correct this. A skewed client clock shifts the display by the skew; the GM's registry decides the outcome. Noted as an accepted limit.

## Goals / non-goals

- Goals: a live countdown, from the deadline the timeout uses, on every in-scope dialog; it survives re-render; it names the outcome at zero.
- Non-goals: changing any timeout length or setting; a server-time sync; countdowns on GM-only prompts.

## Approaches considered

- **Deadline in markup and one ticker (chosen).** Survives re-render and needs no per-dialog timer.
- **A `setInterval` per dialog.** Restarts on re-render and can drift from the timeout. Rejected.
- **Server-time sync.** No usable epoch from `game.time`. Rejected.

## Tests

Fake clock: `makeDeadline` and the ticker's text at several times, including 0 and past zero. Each dialog's markup or request carries the deadline and the timer is armed from the same value. A re-rendered card shows the remaining time and does not reset. The countdown stops when the prompt settles. A source scan fails when a new `setTimeout`-bearing prompt in the four modules has no deadline. A live check on a second client is a gate, as for #2863.

## Architecture impact

New leaf `scripts/dialog-deadline.mjs`, imported by the four dialog modules; `docs/architecture.md` gets the leaf in its group.

## Deployment impact

none (module code only).

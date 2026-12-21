# Curse rest save: a player-to-GM relay (#3229)

Refs #3229, stays open as the tracker. Found by worker-1 on #2763 (PR #3227). On the #1574 list. Related: #2381 (a player character's save stays a GM whisper), `scripts/combatant-write-relay.mjs` (the relay pattern).

## Intent

`scripts/curse-hooks.mjs` handles the Baykok's Wasting Curse rest save and the Death Grip
Drained recovery on `pf2e.restForTheNight`, for the active GM only. That hook is a
`Hooks.callAll` (pf2e 8.7.2), so it fires only on the client that ran the rest. A rest the
GM runs (the dungeon rest, `dungeon-scene.mjs` ~1559) is handled. A player pressing Rest for
the Night on their own sheet fires the hook on the player's client only, so the GM is never
prompted and rolls the save by hand.

## Goals

- A player-client rest reaches the GM client, which runs the same `onRest` for that actor.
- A player character's save stays a GM whisper (#2381); nothing about that changes.

## Non-goals

- No HP or condition data crosses the relay. The relay trusts nothing from the player
  beyond the actor id.
- An actor with no player owner is already rolled by the GM's own rest.

## Approaches

1. Make the hook run on every client. Rejected: a player client cannot write the condition
   or kill the actor, and the save is the GM's.
2. Poll actors for a missed rest. Rejected: no reliable signal.
3. A socket relay on the module channel, validated like the combatant-write relay.
   **Chosen.**

## Design

1. **Player client.** The same `pf2e.restForTheNight` hook, when the local user is not the
   GM and the actor carries a wasting curse (`wastingCursesOn`), sends one message
   `{ type: "curse-rest", actorId }` on the module socket (`module.pf2e-dungeon-crawl`).
   It sends nothing otherwise.
2. **GM client.** The message is a closed shape, validated as `validateRelayMessage` does:
   the actor exists and is a character, the sender owns it
   (`testUserPermission(sender, "OWNER")`), it carries a wasting curse, and the same actor
   was not handled in the last `RECENT_MS`. Only the active GM acts.
3. **Settle delay.** `onRest` treats "no Drained left and none just taken by this rest" as a
   stale curse and deletes it. The relay can reach the GM before the GM client has processed
   the rest's own `deleteItem`, and the curse would be wrongly ended. The GM side waits
   briefly before reading the actor and running `onRest` (the plan measures the real timing
   live). `deleteItem` hooks fire on every client, so the GM's recovery record is fed.
4. **No double run.** If the GM's own hook already handled that actor within `RECENT_MS`,
   the relay is skipped, through the same recent-handled record.
5. A player character's wasting-curse save remains a whisper with the numbers; the relay
   only makes the GM client run the handler.

## Live data shape

The hook argument is the actor document (`type: "character"`); the sender is a user id
resolved to a `User` before the ownership test; `hasPlayerOwner` is a boolean on the
actor. Tests give a player-client rest event, a GM client receiving the message with valid
and invalid senders (not an owner, unknown actor, not a character, no curse), a duplicate,
and the race where Drained went to 0, alongside the existing `onRest` fixtures.

## Left to the builder

The settle delay value, the dedupe window reuse, and where the socket listener registers.

## Architecture impact

A new import edge from `curse-hooks.mjs` to the socket helper; `docs/architecture.md` prose
and the `GROUPS` list are refreshed in the same merge (update-architecture-docs).

## Deployment impact

World reload on every client (the player and the GM sides both change); no containers or
hosts.

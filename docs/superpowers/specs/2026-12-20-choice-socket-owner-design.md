# The choice socket listener in the live world (#2644)

Refs #2644, #2642. Builds on `scripts/player-choice.mjs` and `tests/socket-registration-ready.test.mjs`.

## Problem

`registerChoiceSocket` is exported from `scripts/player-choice.mjs` and nothing in this repo calls it, yet the live world's `game.socket.listeners("module.pf2e-dungeon-crawl")` lists a choice listener. What registers it, and should this module call it or drop it?

## Finding (checked in the installed live world)

The sibling module `deck-of-many-more-things` (0.74.0) registers it: its `scripts/module.mjs` line 7 imports `registerChoiceSocket` by relative path from `../../pf2e-dungeon-crawl/scripts/player-choice.mjs`, and line 210 calls it in `Hooks.once("ready", registerChoiceSocket)`. Nothing in this repo calls `registerChoiceSocket` or `askPlayer` (the GM-side half that emits `choice-request`). The comment in `player-choice.mjs` already says the channel is shared with the deck module.

## Decision

Do not call it from this module. The deck module registers it on every client; a second registration here would run two listeners per `choice-request`, so a player would get two dialogs and two `choice-response` messages. The code stays as a deliberately exported shared API.

## Design

1. `player-choice.mjs` gets a header note that `registerChoiceSocket` and `askPlayer` are consumed by `deck-of-many-more-things`, which owns their registration, and that this module must not register them.
2. The allowlist reason in `tests/socket-registration-ready.test.mjs` changes from "separate anomaly, out of #2642 scope" to that finding.
3. A guard test: every exported `register*Socket` in `scripts/` has a ready-time caller or an allowlist entry with a non-empty reason; a stale allowlist entry (no longer exported) fails, so the list cannot rot.
4. No behaviour change.

## Left out

Removing the code (the deck module uses it); changing the deck module (a separate repo).

## Owner-review points

None that change the build.

## Testing

The guard passes today and fails for an added unallowlisted `register*Socket`, an allowlist entry with an empty reason, and a stale entry.

## Architecture impact

None.

## Deployment impact

A comment and a test only; no world reload needed.

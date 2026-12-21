# Reaction interceptors: tokenless fallback (#3187)

Refs #3187, stays open as the tracker. Found by worker-1 on #3154 (PR #3184). On the #1574 list. Sibling of #3186.

## Intent

`scripts/reaction-intercept.mjs` has three synchronous `preCreateChatMessage`
interceptors: the player Strike attack card (~222), the spell cast card (~363) and the
AI save card (~447). Each finds its combatant with
`combat.combatants.find((c) => c.tokenId === message.speaker.token)`. pf2e names only a
linked token in `speaker.token`, so a GM-sheet save on an unlinked AI creature has none
and the save-card interceptor returns early: no reaction offer.

## Goals

- An unlinked actor's card is intercepted like a linked one.
- A module-rolled save is never intercepted twice.

## Non-goals

- No change to what an interception does.

## Approaches

1. A new async actor-to-combatant lookup. Rejected: interceptors cannot await.
2. A new sync helper. Rejected: not needed (below).
3. Reuse the existing helper. **Chosen.**

## Correction to the ticket

The ticket says `findCombatantForSpeaker` (`scripts/save-speaker-combatant.mjs`, #3135) is
not sync-safe. It is: a plain array scan with no `await`. The interceptors can call it
directly.

## Design

- Each interceptor finds its combatant with `findSceneCombatantForSpeaker(message,
  isModuleCombat)`, the #3154 rule: `speaker.token` first, otherwise a unique actor match
  among the module's combats on the message's scene, otherwise null. The existing
  `combat.combatants.find` and scene lookup are replaced by it; defeated, agentControlled
  and human-driven checks stay as they are.
- Several actor matches: no interception. An interceptor runs before the message exists
  and cannot whisper or ask, so it logs a console debug line naming the ambiguity.
- `isModuleRollingSave`: the save card keeps its early return when the module is rolling
  the save (line ~441), and its own-flag guards (`saveReactionIntercept`,
  `saveRerollReaction`, `unveilSecretReveal`, `rewriteFate`) stay. The depth check runs
  before any lookup, so the wider lookup cannot intercept a module-rolled save twice.
- The Strike and spell interceptors act only on human-driven attackers and casters; they
  get the same lookup for consistency.

## Live data shape

`speaker.scene`, `speaker.actor`, `speaker.token` are id strings; `speaker.token` is
absent for an unlinked actor and for a base-actor script roll. Tests give each case the
live message shape alongside the compendium actor shape: linked token, unlinked actor,
GM-sheet save, base-actor script roll; none, one and several matches. Required cases:
an unlinked save rolled by the module is skipped (depth > 0), and the same save rolled
from the GM sheet is intercepted exactly once. The implementer confirms the shape with a
read-only live query.

## Left to the builder

The console message wording.

## Architecture impact

None (an existing helper used from one more module; `docs/architecture.md` imports are
refreshed if the import graph changes).

## Deployment impact

World reload; no containers or hosts.

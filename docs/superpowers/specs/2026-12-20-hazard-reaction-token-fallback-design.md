# Hazard reactions: actor-to-token fallback (#3186)

Refs #3186, stays open as the tracker. Found by worker-1 on #3154 (PR #3184). On the #1574 list.

## Intent

`handleHazardSkillCheck` and `handleHazardAttack` in
`scripts/hazard-reaction-runtime.mjs` (lines ~143 and ~290) read the mover or attacker
with `scene.tokens.get(message.speaker.token)`. pf2e names only a linked token in
`speaker.token`; an unlinked creature's roll carries `speaker.actor` and no
`speaker.token`, so its failed check or attack in a hazard never fires the reaction.

## Goals

- An unlinked creature's check or attack fires hazard reactions exactly as a linked one does.
- Never fire the reaction on the wrong creature.

## Non-goals

- No change to what a reaction does. The interceptor lookups in `reaction-intercept.mjs`
  are #3187.

## Approaches

1. Swap to an actor lookup only. Rejected: unlinked tokens made from one base actor share
   its id, so several tokens match routinely.
2. Reuse `findCombatantForSpeaker`. Rejected: hazard reactions also fire outside combat.
3. A token lookup mirroring #3154's rule, narrowed by hazard footprint. **Chosen.**

## Design

- Add pure `findSceneTokenForSpeaker(message, scene, { triggers })` beside
  `findSceneCombatantForSpeaker` in `scripts/save-speaker-combatant.mjs`. Order:
  1. `speaker.token` when present and on the scene.
  2. Otherwise the scene tokens whose actor id is `speaker.actor`. One match: use it.
  3. Several matches: keep those for which `triggers(token)` is true (the caller's
     predicate: the token's footprint triggers a hazard reaction). Exactly one left: use it.
  4. More than one left, or none: return `{ token: null, ambiguous: [tokens] }`.
- Both handlers call the helper. On `ambiguous` with more than one candidate in a hazard,
  fire nothing and whisper the GM one line naming the hazard and the ambiguity (a silent
  skip would repeat the bug). No match at all stays silent, as today.
- The rest of each handler is unchanged.

## Live data shape

`speaker` carries `scene`, `actor`, `token` as id strings; `speaker.token` is absent for an
unlinked actor and for a script roll from the base actor. Tests give each case the live
message shape and the compendium-shaped actor: linked token, unlinked actor, base-actor
script roll; counts none, one, several with one in a footprint, several in footprints.
The implementer confirms the shape with a read-only live query.

## Left to the builder

Exact whisper wording and its lang key; where the footprint predicate is built from the
existing `footprint`/`classifyTrapMove` helpers.

## Architecture impact

None (a pure helper in an existing module; imports unchanged).

## Deployment impact

World reload; no containers or hosts.

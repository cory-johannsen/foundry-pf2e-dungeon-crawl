# Troop geometry note on every area executor, and a scratch way to run a candidate (#4306)

Refs #4306, #4190, #4236, #4242, #4305, #4177. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

#4190's troop geometry note (`areaGeometryNote`, `scripts/combat-leaves-2.mjs` ~2704) prints in only two places: the emanation Strike (`combat-strike-executors.mjs` ~883) and `executePointAreaSave` (`combat-spell-executors.mjs` ~421). Ghostly Mob's Frightful Chorus (an `npcAbility` emanation, run by `executeNpcAbilityCandidate`, `combat-npc-abilities.mjs` ~1511) prints none, and nothing lets the verifier run a named creature's candidate on a scratch combat to check the note live. Hurl Javelins! (`npc-basic-burst-execute.mjs`) is owned by the fast-track bug #4305.

## Design

### Part 2: the note on every area executor

1. Plan task 1 builds a verified inventory of every area executor: each caller of `creaturesInEmanation`, `creaturesInShapeAt` or `computeAreaPlacements`.
2. Each executor either prints the note or is listed with a reason in a short reviewed table; the Hurl Javelins! burst is owned by #4305.
3. A scan test fails when a new area executor appears that is in neither group, so a later one cannot skip the note (the #4236 inventory-and-guard approach).
4. Frightful Chorus is wired first, being the one the verifier reported. The note stays GM-only and prints only when a troop is on either side, as today. No new ticket is needed: this is part of #4306.

### Part 1: `module.api.testing.runCandidate(combatId, { combatantId?, candidateId | name })`

A guarded wrapper around the existing `applyAgentDecision` path (`combat-agent-loop.mjs`), in a new leaf `scripts/scratch-run-candidate.mjs` with a one-line call-through in `module.mjs`.
- **Guards, all before anything runs** (a refusal throws): the active GM client only; `assertScratchHeldCombat(combat, "run a candidate", { requireZz: true })`; the combatant is the combat's current combatant; its actor id is in the combat's recorded `scratch.actorIds`, and it is not a character or a Party member; no other call in flight.
- It reads the pending candidates and picks the one named by id, or the single candidate whose ability name matches exactly; an unknown or ambiguous name refuses without running anything. No model call, no settings write.
- **Returns plain JSON:** `{ ok, ran, candidate: { id, type, name }, messages, notes, round, turn }`. `messages`: the ids of chat messages created during the call. `notes`: the GM-whisper text lines of those messages, capped at 12, so the verifier reads the geometry note without scraping chat.
- Plan task 1 also finds why `module.api.applyAgentDecision` cannot serve the verifier directly on a held scratch combat. If the existing path works there, the hook stays as the guarded wrapper that adds the result and the notes.

## Left out

Wiring the Hurl Javelins! burst (#4305), and any change to how the note reads (#4190).

## Tests

Each guard refuses; a named candidate runs and returns its notes; an unknown or ambiguous name refuses without running; Frightful Chorus against a troop prints the geometry lines and against non-troops prints none; the scan guard fails on an unlisted area executor. Fixtures use the live shapes (the pending-turn candidate list, `flags.pf2e.troop`, unlinked tokens). Live check: Ghostly Mob's Frightful Chorus against a troop, run through the hook by the ops-verifier.

## Architecture impact

A new leaf `scripts/scratch-run-candidate.mjs`; the plan runs `update-architecture-docs`.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

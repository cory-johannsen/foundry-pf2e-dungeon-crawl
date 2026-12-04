# Encounter Builder: "Allied with the Party" Force State

**Issue:** #1443 — let a non-party force be allied with the party, during or at the start of a combat. Deferred from #1224 (owner decision, 2026-12-02).

**Builds on:** #1083 (`docs/superpowers/specs/2026-10-10-advanced-encounter-builder-design.md`; `scripts/force-hostility.mjs`: `forceIdOf`, `areHostile`, `areHostileForces`, `readForces`), #1224 (`docs/superpowers/specs/2026-12-02-force-hostility-mid-combat-design.md`; `scripts/force-hostility-dialog.mjs`), #1225 (retaliation granularity and grudges), #616 (stealth detection), #126 (area-spell ally awareness).

**Status:** Approved by the owner on 2026-12-03 (design reviewed in the foreground session; approach A chosen). The owner decided that allied survivors are removed from the scene at combat end, as today.

## Summary

A GM can mark a non-party force "allied with the party", mid-combat or when the combat is built. Its tokens turn friendly and count as party-side: hostile forces target them and they target hostile forces, and combat end, XP, stealth detection (#616) and area-spell ally awareness (#126) treat them as allies. The state is reversible.

## Intent and why

The motivating case (owner): a party member uses Diplomacy to convince the leader of one force to support the players. There are many possible reasons, so this is a GM decision in the moment, not an automatic rule tied to any roll.

## Goals, non-goals, anti-goals

- **Goals:** a per-force allied toggle for the GM; every consumer of the hostility relation treats allied creatures as party-side with no per-consumer special cases; the toggle is reversible with the force intact.
- **Non-goals:** an automatic Diplomacy-driven flip; players controlling allied creatures; keeping allied survivors in the scene after the fight (owner: removed, for now); XP or loot from allied creatures.
- **Anti-goals:** a table-only state that leaves the roughly 24 disposition reads in `scripts/dungeon-combat.mjs` treating allies as hostile; a flip that loses the force's identity so it cannot be undone.

## Investigation findings

- `forceIdOf` returns the party force for any token whose disposition is not hostile (`-1`), by design, so a stale `forceId` flag on a friendly token never makes it hostile. The `forceId` flag itself stays on the token.
- `areHostile` and `areHostileForces` therefore already treat a friendly token as party-side. Targeting, cover (`cover-indicator.mjs`), defensive advance and vicious swing, stealth detection and area-spell ally awareness read it.
- `combatSideStatus` splits combatants by `disposition === -1` into hostile and party groups, so a friendly NPC already counts on the party side (as a player-summoned ally does). XP and loot work only on defeated hostile-disposition combatants. `resolveCombat` deletes every surviving non-party combatant that is not a defeated hostile.
- The `forces` combat flag is `{ [forceId]: { hostility, hostileTo, retaliation? } }`; the mid-combat editor (#1224) is a dialog opened from a GM-only combat-tracker context entry, applied through a pure edit helper and one `setFlag`.
- #1224 decision 2 kept the party hostile to every non-party force and filed this ticket for the exception.

## Approaches

- **A. Flip token dispositions, keep the force id (chosen).** Marking a force allied sets its tokens friendly; the `forceId` flag stays, so un-allying restores hostile and the force is whole again. Reuses every existing disposition and relation read.
- **B. A table-only `allied` state.** Every consumer would need to read the relation, including about 24 disposition reads in `dungeon-combat.mjs`; a missed one silently treats an ally as hostile. Rejected.

## Design

1. **State.** The `forces` table entry gains `allied: true` and `flipped: { [tokenId]: originalDisposition }`. `allied` is the persisted marker, so the table and the tokens stay in step across a reload; `flipped` records exactly which tokens were changed and what they were, because once flipped `forceIdOf` returns the party force and can no longer identify them.
2. **Setting it.** A GM-only "Allied with party" control per non-party force in the #1224 force hostility editor, applied through the same edit helper and `setFlag`. Applying writes the table entry, then sets every token of that force to friendly (`disposition: 1`). The tokens are found by scanning the combat's combatants (summons and minions included, via their own `forceId` flag) for a `forceId` flag equal to the force's id, and each is recorded in `flipped`.
3. **Un-allying.** The control cleared sets `allied` false and restores only the tokens recorded in `flipped`, each to its recorded original disposition (so a token that began neutral returns to neutral); the `forceId` flag is untouched and `flipped` is cleared. Hostility pairings the force had stay as they were.
4. **Late joiners.** A creature created carrying an allied force's `forceId` flag is made friendly and recorded in `flipped`. A summon does not inherit the `forceId` flag or the allied state unless it already carries the flag.
5. **At build time.** The builder can mark a force allied at the start (the same table field, applied when the combat is created).
6. **While active.** Hostile forces target allied creatures and allied creatures target hostile forces, through the existing relation. The AI keeps driving allied creatures' turns; players do not gain control. Retaliation grudges (#1225) naming an allied force are inert while it is allied. `forceIdOf` returns the party force for them, so pairings in `hostileTo` involving the allied force do nothing until it is hostile again.
7. **Combat end.** `combatSideStatus` counts allied creatures on the party side for the hostile check (hostiles are defeated when every hostile-disposition combatant is down), but **party defeat looks at party characters and other friendly combatants only: a creature in an allied force never keeps the party from being defeated**, so a total party knockout with one allied survivor still resolves as defeat. Surviving allies are removed by the existing non-hostile cleanup in `resolveCombat`. They pay no XP and no loot, because they are not hostile.
8. **Editor interactions.** An allied force stays listed in the editor, named from its `forceName` flag regardless of disposition (`forceNamesFor` currently skips non-hostile tokens and must be changed), with the pair and mode controls disabled and an explanation, and the allied control still reachable so it can be undone. The combat-end warning accounts for the flip.
9. **Audit of raw disposition reads.** The plan includes an audit of the places that compare `token.disposition` directly (for example the opponent and ally helpers in `scripts/dungeon-combat.mjs` and the AI turn drivers), confirming an allied creature is treated as party-side and picks hostile forces as targets, with a test for each and a fix where one is not.

## Error handling and edge cases

- A token that is gone or unreadable is skipped when flipping; the table entry is still written.
- A force whose every token is already defeated can still be flagged allied; nothing changes on screen.
- Flipping the only remaining hostile force to allied ends the combat in victory through the existing `autoResolveIfDecided` check, with the editor's end warning shown first.
- Two GM clients: only the active GM applies the flip.

## Testing

- Pure helper: setting and clearing `allied` returns the expected normalized table; non-party forces only.
- Applying allied flips all tokens of the force friendly and keeps the `forceId` flag; clearing restores hostile.
- A creature joining an allied force is made friendly.
- `areHostile` is false between an allied-force creature and a party member, and true between it and a still-hostile force.
- `combatSideStatus`: an allied survivor keeps the party from being defeated; hostiles defeated yields victory; a flip of the last hostile force ends the combat.
- `resolveCombat`: no XP or loot from allied creatures; survivors removed.
- The editor disables mode and pair controls for an allied force and shows the explanation.
- Existing #1083, #1224 and #1225 tests still pass.

## Architecture impact

None expected. If a new `scripts/` file or import edge appears, run the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Specifier's calls (marked for owner review)

- Party defeat ignores allied-force creatures, so a total party knockout still ends the combat even with an allied survivor standing (the reviewer flagged that counting them would stall the fight while hostiles keep killing downed characters).
- Un-allying restores only the tokens recorded as flipped, each to its original disposition.
- A summon of an allied creature does not inherit the allied state.
- The plan audits raw disposition reads rather than assuming the relation covers them.

## Left to the builder

The exact layout of the allied control in the dialog; how late joiners are detected (creation hook versus normalizing on read); localization strings; whether the build-time toggle sits on the force card in the builder.

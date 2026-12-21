# Pleroma matter creation, object destruction and Reality Twist (#3282, #3283, #3284)

Refs #3282, #3283, #3284, #2981. Date 2026-12-20. Builds on `2026-12-19-pleroma-spheres-design.md` and `scripts/pleroma-spheres.mjs`.

## Real text (pack `pathfinder-monster-core/pleroma`)

- **Propel Sphere**, sphere of creation: the sphere "creates new matter in its path, which the pleroma can have manifest as normal terrain, difficult terrain, greater difficult terrain, or a cube of solid matter (such as clay, wood, or stone)". No size or duration is given.
- **Propel Sphere**, sphere of oblivion: "destroys unattended objects it touches, though larger objects are destroyed at a rate of one 10-foot cube per round of contact".
- **Reality Twist** (reaction). Trigger: the pleroma critically fails a saving throw. Effect: the critical failure becomes a normal failure.

## #3284, Reality Twist: already shipped

Modelled by #960 as a deterministic save reaction: `adjustRealityTwist` in `scripts/npc-reactions-saves.mjs`, registered in `scripts/npc-reactions.mjs` (~line 858), wired through the save interceptor for module-rolled and player-rolled saves. Tests: `tests/npc-reactions-saves.test.mjs` and `tests/dungeon-combat-save-reactions.test.mjs` (including "softens only a critical failure"). The #2981 spec's "another reaction, not modelled" is stale. Nothing to build; this spec records where it lives. Recommend closing #3284 as already shipped once the live check below passes (the owner decides).

## #3282 and #3283: stay GM-adjudicated, with a better note

The text gives no size or duration for created matter, the choice among four forms is the pleroma's own, the module has no terrain-creation step, and the AI has no plan that uses terrain it made. The module has no object model: doors, loot and walls are scene documents with their own owners, and destroying them automatically could break a dungeon. Both stay in the existing GM note (`GM_NOTE_CREATION`, `pleroma-spheres.mjs` ~521) and the named limits.

One improvement: the Propel Sphere GM note lists the grid squares the sphere crossed this Propel, in path order (for example `B4, B5, B6`), so the GM can lay the matter down, or remove objects, without measuring. For the sphere of oblivion the note also states the combat round, because the destruction rate is per round of contact. The four terrain forms and the cube stay in the note text.

## Tests (live-shaped, beside the pack shape)

- The note names the right squares for a 10-ft path with a creature in the end square, and the round for oblivion.
- A Pleroma token (unlinked, synthetic actor) with Reality Twist, read live: a module-rolled critical failure becomes a failure.

## Architecture impact

None.

## Deployment impact

World reload.

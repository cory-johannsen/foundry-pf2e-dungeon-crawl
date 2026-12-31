# Area executors and the troop geometry note (#4306, #4190)

#4190's GM-only troop geometry note (`areaGeometryNote`, `scripts/combat-leaves-2.mjs`) names, for an area a troop is on either side of, each creature's measured distance, the
reach, the rule that applied and a verdict. It prints nothing without a troop. This inventory lists every file in `scripts/` that USES an area finder
(`creaturesInEmanation`, `creaturesInShapeAt`, `computeAreaPlacements`; comments, imports and export lists are not uses) and what it does about the note.
`tests/area-geometry-note-sites-guard.test.mjs` fails when a file uses a finder and is in neither group, when a row is stale (the file no longer uses a finder), and when a
PRINTS or WIRED row calls no note helper. The table is parsed by that test: keep the `| file | class | reason |` shape.

Classes: PRINTS (an executor that already printed the note, #4190), WIRED (an executor that prints it since #4306), EXEMPT (it resolves no effect: a candidate builder, a gate, an
ally-only area, a re-export), OWNED (another ticket owns the wiring), DEFINITION (it defines a finder).

| file | class | reason |
|---|---|---|
| combat-strike-executors.mjs | PRINTS | the emanation Strike (`executeStrikeWithAreaSave`) appends the lines to its GM lines (#4190) |
| combat-spell-executors.mjs | PRINTS | `executePointAreaSave` (corpse-move waves and other point areas) appends the lines (#4190) |
| combat-npc-abilities.mjs | WIRED | `executeNpcAbilityCandidate` (Frightful Chorus and every `npcAbility` emanation or burst) appends the lines; its `PLEROMA_CORE` hands `shapeGeometryNote` to the sphere explosion |
| mandible-frenzy.mjs | WIRED | `executeCostScaledAreaSave` (Mandible Frenzy) appends the lines to its GM note |
| blood-engorged.mjs | WIRED | `executeBloodSpray` appends the lines to its GM note (it reaches the finder through `enemiesInEmanation`, so the scan lists it by its note call) |
| spellstrike-recharge-feats.mjs | WIRED | Unsheathing the Sword-Light's 10 ft emanation (`applySwordLightEmanation`) appends the lines; Spell Crash's CONE (`spellCrashVictims`) is not covered: the note describes emanations and bursts only |
| pleroma-spheres.mjs | WIRED | the sphere of creation explosion adds the lines to its GM note through the host core's `shapeGeometryNote` |
| npc-basic-burst-execute.mjs | OWNED | the basic-save burst (Hurl Javelins!) is owned by #4305 (its placement note, #4242) |
| combat-leaves.mjs | DEFINITION | defines `computeAreaPlacements` (the hidden-template placer; its `measure` record feeds the placement note, #4242) |
| combat-leaves-2.mjs | PRINTS | defines `creaturesInEmanation`, `creaturesInShapeAt` and the note helpers (`areaGeometryNote`, `emanationGeometryNote`, `shapeGeometryNote`) |
| combat-leaves-3.mjs | EXEMPT | `resolvePuppeteerSubjects` and `burstCounts` only SCORE Necro Puppeteer destinations (enemies against allies); the wave itself is `executePointAreaSave` |
| combat-leaves-4.mjs | EXEMPT | `computeNpcAbilityVocabulary` places area candidates; the executor prints the note and the candidate's own `placementNote` explains the centre (#4242) |
| combat-agent-turn.mjs | EXEMPT | builds area candidates (their centres carry the #4242 `placementNote`); resolves no effect |
| scratch-area-placements.mjs | EXEMPT | #4483: re-computes an area spell candidate's placements for the scratch `runCandidate` `centerId` option (a test-only reader that lists the legal centres); it resolves no effect |
| troop-area-caught.mjs | EXEMPT | `areaCaughtViews` only MEASURES which troop segments an `npcAbility` emanation or burst catches, for the per-segment fan-out (#4383); `executeNpcAbilityCandidate` prints the note |
| npc-prose-allies.mjs | EXEMPT | `alliesInEmanation` lists ALLIES for a buff; an ally-only area has no foe to measure against and the note is about troop targets of an attack |
| controlled-creature-turn.mjs | EXEMPT | the thrall filter asks whether an area would catch the thrall's own cell; it resolves no effect |
| npc-ability-gates.mjs | EXEMPT | the read-only gate printout swaps in plain geometry placers and reads the `placements` record; it resolves no effect |

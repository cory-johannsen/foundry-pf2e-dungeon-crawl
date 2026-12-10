# Self abilities gated by an item or the scene (#1744)

Refs #1744, stays open as the tracker. Capability ticket from the #1588 screen (multiStep gap), extended by #1589.

## Scope

Swig (Dockhand, Dockhand Cultist), Silver Sustenance (Ailuran), Rebuild (Desecrated Guardian), Wallow (Fattened War Pig) and Jury-Rig (Capstan Swabbie).

Out of scope:
- **Water Healing**: out-of-combat recovery (a heal every 10 minutes); a round is 6 seconds, so a combat never reaches the first tick. The audit marks it unmodeled by design, with that reason recorded.
- **Unbelievable Connection and Drain Light**: enemy checks and counteracts, owned by #1761 (pointer comment left).
- **Dunk in Wax, Consume Berries, Absorb the Bloom**: scene objects and locations the module does not model: #1935.

## Approaches

1. **A reviewed table plus a gated self-effect executor (chosen).** Same style as the carry, swallow and timed-state tables.
2. A generic prose parser. The gates share too little wording to parse safely. Rejected.
3. Spec all five gate groups here. Puts two other capabilities inside this one and duplicates #1761. Rejected.

## Design

1. **Table** `data/npc-gated-self-abilities.json`, keyed by ability and pinned by `descriptionHash` (a changed description disables the entry). Each entry has a `gate` (an inventory item, a coin amount, a terrain Region kind within one square, or none), the effect or heal, and what the gate consumes.
2. **Executor.** A new self-ability family `gatedSelfEffect` in `scripts/npc-gated-self.mjs` (the `checkHeal` pattern). The gate is evaluated when candidates are built, so an ability whose gate fails is never offered, and again at execution; nothing is spent if the gate no longer holds.
3. **Entries.**
   - Swig: needs an Alcohol bottle among the actor's items; 2 actions; consumes the bottle; for 1 minute +2 item bonus to melee damage rolls and to saves against fear, and Clumsy 1 (the Cultist variant's own penalty is read from its text). Picking up an unattended bottle is not modeled.
   - Silver Sustenance: needs 10 sp in the actor's currency, deducts it, heals 1d6.
   - Rebuild: offered only when the creature's own cell or an adjacent cell is in a `rubble` or `stone` Region ("near" is read as within one square, the narrowest reading; a GM can draw a Region to widen it); heals 8d6.
   - Wallow: 1 action, once per round, 1d8 temp HP for 1 minute; 2d8 and a flat-check DC reduced by 1 when the creature is in a `water` or `rubble` Region or its room carries the `mud` or `peat` tag (`mud` is the #1393 room tag, not a Region kind). The flat check to recover from one persistent acid, fire or mental effect uses the existing persistent-damage recovery handling, which the builder confirms. The Buck rider is not modeled (no rider concept).
   - Jury-Rig: applies the compendium `Effect: Jury-Rig` (10 temp HP for 1 minute, then 1 hour of immunity). The ship-section use is not modeled.
4. **Effects** carry their own `gatedSelfEffect` flag and are not tagged `agentSelfEffect`, so the combat-end sweep does not remove them early (the #1249 lesson).
5. **Terrain reading.** Region kinds come from `terrainAt` for the creature's cell and its eight neighbours. An unreadable terrain result means the gate fails and the ability is not offered.
6. **Vocabulary and audit.** Each offered entry tells the model what it consumes and which terrain it needs. The audit moves the rows from `multiStep` to modeled, and the table's fixture fails on a new unreviewed variant.

## Testing

Each gate passes and fails; consumption (bottle, silver) happens only on success; Wallow's terrain-dependent amounts; the Cultist variant; Jury-Rig's immunity; the not-offered path for Rebuild; the fixture.

## Not included (ticketed or declined)

Water Healing (out of combat), the Buck rider, ship sections, unattended bottles, #1761's check abilities, #1935's scene-object heals.

## Architecture impact

New `scripts/npc-gated-self.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

None.

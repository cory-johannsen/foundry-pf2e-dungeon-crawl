# Source traps beyond pf2e.hazards (#756)

Refs #756, #569, #4138, #229. Stays open as the tracker. Follows #4138: it extends that spec's `data/trap-placement.json` and ratchet, so its plan comes after #4138's.

## What the pack has (pf2e 8.7.2)

122 trap-tagged hazards: the 24 in `pf2e.hazards` plus 98 in 14 adventure bestiary packs (largest: Kingmaker 25, Crown of the Kobold King 11, Hellbreakers 10, Seven Dooms for Sandpoint 10). Duplicates by name exist (Spear Launcher in Fall of Plaguestone; Falling Debris in Crown of the Kobold King and Fall of Plaguestone; Spiked Pit in a PFS pack). Many are story-bound (Kingmaker's four "Test of ..." hazards, the Prey for Death trials, Breeg's Traps). Today `findHazards` reads `HAZARD_PACKS = ["pf2e.hazards"]` (`foundry-api.mjs`), so none of the 98 can be picked. An offline automatable count is unreliable (9 of 24 against the ticket's 17), so the live count is plan Task 1.

## Design: reviewed rows are the only gate

1. **Table.** `data/trap-placement.json` (#4138) rows gain `pack` (default `pf2e.hazards`, so the 24 are unchanged) and `status` (`on | off`) with a `reason`. The lookup key is `(pack, name)`, since names collide across packs.
2. **Selection.** A trap is eligible only with an `on` row. The pool is read from the packs the table names, and `HAZARD_PACKS` is derived from it. A row with no match, or a changed text hash, disables itself, as the other reviewed tables do.
3. **Row rules** (applied at review, recorded in `reason`):
   - automatable (`classifyTrap`: a simple strike or basic-save trap with parseable disable checks), as the ticket requires; non-automatable and complex traps are `off`;
   - standalone: text naming an adventure's NPCs, rooms or quests is `off`;
   - a name-and-level duplicate of an `on` row in an earlier pack is `off`, `pf2e.hazards` first;
   - it carries a #4138 placement tag.
4. **Ratchet.** The test enumerates every pack with trap-tagged hazards (not only the listed ones) and fails when any has no row, so a new pack or version is audited before anything is picked from it. All 122 are covered; excluded ones are recorded `off`.
5. **Level band.** `LEVEL_TOLERANCE` stays 3 (my call); the wider pool only adds options. Plan Task 1 reports the level distribution of the `on` rows so thin bands show.
6. **Art and detection.** A new hazard uses the compendium default image when `findCreatureArt` has no match. Detection and disable handling are unchanged.

## Live data shape (plan Task 1)

Read live, read-only: each adventure pack id exists in the world (`pf2e.kingmaker-bestiary` and the others); `classifyHazard` over every candidate for the real automatable list; the index cost of the bestiary packs for `findHazards`.

## Tests

An `off` row is never picked; a pack-qualified key resolves two same-named traps separately; the ratchet covers every pack and fails on a new unreviewed trap; a changed hash disables the row; the 24 base traps behave exactly as under #4138.

## Approaches considered

(a) Reviewed `on/off` rows as the single gate (chosen: one mechanism, audit trail, ratchet). (b) Add every pack to `HAZARD_PACKS` and filter by automatable at runtime (rejected: story-bound and duplicate traps get picked). (c) Hand-pick a short list in code (rejected: no ratchet).

## Architecture impact

None beyond #4138's leaf.

## Deployment impact

World reload (module scripts and data only).

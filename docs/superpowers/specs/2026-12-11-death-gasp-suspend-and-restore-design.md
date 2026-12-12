# Death Gasp: suspend and restore existing effects (#1932)

Refs #1932, stays open as the tracker. Split from #1743 (`docs/superpowers/specs/2026-12-10-timed-self-states-and-teleports-design.md`), which applies the Death Gasp form with its immunities and duration but does not suspend effects the creature already has.

**Builds on:** #1743's Death Gasp entries, #1556's form record, `suspends` and stale-record sweep (`docs/superpowers/specs/2026-12-10-turn-to-mist-restrictions-design.md`), `scripts/form-state.mjs`.

## Scope

The ten real Death Gasp texts (Angheuvore, Gurgist, Etioling, Lifeleecher, Gray Gardener, Jitterbone, Shadern, Relictner, Iloise and their variants) say that effects the creature is suffering from (bleed, death effects, disease, Paralyzed, poison, sleep) are suspended and take effect again once the creature takes a breath. PF2e's conditions have no built-in suspended state, and the immunity only blocks new ones, so the module takes the existing effects out of play and puts them back.

## Approaches

1. **Snapshot, remove, restore, durations paused while suspended (chosen).**
2. Let each suspended effect keep its clock while hidden and restore it only if it has not expired. Simpler, but a 1-round Paralyzed would silently vanish, and the text says it "takes effect again". Rejected.

## Design

1. **What is suspended.** Exactly the categories each variant lists as its own immunities: bleed, death effects, disease, Paralyzed and poison, plus sleep for every variant except Iloise, whose text omits it. Matching is by condition slug and damage type (the Paralyzed condition; persistent bleed or poison damage) and by origin traits (afflictions and effects carrying the disease, poison, death or sleep trait, read from the effect or affliction item that produced the condition). A condition with no traceable origin that falls in a category by type is matched by type; one that cannot be classified stays in place and the GM is told.
2. **Snapshot, remove, restore.** On entry the module records each matching item's full data (value, source, remaining duration) in the form record and removes the items. On exit (the creature takes a breath, the duration ends, it is dropped or reduced to 0, combat ends, or the effect is deleted) it recreates each recorded item as it was. A recorded effect's remaining duration is paused while suspended and returns with the time it had left. PF2e's rules do not say whether time passes for a suspended effect, so this is the specifier's reading, flagged for owner review. #1556's load-time sweep restores anything whose form record is gone.
3. **Immunity and new effects.** The Death Gasp effect's immunity rule elements stay as in #1743, so a new bleed, poison and the rest cannot land during the form. Restored effects are recreated directly, not applied, so they do not trigger the immunity or a fresh save.
4. **Variants.** Iloise's text says the effects "are suspended" with no "take effect again" clause. It is treated as the same restore, since "suspended" means temporary, and flagged for owner review. The Gray Gardener variant has no round cap; its duration rule is #1743's.
5. **Death during the form.** If the creature dies or is reduced to 0 while in the form, the snapshot is dropped, not restored: the creature is out of the fight and the effects cannot act. The plan checks #1743's early-end path.

## Testing

A creature with persistent bleed, Paralyzed, a poison affliction and a sleep effect loses all four on entry and gets them back on every exit with the same values and remaining durations; a condition outside the variant's list (Iloise and sleep) stays; unclassifiable effects stay and are reported; a deleted form effect restores through the sweep; death in the form drops the snapshot; immunity still blocks new effects; the audit fixture moves the Death Gasp rows to fully modeled.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

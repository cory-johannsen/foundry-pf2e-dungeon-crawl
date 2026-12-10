# Stitch Skin: cross-ability use memory, and Flay (#1672)

Refs #1672, stays open as the tracker. Capability ticket split from #1585 (`docs/superpowers/specs/2026-12-04-stateful-resource-screen-design.md`).

**Builds on:** #1858's requirement predicates (`npcSelfRequirementHolds`), `abilityRecharge`, the Strike-plus family (#933, `scripts/npc-strike-shapes.mjs`), the self-heal path.

## Scope

Stitch Skin (Skitterstitch, Skinstitch; 2 rows, 1 action, manipulate): "Requirements: hasn't used this ability since the last time it successfully used its Flay ability. Effect: regains 8 Hit Points." The memory is only ever set by a successful Flay, and Flay (2 actions: a blade Strike against an animal or humanoid; on a success it slices a strip of flesh, and if it dealt damage, 1d6 persistent bleed) is not modeled either: the #1024 audit classifies it `oneOffRider`, so the AI never uses it. This spec builds both for these two creatures. Other abilities named Flay have different texts (the Skinsaw Seamer's needs a prior melee hit and a war razor Strike; the Wrent Dicaspiron's applies to a grabbed target) and stay out.

## Approaches

1. **Flay plus a small per-combat memory store and a predicate, with Stitch Skin as a self-heal entry (chosen).**
2. Build Stitch Skin and the memory alone and wait for Flay. Nothing would ever set the memory, so Stitch Skin could never be offered. Rejected.

## Design

1. **Flay.** A reviewed entry for the Skitterstitch and Skinstitch text, pinned by `descriptionHash`: a blade Strike (limb named in the entry) against an animal or humanoid target (a trait filter on candidates); on a hit that dealt damage, 1d6 persistent bleed. The plan confirms the existing Strike-plus family can express a persistent-damage rider and the damage condition; if it cannot, the entry is left out and the gap is ticketed. "Successfully used Flay" means the Strike succeeded (success or critical success), since the text says "on a success".
2. **Memory store.** A per-combat store in the combat flags, like `abilityRecharge`: `{combatantId: {memory: {flay: "succeeded"}}}`. Flay sets it when its Strike hits; Stitch Skin clears it when used; it clears at combat end.
3. **Predicate.** `abilityUsedSince` joins #1858's set and reads the store. Stitch Skin's requirement is "Flay succeeded since Stitch Skin was last used". A creature that has never used Flay successfully cannot use Stitch Skin, the safe reading of "since the last time".
4. **Stitch Skin.** A self-heal entry for 8 HP through the existing self-heal path, cross-checked against the item's `@Damage[8[healing]]`, pinned by `descriptionHash`.
5. **Audit.** Both Stitch Skin rows and the Flay row move to modeled; other Flay variants stay listed as unmodeled.

## Testing

Flay is offered against an animal or humanoid and not against other targets; a hit adds the persistent bleed only when damage was dealt; a miss adds nothing and sets no memory; the memory is set on a hit and cleared by Stitch Skin and at combat end; the predicate passes only after a successful Flay and fails before it, after use and after a miss; Stitch Skin heals 8 HP and clears the memory; the hash pins and audit fixtures pass.

## Architecture impact

None expected: edits to existing files, possibly a small new store module.

## Deployment impact

None.

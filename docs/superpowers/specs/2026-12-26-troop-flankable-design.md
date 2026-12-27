# Flanking a troop (#2938)

Refs #2938, #2530, #769. Date 2026-12-26.

## Rules text

Troop Defenses (pf2e 8.7.2 glossary, NPC Core): "Troops are composed of many individuals, represented by four 'segments' on a battle grid. Each segment is 10 feet on each side ... You can measure flanking, cover, and the like using the center of any segment." Nothing in the text says a troop cannot be flanked.

## The system

The pf2e NPC class sets `attributes.flanking.flankable = !traits.includes("troop")` inside `NPCPF2e.prepareBaseData` (`pf2e.mjs:37850`). It is BASE data, not derived: rule elements (`ActiveEffectLike`, phase `applyAEs`) run afterwards, from `prepareEmbeddedDocuments`. That one derived flag switches flanking off in two places:

- `Token#canFlank` returns false for a non-flankable target, so `isFlanking`, the attack-roll flanking check and the Flanked badge (`scripts/flanking-indicator.mjs`, which only asks `isFlanking`) all say no;
- `isOffGuardFromFlanking` returns false, so the off-guard flanking gives is never applied.

The geometry is already right once the flag is true: each segment is its own token, so `onOppositeSides` measures from the center of the segment token that was targeted.

## Design (owner approved 2026-12-26)

1. **A new leaf `scripts/troop-flankable.mjs`** wraps the NPC actor class's `prepareBaseData` (taken from `CONFIG.PF2E.Actor.documentClasses.npc`, since `CONFIG.Actor.documentClass` is a Proxy) and, after the system's own `prepareBaseData`, sets `system.attributes.flanking.flankable = true` for an actor carrying the `troop` trait. Nothing is stored (no effect item, no flag), so nothing goes stale on a segment token, a copied troop or an import. It registers once inside `Hooks.once("ready")` and installs once, guarded like the existing `applyDamage` wrapper.
1a. **Refresh at ready:** on the first install the leaf re-prepares (`actor.reset()`) the already-prepared NPC troops (world actors and troop-flagged scene-token actors) whose flag is not true, because actors prepared before `ready` keep the system's false; the re-prepare re-runs the rule elements, so Shed Armor still ends false.
2. **An explicit rule-element off switch wins by ordering.** The module's own Timed Self-State writes `flankable: false` through an `ActiveEffectLike` (`scripts/npc-timed-self-state.mjs`), as does All-Around Vision. Those run in `prepareEmbeddedDocuments`, after `prepareBaseData`, so they override the wrapper's `true` with no detection code (amended in implementation: the first draft wrapped `prepareDerivedData` and needed an `isExplicitlyNotFlankable` rule read; that interface is dropped).
3. **Flanking uses the segment that was targeted** (my reading of "any segment"): a flank on a segment needs two allies on opposite sides of that segment's own 10-foot square. The four segments are not merged into one shape.
4. **The attacker side is unchanged:** each segment already flanks as its own token.

## Flanking rule (Archives of Nethys, Player Core pg. 425, https://2e.aonprd.com/Rules.aspx?ID=2375)

"When you and an ally are flanking a foe, it has a harder time defending against you." and "To flank a foe, you and your ally must be on opposite sides of the creature." (paraphrase: a line between the centers of the two spaces must pass through opposite sides or opposite corners of the foe's space; both must be able to act and have the enemy within reach; a flanked foe is off-guard to the flankers' melee attacks; All-Around Vision and Deny Advantage are exceptions). The page image was not read, so the exact Player Core text may differ slightly. The 8.7.2 packs do not carry this paragraph.

## Flagged for the owner

"Measure flanking ... using the center of any segment" is read as "the segment being attacked". Treating the whole troop as one big shape would let two characters on opposite sides of the troop flank a segment they are not adjacent to; not recommended.

## Left out

Cover from a troop's segments (the same sentence mentions it; this ticket is flanking only, and cover reads the target token's own geometry).

## Tests (live-shaped)

A troop NPC with `system.traits.value` as an Array containing `troop`, as synthetic token actors on a real grid:

- the prepared `attributes.flanking.flankable` is true for a troop and still false for a creature with `flankable: false` from a rule element;
- two PCs on opposite sides of one 10-foot segment: `isFlanking` is true and the target gets off-guard on the attack roll;
- two PCs on opposite sides of the whole troop but not of the targeted segment: not flanking;
- the Flanked badge appears on the flanked segment only;
- non-troop creatures are unchanged.

## Architecture impact

One new leaf `scripts/troop-flankable.mjs`, imported by `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).

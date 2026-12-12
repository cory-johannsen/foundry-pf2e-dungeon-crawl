# Combat audio: condition sounds (#2235)

Refs #2235, stays open as the tracker. Follow-up to #2120 (combat audio, closed as verified).

**Builds on:** #2120's slots and preview (`docs/superpowers/specs/2026-12-11-combat-audio-from-installed-packs-design.md`, `scripts/sound-slots.mjs`, `scripts/dungeon-sound.mjs`). No pack audio is copied into this repository (the PSFX licence: no redistribution, no use for AI or machine learning).

## Problem

Nothing plays when a condition lands. The owner wants every condition to have a slot, with an unassigned slot silent, so sounds can be assigned as the owner finds ones they like.

## Findings

- In pf2e 8.7.2 a condition is an item of type `condition` (the `conditions` pack has 44). Persistent damage is one of them (slug `persistent-damage`).
- The module already listens to `createItem` for conditions (`module.mjs`: Fold Form, combat auto-resolve, `handleConditionCreatedForReactions`). A listener there sees a condition however it arrives: the module's own `increaseCondition`, NPC abilities, spell outcomes, the GM, and players' sheets.
- Raising a value (frightened 1 to 2) updates the existing item; it does not create one. So `createItem` is exactly "applied".
- `createItem` fires on every client, so the sound must be guarded to the active GM client; `playSound` broadcasts.
- PSFX's `conditions` folder holds only `boon` and `generic-layers`.

## Approaches

1. **One slot per condition, unassigned silent (chosen by the owner).** No sound is chosen for the owner; they assign by ear.
2. Six slots for the clearest conditions, the rest silent. Rejected by the owner in favour of all of them.
3. One shared sound for every condition. Repetitive. Rejected.

## Design

1. **The slots.** One slot per condition in the pf2e 8.7.2 `conditions` pack (44), keyed `condition.<slug>`, including the attitude conditions and the detection states. The list is derived from the pack, and an audit test fails when a pack condition has no slot.
2. **Unassigned is silent.** A condition slot has no bundled fallback and an empty default pool. Resolution returns nothing for it: nothing plays and nothing is logged. The owner assigns sounds in the sound preview (use this, add to pool), and the GM override applies on every client.
3. **The shortlist.** Names only: `psfx/conditions/boon` and `psfx/conditions/generic-layers` are offered where they plausibly fit; every other slot starts with an empty shortlist.
4. **The hook.** A new `createItem` listener for items of type `condition`. It plays only on the active GM client, and the sound broadcasts, so everyone hears it once. A failing sound is logged and never blocks the condition.
5. **Apply only.** It plays when a condition is first created. A value change and a removal are silent.
6. **Guards.** It plays only for a condition on an actor that has a token on the viewed scene, and not while a world loads or an actor is imported or duplicated in the sidebar. Player characters and NPCs alike. A condition applied to several tokens at once (an area spell) plays at most one sound per condition per half second.
7. **The preview list.** The 44 slots go in their own "Conditions" group in the sound preview.
8. **Left out.** Sounds for a condition ending or its value changing, and per-source variants: not planned; filed by the reporter if the owner wants them.

## Testing

Each condition slug resolves to a silent slot by default and an override plays; the audit covers every pack condition. The hook plays on a first application and not on a value update, and ignores non-condition items and conditions on actors with no token on the scene. It plays on the GM client only, the dedupe window holds, and a failing sound never blocks. Fixtures carry the live shape of a condition item (`type: "condition"`, slug under `system.slug`) as well as the compendium shape. After merge the ticket goes to `verification`: assign a sound to a few conditions in the preview, apply them live to a party member and a monster, and confirm a value change is silent.

## Architecture impact

None expected: edits to the sound files and `module.mjs`.

## Deployment impact

`scripts/` and `lang/` changes, so a world reload after the update; no restart.

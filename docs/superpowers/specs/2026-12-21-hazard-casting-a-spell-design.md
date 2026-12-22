# Hazard capability F: a hazard casting a spell (#3449)

Refs #3449, #3251, #3028, #1748. Builds on capabilities A and B (#3390). Date 2026-12-21.

## What the pack says (pf2e 8.7.2)

- **Wheel of Misery** (level 6, 2 actions): "On its initiative, the trap uses its first action to spin, then stops. Roll 1d6 to determine which segment is topmost when the wheel stops spinning. The wheel uses its second action to replicate the spell listed for that segment (3rd rank, DC 24, spell attack modifier +14). This spell's target is centered on or otherwise includes the nearest creature in the area. This increases the spell's range to 100 feet if necessary. Any spell cast by this trap is arcane." Table: 1 Sleep, 2 Paralyze, 3 Lightning Bolt (100-foot line), 4 Blindness, 5 Caustic Blast, 6 Enfeeble. Its Wheel Spin reaction stays with the GM.
- **Banshee's Symphony** (level 18, 1 action): "force one random creature that failed its save against wail of the banshee last turn to emit a wail of the banshee with the same statistics"; drained values increase instead of being replaced; a creature that critically succeeded cannot be forced. It depends on the Scream reaction's saves from the previous turn.

## What exists

The spell resolvers (`castSpellAndApplySave`, the area, line and attack variants) take a combatant whose actor holds a spellcasting entry and the spell. #1748's cast-with-ability pattern embeds a temporary entry and spell on the caster. A hazard actor cannot host one: pf2e's `HazardPF2e.allowedItemTypes` is only `action` and `melee` plus the base types.

## Design (owner approved 2026-12-21)

1. **A routine step `{ action: "castSpell", table: "d6", ... }`** with a reviewed face table, hash-pinned with the routine row: face to compendium spell, with rank 3, DC 24 and attack +14 from the text. The target is the nearest creature in the hazard's area, with range extended to 100 feet (Lightning Bolt a 100-foot line).
2. **The caster is a synthetic proxy actor.** New `scripts/hazard-cast.mjs` builds an unpersisted NPC actor with a temporary arcane entry of DC 24 and attack +14 holding the one rolled spell (the #1748 temporary-entry pattern on a stand-in, because the hazard cannot hold one). The module runs the existing resolver on `{ actor: proxy, token: the hazard's token }`, then discards the proxy. The proxy never joins the combat.
3. **Feasibility gate in the plan.** The plan's first task proves the proxy host on Blindness (a single-target Fortitude save) and checks that the DC and attack come out exactly 24 and +14. If that fails the row stays a GM card (whole-or-nothing, #3251) and the plan reports it; nothing partial ships.
4. **The d6 roll** is the module's, shown on the card with the segment. The spin has no effect of its own.
5. **Banshee's Symphony stays a GM card**: it needs the Scream reaction (a presence timer: three or more living creatures within 100 feet for 6 seconds) modelled first so the previous turn's failed saves exist, a creature wailing as the caster, and "increases the drained value" instead of replacing it. The audit row says so.
6. **Audit.** The Wheel of Misery row flips to modelled.

## Tests (live-shaped)

A live hazard actor (`type: "hazard"`) and tokens in a module room:

- Each of the six faces resolves its spell at the nearest creature (a line, a burst, a single target) with the DC and attack from the text.
- The proxy never joins the combat and is discarded.
- A hazard whose cast cannot resolve stays a GM card.
- A changed text disables the row.

## Architecture impact

New `scripts/hazard-cast.mjs`, imported by `scripts/hazard-turn.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.

# Perilous Flash Flood: filth fever exposure from a GM-set flood kind (#3606)

Refs #3606, #3562, #3448, #3671, #3678. Date 2026-12-22.

## What the pack and code say (pf2e 8.7.2)

- **Perilous Flash Flood** (level 10, complex, environmental). The routine (1 action) advances the flood 60 feet; each creature attempts a Fortitude DC 30 save, with the damage and extra effects set by the flood's nature. Five kinds: Acidic Runoff, Battering Waves, Repulsive Refuse, Sharp Debris, Sticky Goo.
- **Only Repulsive Refuse adds disease:** "It deals (2d12+8) bludgeoning damage. Each creature exposed to the flood must attempt a Fortitude DC 29 save, becoming Sickened 1 on a failure or Sickened 2 on a critical failure. Additionally, creatures who come into contact with the flood waters are exposed to filth fever (Fortitude DC 20)." The other four kinds have no disease.
- **The hazard carries a passive `Filth Fever` item** (disease trait; Fortitude DC 20; stage 1 carrier, 1d4 hours; stage 2 Sickened 1; stage 3 Sickened 1 and Slowed 1; stage 4 Unconscious; stage 5 dead). Its text matches the DC 20 variant row added by #3562 (PR #3664), so `resolveAfflictionForItem` resolves it from the hazard's own item. `applyExposure` already finds the source item by name on the exposing actor.
- **The flood is a GM card today** (#3448): `data/hazard-routines.json` has no Flash Flood row. The flood kind needs a GM choice, the "moved 10 or 20 feet" forced move is a separate capability (#3671), and the flood's path is not tracked, so the module cannot see which creatures touched the water.

## Design (owner approved 2026-12-22)

1. **A GM-set flag `floodKind` on the hazard**: one of `acidicRunoff`, `batteringWaves`, `repulsiveRefuse`, `sharpDebris`, `stickyGoo`. The Flash Flood GM card names the chosen kind. With the flag unset the card adds one line asking the GM to set it (the hint style #3678 standardises).
2. **For `repulsiveRefuse` only,** the card gains a GM-whispered button, "Expose the targeted creatures to filth fever (DC 20)". Clicking it takes the creatures the GM has targeted, skips any immune to disease (`isImmuneToAffliction`), and runs each through the existing `applyExposure` path with the hazard as source. The variant resolves from the hazard's own item; the normal initial Fortitude DC 20 save and stage track follow.
3. **The GM chooses who was in contact (a specifier call).** The module cannot see the flood's path. The text says "come into contact", not "within an area", so GM targeting is rules-faithful, and the card says so.
4. **Nothing else about the flood is modelled here.** The Sickened save, damage, DC 30 save, forced move and Swim rule stay GM-run. A full Repulsive Refuse routine waits on the single-creature forced-move capability (#3671); the reporter is asked to ticket it after that lands.
5. **The plan's first task is a read-only live check** that the hazard's own `Filth Fever` item (an `action` item on a `hazard` actor, `system.traits.value` containing `disease`) hashes to a #3664 row, and that `applyExposure` accepts a hazard combatant as the source.

## Tests (live-shaped)

An unlinked hazard actor with the pack's `Filth Fever` item and creature targets:

- The button appears only when `floodKind` is `repulsiveRefuse`.
- Clicking it exposes each targeted creature once, using the DC 20 variant row.
- A creature immune to disease is skipped with a note.
- With nothing targeted the card says so and applies nothing.
- With `floodKind` unset the card shows the hint and no button.

## Architecture impact

A small addition to the hazard GM-card path (`scripts/hazard-turn.mjs` or its card helper) importing `scripts/afflictions.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.

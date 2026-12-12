# AI NPC casts place Regions for lasting fire and darkness spells (#2115)

Refs #2115, stays open as the tracker. Found by worker-1 in #1594 (PR #2114): placing a Region from an AI cast was a scope call, not built there.

**Builds on:** #1594's fire-source detection (`docs/superpowers/specs/2026-12-10-spell-fire-detection-design.md`, `spellFireRegionSources` in `scripts/fire-sources.mjs`), #1422's magical darkness (`scripts/magical-darkness.mjs`, `docs/superpowers/notes/2026-12-02-darkness-area-origin-flags.md`), the AI area-spell executors in `scripts/dungeon-combat.mjs` (`castAreaSpellAndApplySaves`, `castTierScalingAreaSpellAndApplySaves`) and the Region helper pattern in `scripts/prose-zones.mjs`.

## Problem

An AI NPC's area spell resolves its targets itself and bypasses the system's `placeTemplate()` flow, which is what makes pf2e place a Region carrying `flags.pf2e.origin`. So an AI NPC's lasting fire leaves no Region and #1594's fire-source detection never sees it. Magical darkness (#1422) reads the same flags, so an AI NPC's darkness spell has the same gap.

## Approaches

1. **Place a Region for lasting area spells with the fire or darkness trait, through one shared helper (chosen).** Only the two traits with a reader today, so every Region placed is one something uses.
2. Fire only. Leaves the darkness gap the ticket's second question names. Rejected.
3. Every lasting area spell. Creates Regions nobody reads. Rejected.

## Design

1. **Which casts.** An AI cast of a spell that has an area, a duration past instantaneous, and the fire or darkness trait. Instant spells, other traits and single-target spells place nothing, as today.
2. **What is placed.** One Region per cast, created on the GM client with `scene.createEmbeddedDocuments("Region", ...)`. It carries the same `flags.pf2e.origin` a player's placed spell gets (type `spell`, the spell's traits, name, caster actor, spell uuid, rank), so `spellFireRegionSources` and the darkness readers see it unchanged. Its shape comes from the area the module already computes for the cast, centred where the candidate was placed.
3. **The helper.** `placeSpellRegion(scene, combatant, spell, area)`, called from both area-spell executors right after the cast succeeds. A failure is logged and never stops the spell's effects. It places nothing when the scene already holds a Region for the same cast.
4. **Ending.** The Region is removed when the spell's duration ends (the plan checks whether pf2e's expiry fields apply to a module-created Region, or the module schedules the removal from world time), when Drench counteracts it (the existing delete path), and when the combat ends if the spell was a short one.
5. **Nothing else changes.** `registerSpellFire` stays for hand-tagged fires; the detection helpers are untouched.
6. **Left out.** Other lasting area spells with no reader today, and AI casts that are not area spells: filed by the reporter if the owner wants them.
7. **Live look in the plan.** What the system places for a player's placed area spell and for an instantaneous one (the origin flags, and that instants leave nothing), and how a Region expires. Read-only; the plan records anything that differs.

## Testing

A lasting fire-trait area cast places one Region; an instant, non-fire and single-target cast places nothing. The placed Region carries origin flags that `spellFireRegionSources` and `findMagicalDarknessAreasAt` read unchanged, including rank and DC. A failing placement never stops the spell and a cast is not placed twice. Removal on duration end and the Drench delete path. Fixtures carry the live shape of a placed Region's flags and of a spell's area and duration as well as the compendium shape. After merge the ticket goes to `verification`: an AI NPC casts a lasting fire spell (and a darkness spell), the Region appears, a Drench counteract finds it and a successful one removes it.

## Architecture impact

The new helper adds an import from the combat file; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

# Drain Blood variants (#2369)

Refs #2369, #2023, #1684, stays open as the tracker. Left out of #2023 (`docs/superpowers/specs/2026-12-12-grab-save-drain-design.md`). Texts are from pf2e 8.7.2 (Sabosan, Drainberry Bush, Strangleroot, Fulthrethu, Anophilex).

**Builds on:** #1684's drain machinery (`scripts/npc-drain.mjs`, `scripts/npc-drain-apply.mjs`, `drainStep`, the Fortitude pipeline, the escalating Drained and the kill at 5), #2023's grab-save table and #2367's `untilHealed` effect where the text calls for it, and #978's restricted extra actions (`scripts/agent-candidates.mjs`: `extraActions`, `restrictTo`, `liveExtraActions`).

## Problem

Five Drain Blood abilities each have their own effect and are not covered by the families of #1684, #2023 or #2367.

## Approaches

One sensible way: a reviewed entry per distinct text on the existing machinery. All five go into one spec because each is small and the shared machinery exists; the Anophilex alone could have been separate, but it reuses the same entries and its seam already exists. Three small riders with no rule to model are left as GM notes.

## Design

1. **Entries.** Five reviewed entries, each pinned by `descriptionHash`; a changed text disables its entry.
2. **Sabosan** (level 5, 1 action; requires a Grabbed or Restrained creature). Fortitude DC 22, not a basic save: a failure or critical failure makes the creature Drained 1. The sabosan gains temporary HP equal to the HP the creature actually lost from the Drained condition, read from the target's HP before and after the Drained is applied, not recomputed.
3. **Drainberry Bush** (level 7, 1 action; requires a creature Grabbed with one of its vines). Every creature it has grabbed rolls Fortitude DC 25. A failure takes (2d8+10) piercing and is Drained 1; a critical failure takes double damage and is Drained 2. The cluster of blood berries is a GM note, since the text does not say what they do.
4. **Strangleroot** (level 7, 2 actions; requires a Restrained creature). 3d10 bleed damage and Drained 1, no save. The strangleroot heals the bleed damage dealt, but not when the creature is already drained; that creature's Drained rises by 1 instead and it dies at Drained 5 (`drainStep`). "Blood engorged" and "A creature's drained condition decreases by 1 per hour" are GM notes: the text does not say what engorged does, and the hourly decrease needs a world-time rule the module has no pattern for.
5. **Fulthrethu** (level 5, 1 action; an adjacent Restrained or Unconscious creature). The creature is Drained 1, with no save and never lowering a higher value, and the fulthrethu gains 4d4 temporary HP. The 1-minute duration is not tracked, as in #1684, and the entry's limitations say so.
6. **Anophilex** (level 11, passive). When it uses a jaws Strike against a creature taking persistent bleed damage (read from the target's persistent damage conditions), the creature rolls Fortitude DC 30: Enfeebled 1 on a failure, Enfeebled 2 on a critical failure. The anophilex is then Quickened on the following round, with the extra action usable only to Stride or Strike, recorded as a restricted extra action (`extraActions` with `restrictTo`) that expires at the end of its next turn.
7. **The AI.** The active entries are offered when the requirement is met. The Anophilex rider runs on its own jaws Strike with no candidate of its own, and the AI prefers the jaws Strike against a creature taking persistent bleed.
8. **Display.** Each card names the save, the damage, the Drained or Enfeebled and the temporary HP or healing, with the GM notes for the berries, the engorged state and the hourly decrease.
9. **Left out, filed by the reporter.** The berries, the engorged state and the hourly Drained decrease.

## Owner-review points

The HP the Sabosan gains is read from the actual change in the target's HP, this spec's reading of "the number of Hit Points lost by the creature due to its drained condition". Treating the Fulthrethu's Drained 1 as a floor is also this spec's reading.

## Testing

Each entry is offered only against a target meeting its requirement; a changed text disables it. Sabosan: the Drained on a failure or critical failure, temporary HP equal to the actual HP drop. Drainberry Bush: every grabbed creature rolls, damage and Drained 1 or 2 by degree. Strangleroot: bleed damage, the heal only on a first drain, Drained rising by 1 on an already-drained creature and death at 5. Fulthrethu: Drained 1 never lowering a higher value, 4d4 temporary HP. Anophilex: the Enfeebled by save degree only against a creature with persistent bleed, the restricted extra action only for Stride and Strike, expiring at the end of its next turn. The audit rows move to offered. Fixtures carry the live shape of HP, persistent damage conditions and the turn state's extra actions as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and data.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.

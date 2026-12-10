# Detect lasting spell fires from the Regions PF2e places (#1594)

Refs #1594, stays open as the tracker. Follow-up to #1078. Overlaps #1422 and #1424 (both closed): this reuses their finding about how a cast spell area is stored.

**Builds on:** #1078 (`scripts/fire-sources.mjs`, `registerSpellFire`, `fireSourcesInEmanation`, Drench `extinguishFires`), #1422/#1424 (`scripts/magical-darkness.mjs`; the live capture in `docs/superpowers/notes/2026-12-02-darkness-area-origin-flags.md`).

## Scope

`registerSpellFire` ships and is tested but nothing calls it, so magical-fire Drench cannot be exercised end to end. The ticket proposes a spell executor that creates a lasting fire Region. The #1422 live capture shows PF2e already places a cast area spell as a Region carrying `flags.pf2e.origin = { name, slug, traits[], actor, uuid, type, castRank, rollOptions[] }`, whoever casts it (a player, the GM or an AI NPC). So the registry should read those Regions, as #1424 does for magical darkness, and no executor is built. `registerSpellFire` stays as the manual path.

## Approaches

1. **Detect fire-trait spell Regions, read-only, like magical darkness (chosen).**
2. A module spell executor that casts the spell and registers the fire. Duplicates what the system already does, misses spells cast outside the module, and must keep the registry in step with Region deletions. Rejected.
3. Leave it as is. Magical-fire Drench stays untestable. Rejected.

## Design

1. **Detection.** `fireSourcesOnScene` also scans scene Regions. A Region counts as a fire when `flags.pf2e.origin.type` is `"spell"` and `origin.traits` contains `"fire"`. Each becomes a `spellFire` source with `magical: true`, `regionId`, and rank and DC resolved as `magical-darkness.mjs` does: rank from `origin.castRank`, then the `origin:item:rank:N` roll option, then the spell's level; DC from the caster's spellcasting statistic through the origin's actor and item UUIDs. An unresolved step gives null and the counteract falls back to its existing default. Detection is read-only and never throws; an unreadable Region is skipped with a warning.
2. **Extent.** One source per Region, in range when the Region's shape intersects the Drench emanation or single square (`fireSourcesInEmanation`). Existing single-square sources are unchanged.
3. **Putting it out.** A magical fire gets the counteract check as today. On success the Region is removed through the same Region-deletion path as the darkness `remove`. A failed counteract leaves it. Non-magical fires cannot be spell Regions, so only the magical path applies.
4. **Which spells.** The plan lists the lasting fire-trait spells that actually leave a Region (such as Wall of Fire) by checking what PF2e 8.7.2 places live; instantaneous spells leave no Region and so no fire. Anything that does not behave as expected is recorded in the plan.
5. **`registerSpellFire`.** Unchanged in behavior. The doc comment changes from "for a future spell executor" to "for fires a GM tags by hand". A scene with a tagged and a detected fire shows each once, using the Region id to avoid double counting.

## Testing

A fire-trait spell Region is detected with its rank and DC; a non-fire or non-spell Region is ignored; an unresolved rank or DC gives null; one source per Region and range by shape intersection; a successful counteract removes the Region and a failed one leaves it; a hand-tagged and a detected fire are not counted twice; the existing registry tests pass unchanged.

## Architecture impact

None expected: edits to existing files; `magical-darkness.mjs` helpers may be shared.

## Deployment impact

None. Live verification of what a cast fire spell actually places is a plan step.

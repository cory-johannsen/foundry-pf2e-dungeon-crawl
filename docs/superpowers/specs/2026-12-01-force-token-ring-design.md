# Per-Force Token Ring Instead of Token Tint

**Issue:** #1328 — encounter generator tokens are all red. The per-force color should be Foundry's token border (Dynamic Token Ring), not a tint on the token art.

**Builds on:** `scripts/encounter-generator.mjs` (`FORCE_TINTS`, `forceTint`, the per-force spawn call and `tint`/`place` options, ~L49-58, L127-157, L408), `scripts/foundry-api.mjs` (`spawnCreatures`, `tint`/`nameSuffix` options and the `obj.texture` write, ~L841-990), `scripts/dungeon-combat.mjs` (`clearForceDecorations`, ~L484-505), `scripts/module.mjs` (`deleteCombat` hook, ~L938), `tests/dungeon-combat-force-cleanup.test.mjs`, `tests/encounter-generator-forces.test.mjs`.

**Status:** Draft for owner approval. The design was agreed in a foreground session with the owner on 2026-12-01. Items marked *(my call)* are the specifier's choices and were not discussed.

## Summary

#1083 gave each encounter force a distinct color by writing `texture.tint` on its tokens. Force 0 is red (`#ff6b6b`), so a single-force encounter, the default, turns every token red and ruins the art. This spec stops tinting tokens. The per-force color instead drives the **Dynamic Token Ring** color (`ring.enabled`, `ring.colors.ring`), applied to every force's tokens regardless of force count. The art and `texture.tint` are never touched.

## Goals

- Spawned encounter tokens keep their art colors exactly (no `texture.tint`).
- Each force's tokens get a Dynamic Token Ring in that force's color, for one force or many.
- When the combat ends, the force decoration is removed and tokens return to their previous ring state.

## Non-goals

- Changing the six palette colors or their order.
- Rings for the Friend (ally), legacy non-force encounters, party tokens, or dungeon-room spawns.
- Changing ring subject/scale/effects settings, or recoloring the plain disposition border (not configurable per token in core).
- Migrating tokens already on scenes from before this change beyond the cleanup described below.

## Anti-goals

- Any `texture.tint` written by the spawn path.
- Turning a ring off that the creature's prototype token already had on.
- A ring left on a token after the combat is deleted.

## Resolved decisions (owner)

1. **Dynamic Token Ring** is "Foundry's token border" for this purpose.
2. **No tint at all**; the per-force color drives the ring, **regardless of force count**.
3. **Palette, force-token scope, and cleanup** as in the design below.

## Approaches

1. **Dynamic Token Ring color per force, state recorded and restored (chosen).** Direct match to the owner's requirement; uses core Foundry data (`ring`) on the spawned token document; no art change.
2. **Keep a subtle tint for multi-force only.** Rejected by the owner: no tint, regardless of count.
3. **Override the disposition border color.** Rejected: core Foundry exposes no per-token setting for it.

## Design

### Palette and options

- `FORCE_TINTS` becomes `FORCE_RING_COLORS`, same six values and order; `forceTint(index)` becomes `forceRingColor(index)` (same wrap). Force 0 stays red, but is now a ring color, not a token color.
- The spawn options `tint` (on `spawnEncounterTokens`' per-force options in `encounter-generator.mjs` and on `spawnCreatures` in `foundry-api.mjs`) are renamed `ringColor`. The `place` object that carries it follows. The Friend placement still deletes this option (no ring for the ally), as it deletes `tint` today.

### Spawn (`scripts/foundry-api.mjs`)

- Replace `if (tint) obj.texture = { ...(obj.texture ?? {}), tint };` with a ring write: when `ringColor` is set, the token data gets `ring.enabled = true` and `ring.colors.ring = ringColor`, merging into any existing `obj.ring` (keep other ring fields such as subject and effects as the prototype defines them).
- Before overwriting, record the prior state in the module flags: `flags[MODULE_ID].ringBefore = { enabled, ring }` taken from the prototype token data (`obj.ring?.enabled`, `obj.ring?.colors?.ring`, each possibly undefined/null). *(my call)*
- `texture.tint` is never set by this path.
- A small pure helper `applyForceRing(tokenData, ringColor)` in `foundry-api.mjs` (or a sibling module if one fits better; builder's call) returns the updated token data and performs both steps above, so it can be unit tested without Foundry.

### Cleanup (`clearForceDecorations`, `scripts/dungeon-combat.mjs`)

- Unchanged scope: GM-only, force tokens only (those with `flags[MODULE_ID].forceId`), skip deleted tokens, log-and-continue on errors.
- Restores `name` from `originalName` as today.
- No longer sets `texture.tint: null` as the normal path. Instead restores the ring: set `ring.enabled` and `ring.colors.ring` from `flags[MODULE_ID].ringBefore`; if the flag is absent, set `ring.enabled = false`. *(my call: restoring beats unconditionally disabling, so a prototype that already had a ring keeps it.)*
- Also clears `texture.tint` when a force token still carries one from the old behavior, so tokens spawned before this change are fixed when their combat ends. *(my call)* A token with no tint is left alone.

### What gets a ring

- Only encounter force tokens (the ones spawned with a `ringColor`, which also carry `forceId`). Friend, party, legacy non-force, and dungeon-room tokens: no ring, no ring changes.

### Unchanged

- `nameSuffix` and the name restore, force flags, placement and origin offsets.
- The `deleteCombat` hook in `scripts/module.mjs` (it already calls `clearForceDecorations`); only its comment ("names/tints") is updated.

## Testing

Update the existing tests that mention `tint` and add:

- `forceRingColor`: returns the six colors in order and wraps at index 6.
- `applyForceRing`: sets `ring.enabled` and `ring.colors.ring`, leaves `texture.tint` unset and other `ring` fields intact, records `ringBefore` from the prototype values (including a prototype with the ring already enabled).
- Friend placement carries no `ringColor`.
- `clearForceDecorations`: restores `ringBefore` when present, disables the ring when absent, clears a leftover `texture.tint`, leaves a tint-free token without a tint write, and skips non-force tokens (extends `tests/dungeon-combat-force-cleanup.test.mjs`).
- `tests/encounter-generator-forces.test.mjs`: the per-force spawn call passes `ringColor` and no `tint`; a single-force encounter passes the first palette color as the ring color.

Live check (verification ticket after merge): spawn a single-force and a three-force encounter; confirm art colors are unchanged, each force has its own ring color, and the Friend has no ring; end the combat and confirm the rings are removed and a prototype that had its own ring keeps it.

## Architecture impact

None. No `scripts/` or `tools/agent-service/` imports are added, removed, or rewired; `docs/architecture.md` is unchanged. The builder confirms with `update-architecture-docs` if a helper moves to a new module.

## Deployment impact

None. Client-side module code only; no container or host needs a rebuild or restart. A world reload picks up the new module version. `module.json` needs a version bump on merge (per CLAUDE.md).

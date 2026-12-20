# Spell cast sound categories (#2974)

Refs #2974, stays open as the tracker. On the #1574 list.

## Intent

Sounds fire only for rolled chat messages (attack, save, damage, heal). A spell
that rolls nothing posts a cast card (`flags.pf2e.origin.type === "spell"`, no
`context`) and plays no sound. In the pf2e 8.7.2 pack, 1,081 of 2,036 spells
have no damage, no `defense.save` and no `attack` trait (Shield, Bless, Detect
Magic, Teleport, Light). Dancing Lights and Gust of Wind roll, so they already
sound. The gap is the non-rolling spells.

## Goals

- A cast card for a non-rolling spell plays a category sound, for human casters
  and for the AI path.
- New categories start with an empty pool and fall back to the bundled
  `card-arcane.ogg`, so nothing is silent and nothing needs new audio to ship.

## Non-goals

- No new audio files. No change to rolled-message slots or their precedence.
- No per-spell sound for all 1,081 spells; categories only, plus a small override
  table.

## Approaches

1. Per-spell table of 1,081 rows. Rejected: unmaintainable.
2. Trait-rule categories plus a small reviewed slug override table. **Chosen.**
3. Always play one generic cast sound. Rejected: loses the distinction users asked for.

## Design

- New pure module `scripts/spell-cast-sounds.mjs` exporting
  `castSlotForSpell(spell)`. Rules read spell traits and name in order, first
  match wins. Projected counts over the pack: castTeleport 49, castDetect 40,
  castLight 18, castIllusion 94, castPolymorph 84, castWind 28, castEarth 44,
  castWater 23, castBlessing 85, castSummon 14, castGeneric 602.
- A reviewed slug override table (starts with Shield to castWard, Bless to
  castBlessing). Overrides beat trait rules.
- The human cast-card hook (`human-combat-sound-hook.mjs`, via
  `soundSlotForMessage` in `human-combat-sounds.mjs`) and the AI cast path both
  call `castSlotForSpell` only when the message has no roll context. Rolled
  messages are unchanged.
- New slots are registered in `sound-slots.mjs` with an empty pool and
  `BUNDLED_FALLBACK` set to `card-arcane.ogg`. Update the sound index, the
  slot-tag header (#2788) and the shortlist, using fake `modules/fake-pack`
  names in fixtures.
- `tools/audit-spell-sounds.mjs` regenerates
  `tests/fixtures/spell-sound-audit.json` (category per spell, generic list). A
  ratchet test fails when a pack spell changes category without the fixture
  being regenerated and reviewed.

## Live data shape

The cast-card message carries `flags.pf2e.origin.type` and the spell uuid; the
spell's `system.traits.value` is an Array on the source item, so fixtures use
the live message shape plus the compendium spell shape. The implementer confirms
both with a read-only live query before writing fixtures.

## Left to the builder

Exact trait-to-category rule order, the final override list, and the pool names.

## Architecture impact

Adds `scripts/spell-cast-sounds.mjs`; `docs/architecture.md` prose and the
`GROUPS` list are refreshed in the same merge (update-architecture-docs).

## Deployment impact

World reload for the module change; no containers or hosts.

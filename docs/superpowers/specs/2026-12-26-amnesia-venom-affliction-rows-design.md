# Amnesia venom: reviewed affliction rows (#3719)

Refs #3719, #3647, #3649, #3481, #3672. Date 2026-12-26.

## What exists today

- `data/npc-afflictions.json` is a list of hash-pinned reviewed rows (`slug`, `traits`, `level`, `save`, `maxDuration`, `stages`, `reviewed.{book,textHash,sourceText}`). `applyExposure` and `isImmuneToAffliction` (`scripts/afflictions.mjs`) resolve a row by slug. It has no amnesia venom row.
- The pack has no standalone venom item. Each creature carries its own `Amnesia Venom` action (mental, poison), and the texts differ:

| Source | Save | Stages (1 round each; maximum 6 rounds) |
|---|---|---|
| Dezullon Thicket, `battlecry-bestiary` (Acid Rain's own venom) | Fortitude DC 33 | 1 Clumsy 1; 2 Clumsy 2; 3 Confused, Off-Guard, Clumsy 3; 4 as Stage 3 and permanently forget the last hour |
| Dezullon, `pathfinder-monster-core` | Fortitude DC 29 | 1 Off-Guard; 2 Off-Guard, Clumsy 1; 3 Confused, Off-Guard, Clumsy 2; 4 as Stage 3 and permanently forget the last hour |
| Disgorged Zombie, Captured Dezullon (`outlaws-of-alkenstar-bestiary`) and the dezullon fountain item | DC 29 | the Dezullon's first three stages; no Stage 4 |

- Acid Rain (Dezullon Thicket): 6d6 acid, 10-ft burst within 30 feet, Reflex DC 33 basic, "exposing any creature struck to amnesia venom"; at 2 segments the burst is 5 ft.

## Design (owner approved 2026-12-26): data rows, no new capability

1. **`amnesia-venom-dezullon-thicket`** (DC 33, four stages) is the row this ticket needs. The basic-burst row for Acid Rain gains `affliction: "amnesia-venom-dezullon-thicket"` under the riders spec (#3649); the plan wires it. The 5-ft shrink at 2 segments stays with the alternative-areas work (#3650).
2. **`amnesia-venom-dezullon`** (DC 29, four stages) and **`amnesia-venom-dezullon-three-stage`** (DC 29, Stages 1 to 3, shared by the zombie, the captured dezullon and the fountain) are added as reviewed rows so those exposures can be wired later. This ticket does not wire them. Row slugs are final in the plan; the plan checks the slug scheme against the existing rows.
3. **Hash pinning.** Each row's `reviewed.sourceText` is the creature's real action text from tag 8.7.2 and `textHash` follows the file's existing hashing. A changed pack text fails the hash and the row is refused (whole or nothing). Rows carry the pack's own `book`.
4. **Stage 4's "permanently forget the last hour"** has no automatable effect. It stays in the stage's `text` on the card and goes to the GM; the stage's conditions are applied as for any row.
5. **Immunity.** The traits are mental and poison, so `isImmuneToAffliction` applies unchanged.
6. **Left out:** the fountain's once-per-day activation (an item activation, not an NPC ability) and the Dezullon's own attacks. If the owner wants the DC 29 exposures wired, the reporter tickets them.

## Tests (live-shaped)

The real Dezullon Thicket on an unlinked actor.

- Each row's hash matches its pack text; an edited text fails and the row is refused.
- `applyExposure` with the Thicket row gives the Fortitude DC 33 save and applies each stage's conditions per round (Clumsy 1, Clumsy 2, then Confused, Off-Guard, Clumsy 3).
- A mental-immune or poison-immune target is skipped.
- Stage 4's forget-the-hour text reaches the GM card.

## Architecture impact

None.

## Deployment impact

World reload.

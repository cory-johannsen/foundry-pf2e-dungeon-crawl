# Song of the Skies and Living Shields (#1945)

Refs #1945, #1758, #3042, #3044. Date 2026-12-26.

## Scope

The ticket is already narrowed: #3042 modelled Bodyguard's Defense and Activate Defenses, and the owner decided Living Shield (the single-ally table) is never offered. What remains is Song of the Skies, and the Living Shields record in the area table.

## Rules text (pf2e 8.7.2)

- **Song of the Skies** (`howl-of-the-wild-bestiary/warden-of-peaks-and-skies.json`; air, auditory, primal; 1 action): "granting a boon to all allies within 60 feet … For the next minute, affected allies gain Unfettered Movement, a fly speed of 60 feet, and treat creatures on the ground as Off-Guard when they are airborne." The linked `Effect: Song of the Skies` carries only `BaseSpeed fly 60`.
- **Living Shields** (`battlecry-bestiary/archon-bastion.json`): "each ally within a 5-foot emanation a +2 circumstance bonus to AC until that ally is no longer within the area or until the start of the archon bastion's next turn, whichever comes first. If the archon bastion uses Archon's Aegis against an attack against one of the shielded allies, the archon bastion gains the resistance and takes the damage rather than the ally." The linked effect has no rules.
- **Unfettered Movement** (the spell and `Spell Effect: Unfettered Movement`): the effect's rule is an `AdjustModifier` with `suppress` on land-speed circumstance penalties. The spell text also grants an automatic success on an Escape from an Immobilized, Grabbed or Restrained effect unless the effect is magical and of a higher rank; no effect rule expresses that half.

## Design

1. **Song of the Skies gets a row in `data/npc-ally-area-effects.json`** with two extensions to the entry shape, so all three benefits are covered (the completeness rule from #1758):
   - **`effectUuids`**, an ordered list replacing the single `effectUuid` (a single value keeps working as a list of one). The row links `Effect: Song of the Skies` (fly 60) and `Spell Effect: Unfettered Movement`; no rule text is copied.
   - **`moduleEffect`**, one authored effect item built from the row, carrying the Off-Guard benefit as an `EphemeralEffect` rule element, the encoding the system's own `Stance: Divine Presence` uses (Off-Guard through `EphemeralEffect` on `strike-attack-roll`).
2. **Duration:** every linked effect and the authored one are created with a 1-minute duration (`durationOverride: { value: 1, unit: "minutes" }`), because the text says "for the next minute"; the real Unfettered Movement effect's own duration is longer and the row overrides it.
3. **Unfettered Movement's Escape half** (flagged for the owner): the card gets one GM-note line ("allies auto-succeed Escapes against these effects"). This is the only part the module does not automate, and the spec says so plainly instead of calling the text fully covered.
4. **Living Shields stays never-offered**, with its `LEFT_OUT` reason sharpened in `scripts/npc-ally-area-table.mjs`. The +2 AC and the end-on-leaving could be expressed, but the Archon's Aegis redirect (the bastion takes the resistance and the damage) has no model, and the owner already decided it is never offered. This spec records that and does not reopen it.

## Plan Task 1

Read pf2e's real roll options to choose the Off-Guard predicate ("the ally is airborne, the target is on the ground"), and check what the apply code does when `effectUuids` has two effects (one chat line, and removal of both on a re-cast).

## Left out

The Living Shields AC half and the Aegis redirect.

## Tests (live-shaped)

An unlinked Warden of Peaks and Skies with its real item and two allies:

- both linked effects and the authored one land on each ally within 60 ft;
- all three expire at 1 minute;
- an ally outside 60 ft gets nothing;
- the authored Off-Guard rule matches the shape of Divine Presence's;
- a changed text switches the row off;
- every existing single-`effectUuid` row is unchanged.

## Architecture impact

`scripts/npc-ally-area-table.mjs` and its applier gain two fields; no new files.

## Deployment impact

World reload (module code under `scripts/`, `data/`).

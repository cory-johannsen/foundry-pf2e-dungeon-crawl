# Five willing-creature abilities with no module row (#3377)

Refs #3377, #3244. Date 2026-12-21.

## Problem

The #3244 spec names seven abilities whose Requirements accept a willing creature. #3375 covers Extract Memory, Drink Blood, Drink Essence, Slurp Blood, Drain Blood, Middenworm and Suck Innards. Five have no module row, so `isWilling` (`scripts/willing-signal.mjs`) cannot apply to them: Implant, Siphon Mind, Tissue Siphon, Vargouille's Kiss, Warding Shift.

## What exists

`isHelplessTarget` (`scripts/npc-helpless-target.mjs`) already accepts `isWilling`. The afflictions table (`data/npc-afflictions.json`) is rounds-based (`maxDuration` in rounds). `scripts/area-move.mjs` is the forced-movement seam.

## Design (owner approved 2026-12-21)

Each row is hash-pinned to its pack text (`descriptionHash`); a changed text disables it. All texts are pf2e 8.7.2.

1. **Siphon Mind** (Ilakni, 2 actions). Requirement: the target is Grabbed by Ilakni, helpless, or willing, and adjacent. Will DC 30. Success: 3d6 mental. Failure: 6d6 mental and Stupefied +1 (max 4). Critical failure: 12d6 mental and Stupefied +2 (max 4). Critical success: unaffected and immune for 24 hours. A grab-save-family row accepting `isWilling`; the plan confirms the 24-hour immunity and the stupefied increase through the existing helpers. "The body lives on, Osoyo may animate it" is a GM note on the failure card.
2. **Tissue Siphon** (Fleshforged Conformer, 1 action). Requirement: within reach of an Unconscious or willing creature, or a creature taking persistent bleed damage. Fortitude DC 26; on a failure the target is Drained 1 and takes its persistent bleed damage now. Drain-family targeting plus the persistent-bleed target, and Drained 1 on failure. "Take the persistent bleed now" is a possible new capability; the plan confirms. If none exists it is split out and the row ships with Drained 1 and a GM note.
3. **Vargouille's Kiss** (3 actions, disease). Requirement: adjacent to a Paralyzed, Unconscious or willing humanoid. Fortitude DC 18. Five stages of 2 hours (no ill effect; Sickened 1; Stupefied 1; Stupefied 1 and unconscious; death and a new vargouille); it halts in sunlight or a 3rd-rank or higher light effect. The afflictions table is rounds-based, so the row covers the legal-target check and the save in combat; on a failed save the card names the five stages, the 2-hour steps and the sunlight halt for the GM to track. No timer is set. The hours-scale disease capability goes to the reporter.
4. **Implant** (Xill, 2 actions). Requirement: adjacent to an Unconscious, willing or Paralyzed creature. The effect text is only "implants xill eggs in the creature's flesh". A legal-target check plus one GM card ("eggs implanted; the GM rules the gestation").
5. **Warding Shift** (Knight, Hellknight Field-Maralictor, 1 action). Requirement: adjacent to a willing ally. It moves the ally 5 feet in any direction and the user can Step into the vacated space. An ally on the NPC's own side counts as willing (the AI plays it); a player character on its side needs `isWilling`. Uses `area-move.mjs` and the ordinary Step. If the plan finds no single-creature forced-move helper, that capability is split out and the ability stays a GM card until it exists.
6. **Audits.** The `LEFT_OUT` lists in the npc-transformation, npc-ally-buff and npc-prose audits lose these five entries, with the fixtures regenerated.

Left out: abilities that mention a willing creature only in the effect text (as #3244 settled). New capabilities the plan may split out: hours-scale disease with a stage track, persistent damage applied now, single-creature forced move.

## Tests (live-shaped)

An unlinked synthetic target with the `flags.pf2e-dungeon-crawl.willing` flag read live:

- A willing target and a Paralyzed target each make the ability legal; an unflagged target does not.
- A changed text disables the row.
- Siphon Mind's outcomes apply damage and stupefied by degree.
- Warding Shift moves the ally and Steps.

## Architecture impact

A possible new module for Siphon Mind or Tissue Siphon; the plan decides and runs `update-architecture-docs`.

## Deployment impact

World reload.

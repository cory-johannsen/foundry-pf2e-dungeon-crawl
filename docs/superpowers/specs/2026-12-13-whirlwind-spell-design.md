# Whirlwind Spell (#2241)

Refs #2241, stays open as the tracker. Left out of #1872 (`docs/superpowers/specs/2026-12-12-sustaining-steel-design.md`). Texts are from pf2e 8.7.2 (Magus feats).

**Builds on:** #1389's Spellstrike (`scripts/spellstrike.mjs`, the text-pinned `MAGUS_FEATS` table, `spellstrikeEligibleSpell`, `spellstrikeSpellChoices` in `scripts/dungeon-combat.mjs`).

## Problem

Whirlwind Spell (Magus, level 20, 3 actions): "Requirements: your Spellstrike is charged. You use Spellstrike, making a melee Strike against each enemy within your reach instead of against one enemy. If your spell can affect multiple targets or normally has an area, your spell affects all foes you hit, not just the first target, up to the spell's normal maximum targets. If you Strike more enemies than the spell could target, choose which foes are affected by the spell. Each attack counts toward your multiple attack penalty but doesn't increase your penalty until you've made all your attacks. You can use this activity with only melee Strikes, even if you have the starlit span hybrid study or a similar ability. If you use Expansive Spellstrike to Spellstrike with an area spell, apply the area as described there, choosing one of the targets to determine the area." The module's Spellstrike is single-target: `spellstrikeEligibleSpell` rejects any spell with an area.

## Approaches

1. **Spells that name a number of targets ("up to N creatures"), nothing with an area (chosen).** The existing single-target executor can deliver such a spell one creature at a time.
2. Include area spells now. Needs Expansive Spellstrike's placement rule, which is not modelled. Rejected.
3. Offer it with any spell. Adds nothing for a single-target spell. Rejected.

## Design

1. **The entry.** A reviewed entry in `MAGUS_FEATS`, text-pinned with `verifiedText`; a changed text disables it. The cost is read from `system.actions.value`.
2. **Offering.** A charged Spellstrike, a legal spell and at least one enemy within reach. The spell must name a number of targets, read from its target text. A single-target or area spell is not offered through this feat. The Magus needs a melee Strike; the feat uses melee Strikes only.
3. **The Strikes.** One melee Strike against each enemy within reach. Each counts toward the multiple attack penalty, but the penalty does not rise until all are made, so every Strike uses the same penalty.
4. **The spell.** One cast, one slot and one Spellstrike charge. The effect is delivered to every foe the Magus hits, up to the spell's maximum number of targets. If more foes are hit than the spell allows, the model chooses which are affected (highest-value first); a player Magus gets a prompt.
5. **The damage.** Each foe takes its Strike damage and, if affected, the spell's effect through the existing Spellstrike executor run once per affected foe, with the spell attack roll or save made per foe.
6. **Display.** The card lists every foe struck, which were affected by the spell and which were left out.
7. **Left out.** Area spells and Expansive Spellstrike's placement, until that feat is modelled; filed by the reporter if the owner wants them.

## Owner-review points

The single-target executor runs once per affected foe, so the plan checks the slot and charge are spent once. The foe choice when more are hit than the spell allows is a plain highest-value-first pick.

## Testing

Offered only with a charged Spellstrike, a spell naming a number of targets and an enemy in reach; not offered with a single-target or area spell. One Strike per enemy in reach, all with the same multiple attack penalty, which rises once afterwards. One slot and one charge spent. The effect reaches each foe hit up to the maximum; with more foes than the maximum the chosen ones are affected. A changed text disables the entry. Fixtures carry the live shape of spell target text, slots and the charge as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

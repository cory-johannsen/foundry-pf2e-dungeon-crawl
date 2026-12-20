# The 11 unmodeled-target abilities of capability #1758 (#3044)

Refs #3044, #1758, #1946, #1949, #3094, #2740, #1590, #1574. Builds on `docs/superpowers/specs/2026-12-10-ally-area-buffs-and-heals-design.md`, `data/npc-ally-area-effects.json`, `scripts/npc-ally-area-table.mjs` (`LEFT_OUT`, the table validator), `scripts/npc-ally-area-apply.mjs` and the golden `tests/fixtures/npc-self-ability-audit.json`.

## Problem

Eleven abilities (13 creature rows) are listed as still never reaching the AI although capability #1758's machinery shipped. The golden only says the self-parse shape is `unmodeledTarget`; each text's hash was checked against `data/npc-ally-area-effects.json` and none of the 11 is in the table, so each needs a decision. Each text is reviewed (pf2e 8.7.2) and either modeled or recorded as correctly never-offered. Whole-or-nothing applies.

## Review

**Already decided by earlier specs (five abilities):**

- **Stay in the Fight!** (Standard Bearer) and **Prepare Fangs** (Aspis Enforcer, Oppressor, Usurper): modeled by #1946's spec (a `hasAuraEffect` filter and a `badge` field).
- **Bark Orders** (Chief Sootscale): modeled by #1949's reaction-grant design.
- **Cleansing Earth** (Humanitarian Hermit): ticketed as #3094, after #2740.
- **Body Shield** (Favored Thrall): correctly never-offered per #1946.

**To model with one small addition (two abilities):**

- **No Quarter!** (Naiad Commander): "All allied creatures of equal or lower level within 20 feet of the commander gain a +1 status bonus to attack rolls and damage rolls until the end of the naiad commander's next turn."
- **Reminder of Doom** (Thresholder Mystic): "The mystic and their allies within 60 feet gain a +2 status bonus to attack rolls and damage rolls until the end of the mystic's next turn."

Both linked effects carry exactly the bonus (a `FlatModifier` on attack and damage, status) but expire `turn-start` after 1 round, one turn short of the text's "until the end of the next turn", which is why the table's `LEFT_OUT` excludes them. The fix is a new optional entry field `expiry: "turn-end"` (that one value), applied to the created effects' expiry, as Dire Warning's own effect already has natively. With it both texts are complete: No Quarter! uses `distanceFeet` 20, a `levelAtMost` filter and no self; Reminder of Doom uses 60 feet and `includeSelf`. Other No Quarter! creature texts, if any, stay with the regex parser, which already offers two of them.

**Correctly never-offered (four abilities):**

- **Call to Action** (Guildmaster): "themself and all guild-member allies within 60 feet"; no actor trait names guild members (none exists in the 8.7.2 packs), so the subject set is unreadable.
- **Recount Epic** (Raelis): the text gives no radius, only allies "who heard the epic", so a range would be invented; its linked effect's +1 is untyped where the text says a circumstance bonus.
- **Song of the Skies** (Warden of Peaks and Skies): the allies gain "Unfettered Movement, a fly speed of 60 feet, and treat creatures on the ground as Off-Guard when airborne", but the linked effect carries only `BaseSpeed` fly 60, so two benefits would be missing.
- **Living Shields** (Archon Bastion): its linked effect has no rules at all (the +2 AC is missing), and "if the archon bastion uses Archon's Aegis against an attack against one of the shielded allies, the archon bastion gains the resistance and takes the damage rather than the ally" has no model.

## Design

1. The `expiry` field in the area table (`npc-ally-area-table.mjs`, its validator and the apply step), then two hash-pinned entries (No Quarter!, Reminder of Doom).
2. `LEFT_OUT` keeps Call to Action and Recount Epic, adds Song of the Skies and Living Shields with their reasons and drops the two modeled abilities; the golden's rows are updated.
3. Left out: a guild-member trait, a hear range for Recount Epic, any buff-substitution model and the two ability-granting effects of Song of the Skies.

## Owner-review points

The `expiry` field is one value but touches the shared table validator and apply step. The alternative is recording both abilities as never-offered and adding nothing; the field is recommended because the text states the expiry plainly.

## Testing

An entry with `expiry: "turn-end"` makes the created effects end at the end of the user's next turn, and one without it keeps the effect's own expiry (Dire Warning and Battle Cry unchanged). No Quarter! reaches allies of equal or lower level within 20 feet and not the user; Reminder of Doom reaches the user and allies within 60 feet. A changed description disables an entry; each never-offered row stays unoffered. Fixtures carry live-shaped effect items (`system.duration.expiry`) as well as compendium-shaped ones.

## Architecture impact

None expected.

## Deployment impact

`data/` and `scripts/` changes: a world reload after the update.

# Devastating and Overwhelming Spellstrike (#1871)

Refs #1871, stays open as the tracker. Cut from #1389's first slice (`docs/superpowers/plans/2026-12-09-magus-spellstrike.md`); parent #997.

**Builds on:** #1389's Spellstrike (`scripts/spellstrike.mjs`, its reviewed feat table pinned by text hash) and `docs/superpowers/specs/2026-10-09-ai-actor-magus-gunslinger-feat-actions-design.md`. Texts are from pf2e 8.7.2.

## The five feats

- **Devastating Spellstrike** (level 4, 2 actions, needs a charged Spellstrike): "Make a Spellstrike with a spell that can deal damage. Enemies in a 5-foot emanation around the target (not including the target) take 2 damage of the same damage type your spell could deal. This damage increases to 3 at 9th level, 4 at 14th level, and 5 at 19th level. If you're in the Arcane Cascade stance, the emanation's damage gains a status bonus to damage equal to the extra damage from your Arcane Cascade."
- **Overwhelming Spellstrike** (level 12, 2 actions, charged): "Make a Spellstrike. The spell you cast as part of the Spellstrike ignores an amount of the target's resistance to acid, cold, electricity, fire, or sonic damage equal to your level. This applies to all damage the spell deals, including Persistent Damage and damage caused by an ongoing effect of the spell. A creature's immunities are unaffected."
- **Dispelling Spellstrike** (level 16, 3 actions, charged): on a hit, also counteract one spell of your choice on the target, at half your level rounded up.
- **Meteoric Spellstrike** (level 10, 2 actions): a Spellstrike with a ranged weapon or ranged unarmed attack against a target in the first range increment, with a non-cantrip, non-focus spell; each creature in the line between you and the target takes damage equal to double the spell's rank.
- **Shattering Spellstrike** (level 4, 2 actions): needs Arcane Cascade stance and a wielded improvised weapon; an extra 2d6 force plus the spell's rank, and the weapon breaks.

## Approaches

1. **Model Devastating and Overwhelming; leave the other three out with reasons (chosen).** Both reduce to a modifier on the existing Spellstrike cast.
2. Model all five. Each of the other three needs a new mechanism (ranged Spellstrike with a line, counteracting, improvised weapons); Dispelling alone needs the counteract machinery other tickets also depend on. Rejected.

## Design

1. **Devastating Spellstrike.**
   - **Cast:** a Spellstrike with a spell that can deal damage, through the existing executor, so the charge, MAP and the slot are handled as today.
   - **Extra damage:** enemies in a 5 ft emanation around the target, not including the target, take fixed damage of the spell's type: 2, 3 at level 9, 4 at 14, 5 at 19. No save and no attack roll. A spell with more than one damage type uses its first type, and the GM note says which.
   - **Arcane Cascade:** in that stance the emanation damage gains a status bonus equal to the extra damage from Arcane Cascade. The plan reads that value from the state #1389 uses for Cascading Ray; if it cannot be read the bonus is left out and a GM note says so.
   - **Enemies only:** allies and the Magus are excluded.
2. **Overwhelming Spellstrike.**
   - **Cast:** a Spellstrike whose spell ignores resistance equal to the Magus's level, for acid, cold, electricity, fire and sonic damage only, covering all the spell's damage including persistent damage and damage from an ongoing effect. Immunities are unaffected.
   - **How:** a modifier on the damage application for that cast, reducing the target's resistance by the Magus's level (to a minimum of zero) before damage is applied. The plan confirms the system's resistance handling and gates on it. If the system cannot be told to ignore resistance for one cast, the entry is not offered and the audit says why.
3. **Offering.** Both are reviewed entries in the Spellstrike feat table, each pinned by `descriptionHash`, so a changed text disables it. Both need a charged Spellstrike, a legal spell and a target in reach. They exclude each other and the other Spellstrike feats within one turn, as the table already enforces.
4. **Left out, filed by the reporter.** One ticket per mechanism, with the reason in the audit fixture: Meteoric Spellstrike (a ranged Spellstrike and damage along a line), Dispelling Spellstrike (the counteract check and a choice of the target's active spells), Shattering Spellstrike (improvised weapons and breaking one).

## Testing

Devastating: offered only with a charged Spellstrike and a damaging spell; adjacent enemies take 2 damage at level 4 and 3, 4 and 5 at levels 9, 14 and 19; the target, allies and the Magus take none; the Arcane Cascade bonus is added when it can be read and skipped with a note when it cannot; the Spellstrike's own damage is unchanged. Overwhelming: a target with fire resistance 10 at Magus level 12 takes the damage as if resistance were 0; resistance to other types is unchanged; immunities still apply; persistent damage from the spell also ignores it; the entry is not offered if the system cannot ignore resistance. A changed text disables either entry; the audit fixture lists the three left-out feats with reasons; the existing Spellstrike tests still pass. After merge the ticket goes to `verification`: a live AI magus using Devastating Spellstrike with two enemies adjacent to the target, and Overwhelming Spellstrike against a fire-resistant target.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.

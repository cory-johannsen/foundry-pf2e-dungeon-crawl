# The 18 unmodeled-target abilities of capability #1759 (#3042)

Refs #3042, #1759, #1590, #1945, #1949, #1950, #3041, #1574. Builds on `docs/superpowers/specs/2026-12-10-single-ally-buffs-and-heals-design.md`, `data/npc-ally-single-effects.json` and `scripts/npc-ally-single-table.mjs` (the reviewed table, `LEFT_OUT`, the `endsWhenNotAdjacent`, `includeSelf` and `replacesPrevious` fields from #2270), the held-creature heal family of `docs/superpowers/specs/2026-12-19-requirement-predicate-nine-design.md` (#3041), `docs/superpowers/specs/2026-12-19-ally-granted-reactions-design.md` (#1949) and the golden `tests/fixtures/npc-self-ability-audit.json`.

## Problem

Eighteen abilities (28 creature rows) still never reach the AI although capability #1759's machinery shipped. Each text is reviewed (pf2e 8.7.2) and either modeled or recorded as correctly never-offered with its reason. Whole-or-nothing applies.

## Review

**Modeled (three abilities, four creature texts):**

- **Bodyguard's Defense** (Bodyguard, Ninth Army Bodyguard): "grants an adjacent ally a +2 circumstance bonus to AC. This lasts until the start of the bodyguard's next turn or until the ally is no longer adjacent." The effect (`FlatModifier` on `ac`, 1 round, expiry `turn-start`) covers it and `endsWhenNotAdjacent` handles the adjacency rule: a complete table entry.
- **Activate Defenses** (Clockwork Soldier): the same +2 circumstance AC "to defend the soldier or an adjacent creature of the soldier's choice", ending when no longer adjacent, with "no more than one plate extended at a time". `includeSelf`, `endsWhenNotAdjacent` and `replacesPrevious` cover all three clauses.
- **Mend Soul** (Eseneth, once per round): "restores 25 HP to itself or an incorporeal creature it has Grabbed". The same held-creature heal family as There, There in #3041, with itself an allowed target and an incorporeal-trait filter on the held creature; the text is fully covered.
- **I Am the Law!** (Grand Inquisitor) is specced in #1949's reaction-grant design (Strike only).

**Correctly never-offered (14 abilities):**

- **Word of Vigor** (Vizier Archdragon, Spellcaster): regeneration 25 for 1 round, which "the dragon can Sustain once per round as a free action". #1102's sustain engine covers save effects and marks, not an ally buff, so the extension is a benefit the module cannot give (the existing reason, still true).
- **Living Shield** (Rekhep): the +2 AC is covered, but "when the rekhep uses Archon's Protection against an attack against the shielded ally, the rekhep gains the resistance and takes the damage rather than the ally"; the module has no such substitution.
- **Vitality of Hell** (Ritual Backlash, a hazard's action), **Eat a Pickle** (Goblin Chef: the effect carries only the temp HP, the text also ignores emotion and fatigue penalties), **Bound in Death** (Concentrated Congealed Magic), **Serve Tea** (Spellskein, a drinking action), **Profane Gift** (a persistent link, curse and worse saves) and **Raise Defenses** (Splinter Officer: "each undead that shares the officer's splintered soul" names no readable set): the existing `LEFT_OUT` reasons stand against the real texts.
- **Fox's Wager, Gift of Hospitality, Pilgrim's Ward, Inspire Envoy, Inspiration** (the long-lived bargains of #1950): each lasts until a social condition the module cannot track (a wager ends "if the target is captured", a gift ends "if the target acts hostile", a ward lasts "as long as the target obeys the edicts and anathemas", Inspire Envoy lasts "until its next daily preparations" for a creature that "agrees", Inspiration lasts while "the creature carries her token and remains in good standing"). The module sweeps ally effects at combat end, so offering them would apply a benefit that never ends on the text's own condition. Fox's Wager's bonuses also hang on a toggleable `foxs-wager` roll option nothing flips.
- **Bond in Light** (Gliminal): the link substitutes the gliminal's AC and saves for the target's and diverts the target's damage to the gliminal; the module has no substitution or damage diversion.

## Design

1. Three table entries, hash-pinned and whole-or-nothing: Bodyguard's Defense, Activate Defenses, and Mend Soul as the held-creature heal family with self allowed.
2. The audit lists each never-offered ability with its reason, updating `LEFT_OUT` for the abilities that were only pointers to #1945 and #1950 (Living Shield, Bond in Light, Fox's Wager, Gift of Hospitality, Pilgrim's Ward, Inspire Envoy, Inspiration); the golden fails on a changed text.
3. Tracker pointers: #1950 (long-lived bargains) now has every ability decided as never-offered, and #1945's Bodyguard's Defense and Activate Defenses are modeled. The reporter notes this on those two tickets, which are not on the 1.0.0 list.
4. Left out: a sustain extension for ally buffs (Word of Vigor), an Archon's Protection substitution (Living Shield) and any persistence for bargains.

## Owner-review points

Mend Soul and There, There share a held-creature family, so the plan builds it once. The bargains and Bond in Light stay never-offered because modelling only their opening effect would hand out benefits that never end on the text's own conditions.

## Testing

Each entry matches by hash. Bodyguard's Defense and Activate Defenses end when the pair is no longer adjacent; Activate Defenses replaces its previous plate and may target the soldier itself; Mend Soul heals itself or a held incorporeal creature 25 once per round and never an unheld or corporeal one. Each never-offered row stays unoffered and the golden fails on a changed text. Fixtures carry the live shape of the grab store, the ally effects and the actors' traits (`system.traits.value`) as well as compendium-shaped ones.

## Architecture impact

None expected.

## Deployment impact

`data/` and `scripts/` changes: a world reload after the update.

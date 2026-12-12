# Double Spellstrike as a reviewed Magus activity (#1873)

Refs #1873, stays open as the tracker. Cut from #1389's first slice (`docs/superpowers/plans/2026-12-09-magus-spellstrike.md`); parent #997.

**Builds on:** #1389's Spellstrike (`scripts/spellstrike.mjs` with its reviewed feat table, `executeSpellstrike` and the extracted post-roll appliers `applyAttackSpellOutcome` and `applySaveSpellOutcome` in `scripts/dungeon-combat.mjs`). Texts are from pf2e 8.7.2.

## The two feats

- **Double Spellstrike** (the level 19 Magus feature, a 2-action activity, once per day, needs a charged Spellstrike): "You Spellstrike, but you cast two spells instead of one. The combined rank of the spells must be 10 or less, and they must both meet the normal criteria for spells you can cast in a Spellstrike."
- **Split Spellstrike** (level 10, 2 actions, needs two melee weapons each in a different hand and a charged Spellstrike): "Make a Spellstrike with a spell that can target at least 2 creatures or that has an area. You can make two melee Strikes instead of one, but each must be made with a different weapon and target a different creature. Increase your multiple attack penalty normally after each Strike rather than increasing it for Spellstrike as a whole."

## Finding

Spell Swipe already makes two Strikes against two adjacent foes with one spell, so a two-Strike Spellstrike exists. Double Spellstrike needs a second spell cast inside the same Spellstrike, with two slots, and the combined-rank rule; the post-roll appliers #1389 extracted make applying a second spell outcome to the same Strike a reuse. Split Spellstrike needs a two-weapon check the module does not make, and spells that target two creatures or have an area; `spellstrikeEligibleSpell` excludes any area and any multi-target spell (single target only), so it changes the shared eligibility rules.

## Approaches

1. **Model Double Spellstrike; leave Split Spellstrike out (chosen).**
2. Model both. Split Spellstrike would make this spec change the shared eligibility rules and add a multi-target cast path, which deserves its own design. Rejected.

## Design

1. **The entry.** One reviewed entry in the Spellstrike feat table, pinned by `descriptionHash`, so a changed text disables it. It needs a charged Spellstrike, a melee Strike and a target in reach, as Spellstrike does. The once-per-day frequency is the item's own and is spent when the activity resolves.
2. **The pair.** Both spells must pass `spellstrikeEligibleSpell`, and their ranks must add to 10 or less. A spell's rank is the rank it is cast at, and a cantrip counts as half the Magus's level rounded up, the rank cantrips are cast at. The two spells are different entries, or the same spell twice if two slots of it are available. The candidate list offers the pairs that fit, ranked by combined rank and capped so the vocabulary stays small.
3. **The cast and the Strike.** The charge is spent once. Each spell is cast through the same entry path as an ordinary Spellstrike, so each spends its own slot (a cantrip spends none), and a failed cast of either restores the charge and spends nothing, as today. The Strike is rolled once at the current multiple attack penalty, and the penalty rises as for one Spellstrike.
4. **The outcomes.** The Strike's result applies to both spells through the existing post-roll appliers: a hit applies both attack spells' effects, a critical hit doubles as the appliers already do, and a critical failure spends the slots with no spell effect, as for one Spellstrike. A save spell makes its target roll its own save for each spell.
5. **Left out, filed by the reporter.** Split Spellstrike, with the reason in the audit fixture.

## Testing

A pair whose ranks add to 10 or less is offered and a pair over 10 is not; a cantrip counts at half the Magus's level rounded up; an ineligible spell cannot be in the pair; the same spell twice needs two slots; each spell spends its own slot and a cantrip none; a failed cast of either restores the charge and spends nothing; the charge is spent once; one attack roll at the current penalty, which rises once; a hit applies both spells, a critical hit doubles, a critical failure spends the slots with no spell effect; once per day is spent when the activity resolves and not offered after; a changed text disables the entry; the audit fixture lists Split Spellstrike with its reason; the existing Spellstrike tests still pass. After merge the ticket goes to `verification`: a live level 19 AI magus with two spells prepared using Double Spellstrike once.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.

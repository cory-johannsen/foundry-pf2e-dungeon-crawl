# AI NPC self abilities: the unmodeled-target remainder (4 abilities, 4 rows) (#4549)

Refs #4549, #1586, #1590, #1584, #1024, #1758, #1761, #1743. Stays open as the tracker. Owner approved the design 2026-12-31.

## Intent

#4549 replaces the remainder of #1586 and #1590. Four golden rows (`tests/fixtures/npc-self-ability-audit.json`) have no offered family and no never-offered record, all `unmodeledTarget`. Whole-or-nothing modelling applies: an ability that proves correctly never-offered gets a recorded reason, not a forced model.

## The four abilities (real pf2e 8.7.2 text and effect items)

| Ability (creature) | Text | Verdict |
|---|---|---|
| **Bark Orders** (Chief Sootscale) | 1 action, auditory. Kobold allies within 30 ft gain a +1 status bonus on attack rolls and on saving throws against fear until the start of his next turn. The effect item holds both modifiers (FlatModifier `attack` and `saving-throw` with the `fear` predicate). | Offer |
| **Flight Commander of Dis** (Munagola) | 1 action, auditory, linguistic. The munagola and unholy allies with fly Speeds within 30 ft gain a +20-foot status bonus to fly Speeds for 1 round. The effect item's FlatModifier is predicated `self:trait:unholy`. | Offer |
| **Witty Repartee** (Kaztili) | 1 action, once per round, auditory, emotion, mental. A Performance check against the Will DC of a creature within 30 ft; on a success (a critical success is the same) the kaztili chooses a +1 status bonus or -1 status penalty to that creature's next attack roll or skill check before the start of the kaztili's next turn. The effect item has a `ChoiceSet` and `removeAfterRoll: if-enabled`. | Offer |
| **Change Shape** (Sublime Breath) | 1 action, polymorph. It takes the appearance of a Medium or Large humanoid; Speed and Strike bonuses are unchanged. The first time it is observed it takes an appearance that inspires one observer, who gains +1 circumstance to Crafting and Performance and -1 circumstance to Will saves against the breath while it is observed (the Inspiring Appearance effect). | Never offered (my call, owner confirmed) |

## Design

1. **Bark Orders** is a new row in `data/npc-ally-area-effects.json` (the ally-area table, #1758): 30 ft, filters `ancestryOrTrait` kobold and `notDeafened` (auditory), `includeSelf: false` ("kobold allies"), effect `Effect: Bark Orders` from the pack, expiry the next turn start. Hold Sergeant's and Laslunn's Bark Orders are different texts and are untouched.
2. **Flight Commander of Dis** is a new ally-area row: 30 ft, `includeSelf: true`, filters `ancestryOrTrait` unholy and `notDeafened`, plus one new small filter `hasFlySpeed` (an ally needs a fly Speed; the munagola has one). The effect's own predicate keeps the bonus to unholy creatures. Amended to match what was built (#4555): the resolver applies the row's filters to the user on every `includeSelf` row, so the munagola is included only if it passes them too (the real Munagola passes all three; only a deafened one differs). That is the rule as written: the auditory trait text (pf2e 8.7.2 `PF2E.TraitDescriptionAuditory`) says an auditory effect "has its effect only if the target can hear it", and the munagola grants itself the bonus, so it is a target. The fly-Speed filter applies to allies and the munagola alike. Named limit: Deafened also says an auditory action needs a DC 5 flat check or the action is lost (pf2e 8.7.2, `conditions/deafened`); the module does not model that check for any auditory ability, so it is not modelled here either.
3. **Witty Repartee** is two rows in the check-vs-DC table (`data/npc-check-abilities.json`, #1761): a Performance check against Will, one creature within 30 ft, hearing required. The table's one-creature targets gain a `side` field (`foe` by default, so no existing row changes). The ally row grants the pack effect with its choice pre-answered +1 and the foe row with -1 (the `rulesSelections` route `arcane-shroud.mjs` already uses). Failure does nothing; the once-per-round frequency stays on the item.
4. **Change Shape** is recorded in `abilityTickets` as correctly never offered: its effect is an appearance change plus a benefit to a single observer chosen when it is first observed. The module has no model of being observed, of choosing a single observer or of appearances, and offering the shape change without the observer rule would break whole-or-nothing.
5. **Golden and counts.** Bark Orders and Flight Commander rows move to offered, so `MIN_OFFERED_COUNT` rises by 2 (241 to 243). Witty Repartee moves to `handledElsewhere` (the check family), which the offered count does not include, as Sanguine Rain did (#1965). Change Shape gets its `abilityTickets` reason. The planner confirms the counts by running the audit.
6. **Tests first, live shape**: one per ability on a live-shape item (derived frequency, Set traits) with the pack effect, and decline cases (a deaf ally, a non-kobold, a foe out of range, a failed check).

## Approaches

Using the existing tables, with one new filter and one new target field, is the chosen route: no new family. Offering Change Shape's appearance change alone was rejected (not whole).

## Architecture impact

None expected (data rows, a filter in `npc-ally-area-table.mjs`, a `side` field read by `npc-check-abilities.mjs`); the planner confirms.

## Deployment impact

`data/` and `scripts/` are installed module code: the release job assigns a version. No restart.

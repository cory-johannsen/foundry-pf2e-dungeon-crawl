# AI NPC Self Abilities: `unmodeledTarget` Gap Screen

**Issue:** #1590 — the `unmodeledTarget` gap shape from the #1024 full self-parse audit: 132 rows across 100 abilities. The last gap ticket of the #1584 to #1590 series.

**Builds on:** #1024 (`docs/superpowers/specs/2026-12-03-npc-self-parse-full-audit-design.md`; `tests/fixtures/npc-self-ability-audit.json`, `tests/npc-self-parse-coverage.test.mjs`), #934, the Mark Target model (#1624 to #1628), and the same screen-then-ticket shape as #1584 to #1589 (`2026-12-07-self-effect-outside-grammar-screen-design.md` is the latest).

**Status:** Approved by the owner on 2026-12-07 (design reviewed in the foreground session; group-level capability tickets, nothing widened).

## Summary

All 100 abilities were screened against their real text. Every row is blocked for one reason: the ability targets something the self and ally families cannot select (allies in other shapes, a chosen creature, non-creature targets). None is widened here. The deliverable is the grouping (the groups add up to 100), six new capability tickets (#1758 to #1763), pointers to the tickets that already own the rest, and a golden-audit annotation naming the owner per row.

## The screen

| Group | Abilities (count) | What it needs | Owner |
|---|---|---|---|
| **A. Allies in an area** | Dire Warning, No Quarter!, Battle Cry, Reminder of Doom, Call to Action, Call to Blood, Bark Orders, Lantern of Hope, Song of the Skies, Recount Epic, Inspired Recitation, Stay in the Fight!, Cleansing Earth, Healing Pulse, Living Shields, Prepare Fangs, Body Shield (17) | Select allies by range, hearing or sight, level or trait, then apply a shared bonus, heal or temp HP | #1758 |
| **B. One chosen ally** | Word of Heroism, Word of Caution, Word of Vigor, Bodyguard's Defense, Living Shield, Bosun's, Leader's, Plunderer's and Captain's Command, Fox's Wager, Gift of Hospitality, Sting of the Lash, Vitality of Hell, Medic!, Eat a Pickle, Spotlight, Mend Soul, Bound in Death, Damned Restoration, Serve Tea, Profane Gift, Pilgrim's Ward, Inspire Envoy, Inspiration, Raise Defenses, Activate Defenses, I Am the Law!, Bond in Light (28) | The AI must choose which ally, then a buff, heal, immunity or granted action | #1759 |
| **C. A designated enemy** | Hunt Prey, Hunt Will, Lawbringer, Challenge Foe, Engaging Duel, Sight Prey, Evoke Fault, Denounce, Guiding Words, Pinpoint Weakness, Davai!, Magnificent…!, Conduct the Experiment, Medical Malpractice, Sage's Analysis, Accelerating Inquest (16) | Mark one foe with bonuses against it for the user and often allies, sometimes after a skill check; builds on the Mark Target model | #1760 |
| **D. Enemy checks and counteracts** | Call to Halt, Goblin Song, Fiery Rhetoric, Hunted Fear, Pyre's Mercy, Remember You're Under Oath, Cite Precedent, Fickle Prophecy, Kharnas's Blessing, Hypnotic Stare, Arcane Consumption, Inhale Light (12) | A skill check or counteract roll against a target's DC with per-degree results; overlaps #1744 | #1761 |
| **E. Corpses and dying creatures** | Consume Flesh, Feast, Carrion Eater, Subsume, Soul Gorge, Soul Lock, Soak Cap; Drain Blood (8) | The corpse family; Drain Blood is the drain family | #1685; Drain Blood #1684 |
| **F. Areas and non-creature targets** | Sanguine Rain, Conductive Downpour, Scraping Clamor, Catchy Slogan, Technology Control, Chaotic Spawning (6) | Weather and zone effects, hazards and constructs, swarms | #1762 |
| **G. Plain self effects the grammar rejects** | Asp Stance, Hunter's Precision, Close Ranks, Imbue Righteousness, Monologue, Hobgoblin Phalanx, Commanding Shout, Chant of Dominance (8) | They are stances, troop effects or riders, not targeted | #1747 |
| **H. Triggers** | Blood Soak, Icy Protection (2) | A Trigger | #1699 |
| **I. Teleport** | Forest Step (1) | A forest-to-forest teleport plus a heal | #1743 |
| **J. Strike leftovers** | Surgical Rend, Sixfold Flurry (2) | A Strike with a wound rider; six Strikes at different targets | #1763 |

17 + 28 + 16 + 12 + 8 + 6 + 8 + 2 + 1 + 2 = 100.

Abilities assigned to #1590 by earlier screens are not among these 100 rows, and have moved to the matching new ticket: Stoke the Fervent, Inspiring Display, Enraging Whistle, Call Dancers, the ally half of Telepathic Ballad, and the ally parts of Warning Hoot, Shelyn's Thanks and Ancestral Response (#1758); Word of Advice, Words of Encouragement and Artificer's Command (#1759); Hunter's Onslaught (#1760).

## Goals, non-goals, anti-goals

- **Goals:** an honest, recorded grouping; each shared capability filed once; every ability pointing at its owner.
- **Non-goals:** building any selection or targeting model here; changing any offered count or `MIN_OFFERED_COUNT`.
- **Anti-goals:** offering an ability whose target the module cannot select (for example buffing "an ally" with no rule for which); a ticket for an ability that should never be offered.

## Approaches

- **A. Group-level capability tickets, no widening (chosen).** One ticket per family.
- **B. Screen each of the 100 and widen the few that fit.** Much slower, and the ally and enemy selection decisions repeat inside every family's spec. Not chosen, consistent with #1584 to #1589.

## Design

1. **Capability tickets:** #1758 (allies in an area), #1759 (one chosen ally), #1760 (designated enemy), #1761 (enemy checks and counteracts), #1762 (area, hazard, construct and swarm targets), #1763 (Strike leftovers). Pointers are comments on #1685, #1684, #1747, #1699 and #1743.
2. **Golden audit annotation.** Each `unmodeledTarget` remainder row names its owning ticket through the per-ability ticket map introduced by #1584 (multi-owner abilities as sorted arrays). The coverage test asserts every `unmodeledTarget` ability has an owner and that the ten groups cover exactly the 100 abilities. No offered count or floor changes.
3. **#1590 stays open** as the tracker until its capability tickets close.

## Specifier's calls (marked for owner review)

- Allies in an area (#1758) and one chosen ally (#1759) are separate tickets: choosing the ally is an AI decision the area abilities do not need.
- Enemy checks (#1761) are separate from designated-enemy marks (#1760), although some abilities (Accelerating Inquest, Conduct the Experiment) combine both; those sit in #1760 and depend on #1761.
- Technology Control and Chaotic Spawning sit in the area and non-creature ticket (#1762), not an ally ticket.
- Forest Step stays with the teleports (#1743), Soak Cap with the corpse family (#1685).

## Testing

- The regenerated golden changes only by the per-ability annotations.
- The coverage test fails if an `unmodeledTarget` ability has no owner.
- Existing #1024 tests, the ratchet and `MIN_OFFERED_COUNT` pass unchanged.

## Architecture impact

None.

## Deployment impact

None. Test fixtures and tests only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

The map's field names (shared with #1584's); how multiple owners are stored; the audit regenerate flag.

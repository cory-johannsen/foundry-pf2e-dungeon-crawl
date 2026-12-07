# AI NPC Self Abilities: `conditionalRider` Gap Screen

**Issue:** #1587 — the `conditionalRider` gap shape from the #1024 full self-parse audit: 77 rows across 47 abilities. Gap ticket from #1024 (part of the #1584 to #1590 series).

**Builds on:** #1024 (`docs/superpowers/specs/2026-12-03-npc-self-parse-full-audit-design.md`; `tests/fixtures/npc-self-ability-audit.json`, `tests/npc-self-parse-coverage.test.mjs`), #934 (`scripts/npc-self-parse.mjs`), and the same screen-then-ticket shape as #1584 (`2026-12-04-character-linked-effect-screen-design.md`), #1585 and #1586 (`2026-12-04-requirement-predicate-screen-design.md`).

**Status:** Approved by the owner on 2026-12-07 (design reviewed in the foreground session; group-level capability tickets, nothing widened).

## Summary

The 47 abilities were grouped by what the "conditional rider" is. Most are triggered or follow-up abilities rather than plain self effects. This spec widens nothing. Its deliverable is the grouping, four new capability tickets (#1699 to #1702), extensions to existing tickets, and a golden-audit annotation naming the owning ticket per ability.

## The screen

| Group | Abilities (rows) | What it needs | Owner |
|---|---|---|---|
| **A. "Last action was X"** | Wicked Bite (10), Rime Shield (4), Suck Blood (2), Soulfire Inhalation (2), Feed, Feed on Blood, Feast on Illness, Eye Pluck, Tooth Tug, Consume Thoughts, Drain Dreams, Keep Up With Me! | A memory of the creature's previous action (a successful Strike, a Cast a Spell, a Fly of 40 feet) | #1688 (extended to action history) |
| **B. Triggered free actions and reactions** | Warded Casting, Pallid Curse, Blood Soak, Bloodletting, Warning Hoot, Never Fall, Shelyn's Thanks, Recovery, Thus Always to Tyrants, Ancestral Response, Lifedrinker, Absorb Sin, Chemical Fertilizer, Primal Sink, Read the Cards, Unleash Psyche, Precise Debilitations, Debilitating Strike, Numbing Strike (about 20 rows) | Evaluating a Trigger and offering the reaction or free action; shared with #1669 | #1699 |
| **C. Next-action and until-end-of-turn riders** | Volcanic Purge (4), Shackling Cold (2), Necrotic Infusion, Breach the Pit, Breach the Outer Rifts, Breach the Abyss, Brimstone Blessing, Demon-Touched Weapon (2), Divine Weapon (2) | A pending modifier consumed by the next matching action, or a weapon bonus lasting to end of turn, including 1d20 random damage-type tables | #1700 |
| **D. Choose one option** | Wicked Bite (10), Precise Debilitations, Debilitating Strike (2), Read the Cards | The AI picks one of N sub-effects, sometimes each with a save; a critical hit applies both | #1701 |
| **E. Owned elsewhere** | Drink Blood (7); Inspiring Display (2), Warning Hoot, Shelyn's Thanks, Ancestral Response; Share Defenses; Thrash | Drain family; ally-granting effects; riding state (recorded under #1586); a save ability | #1684; #1590; #1586 (never offered); #1613 |
| **F. One-offs** | Grasping Tendrils, Restorative Familiar (2), Fungal Possession | A terrain zone with a conditional bonus; a familiar giving up actions; a host swap | #1702 |

An ability can sit in two groups (Wicked Bite is A and D, Read the Cards is B and D); its audit row names every owning ticket.

## Goals, non-goals, anti-goals

- **Goals:** an honest, recorded grouping; each shared capability filed once; every ability pointing at the tickets that own it.
- **Non-goals:** building any trigger, history or modifier model here; changing any offered count or `MIN_OFFERED_COUNT`.
- **Anti-goals:** offering an ability whose rider the module can only partly honor (for example the heal without the Strike requirement).

## Approaches

- **A. Group-level capability tickets, no widening (chosen).** One ticket per family, specified and built once.
- **B. Screen all 47 one by one and widen the few that fit.** Slower, and the same screen would repeat inside each family's own spec. Not chosen, consistent with #1584 to #1586.

## Design

1. **Capability tickets:** #1699 (triggers), #1700 (next-action riders), #1701 (choose-one), #1702 (one-offs). #1688 is extended to action history; #1684, #1590 and #1613 are noted for the abilities they own.
2. **Golden audit annotation.** Each `conditionalRider` remainder row names its owning ticket or tickets through the per-ability ticket map introduced by #1584. The coverage test asserts every `conditionalRider` ability has at least one owner. No offered count or floor changes.
3. **#1587 stays open** as the tracker until its capability tickets close.

## Specifier's calls (marked for owner review)

- Choose-one (#1701) is its own ticket, because it needs a decision model the trigger and modifier tickets do not.
- The three one-offs share a ticket (#1702) only to be tracked; it may split when specified.
- Share Defenses is classified under #1586's never-offered reasons, as already recorded there.

## Testing

- The regenerated golden changes only by the per-ability annotations.
- The coverage test fails if a `conditionalRider` ability has no owner.
- Existing #1024 tests, the ratchet and `MIN_OFFERED_COUNT` pass unchanged.

## Architecture impact

None.

## Deployment impact

None. Test fixtures and tests only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

The map's field names (shared with #1584's); how multiple owners per ability are stored; the regenerate command (the existing audit regenerate flag).

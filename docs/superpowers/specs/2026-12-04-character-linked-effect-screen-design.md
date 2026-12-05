# AI NPC Self Abilities: `characterLinkedEffect` Gap Screen

**Issue:** #1584 — the `characterLinkedEffect` gap shape from the #1024 full self-parse audit: 37 rows across 16 abilities (Rage x14, Blood Frenzy x4, Fanatical Frenzy x4, Drunken Rage x2, Tainted Rage x2, and eleven single-row abilities). Gap ticket from #1024 (umbrella of the #1584 to #1590 series).

**Builds on:** #1024 (`docs/superpowers/specs/2026-12-03-npc-self-parse-full-audit-design.md`; `tests/fixtures/npc-self-ability-audit.json`, `tests/npc-self-parse-coverage.test.mjs`), #934 (`scripts/npc-self-parse.mjs`), #1352 (`docs/superpowers/specs/2026-12-03-npc-save-overrides-batch-design.md`, the same screen-then-ticket shape).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; screen then ticket, nothing widened).

## Summary

Each of the 16 abilities was screened against its real text and PF2e rules. None fits as a plain whole-or-nothing override, so this spec widens nothing. Its deliverable is the screen result, two capability tickets (#1668, #1669), pointers to the abilities owned by #1586 and #1590, and a golden-audit annotation naming the owning ticket per ability.

## Investigation findings

- The ability items carry the NPC's own numbers as rule elements (for example the Bunyip's Blood Frenzy: +4 jaws damage and -2 AC predicated on `self:effect:blood-frenzy`). The linked `Effect: Rage` is the barbarian's character effect, whose temporary HP is the character formula `level + Con modifier`, so it cannot stand in for an NPC.
- Every Rage and Frenzy adds riders the self grammar lacks: temporary HP (no primitive), a concentrate-action ban, early-end conditions ("no enemies it can perceive"), "can't voluntarily stop", Fatigued afterwards, a 1-minute cooldown or a recharge, and sometimes absolute values ("has AC 17", "jaws deal 1d8+8").
- Some requirements and triggers are unevaluable ("has taken damage", "deals bleed damage to a living creature", "has dealt damage since the start of its previous turn"), which overlaps #1586.

## The screen

| Ability (rows) | Verdict | Owner |
|---|---|---|
| Rage (14), Tainted Rage (2), Drunken Rage (2), Celestial Rage, Armag's Rage, Badger Rage, Ruinous Rage, Tempest Rage | Does not fit whole: temp HP plus riders | #1668 |
| Renewed Vigor | "Gains 12 temporary HP": needs the temp-HP primitive; the linked effect is the character formula | #1668 |
| Fanatical Frenzy (4), Divine Frenzy, Scent of Blood | Frenzy family, with requirements the grammar cannot evaluate | #1668 for the family; the requirements stay with #1586 |
| Blood Frenzy (4), Poison Frenzy | Frenzy family with a trigger the offering code cannot evaluate | #1669 |
| Stoke the Fervent | Affects allies, lasts 2d4 rounds, forces a Strike each round | #1590 |
| Bully's Rage | Unevaluable requirement | #1586 |

## Goals, non-goals, anti-goals

- **Goals:** an honest, recorded screen; the shared capability filed once; every ability pointing at the ticket that owns it.
- **Non-goals:** building the rage and frenzy family here; changing any offered count or `MIN_OFFERED_COUNT`.
- **Anti-goals:** offering an ability whose riders the grammar only partly models; trusting the linked character effect for NPC numbers.

## Approaches

- **A. Screen, ship what fits, ticket the rest (chosen).** Nothing fits, so the output is tickets and the audit annotation. The same shape as #1352.
- **B. Build the rage and frenzy capabilities in this spec.** A much larger piece mixing several unrelated capabilities. Rejected by the owner.

## Design

1. **Capability ticket #1668:** the rage and frenzy family, as a reviewed per-ability table built from each ability's real text. It covers the temp-HP primitive, bonuses by selector, AC change, the concentrate ban, end conditions, "can't voluntarily stop", Fatigued afterwards, and cooldown or recharge.
2. **Capability ticket #1669:** triggered frenzies (Blood Frenzy, Poison Frenzy), depending on #1668 and on #1586's trigger work.
3. **Pointers:** a comment on #1590 (Stoke the Fervent) and on #1586 (Bully's Rage; the unevaluable frenzy requirements; trigger offering).
4. **Golden audit annotation.** The audit gains a per-ability ticket map beside `shapeTickets`, so each remainder row names its owning ticket (#1668, #1669, #1586 or #1590) instead of only the shape's ticket (#1584). The coverage test asserts every `characterLinkedEffect` ability has an owner. No offered count or floor changes.
5. **#1584 stays open** as the tracker until #1668 closes.

## Specifier's calls (marked for owner review)

- Renewed Vigor is bundled into #1668, because it needs the temp-HP primitive.
- The cooldown design (a per-creature timer, which overlaps #1585) is left to #1668's own spec.
- Fanatical Frenzy and Scent of Blood go to #1668 for the family, with their requirements staying with #1586.

## Testing

- The regenerated golden changes only by the per-ability ticket annotations.
- The coverage test fails if a `characterLinkedEffect` ability has no owning ticket in the map.
- Existing #1024 tests, the ratchet and `MIN_OFFERED_COUNT` pass unchanged.

## Architecture impact

None.

## Deployment impact

None. Test fixtures and tests only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

The map's file layout and field name; the regenerate command (the existing audit regenerate flag).

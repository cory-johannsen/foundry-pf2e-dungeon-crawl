# AI NPC Self Abilities: `multiStep` Gap Screen

**Issue:** #1588 — the `multiStep` gap shape from the #1024 full self-parse audit: 17 rows across 12 abilities. Gap ticket from #1024 (part of the #1584 to #1590 series).

**Builds on:** #1024 (`docs/superpowers/specs/2026-12-03-npc-self-parse-full-audit-design.md`; `tests/fixtures/npc-self-ability-audit.json`, `tests/npc-self-parse-coverage.test.mjs`), #934, and the same screen-then-ticket shape as #1584 to #1587 (`2026-12-07-conditional-rider-screen-design.md` is the latest).

**Status:** Approved by the owner on 2026-12-07 (design reviewed in the foreground session; group-level capability tickets, nothing widened).

## Summary

The 12 abilities were screened against their real text. None fits whole as a plain override. This spec widens nothing. Its deliverable is the grouping, two new capability tickets (#1743, #1744), pointers to the tickets that already own five abilities, one recorded never-offered reason, and a golden-audit annotation naming the owner per row.

## The screen

| Group | Abilities (rows) | What blocks it | Owner |
|---|---|---|---|
| **A. Owned elsewhere** | Feed on Sorrow (2): +10 HP per enemy within 30 ft with one of 11 conditions, max 40 | A nearby-creature condition scan plus a heal | #1687 |
| | Word of Advice (4), Words of Encouragement (1) | They target and grant effects to an ally | #1590 |
| | Consume Soul (1): choose one of four effects, each using a soul | A choose-one decision plus a counted resource | #1701 |
| **B. Never offered** | Self-Repair on Aethusa's Prison (1): heals, then the hazard deactivates and resets | A hazard routine, not an NPC action (the golem and sentinel Self-Repair is a plain heal and is already offered) | none; recorded reason |
| **C. Timed form and movement states** | Ectoplasmic Form (2), Ride the Moonbeams (1) | Coupled effects with a duration, a form swap, teleport movement and a granted speed | #1743 |
| **D. Gated by an item, a check or the scene** | Swig (2), Unbelievable Connection (1), Drain Light (1), Wallow (1), Jury-Rig (1) | A bottle in inventory, a skill check or counteract roll, a light source, or terrain; Jury-Rig's self use is a plain effect and is the closest to fitting | #1744 |

## Goals, non-goals, anti-goals

- **Goals:** an honest, recorded grouping; each shared capability filed once; every ability pointing at its owner or a recorded reason.
- **Non-goals:** building any of the capabilities here; changing any offered count or `MIN_OFFERED_COUNT`.
- **Anti-goals:** offering an ability whose first step the module cannot evaluate (for example a Swig with no bottle); a ticket for an ability that should never be offered.

## Approaches

- **A. Group-level capability tickets, no widening (chosen).** One ticket per family.
- **B. Screen each ability and widen the few that fit (Jury-Rig is the likely one).** Slower, and the same screen repeats inside each family's spec. Not chosen, consistent with #1584 to #1587.

## Design

1. **Capability tickets:** #1743 (timed form and movement states), #1744 (self effects gated by an item, a check or the scene). Pointers are comments on #1687, #1590 and #1701.
2. **Jury-Rig.** Left to #1744's own spec to decide whether to widen it as a plain override (its self use is a plain temp-HP-plus-immunity effect and the ship target is optional).
3. **Group B.** Aethusa's Prison's Self-Repair is recorded in the audit as correctly never offered, with the reason above.
4. **Golden audit annotation.** Each `multiStep` remainder row names its owning ticket or never-offered reason through the per-ability ticket map introduced by #1584 (multi-owner abilities stored as sorted arrays, as in #1587). The coverage test asserts every `multiStep` ability has an owner or a reason. No offered count or floor changes.
5. **#1588 stays open** as the tracker until its capability tickets close.

## Specifier's calls (marked for owner review)

- Consume Soul goes to #1701 (choose-one); its counted soul resource is noted there rather than ticketed separately.
- Jury-Rig is not widened here.
- Wallow joins the gated-effects ticket rather than the form-states ticket.

## Testing

- The regenerated golden changes only by the per-ability annotations and the group B reason.
- The coverage test fails if a `multiStep` ability has neither an owner nor a reason.
- Existing #1024 tests, the ratchet and `MIN_OFFERED_COUNT` pass unchanged.

## Architecture impact

None.

## Deployment impact

None. Test fixtures and tests only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

The map's field names (shared with #1584's); how a never-offered reason is stored; the audit regenerate flag.

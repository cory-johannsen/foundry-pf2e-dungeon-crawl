# AI NPC Self Abilities: `statefulResource` Gap Screen

**Issue:** #1585 — the `statefulResource` gap shape from the #1024 full self-parse audit: 19 rows across 6 abilities (Undying Myth x6, Forced Regeneration x4, Abandon Body x3, Interpose x3, Stitch Skin x2, Chromatic Aegis). Gap ticket from #1024 (part of the #1584 to #1590 series).

**Builds on:** #1024 (`docs/superpowers/specs/2026-12-03-npc-self-parse-full-audit-design.md`; `tests/fixtures/npc-self-ability-audit.json`, `tests/npc-self-parse-coverage.test.mjs`), #934 (`scripts/npc-self-parse.mjs`), #1584 (`docs/superpowers/specs/2026-12-04-character-linked-effect-screen-design.md`, the same screen-then-ticket shape).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; screen then ticket, nothing widened).

## Summary

Each of the six abilities was screened against its real text and PF2e rules. None fits as a plain whole-or-nothing override, because each depends on state or a trigger the module does not track. This spec widens nothing. Its deliverable is the screen result, five capability tickets (#1671 to #1675), Chromatic Aegis classified as correctly never offered, and a golden-audit annotation naming the owning ticket per ability.

## The screen

| Ability (rows) | What it needs that the module lacks | Owner |
|---|---|---|
| Forced Regeneration (4) | The requirement "regeneration is currently active". The module has no regeneration model: no turn-start healing and no deactivation by the listed damage types. | #1671 |
| Stitch Skin (2) | "Hasn't used this ability since the last time it successfully used Flay": memory linking two abilities. | #1672 |
| Interpose (3) | "Bonded with a Host": a bond between two creatures, and the host as the effect's target. | #1673 |
| Abandon Body (3) | "Inhabiting a Body": inhabited-body state and the corpse left behind. | #1674 |
| Undying Myth (6) | A "would die" trigger inside damage application that spends all Mythic Points. Mythic Points exist as an actor resource, but nothing intercepts death. | #1675 |
| Chromatic Aegis (1) | Karzoug's unique death scene (destroys a hazard, becomes immune, vanishes): a GM-narrated adventure ending. | none; correctly not offered |

## Goals, non-goals, anti-goals

- **Goals:** an honest, recorded screen; each shared capability filed once; every ability pointing at the ticket that owns it or at a recorded reason.
- **Non-goals:** building any of the five capabilities here; changing any offered count or `MIN_OFFERED_COUNT`.
- **Anti-goals:** offering an ability whose state the module cannot evaluate; a ticket for an ability that should never be offered.

## Approaches

- **A. Screen, ship what fits, ticket the rest (chosen).** Nothing fits, so the output is tickets and the audit annotation. The same shape as #1352 and #1584.
- **B. Build the state models in this spec.** Five unrelated capabilities in one spec. Rejected as too large.

## Design

1. **Capability tickets:** #1671 (regeneration model), #1672 (cross-ability use memory), #1673 (bonded host), #1674 (inhabited body), #1675 (death-preventing Mythic reaction).
2. **Chromatic Aegis.** Recorded in the audit as correctly never offered, with the reason "a unique, GM-narrated adventure-ending scene (destroys a hazard, becomes immune, vanishes)", rather than as a gap with a ticket.
3. **Golden audit annotation.** The audit uses the per-ability ticket map introduced by #1584, so each remainder row names its owning ticket instead of only the shape's ticket (#1585); Chromatic Aegis carries the correctly-not-offered reason. The coverage test asserts every `statefulResource` ability has an owner or a reason. No offered count or floor changes.
4. **#1585 stays open** as the tracker until its capability tickets close.

## Specifier's calls (marked for owner review)

- Interpose and Abandon Body are separate tickets because their states differ (a relationship between two creatures versus an inhabited body).
- #1671 is scoped to the regeneration model plus Forced Regeneration; other regenerating creatures may need their own spec.
- Chromatic Aegis is classified as never offered, not ticketed.

## Testing

- The regenerated golden changes only by the per-ability annotations and the Chromatic Aegis reason.
- The coverage test fails if a `statefulResource` ability has neither an owning ticket nor a reason.
- Existing #1024 tests, the ratchet and `MIN_OFFERED_COUNT` pass unchanged.

## Architecture impact

None.

## Deployment impact

None. Test fixtures and tests only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

The map's field names (shared with #1584's); how a "correctly not offered" reason is stored; the regenerate command (the existing audit regenerate flag).

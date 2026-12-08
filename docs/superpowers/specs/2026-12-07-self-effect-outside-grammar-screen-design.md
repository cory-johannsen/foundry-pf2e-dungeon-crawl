# AI NPC Self Abilities: `selfEffectOutsideGrammar` Gap Screen

**Issue:** #1589 — the `selfEffectOutsideGrammar` gap shape from the #1024 full self-parse audit: 37 rows across 29 abilities. Gap ticket from #1024 (part of the #1584 to #1590 series).

**Builds on:** #1024 (`docs/superpowers/specs/2026-12-03-npc-self-parse-full-audit-design.md`; `tests/fixtures/npc-self-ability-audit.json`, `tests/npc-self-parse-coverage.test.mjs`), #934, and the same screen-then-ticket shape as #1584 to #1588 (`2026-12-07-multi-step-screen-design.md` is the latest).

**Status:** Approved by the owner on 2026-12-07 (design reviewed in the foreground session; group-level capability tickets, nothing widened).

## Summary

The 29 abilities were screened against their real text. Every row is blocked for one reason: the closed self-effect grammar has no vocabulary for the effect (resistance, regeneration, speed, form, spell, reach, AC trade). None fits whole as a plain override. This spec widens nothing. Its deliverable is the grouping, two new capability tickets (#1747, #1748), extensions to #1743 and #1744, pointers to the tickets that already own eleven abilities, and a golden-audit annotation naming the owner per row.

## The screen

| Group | Abilities (rows) | What blocks it | Owner |
|---|---|---|---|
| **A. Form swaps and teleport** | Death Gasp (8), Change Shape, Fold Form, Shed Armor, Metabolize Mutagen, Change Characters, Shadow Step | A gained trait or a new set of Speeds and Strikes, dropped attacks or armor, a mask cycle, a Translocate-style teleport that needs dim light | #1743 (extended) |
| **B. Heals gated by an item or the scene** | Rebuild, Dunk in Wax, Consume Berries, Absorb the Bloom, Silver Sustenance, Water Healing, Swig | A prerequisite the module cannot evaluate (rubble, a cauldron, a berry cluster, a location, silver, water) | #1744 (extended) |
| **C. Allies and groups** | Artificer's Command, Enraging Whistle, Call Dancers | They grant effects to or heal others | #1590 |
| **D. Owned elsewhere** | Claim Corpse; Bully the Departed; Shadow Rapier; All Are One | The corpse family; regeneration plus a timed rider; an until-end-of-turn weapon change; a cross-ability change | #1685 and #1674; #1671 and #1700; #1700; #1672 |
| **E. Vocabulary gaps** | Harden Chitin, Crimson Shroud (2), Beseech the Spirits, Pray to the Rotting God, Recalibrate, Defensive Slam | Resistance, fast healing, senses, condition reduction, a permanent self-cost, a Strike then an AC bonus | #1747 |
| **F. Casts a spell** | Don Mask, Telepathic Ballad | The ability casts a spell as part of itself (Telepathic Ballad's ally half is also #1590) | #1748 (and #1590) |

## Goals, non-goals, anti-goals

- **Goals:** an honest, recorded grouping; each shared capability filed once; every ability pointing at its owner.
- **Non-goals:** building any of the capabilities here; changing any offered count or `MIN_OFFERED_COUNT`.
- **Anti-goals:** offering an ability whose effect the module can only partly honor (for example Harden Chitin without its "until the next move action" end); a ticket for an ability that should never be offered.

## Approaches

- **A. Group-level capability tickets, no widening (chosen).** One ticket per family.
- **B. Screen each ability and widen the few that fit (Harden Chitin and Crimson Shroud are the likely ones).** Slower, and the same screen repeats inside each family's spec. Not chosen, consistent with #1584 to #1588.

## Design

1. **Capability tickets:** #1747 (vocabulary gaps) and #1748 (abilities that cast a spell). #1743 is extended to form swaps and teleport, #1744 to scene and item gated heals. Pointers are comments on #1590, #1685, #1671, #1700 and #1672.
2. **Harden Chitin and Crimson Shroud.** Left to #1747's own spec to decide whether to widen them (their effects are plain, but each has a clause the module cannot honor: an unlimited "until the next move action" duration, a vanish on death).
3. **Golden audit annotation.** Each `selfEffectOutsideGrammar` remainder row names its owning ticket or tickets through the per-ability ticket map introduced by #1584 (multi-owner abilities as sorted arrays, as in #1587). The coverage test asserts every `selfEffectOutsideGrammar` ability has an owner. No offered count or floor changes.
4. **#1589 stays open** as the tracker until its capability tickets close.

## Specifier's calls (marked for owner review)

- Swig is counted in group B (its owner #1744 was set by #1588); it appears once in the audit.
- Water Healing (every 10 minutes in water) is a scene-gated heal rather than a never-offered ability, because a combat can occur in water.
- Defensive Slam stays here (Strike then AC bonus), as the Strike-plus pipeline also does not offer it.
- Claim Corpse is owned by both the corpse family and inhabited body.

## Testing

- The regenerated golden changes only by the per-ability annotations.
- The coverage test fails if a `selfEffectOutsideGrammar` ability has no owner.
- Existing #1024 tests, the ratchet and `MIN_OFFERED_COUNT` pass unchanged.

## Architecture impact

None.

## Deployment impact

None. Test fixtures and tests only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

The map's field names (shared with #1584's); how multiple owners are stored; the audit regenerate flag.

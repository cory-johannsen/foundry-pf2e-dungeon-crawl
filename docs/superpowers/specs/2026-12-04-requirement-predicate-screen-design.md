# AI NPC Self Abilities: `requirementPredicate` Gap Screen

**Issue:** #1586 — the `requirementPredicate` gap shape from the #1024 full self-parse audit: 108 rows across 60 abilities (Drink Blood x19, Consume Flesh x13, Drink Essence x9, and 57 others). Gap ticket from #1024 (part of the #1584 to #1590 series).

**Builds on:** #1024 (`docs/superpowers/specs/2026-12-03-npc-self-parse-full-audit-design.md`; `tests/fixtures/npc-self-ability-audit.json`, `tests/npc-self-parse-coverage.test.mjs`), #934 (`scripts/npc-self-parse.mjs`, the closed predicate grammar), #1584 (`docs/superpowers/specs/2026-12-04-character-linked-effect-screen-design.md`) and #1585 (`docs/superpowers/specs/2026-12-04-stateful-resource-screen-design.md`), the same screen-then-ticket shape.

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; group-level capability tickets, nothing widened).

## Summary

The 60 abilities were grouped by the kind of requirement they carry. The requirement is only the first obstacle: most effects behind it are beyond the self grammar too (Drink Blood needs an Athletics check, an escalating Drained condition, excess healing as temporary HP and a kill at Drained 5). This spec widens nothing. Its deliverable is the grouping, five capability tickets (#1684 to #1688), a recorded reason for each scene-specific ability, and a golden-audit annotation naming the owning ticket or reason per ability.

## The screen

| Group | Abilities (rows) | What it needs | Owner |
|---|---|---|---|
| **A. Drain family** | Drink Blood (19), Drink Essence (9), Drain Thoughts (4), Drain Qi (3), Slurp Blood (2), Suck Innards, Drain Blood, Blood Drain, Take Root, Smothering Grasp, Crush Chitin, There There, Mortal Reflection | "A Grabbed, Paralyzed, Restrained, Unconscious or willing creature in reach" is evaluable from tokens; the escalating drain effect is the gap (overlaps #1587) | #1684 |
| **B. Corpse family** | Consume Flesh (13), Consume Organ, Absorb Memories, Consume Living Metal, Extract Bones, Soul Feeding | A predicate over corpse records (#902) with trait, size and age filters, and once-per-corpse memory | #1685 |
| **C. Own state** | Twin Parry (3), Dueling Dance, Aldori Parry, One for All, Commanding Draw, Chug, Restore My Masterpiece, Black Cat Curse, No Retreat, Overtake Soul, Devour Soul, Consume Stone | Predicates over wielded and held items, HP thresholds, and "no attack action yet this turn"; some effects need more | #1686 |
| **E. Nearby creature condition** | Feed on Despair, Consume Confusion, Feed on Magic, Drink Emotions, Blood in the Water, Siphon Blood, Consume Essence | A token scan with condition and trait tests, plus a heal and a damaging save | #1687 |
| **F. Event history** | Paracountess's Parry, My Turn!, Heart Break, Revealing Hypothesis, Painted Replica, Parasitic Rejuvenation, Rampant Growth | Per-creature event memory (overlaps #1672) | #1688 |
| **G. Scene or story specific** | see below | Location, narrative or adjudicated states | none; correctly not offered |
| **H. Designated enemy** | Hunter's Onslaught | A designated favored enemy plus an ally aura | #1590 |

(Group D of the earlier grouping, own HP and turn state, is folded into group C: its HP and turn thresholds are easy, but its effects decide each ability, so they sit with the own-state predicates.)

### Group G reasons (correctly not offered)

- Raise Bone Wall: only in the Lower Vault of Droskar's Crucible (a named location).
- Nature's Patient Healing: "in a natural environment" (scene adjudication).
- Grab Debris: "in its nest or another environment rich with debris".
- Oceanic Armor: within 120 feet of a body of water at least as large as it.
- Apprentice's Ambition: a direct superior is supervising (narrative).
- Consume Sacrifice: a victim tied to a sacrificial pillar (a scene object).
- Restore Final Herald: Skurg must be in the Final Herald's space (adventure-specific).
- Regain Anonymity: "has a face" (a unique creature state).
- Sheriff's Blessing: "has a physical body" (a unique creature state).
- Soul Crush: "has a soul gem" (a unique item state).
- Vigor of the Damned: "has only 2 segments" (a creature-specific body state).
- Share Defenses: a creature is riding the shantak (mounting state, not modeled).
- Avenge the Fallen: within 30 feet of the creature it was guarding that is Dying or died since the guard's last turn (a guarding relationship).
- Overdrive Engine: a unique self-destruct (200 temp HP, a steam aura, then explodes and dies).

## Goals, non-goals, anti-goals

- **Goals:** an honest, recorded grouping; each shared capability filed once; every ability pointing at the ticket that owns it or at a recorded reason.
- **Non-goals:** building any predicate or effect model here; changing any offered count or `MIN_OFFERED_COUNT`.
- **Anti-goals:** offering an ability whose requirement the module can only partly evaluate; a ticket for an ability that should never be offered.

## Approaches

- **A. Group-level capability tickets, no widening (chosen).** One ticket per family, specified and built once.
- **B. Screen all 60 one by one and widen the few that fit.** Much slower, and the same screen would repeat inside each family's own spec. Rejected by the owner.

## Design

1. **Capability tickets:** #1684 (drain family), #1685 (corpse family), #1686 (own-state predicates), #1687 (nearby-creature conditions), #1688 (event history).
2. **Pointers:** Hunter's Onslaught is noted on #1590; earlier notes already placed Bully's Rage, Fanatical Frenzy and Scent of Blood here (from #1584).
3. **Group G.** Recorded in the audit as correctly never offered, each with its reason above, rather than as gaps with a ticket.
4. **Golden audit annotation.** The audit uses the per-ability ticket map introduced by #1584, so each remainder row names its owning ticket or never-offered reason instead of only the shape's ticket (#1586). The coverage test asserts every `requirementPredicate` ability has an owner or a reason. No offered count or floor changes.
5. **#1586 stays open** as the tracker until its capability tickets close.

## Specifier's calls (marked for owner review)

- Own HP and turn state is folded into the own-state ticket (#1686), not a separate one.
- Overdrive Engine is classified never offered (a unique self-destruct), not ticketed.
- Added 2026-12-07 (the planner's assignments, ratified by the specifier): Blood Drain, Take Root, Smothering Grasp, Crush Chitin, There There and Mortal Reflection go to #1684 (they share the Grabbed or Restrained creature requirement), and Consume Stone goes to #1686 (its requirement is the creature's own state: using Cling to adhere to unworked stone). The drain family has six such extras, not seven.
- Bully's Rage, Fanatical Frenzy and Scent of Blood remain owned by #1586's families as recorded on #1584; they join the audit's per-ability map with #1668 or #1686 as appropriate.

## Testing

- The regenerated golden changes only by the per-ability annotations and the group G reasons.
- The coverage test fails if a `requirementPredicate` ability has neither an owning ticket nor a reason.
- Existing #1024 tests, the ratchet and `MIN_OFFERED_COUNT` pass unchanged.

## Architecture impact

None.

## Deployment impact

None. Test fixtures and tests only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

The map's field names (shared with #1584's); how a "correctly not offered" reason is stored; the regenerate command (the existing audit regenerate flag).

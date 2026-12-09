# Strike-or-Skill-Check Trigger and reactorGrabs (#1403)

**Issue:** #1403 — reactorGrabs (Swallow Whole) and skill-check trigger NPC reactions (child of #1344, parents #1344 and #961). Depends on #1027 (closed).

**Builds on:** `docs/superpowers/specs/2026-12-02-npc-proximity-reactions-design.md` (#1344), `docs/superpowers/specs/2026-12-09-damage-seam-after-event-reactions-design.md` (#1402: the `counterStrike` riders `disruptOnCrit` and the Tail Lash and Wrappings Lash overrides), `scripts/npc-reaction-triggers.mjs` (`WIRED_TRIGGERS`), `scripts/check-roll-install.mjs` (the check-roll wrapper), `scripts/dungeon-strike-riders.mjs` (`onGrabRecorded`), and the forced-movement executor.

**Status:** Approved by the owner on 2026-12-09 (design reviewed in the foreground session). Owner chose: the Strike-or-skill-check family plus Deadly Mandibles, with Fast Swallow left to #1421.

## Summary

About 30 creatures carry a Tail Lash or Wrappings Lash reaction triggered when a creature in reach "uses an action to Strike or attempt a skill check". Only the Strike half can fire today because no skill-check event exists. This adds that event, a `reactorGrabs` trigger, and the giant mantis's Deadly Mandibles.

## Intent and why

#1402 specifies the river drake's Tail Lash and the morrigna's Wrappings Lash, but both fire only on the Strike half of their trigger. The skill-check half completes them and every other creature with the same wording.

## Goals, non-goals, anti-goals

- **Goals:** a `actionInReach` trigger covering Strike or skill check; a `reactorGrabs` trigger; Deadly Mandibles.
- **Non-goals:** Fast Swallow and a Swallow Whole executor (#1421), the other skill-check reactions (#1893), act-before-resolution reactions (#1887), Trip Up and Slink (#1888).
- **Anti-goals:** firing on passive or secret checks that are not an action; firing after the roll when the effect applies to the roll.

## Findings

A survey of the pf2e reactions with a skill-check trigger shows about 50, mostly unrelated mechanisms (luck and rerolls, ally boosts, hazards, escape-while-grabbed). One family is coherent: "uses an action to Strike or attempt a skill check" (Tail Lash on drakes and dragons, Wrappings Lash on the morrigna). reactorGrabs has 11 rows: ten Fast Swallow, one Deadly Mandibles. Swallow Whole has no executor in the module.

## Approaches

1. **The Strike-or-skill-check family plus Deadly Mandibles (chosen).**
2. Everything the ticket names, including a Swallow Whole executor. A large piece of work with its own rules. Rejected.
3. reactorGrabs only. Leaves the skill-check half of #1402's reactions unfinished. Rejected.

## Design

1. **`actionInReach` trigger.** Emitted when a creature within an NPC's reach starts an action that is a Strike or a skill check; it extends the wired `attackedInReach` family and the grammar parses the audit's phrasings to it. The Strike half is unchanged.
   - Skill checks are detected at the check-roll seam through the check-roll wrapper, and for manual rolls through the skill-check chat message context. Only a check made as an action counts; the builder picks the reliable marker, such as the system's `action:` roll option.
   - The reaction fires before the check resolves, because Tail Lash's -2 applies to the triggering roll.
2. **Executors.** Tail Lash and Wrappings Lash use `counterStrike` with the #1402 riders; no new executor. A critical hit on a skill check disrupts it: the roll is cancelled and the action stays spent.
3. **reactorGrabs trigger.** Emitted from `onGrabRecorded`, filtered to the reactor being the grabber.
4. **Deadly Mandibles.** A reviewed override pinned to the item text: pull the grabbed creature adjacent with the forced-movement executor, then a mandibles Strike. If the creature is already adjacent, only the Strike; if no adjacent space exists, the reaction is not offered.
5. **Fast Swallow** stays with #1421. The `reactorGrabs` trigger it needs exists after this spec.

## Error handling and edge cases

- An unreadable roll context is not treated as an action check.
- A secret, passive or non-action check does not fire.
- The same check seen by the wrapper and the chat handler fires once.
- Once per round and the usual gates apply.

## Testing

`actionInReach` parses every Tail Lash and Wrappings Lash phrasing in the audit; a skill check by a creature in reach fires once before the roll and one outside reach does not; a non-action check does not fire; a critical hit disrupts the check; `reactorGrabs` fires once per grab; Deadly Mandibles pulls then Strikes, with the already-adjacent and no-space cases; the existing attack-trigger tests are unchanged; the golden audit offers about 30 more creature rows.

## Not included (ticketed)

- Fast Swallow and a Swallow Whole executor: #1421.
- The remaining skill-check-trigger reactions: #1893.
- Act-before-resolution reactions: #1887.
- Trip Up and Slink: #1888.

## Architecture impact

None, or a refresh if the plan adds a new `scripts/` file.

## Deployment impact

None.

## Left to the builder

The marker that identifies a check made as an action, the skill-check seam wiring, and the Deadly Mandibles pull-placement search.

# Skill-check-trigger NPC reactions (#1893)

Refs #1893, stays open as the tracker. Split from #1403 at the owner's direction (2026-12-09). Parents: #1403, #1344.

**Builds on:** the reaction registry (`scripts/npc-reactions.mjs`: `REACTION_DEFS`, the `counterStrike` shape), #963's interceptor (`scripts/reaction-intercept*.mjs`), #1403's Strike-or-skill-check family, and #1817's world-time actor-flag counter. Texts are from pf2e 8.7.2.

## What the ticket mixes

1. **Escape while grabbed:** Savage (Bloom Wyvern, Barbtongued Wyvern, Minognos-Ushad, Bloodwing, Wyvern; the Wyvern's text also covers Restrained) and Tear Flesh (Barnacle Ghoul). Trigger: a creature grabbed by the reactor critically fails a skill check to Escape; effect: a stinger (or claw) Strike against it.
2. **Luck, rerolls and ally boosts:** Halfling Luck (Paga Nikohian, Thiarvo; two texts), Rewind Fate (Chained Norn), Indispensable Savvy (Gylou), Nanite Surge (Android Infiltrator), Guidance Through Tales (Halfling Yarnspinner), Fate's Threads (Anadi Fateweaver), Quick Lesson (Takulu Ot).
3. **Hazard reactions:** Steam Jet, Topple (Apple Turnover, Viper Urn, Toppling Shelves), Spew Toxins, By the Horns; and the bison's Toss. They belong to the trap and hazard machinery (`scripts/trap-*.mjs`) or are single oddities.

## Approaches

1. **Specify groups 1 and 2 as reviewed entries, failing closed where a check cannot be intercepted; leave group 3 out and ticketed (chosen).**
2. The escape pair only. Rejected: the luck family is most of the named abilities.
3. All of it, including the hazards. Rejected: hazards are a different subsystem.

## Design

1. **Escape pair.** Two reviewed entries, matched by item name and pinned by description hash, on the `counterStrike` shape. A new trigger `escapeCritFail` fires from the Escape check's result and is offered only when the failing creature is grabbed by the reactor itself. The reaction is spent once per round.
2. **Luck, reroll and boost family.** Eight reviewed entries, one per distinct text, pinned by hash:
   - Halfling Luck: once per day, the creature rerolls its own failed skill check or save and takes the new result (Paga's text includes a critical failure and a save).
   - Fate's Threads: three times per day, a visible ally within 30 ft rerolls its check or save and takes the new result.
   - Rewind Fate: a creature within 120 ft that would succeed on an attack or skill check rolls again and takes the worse result.
   - Indispensable Savvy: once per day, before the roll, the gylou uses its Deception modifier for the check and for later checks of that skill until it uses the ability again or 24 hours pass.
   - Nanite Surge: before the roll, +2 status to the check and a 10-ft dim-light emanation for 1 round.
   - Guidance Through Tales: an ally it can see fails a skill check; +2 circumstance to that check.
   - Quick Lesson: an ally it can see and who can hear it makes a skill check or attack roll; +2 circumstance.
3. **Fail closed.** The plan confirms per entry that its interception point is reachable for each kind of roller (an AI creature, or a player's check) and whether the roll can be changed before it is shown to the table. Any entry where it cannot is not offered and the audit says why (**owner-review point**). The plan reads #1392's and #1887's plans first so the same interception step is not built twice.
4. **Frequency.** The per-day and three-per-day limits use #1817's world-time actor-flag counter, so they survive a reload.
5. **Left out, filed by the reporter.** The hazard reactions (Steam Jet, the three Topples, Spew Toxins, By the Horns), the bison's Toss (a Shove on a creature ending its movement in reach) and the beheaded bison's Toss.

## Testing

A critical failure on Escape while grabbed by the reactor offers the Strike; a plain failure, a success, or a creature grabbed by someone else does not; the Wyvern's Restrained wording is covered. Each reroll takes the new result (Rewind Fate takes the worse). Each boost applies only where the text gives it. The limits hold across a world reload. A changed text disables its entry. The audit rows move to offered with the new `MIN_OFFERED_COUNT`; entries turned off keep their reasons. After merge the ticket goes to `verification`: a live wyvern Strike after a grabbed player critically fails Escape, and a Halfling Yarnspinner boosting an ally's failed check.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.

# Focus Gaze Table Extension (#1773)

**Issue:** #1773 — a targeted gaze that forces a save against the creature's own gaze ability. Capability ticket from the #1194 sense screen. Related: #1097 (the aura-linked table), #1784 and #1785 (split out below), #1788 (the DC lookup this depends on, merged), #1795 (Anguished Flame).

**Builds on:** `docs/superpowers/specs/2026-10-09-aura-linked-save-abilities-design.md` (#1097), `scripts/npc-aura-linked-abilities.mjs` (`AURA_LINKED_ABILITIES`, `findAuraLinkedAbility`, `auraLinkedAuditRows`), `scripts/npc-ability-parse.mjs` (`parseSaveAbility`, `findReviewedEntry`), `tests/npc-aura-linked-abilities.test.mjs`.

**Status:** Approved by the owner on 2026-12-08, revised the same day after the planner found the first version wrong (see Findings). Owner chose: extend the reviewed table, not a grammar; split out the two shapes that need mechanism changes (#1784, #1785); split the sibling-aura DC lookup into its own ticket (#1788) that this one depends on.

## Summary

#1097 already ships a reviewed table for Focus Gaze (the medusa, evangelist, thanadaemon and giylea) and Focus Beauty (four nymph queens). The #1194 screen found Focus Gaze and Focused Gaze rows the table does not cover. This adds one reviewed entry per uncovered audit row that fits the table's shape, once #1788 lets the parse reach them.

## Intent and why

These abilities are not offered today. The greater outcomes differ per creature, so reading them with a grammar risks applying a wrong condition to a player; a hand-reviewed, text-guarded entry is the pattern the owner chose in #1097.

## Goals, non-goals, anti-goals

- **Goals:** a reviewed entry for each of the 8 audit rows that fits (prior-state condition where one exists, normal and greater outcomes, immunity or once-per-turn limit); unmodelable pieces carried as a GM note.
- **Non-goals:** a text grammar; changes to `aura-linked-save.mjs`, the matcher or the save executor; the sibling-aura DC lookup (#1788); Consume Death (#1784) and Shemhazian (#1785).
- **Anti-goals:** an entry that stays enabled after its compendium text changes; a greater effect applied on a failed lookup.

## Findings

- **Reachability (the correction).** `parseSaveAbility` returns null when an ability has no inline `@Check[save|dc:N]` (`npc-ability-parse.mjs`, around line 928), before `findReviewedEntry` consults the table. The four creatures #1097 covers all carry an inline `@Check`; none of the uncovered rows do. Their text is "attempt a Will save against <aura name>", and the save and DC live in the creature's sibling aura item, with a DC that varies per creature even when the text is shared. A text-keyed entry cannot carry the DC. This needs the lookup in #1788 first.
- **Scope.** The audit has 9 rows, each for one creature: Mothman, Bandersnatch, Anguished Flame, Augur, Eremite, Interlocutor, Ostiarius, Sacristan and Bythos. **Anguished Flame is dropped from this ticket** (owner decision, 2026-12-08): its text has a Requirements line ("the solar flare aura is active") that `parseSaveAbility` refuses before the sibling lookup, and the aura-linked table has no way to answer it. It is filed as #1795 (needs `siblingName: "Solar Flare"` for its "solar fare" typo). This ticket is 8 rows. The wider compendium has more Focus Gaze creatures (Wild Hunt, Red Bishop and others) outside the five-book audit; they are not in this ticket.
- **Shape.** Most rows follow "save against an aura; if already in condition X, a failure gives a greater effect". Bythos, Bandersnatch and Augur have no greater effect, only a once-per-turn limit.
- **Split out.** Consume Death writes its outcomes inline, raises an existing Drained value from the same source and grants temporary HP (#1784). Shemhazian's Focused Gaze makes the greater effect a different Fortitude save at its own DC (#1785).

## Approaches

1. **Extend the reviewed table (chosen).** Text-guarded, hand-written.
2. A grammar reading "already <condition>, then <greater condition>". Rejected by the owner: irregular sentences, with a real risk of misreading a rider.
3. Build the DC lookup and the extra mechanisms into this ticket. Rejected by the owner; split out instead (#1788, #1784, #1785).

## Design

1. **Depends on #1788.** The ticket is `blocked` until the sibling-aura save and DC lookup lands on main.
2. **Entries.** One entry per distinct audit row in `AURA_LINKED_ABILITIES`: `name`, `save`, `verifiedText` guards (as in the existing four), and a `descriptor` with `priorState` where one exists, `immuneUntil` or a once-per-turn limit, `degrees` (the normal outcome copied from the creature's sibling aura item) and `greater` where the text has one. The DC comes from #1788's lookup, not the entry. A piece the module cannot model (Concealed from one creature, Fascinated and unable to act hostilely, the twisted-organs and revulsion riders) is a `gmNote`.
3. **No other mechanism change.** `aura-linked-save.mjs`, the matcher and the save executor are untouched.
4. **Audit.** The golden fixtures move rows served here out of the prose-long-tail unmodeled set with a count ratchet; the per-row annotations from #1194's plan stay consistent.

## Error handling and edge cases

- A changed compendium text disables the entry (the ability falls back to not offered) and fails its guard test, so it is re-reviewed.
- Several creatures share ability names, so a name plus save pair can match more than one entry; the verified text picks.
- A failed prior-state lookup, or a failed DC lookup, never applies the greater effect.

## Testing

Each new entry matches its text and is disabled when the text changes; the prior-state and greater-outcome paths apply the right conditions; entries with no greater effect apply only the normal outcome and the once-per-turn limit; every `gmNote` appears on its degree; the audit counts match.

## Architecture impact

None.

## Deployment impact

None.

## Left to the builder

The wording of each `gmNote`; the normal outcome of each entry, copied from the creature's own sibling aura item; which rows have a prior state.

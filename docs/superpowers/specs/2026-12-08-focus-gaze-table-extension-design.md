# Focus Gaze Table Extension (#1773)

**Issue:** #1773 — a targeted gaze that forces a save against the creature's own gaze ability. Capability ticket from the #1194 sense screen. Related: #1097 (the aura-linked table), #1784 and #1785 (split out below).

**Builds on:** `docs/superpowers/specs/2026-10-09-aura-linked-save-abilities-design.md` (#1097), `scripts/npc-aura-linked-abilities.mjs` (`AURA_LINKED_ABILITIES`, `findAuraLinkedAbility`, `auraLinkedAuditRows`), `scripts/aura-linked-save.mjs`, `tests/npc-aura-linked-abilities.test.mjs`.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: extend the reviewed table, not a grammar; split the two shapes that need mechanism changes into their own tickets.

## Summary

#1097 already ships a reviewed table for Focus Gaze (the medusa, evangelist, thanadaemon and giylea) and Focus Beauty (four nymph queens). The #1194 screen found 11 more Focus Gaze, Focused Gaze and Consume Death texts the table does not cover. This adds one reviewed entry per uncovered text that fits the table's shape, and splits out the two shapes that do not.

## Intent and why

These creatures' gazes are common (about 43 creatures across the group) and today the abilities are not offered. The greater outcomes differ per text, so reading them with a grammar risks applying a wrong condition to a player; a hand-reviewed, text-guarded entry is the pattern the owner already chose in #1097.

## Goals, non-goals, anti-goals

- **Goals:** a reviewed entry for every uncovered text that fits (prior-state condition, normal and greater outcomes, immunity or once-per-turn limit); unmodelable pieces carried as a GM note.
- **Non-goals:** a text grammar; changes to `aura-linked-save.mjs`, the matcher or the save executor; Consume Death and Shemhazian (split out).
- **Anti-goals:** an entry that stays enabled after its compendium text changes; a greater effect applied on a failed lookup.

## Findings

Reading the full texts: the Wild Hunt hounds and horse, Interlocutor, Sacristan, Augur, Ostiarius, Eremite, Red Bishop, Precentor, Anguished Flame and Bythos all follow "save against an aura; if already in condition X, a failure gives a greater effect", which the table models. Consume Death writes its outcomes inline, raises an existing Drained value from the same source, grants temporary HP and has a critical-success rider on the user. Shemhazian's Focused Gaze makes the greater effect a different Fortitude save at its own DC (31 or 35).

## Approaches

1. **Extend the reviewed table (chosen).** Text-guarded, hand-written, no mechanism change.
2. A grammar reading "already <condition>, then <greater condition>". Covers future creatures automatically but parses eleven irregular sentences with a real risk of misreading a rider. Rejected by the owner.
3. Build the two extra mechanisms into this ticket. Finishes the group in one ticket but turns a table job into a mechanism job. Rejected by the owner; split out instead.

## Design

1. **Entries.** One entry per distinct uncovered text in `AURA_LINKED_ABILITIES`: `name`, `save`, `verifiedText` guards (as in the existing four), `creatures` when several share the text, and a `descriptor` with `priorState`, `immuneUntil` or a once-per-turn limit, `degrees` (the normal outcome copied from the creature's sibling aura item) and `greater`. A piece the module cannot model (Concealed from one creature, Fascinated and unable to act hostilely, the twisted-organs and revulsion riders) is a `gmNote`.
2. **No mechanism change.** `aura-linked-save.mjs`, the matcher and the save executor are untouched.
3. **Split out (filed, nothing widened).**
   - #1784: raise an existing condition from the same source, plus temporary HP (Consume Death: Vrolikai, Nabasu, Ziberae; 2 audit rows).
   - #1785: a second save with its own DC as the greater effect (Shemhazian's Focused Gaze: three creatures).
   - The exact row-to-entry split comes from the audit hashes and the builder resolves it: if the single Focused Gaze audit row is the Shemhazian text it moves to #1785.
4. **Audit.** The golden fixtures move rows served here out of the prose-long-tail unmodeled set with a count ratchet; the per-row annotations from #1194's plan stay consistent (served here, or citing #1784 or #1785).

## Error handling and edge cases

- A changed compendium text disables the entry (the ability falls back to not offered) and fails its guard test, so it is re-reviewed.
- Several creatures share ability names, so a name plus save pair can match more than one entry; the verified text picks.
- A failed prior-state lookup never applies the greater effect.

## Testing

Each new entry matches its text and is disabled when the text changes; the prior-state and greater-outcome paths apply the right conditions; every `gmNote` appears on its degree; the audit counts and creature lists match.

## Architecture impact

None.

## Deployment impact

None. Table data only.

## Left to the builder

The exact row-to-entry mapping from the audit hashes; the wording of each `gmNote`; the normal outcome of each entry, copied from the creature's own sibling aura item.

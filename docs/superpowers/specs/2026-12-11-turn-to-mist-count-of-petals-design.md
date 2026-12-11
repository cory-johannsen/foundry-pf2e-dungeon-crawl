# Turn to Mist: The Count of Petals variant (#2082)

Refs #2082, stays open as the tracker. Split from #1909 (regenerating audit fixtures from pf2e 8.7.2); blocks #1909's regeneration of the transformation fixture. Same ability as #1556 (`docs/superpowers/specs/2026-12-10-turn-to-mist-restrictions-design.md`, merged in PR #2116).

**Builds on:** #1556's `suspends` and `restricts` fields, #1077's `assumeForm` (`scripts/form-state.mjs`, `scripts/npc-prose-execute.mjs`), the four `turn-to-mist|*` entries in `data/npc-prose-abilities.json`.

## Finding

On pf2e 8.7.2 The Count of Petals (Troubles in Grayce) has a Turn to Mist text with hash `16dddd27ae5ebd` and no table entry, which fails "every table-clean group has a table entry" in `tests/npc-transformation-coverage.test.mjs`. The text is the vampire text with "He" and "The count" for "The vampire": "The Count of Petals turns into a cloud of vapor, as the Vapor Form spell, or back to his normal form. He loses fast healing while turned to mist. The count can remain in this form indefinitely." The mechanics are identical to #1556's four entries. The Count's Fast Healing 7 rule already carries the predicate `not turn-to-mist`, so the system suspends it natively when the toggle is on; the module's `suspends` is harmless on top. The other two drifts in the regeneration (Crystalline Dust Form's text, Arc Lightning's reason) need no table entry: a scan of every pinned hash found no other missing hash.

## Approaches

1. **A fifth entry with the same steps, pinned by its own hash (chosen).**
2. Normalize the text so one hash covers all variants. The table pins exact reviewed text on purpose. Rejected.

## Design

1. **The entry.** Add `turn-to-mist|count-of-petals` to `data/npc-prose-abilities.json`, pinned by `descriptionHash` `16dddd27ae5ebd` and the real 8.7.2 text, source `troubles-in-grayce-bestiary`, cost 1. It has the same `requirements`, the same `assumeForm` step (Vapor Form, `dismissCost: 1`, `suspends: ["fast-healing"]`), the same `restricts` list and the same limitation note about the Dismiss cost as the vampire entry.
2. **Tests.** The pinned-hash map in `tests/npc-prose-turn-to-mist.test.mjs` gains the fifth entry and a check that its steps, `suspends` and `restricts` match the vampire's; the transformation coverage test passes with the new variant; the old hash `00aa5a56583c90` stays pinned.
3. **Fixtures.** This spec does not regenerate them. After #2081 and #2082 both land, a worker regenerates the prose, prose long-tail and transformation fixtures from pf2e 8.7.2 as #1909's plan says. Crystalline Dust Form and Arc Lightning change then, with no table impact.
4. **Left out, ticketed.** The Count's Mist Escape reaction (at 0 HP he uses Turn to Mist, can move toward his coffin and is unaffected by further damage until he reaches it or 2 hours pass) is #2127.

## Architecture impact

None.

## Deployment impact

A data file the module loads (`data/`), so a world reload after the update; no restart.

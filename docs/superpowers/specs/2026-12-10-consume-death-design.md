# Consume Death: raise an existing Drained from the same source, plus temporary HP (#1784)

Refs #1784, stays open as the tracker (#1773). Capability ticket split out of #1773 (`docs/superpowers/specs/2026-12-08-focus-gaze-table-extension-design.md`).

**Depends on:** #1097's descriptor shape (`priorState`, `immuneUntil`, degrees, `gmNote` in `scripts/npc-aura-linked-abilities.mjs`), #1788's sibling-aura DC lookup (`docs/superpowers/specs/2026-12-08-sibling-aura-save-lookup-design.md`), and the self temporary HP effect kind that the plans for #1666, #1685 and #1686 add.

## Scope

Consume Death (Vrolikai, Nabasu, Ziberae; 1 action; 3 creatures, 2 audit rows): the target makes a Fortitude save against the creature's own Death-Stealing Gaze. A failure applies Drained; if the creature was already drained by the gaze, the value rises by 1 to a maximum of Drained 4 (the Vrolikai and Ziberae texts lose the number in the compendium; the Nabasu's says 4). A critical failure raises it by 2. The user gains 10 temporary HP and the target is immune until the start of the user's next turn. On a critical success the Nabasu takes 4d6 mental damage (its Starvation Vulnerability).

## Approaches

1. **Track the source with a flag on each Drained the gaze applies (chosen).**
2. Treat any Drained on the target as "by the gaze". Simpler, but a creature Drained by a vampire would be raised by the gaze, which the text does not say. Rejected.

## Design

1. **Entries.** Two reviewed entries pinned by `descriptionHash` and `verifiedText`: one for the Vrolikai and Ziberae text (identical, including its "vrolikai" wording) and one for the Nabasu. The save is Fortitude against the creature's own Death-Stealing Gaze, with the DC read from the sibling aura item.
2. **The raise.** A new descriptor field `raise`: `{ slug: "drained", sourceFlag: true, max: 4, failure: 1, criticalFailure: 2 }`. Every Drained the creature's gaze applies (the aura save and Consume Death) carries a module flag with the source creature's id. On a failure, a Drained carrying that flag from this creature increases by 1, to a maximum of 4; otherwise the target becomes Drained 1. On a critical failure the increase is 2 instead of 1 (a fresh target gets Drained 2), again to a maximum of 4; this is the specifier's reading of "As failure, but the creature increases the amount of drain by 2", flagged for owner review. A Drained from another source is not raised; the condition stays at the higher value, as PF2e conditions do not stack. The plan checks whether the aura-linked save records a source today and adds the flag where it applies Drained; if it cannot, it falls back to "any Drained this creature itself applied" and says so.
3. **Failure and critical failure riders.** The user gains 10 temporary HP through the self temporary HP effect kind, never lowering existing temporary HP; the target is immune until the start of the user's next turn (`immuneUntil: untilSourceNextTurn`, as the other entries).
4. **Success and critical success.** A success leaves the creature unaffected. For the Nabasu a critical success makes the user take 4d6 mental damage, applied to itself through the module's damage path; the item's "disrupted" case is a GM note, not enforced.
5. **Audit.** The two Consume Death rows move out of the unmodeled set; #1773's tracker keeps #1785 and #1795 as the remaining aura-linked tickets.

## Testing

A fresh target gets Drained 1 on a failure and 2 on a critical failure; a flagged Drained goes up by 1 or 2 to a maximum of 4 and never past it; a Drained from another source is not raised; temporary HP is granted on a failure and critical failure and not otherwise and the immunity lasts until the user's next turn; a Nabasu critical success deals 4d6 mental damage to it and the Vrolikai and Ziberae entries do not; a changed text disables its entry, the hash pins pass and the audit counts match.

## Architecture impact

None expected: edits to existing files and rows in the existing table.

## Deployment impact

None.

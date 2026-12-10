# Turn to Mist: fast healing and the remaining restrictions (#1556)

Refs #1556, stays open as the tracker. Follow-up to #1077 (`docs/superpowers/specs/2026-10-09-ai-npc-prose-abilities-design.md`).

**Builds on:** #1077 (`assumeForm`, `scripts/form-state.mjs`, `scripts/npc-prose-execute.mjs`).

**Depends on:** #1554 (`docs/superpowers/specs/2026-12-10-prose-immunity-rule-and-sand-form-design.md`) for the `cast-spell`, `activate-item` and `manipulate-action` restriction values and the `formDropsCandidate` filter. The fast-healing part has no dependency.

## Scope

The four `turn-to-mist|*` entries (vampire, Lenore, Zinogyvaz, Ezio Gaeta; 14 stat blocks sharing one text). The text: the vampire turns into a cloud of vapor as the Vapor Form spell, loses fast healing while in gaseous form, and can remain in the form indefinitely. Two parts are listed as unmodeled in the entries' `limitations`: the fast healing and Vapor Form's "can't cast spells, activate items or use manipulate actions". Everything else in the Vapor Form clone is as shipped: physical resistance 8, precision immunity, fly 10, unlimited duration, Dismiss costing 1 action.

## Approaches

1. **A `suspends` field that sets `ignored` on the actor's own fast-healing rule elements, restored on every form exit (chosen).**
2. A rule on the form effect that cancels each tick of healing. Adds a second heal path that can fight the system's own tick. Rejected.
3. Leave the fast healing unmodeled. The ticket asks for it. Rejected.

## Design

1. **`suspends`.** `assumeForm` steps gain an optional `suspends` field, validated against a closed list (`["fast-healing"]`). While the form lasts, the module sets `ignored: true` on the actor's own `FastHealing` rule elements with `type: "fast-healing"` (regeneration is left alone). The form record stores which items and rules were suspended. Every form exit restores them: Dismiss, Revert, combat end, the effect deleted by hand, and a stale record found at world load (restored first, so a crash cannot leave a vampire without healing). No other entry has `suspends`, so other forms are unchanged.
2. **Remaining restrictions.** The entries add `cast-spell`, `activate-item` and `manipulate-action` to their existing `melee-attack` and `ranged-attack`. #1554's `formDropsCandidate` does the dropping; nothing new is built for it.
3. **Entries.** All four `turn-to-mist|*` entries get `suspends: ["fast-healing"]` and the full `restricts` list; their `limitations` shrink to the Dismiss cost note. Pinned by `descriptionHash`.
4. **Audit.** The transformation audit fixture shows the Turn to Mist rows as fully modeled.

## Testing

The validator accepts `suspends: ["fast-healing"]` and rejects an unlisted value; fast healing is ignored on entry and restored on Dismiss, Revert, combat end, effect deletion and a stale record at load; regeneration is untouched; an actor with no fast healing is unaffected; spells, activations and manipulate actions are dropped in the form; the hash pin and the audit fixture.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

None.

# Immunity rule key and Sand Form for NPC prose forms (#1554)

Refs #1554, stays open as the tracker. Follow-up to #1077 (`docs/superpowers/specs/2026-10-09-ai-npc-prose-abilities-design.md`).

**Builds on:** #1077 (`assumeForm`, `PROSE_EFFECT_RULE_KEYS`, `FORM_RESTRICTS`, `scripts/form-state.mjs`, `scripts/npc-prose-table.mjs`, `scripts/npc-prose-execute.mjs`).

## Scope

The ticket asks for `Immunity` as an allowed rule key, to unblock Cloud of Giggles and Sand Form. Both texts need more than `Immunity`:

- **Sand Form (Mummy Prophet of Set, once per day, 5 minutes):** resistance 10 to physical damage, immunity to precision damage, fly Speed 40, "can't cast spells, activate items, or use actions that have the attack or manipulate trait", "can slip through tiny cracks", Dismiss.
- **Cloud of Giggles (Delight Dragon and Archdragon, four rows, Will DC 41 and 45, 10 minutes):** the same immunity and restrictions with resistance 20, plus a Huge form, fly-only movement, occupying the same space as other creatures, and an end-of-turn Will save that makes creatures sharing the space Off-Guard until the end of the dragon's next turn.

Built here: `Immunity` and Sand Form. Not here: Cloud of Giggles, ticketed separately (shared space, fly-only movement, end-of-turn giggles save).

## Approaches

1. **`Immunity` with a closed type list, extended form restrictions, Sand Form built completely (chosen).**
2. Build Cloud of Giggles too and drop the giggles save and shared space. Breaks the completeness rule; the save is the form's whole offensive use. Rejected.
3. `Immunity` only, leaving both abilities unmodeled. Unblocks nothing. Rejected.

## Design

1. **`Immunity` rule key.** `Immunity` joins `PROSE_EFFECT_RULE_KEYS`, with a closed list of allowed immunity types, starting with `precision`. A new type needs review. The table validator rejects any other type; the effect is built through the existing `buildFormEffectData` path.
2. **Form restrictions.** `FORM_RESTRICTS` gains `cast-spell`, `activate-item` and `manipulate-action`. Today `formRestrictsStrike` is the only filter, called from two places in `scripts/dungeon-combat.mjs` (Strikes only), so each new value needs its own predicate in `scripts/form-state.mjs` and its own filter in the candidate builders: spell and item-activation candidates are dropped for the first two; for `manipulate-action`, any candidate whose action carries the `attack` or `manipulate` trait is dropped, Strikes included. `formNote` names the restrictions in the reasoning model's form line. Existing forms keep their current `restricts` and behave as before.
3. **Sand Form entry.** Key `sand-form|mummy-prophet-of-set` in `data/npc-prose-abilities.json`: a 2-action `assumeForm` with resistance 10 physical, immunity to precision, fly Speed 40, the three restrictions, a 5-minute duration and `dismissCost` 1; frequency once per day. "Can slip through tiny cracks" goes in `limitations`, as for Crystalline Dust Form. Pinned by `descriptionHash`, covered by the completeness rule.
4. **Audit.** `tests/fixtures/npc-transformation-audit.json` moves Sand Form from unsupported to modeled and lists Cloud of Giggles with its missing mechanics.

## Testing

The validator accepts `precision` and rejects an unlisted immunity type; the effect carries the `Immunity` rule; each restriction drops its candidates; a Strike is dropped by `manipulate-action`; existing forms are unaffected; the hash pin disables a changed description; the audit fixture passes.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

None.

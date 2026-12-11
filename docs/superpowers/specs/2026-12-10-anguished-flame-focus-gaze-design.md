# Anguished Flame's Focus Gaze: a requirement-gated aura-linked entry (#1795)

Refs #1795, stays open as the tracker (#1773). Follow-up from #1773 (`docs/superpowers/specs/2026-12-08-focus-gaze-table-extension-design.md`), dropped from its scope by the owner.

**Depends on:** #1788's sibling-aura save and DC lookup (`docs/superpowers/specs/2026-12-08-sibling-aura-save-lookup-design.md`), the aura-linked table in `scripts/npc-aura-linked-abilities.mjs`, `parseSaveAbility` in `scripts/npc-ability-parse.mjs`, #1784's source flag (`docs/superpowers/specs/2026-12-10-consume-death-design.md`).

## Scope

Focus Gaze for the Anguished Flame (1 action, concentrate, divine, visual): "Requirements: the anguished flame's solar flare aura is active. The target must immediately attempt a Fortitude save against the anguished flame's solar flare. If the creature was already Dazzled by solar flare before attempting its save, a failed save causes it to become Blinded until the end of its next turn." The one row #1773 dropped for its Requirements line, which `parseSaveAbility` refuses unless a reviewed override sets `requirementsNoted`, a path the aura-linked table does not have.

## Approaches

1. **A `requires` field evaluated from the aura's roll option (chosen).**
2. Carry the requirement as a GM note only. The aura's state is readable from the actor, so noting it would offer the ability while the aura is off. Rejected.

## Design

1. **The gate.** A new optional `requires` field on aura-linked entries: `{ kind: "rollOption", option: "solar-flare" }`. The aura is toggled by that roll option, on by default, and the creature can switch it off with a concentrate action. The ability is offered only while the option is on. An entry with a `requires` field passes the Requirements refusal in `parseSaveAbility`, and the requirement is then evaluated for real, not noted. An unreadable option counts as off.
2. **The entry.** A reviewed entry pinned by `descriptionHash` and `verifiedText`; the text contains the typo "solar fare" twice and the guard keys on the real text. The sibling aura is named "Solar Flare"; its Fortitude save and DC 33 come from #1788's lookup.
3. **Outcomes.** Normal: the save is "against solar flare", so the outcome is the aura's, 2d6 fire damage as a basic Fortitude save and Dazzled until the end of its next turn on a failure; the plan checks how existing entries encode a damage sibling and reuses it (flagged for owner review, since the gaze text does not mention damage). Greater: a target already Dazzled by this creature's Solar Flare that fails the save (or critically fails) becomes Blinded until the end of its next turn; "by solar flare" uses #1784's `sourceActorId` flag on the Dazzled the aura applies, so a Dazzled from another source takes the normal outcome. Success: no condition, half damage as for any basic save.
4. **Audit.** The Anguished Flame row moves from unmodeled to modeled; #1773's note lists #1795 as done and no aura-linked ticket remains under #1773.

## Testing

The ability is offered with the option on and not with it off, and an entry without `requires` is unaffected; a failed save on a fresh target applies damage and Dazzled, on a target Dazzled by this creature applies Blinded, and on a target Dazzled by another source applies Dazzled only; the DC is read from the aura and an unresolved sibling means the ability is not offered; a changed text disables the entry, the hash pin passes and the audit counts match.

## Architecture impact

None expected: edits to existing files and one table row.

## Deployment impact

None.

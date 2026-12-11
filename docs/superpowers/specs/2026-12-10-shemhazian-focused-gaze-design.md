# Shemhazian's Focused Gaze: a second save as the greater effect (#1785)

Refs #1785, stays open as the tracker (#1773). Capability ticket split out of #1773 (`docs/superpowers/specs/2026-12-08-focus-gaze-table-extension-design.md`).

**Depends on:** #1097's aura-linked table and #1788's sibling-aura DC lookup (`docs/superpowers/specs/2026-12-08-sibling-aura-save-lookup-design.md`), #1784's source flag on conditions the gaze applies (`docs/superpowers/specs/2026-12-10-consume-death-design.md`), #1672's per-combat store (`docs/superpowers/specs/2026-12-10-stitch-skin-use-memory-design.md`).

## Scope

Focused Gaze for the Hatched Shemhazian (DC 31), Shemhazian (DC 35) and The Inkmaster (DC 35), 1 action with the concentrate, divine, incapacitation and visual traits. Bythos's Focused Gaze has no second save and stays in #1773.

## Approaches

1. **Reviewed entries with a second-save branch keyed on a source flag (chosen).**
2. Treat any Slowed condition as "slowed by the gaze". A Slowed from another source would wrongly take the paralysis branch. Rejected.

## Design

1. **Entries.** Three reviewed entries pinned by `descriptionHash` and `verifiedText`. The Hatched Shemhazian's and the Shemhazian's texts differ only in the inline Fortitude DC (31 and 35). The Inkmaster's text says "non-evil" instead of "non-demon" and writes "slowed" in lower case.
2. **Target.** A creature the user can see within 30 feet that is not a demon (the two Shemhazians) or not evil (the Inkmaster), read from the target's traits. The plan confirms the `evil` trait is present on the legacy creatures the Inkmaster's filter applies to; if not, that entry is left out and listed.
3. **The two branches.** Not already Slowed by this creature's Paralyzing Gaze: the target makes a save against the creature's Paralyzing Gaze, using its DC from the sibling aura (the same numbers as the inline DC) and its outcomes (failure Slowed for 1 round, critical failure Paralyzed for 1 round). Slowed by the gaze: the target makes a Fortitude save at the entry's DC with the `paralyzed` and incapacitation options, and a failure or critical failure makes it Paralyzed for 1 round; a success leaves it unaffected. "By the gaze" means a Slowed condition carrying #1784's module source flag for this creature, set wherever the gaze applies Slowed (the aura save and this ability); a Slowed from another source takes the first branch, as the text says. The save uses the normal incapacitation handling, so the degree adjusts for a higher-level target.
4. **Once per round per target.** A per-combat memory entry keyed by creature, target and round, from #1672's store. A second use against the same target in the same round is not offered, and it resets each round.
5. **Audit.** The three Focused Gaze rows move from unmodeled to modeled; #1773's note lists #1785 as done and #1795 as the remaining aura-linked ticket.

## Testing

A target not Slowed makes the aura save and gets Slowed or Paralyzed; a target Slowed by this creature makes the Fortitude save and is Paralyzed on a failure or critical failure; a target Slowed by another source takes the first branch; a demon (or an evil creature for the Inkmaster) is not offered as a target and a non-demon is; the same target twice in one round is refused and the next round is allowed; each entry uses its own DC and the aura's DC for the first branch; a changed text disables its entry, the hash pins pass and the audit counts match.

## Architecture impact

None expected: edits to existing files and rows in the existing table.

## Deployment impact

None.

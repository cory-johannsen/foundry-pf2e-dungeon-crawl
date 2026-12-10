# Undying Myth as a cancelDefeat reaction (#1675)

Refs #1675, stays open as the tracker. Capability ticket split from #1585 (`docs/superpowers/specs/2026-12-04-stateful-resource-screen-design.md`).

**Depends on:** #959's death-reaction seam (`applyDeathReactionsAtSeam`, `runDeathReactions` in `scripts/dungeon-combat.mjs`, definitions in `scripts/npc-reactions.mjs`) and `scripts/mythic-points.mjs` (`mythicPoints`, `canSpendMythic`, `spendMythic`).

## Scope

Undying Myth (13 variants, 6 audit rows): a free action. Cost: all the creature's Mythic Points. Trigger: it would die and has at least 1 Mythic Point. Effect: it stays standing and conscious and recovers HP, either a fixed amount (Areelu Vorlesh 200, Risen Runelord Alaznist 193, Belimarius 175, Lythazossa 140) or 50% of maximum HP (written literally, or as `floor(@actor.system.attributes.hp.max/2)` for Verex-That-Was and the Oliphaunt of Jandelay). Runelord Xanderghul's text has no Trigger line ("When Xanderghul would die ... immediately expends all remaining Mythic Points"); Lythazossa "would be destroyed" and "remains active"; the Ancient One variants "remain conscious".

## Approaches

1. **A `cancelDefeat` reaction in the existing #959 seam, with a reviewed heal table (chosen).**
2. A standalone pre-death hook outside the seam. Duplicates the seam's idempotence, concurrency handling and system-defeat fallback. Rejected.

## Design

1. **Reaction definition.** A new `npc-reactions.mjs` entry: id `undying-myth`, matched by name, trigger `reducedToZero`, kind `cancelDefeat`, policy `always` (a free save from death has no downside to weigh).
2. **Gate.** At least 1 Mythic Point, checked through `canSpendMythic`.
3. **Effect.** `spendMythic` for all the creature's points, a heal through the self-heal path, and the defeat is cancelled so the creature stays standing and conscious at the healed HP. If the heal cannot be resolved the entry is not offered.
4. **Heal table.** A reviewed `data/npc-undying-myth.json`, one entry per creature, pinned by `descriptionHash` with the verified text. Shape `fixed` (the amount, cross-checked against the item's `@Damage[N[healing]]`) or `halfMax` (`floor(max HP / 2)`, covering the literal "50%" wording and the formula). A new variant fails the audit until reviewed.
5. **Variants.** Xanderghul, Lythazossa and the Ancient One variants each get their own hash-pinned entry on the same gate; Lythazossa's "destroyed" / "remains active" and the Ancient One's "remains conscious" are read as the same effect.
6. **Reaction budget.** It is a free action, so it does not use the creature's reaction for the round. The seam's one-per-round idempotence is keyed to the reaction, so the plan separates free-action defeat cancels from it, letting Undying Myth and Ferocity both run on one drop. Undying Myth runs first, since it prevents the death Ferocity would otherwise answer.
7. **System-defeat fallback.** `maybeRunDeathReactionAfterSystemDefeat` covers Undying Myth too, so damage applied outside the module's seam is still caught.
8. **Players.** Player Mythic Points are untouched; only an NPC with a table entry can use this.
9. **Audit.** The six `statefulResource` rows move to modeled.

## Testing

Offered with 1 or more points and not with 0; spends all points, heals the right amount per shape (odd maximum HP floored), cancels the defeat and leaves the creature standing; a second drop later finds no points and dies normally, and Ferocity is not blocked; Xanderghul, Lythazossa and the Ancient One entries match their own hashes; the system-defeat fallback runs it; the hash pins and audit fixture pass and an unreviewed variant fails the audit.

## Architecture impact

None expected: edits to existing files and one data table.

## Deployment impact

None.

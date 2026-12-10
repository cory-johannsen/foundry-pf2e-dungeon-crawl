# NPC Strike leftovers: Surgical Rend and Sixfold Flurry (#1763)

Refs #1763, stays open as the tracker. Capability ticket from the #1590 screen (unmodeledTarget gap, group J).

**Builds on:** #978 (`multiStrikeVariant`, `executeMultiStrikeVariant` in `scripts/dungeon-combat.mjs`), #933 (the `rend` shape in `scripts/npc-strike-shapes.mjs`), #922 (pre-filled `ChoiceSet`).

## Scope

- **Surgical Rend (Interlocutor):** works as Rend; if the target is a living creature with organs and muscle, it gets a wound. Until restored to maximum Hit Points, Strikes against it deal an additional 1d6 precision damage.
- **Sixfold Flurry (Calikang):** up to two longsword and four fist Strikes, each at a different target, counting toward the multiple attack penalty without increasing it until all are made; for 1 round, a circumstance bonus to AC equal to the Strikes not taken, to a maximum of +4.

## Approaches

1. **Extend `multiStrikeVariant` with limb caps and an "up to" count, one vocabulary entry per legal total (chosen).**
2. A fixed full-count entry taking every reachable Strike. Drops the AC trade-off, half of the text. Rejected.
3. Surgical Rend's wound as a text-only effect, the +1d6 left to the GM. Matches the system but the damage never happens in an NPC's own Strikes. Rejected.

## Design

1. **Sixfold Flurry.** `multiStrikeVariant` gains `limbCaps` (`{longsword: 2, fist: 4}`) and an "up to" count. One vocabulary entry per legal total, from 2 up to the number of distinct targets in reach, capped at 6; Strikes run longswords first, each against a different target, best-ranked targets first. Every Strike rolls at the current multiple attack penalty (`deferredIncrease`), which rises once after all are made. The AC bonus is `max(0, 6 - taken)`, capped at +4, applied through the system's Sixfold Flurry effect with its `ChoiceSet` pre-filled, lasting 1 round. Hungry Flurry and Pull Apart are unchanged.
2. **Surgical Rend, Strike and predicate.** It runs as Rend through the existing `rend` shape. The wound lands only on a living creature with organs and muscle: not undead, not a construct, and not an ooze, plant, fungus, elemental or incorporeal creature. The trait list lives in the entry and is marked for owner review.
3. **Surgical Rend, wound.** The system's Surgical Rend effect goes on the target with its own flag, so it outlives combat. It is removed when the target's HP reaches its maximum (an `updateActor` check) or when the effect is deleted; it stays if the source is defeated.
4. **The 1d6.** A module damage hook adds 1d6 precision to damage against a wounded target, from any attacker. The plan checks which hook reaches PC-rolled Strikes. If none does, the wound half is left out under the completeness rule, Surgical Rend works as plain Rend, and the audit lists the missing part with a ticket.
5. **Safeguards.** Both entries are pinned by `descriptionHash`; the audit fixture fails on a new unreviewed variant; both rows leave the `oneOffRider` group.

## Testing

Sixfold Flurry: per-limb caps, legal totals, different targets, one MAP step after all Strikes, the AC bonus at 2, 4 and 6 Strikes, Hungry Flurry and Pull Apart unchanged. Surgical Rend: the predicate for each excluded trait, wound on a hit, +1d6 from any attacker, removal at maximum HP, persistence after the source is defeated, the fallback when no hook reaches every attacker. The hash pin and the audit fixture.

## Architecture impact

The damage hook may add a file or an import; the plan then refreshes `docs/architecture.md`.

## Deployment impact

None expected. A damage hook is a runtime change, so the plan confirms whether a world reload is needed.

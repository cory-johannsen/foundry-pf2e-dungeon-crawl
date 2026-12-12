# AI NPC breath: Magma Dragons' Pyroclastic Breath as a candidate (#2096)

Refs #2096, stays open as the tracker. Found by worker-3 in #1700 (Volcanic Purge, PR #2095).

**Builds on:** #1700's Volcanic Purge (`scripts/npc-spell-weapon-riders.mjs`, `consumeVolcanicPurge` in `scripts/dungeon-combat.mjs`) and the breath candidate flow (`parseBreathWeaponEffect` in `scripts/agent-candidates.mjs`, `castBreathWeaponAndApplyDamage`).

## Problem

Pyroclastic Breath is not an AI breath candidate, so Volcanic Purge is offered only to Veshumirix, not the Magma Dragons.

## Findings (pf2e 8.7.2)

- All four Magma Dragon texts (Young, Adult, Ancient, Archdragon) write the save as `@Check[reflex|basic|dc:N|options:area-effect]`; `parseBreathWeaponEffect` needs `@Check[reflex|dc:N|basic`, so it returns null for each.
- They deal two damage types, `@Damage[10d6[fire],5d12[bludgeoning]|options:area-damage]`. The parser would read only the first term, and `castBreathWeaponAndApplyDamage` builds a one-type roll from a single formula and type.
- The Tor Linnorm's Pyroclastic Breath already parses (its check is in the expected order). It also has a smoke rider next turn (an extra blast and a Blinded effect) that the module does not model.
- **The rule (PF2e as written):** one basic Reflex save for the whole breath. A success halves and a critical failure doubles each type of damage, and resistances and weaknesses apply per type. The executor already builds a pf2e `DamageRoll` and scales it with `.alter(...)`, which preserves per-type instances, so a two-type roll is the system's own handling, not a new rule.

## Approaches

1. **Extend the parsed effect to a list of damage terms and roll them as one damage roll (chosen).** The system's own handling; the old single-type fields stay for other readers.
2. Special-case the Magma Dragon texts. Fragile and leaves other two-type breaths unparsed. Rejected.

## Design

1. **The parser.** `parseBreathWeaponEffect` accepts the save in either order (`dc:N|basic` or `basic|dc:N`), with `options:` after it, and reads every term of the `@Damage[...]`, returning a `damage` list of formula and type pairs. `damageFormula` and `damageType` stay and hold the first term, so other readers are unchanged.
2. **Two types, one breath.** The executor builds one pf2e damage roll with one instance per term, so the save result scales each type together (half on a success, double on a critical failure, none on a critical success) and resistances and weaknesses apply per type. A one-type breath builds the same roll as today. The plan confirms the formula syntax the system's `DamageRoll` accepts for two types on a live actor (a read-only roll).
3. **The candidate.** The candidate carries the `damage` list through to execution, so the AI's choice and the executor agree. All four Magma Dragon texts count as breath weapons, so they are offered and Volcanic Purge reaches them.
4. **Tor Linnorm.** Unchanged: its first blast keeps working. Its smoke rider is left out: filed by the reporter.
5. **An audit.** A test over every real breath-type action in the pf2e 8.7.2 pack lists which texts now parse and which still return null.

## Testing

Parser: the real text of each Magma Dragon and the Tor Linnorm, a one-type breath unchanged, an unparseable text still null. Executor: a two-type breath halves and doubles each type on the save outcomes and resistances apply per type. Volcanic Purge is offered to a Magma Dragon. Fixtures carry the live shape of an action item's description and its damage roll instances as well as the compendium text. After merge the ticket goes to `verification`: an AI Magma Dragon breathes at the party and each damage type shows.

## Architecture impact

None expected: edits to the parser and the executor.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

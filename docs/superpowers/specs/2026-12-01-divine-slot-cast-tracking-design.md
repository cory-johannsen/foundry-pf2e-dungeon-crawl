# Per-Turn Divine-Slot Cast Tracking and Divine Weapon

**Issue:** #1343 — track, per combatant per turn, when a spell cast finishes using a divine spell slot on that combatant's own turn; needed for the Divine Weapon feat that #991 (PR #1342) deferred.

**Builds on:** `scripts/dungeon-combat.mjs` (`getAgentTurnState`, `setAgentTurnState`, the candidate-execution tail ~L13790 that calls `recordLastAction`, the `entry.cast(...)` helpers ~L9980-10680), `scripts/agent-candidates.mjs` (`initAgentTurnState`, `recordLastAction`, `buildFeatVocabulary`), `scripts/feat-effect-choices.mjs` (#991 self-effect feats with a `ChoiceSet`; Divine Weapon is deliberately absent, see its header), `docs/superpowers/specs/2026-10-09-ai-actor-choice-and-granted-item-effects-design.md` (#991).

**Status:** Draft for owner approval. The scope was decided in a foreground session with the owner on 2026-12-01. Items marked *(my call)* are the specifier's choices and were not discussed.

## Summary

Divine Weapon is a free action, once per turn, triggered by "You finish Casting a Spell using one of your divine spell slots on your turn." The module records no such trigger, so #991 left the feat out even though its weapon `ChoiceSet` resolver exists. This spec adds the trigger as per-turn state on the existing `agentTurnState` combat flag, and switches Divine Weapon on for AI-controlled combatants, offered only after such a cast.

## Goals

- Record, per combatant per turn, that an AI-run cast finished using a divine spell slot.
- Offer Divine Weapon only after that cast, once per turn, as a free action.
- No new storage or cleanup: the field rides the existing turn-scoped flag.

## Non-goals

- Tracking casts made by player characters, and any new `createChatMessage` hook. Player characters can already use Divine Weapon from their own sheet.
- Tracking other cast triggers (non-divine traditions, focus, innate, cantrips).
- Other feats deferred in #991.

## Anti-goals

- Recording a cast that did not actually resolve (a skipped or unperformed candidate).
- Counting a cantrip, focus spell, innate spell, or non-divine cast as a divine slot cast.
- Offering Divine Weapon on a later turn from a stale record.

## Resolved decisions (owner)

1. **Scope:** track the trigger **and** switch Divine Weapon on (not tracking alone).
2. **AI casts only.** Tracking covers casts the module itself runs for AI-controlled combatants.

## Approaches

1. **New field on `agentTurnState`, set at the one candidate-execution tail (chosen).** The flag is already tagged with round and turn, so the field resets each turn and clears with the combat; every AI cast already passes through the tail where `recordLastAction` runs.
2. **A `createChatMessage` hook watching spell-cast messages.** Rejected: covers player casts the owner excluded, is racy with the AI's own cast messages, and duplicates what the execution tail already knows.
3. **Inspect the entry/spell inside each of the ~10 `cast*` helpers.** Rejected: the same logic repeated per helper; one place after execution is enough.

## Design

### State

- `initAgentTurnState()` (`agent-candidates.mjs`) gains `divineSlotCastThisTurn: false`.
- `getAgentTurnState` reads `stored.divineSlotCastThisTurn ?? false`; `setAgentTurnState` writes `turnState.divineSlotCastThisTurn ?? false`. The existing round/turn tagging already invalidates the stored value on a new turn (`currentStoredAgentTurnState`), so no extra reset is needed.

### The classifier

- New pure, exported helper in `agent-candidates.mjs`: `isDivineSlotCast(entry, spell)`. True only when all hold *(my call)*:
  - the casting entry's tradition is `divine` (`entry.system.tradition.value`),
  - the entry is a slot-based type: prepared or spontaneous (not focus, innate, charges, or ritual),
  - the spell is not a cantrip (cantrips use no slot).
- Takes plain data (or objects exposing those fields) so it is testable without Foundry.

### Recording

- At the candidate-execution tail (`dungeon-combat.mjs`, where `recordLastAction` and `setAgentTurnState` run after a performed candidate): when the candidate was a spell cast that actually resolved (the same "performed" test the other branches use; an unperformed candidate returns early through `skipUnperformedFeat`) and `isDivineSlotCast(entry, spell)` is true, set `divineSlotCastThisTurn: true` on the next turn state. It is never set back to false within the turn.
- The entry and spell for a cast candidate are the ones the candidate already carries (`entryId`, `spellId`); the builder resolves them through the same lookups the `cast*` helpers use.

### Offering Divine Weapon

- `feat-effect-choices.mjs`: add the `divine-weapon` action slug to the self-effect feats applied with a choice; remove the "deliberately absent" comment. Its `ownedItems` weapon choice (equipped weapons, non-unarmed) already resolves.
- `buildFeatVocabulary` (`agent-candidates.mjs`) offers the entry only when `turnState.divineSlotCastThisTurn` is true. Once per turn, and as a free action (no action spent, no MAP effect): the builder reuses the existing once-per-turn and free-action handling for self-effect feats and does not invent a new mechanism *(my call)*.
- If the actor has no equipped non-unarmed weapon, the existing resolver finds no legal choice and the feat is not offered, as it behaves for the other `ChoiceSet` feats.

### Cleanup

None new: the flag is turn-scoped and removed with the Combat; the Divine Weapon effect uses #914's existing agent-effect tagging and combat-end cleanup.

## Edge cases

- A divine caster casts a cantrip, then a slot spell: the field is set by the second cast; Divine Weapon is offered after it.
- Two divine slot casts in a turn: the field stays true, Divine Weapon is still offered once.
- A multi-class caster with a divine and an arcane entry: only a cast through the divine slot-based entry counts.
- A cast that fails to resolve (skipped candidate): not recorded.
- A new turn for the same combatant: stored state's round/turn no longer match, so the field reads `false`.

## Testing

Unit tests (pure-function style, alongside the existing `agent-candidates` tests):

- `isDivineSlotCast`: divine prepared and divine spontaneous slot spells are true; cantrip, focus, innate, charges, ritual, and arcane/occult/primal slot casts are false.
- Turn-state round trip: the field defaults `false`, survives set/get, and reads `false` after the round/turn changes.
- Recording: a performed divine slot cast candidate sets the field; an unperformed one and a non-divine one do not.
- `buildFeatVocabulary`: Divine Weapon is absent with `divineSlotCastThisTurn: false` and present with `true`; with it already used this turn, it is not offered again.
- `feat-effect-choices`: `divine-weapon` is in the applied set and its `ownedItems` choice resolves to equipped weapons.

Live check (verification ticket after merge): an AI cleric casts a divine slot spell on its turn; Divine Weapon is then offered and applies to a chosen equipped weapon, costs no action, and is not offered again that turn; after a cantrip or a non-divine cast it is not offered.

## Architecture impact

None. No `scripts/` or `tools/agent-service/` imports are added, removed, or rewired; `docs/architecture.md` is unchanged. The builder confirms with `update-architecture-docs` if the helper placement changes imports.

## Deployment impact

None. Client-side module code only; no container or host needs a rebuild or restart. A world reload picks up the new module version. `module.json` needs a version bump on merge (per CLAUDE.md).

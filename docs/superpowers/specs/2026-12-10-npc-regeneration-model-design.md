# NPC regeneration model and Forced Regeneration (#1671)

Refs #1671, stays open as the tracker. Capability ticket split from #1585 (`docs/superpowers/specs/2026-12-04-stateful-resource-screen-design.md`).

**Builds on:** #1858's requirement predicates (`npcSelfRequirementHolds`), the self-heal path, #1556's `ignored` suspension of fast healing (`docs/superpowers/specs/2026-12-10-turn-to-mist-restrictions-design.md`).

## Scope

The module has no turn-start healing, no regeneration state and no dying cap for regenerating creatures. This spec builds them for NPCs and then offers Forced Regeneration (Troll Guard, Troll King, Misbegotten Troll, Ravenile Rager; 4 rows, 1 action; "Requirements: its regeneration is not currently deactivated / currently active. Effect: regains N HP", 15 to 25). Player-owned characters keep the system's card and apply it by hand.

The PF2e system's regeneration glossary: the creature regains the listed Hit Points at the beginning of its turn; its Dying condition never increases beyond Dying 3 while regeneration is active; if it takes damage of a type listed in the regeneration entry, regeneration deactivates until the end of its next turn, and must be deactivated before the damage is applied.

## Findings

The system's `FastHealing` rule element evaluates itself at turn start (it checks `ignored` and its predicate, resolves the value, rolls `(formula)[healing]`) and posts a chat card in the creature's name. Nothing applies the healing, tracks deactivation or caps dying, and the module has no code for any of it.

## Approaches

1. **The full model, applying the system's own heal card for NPCs, with a direct evaluation as fallback (chosen).**
2. Evaluate the rule elements ourselves from the start. Re-creates the system's rule logic and drifts when it changes; a GM who clicks the system's card would heal twice. Rejected.
3. A minimal state for Forced Regeneration only. A troll could use Forced Regeneration and never regenerate on its own. Rejected.

## Design

1. **Turn-start healing.** A new `scripts/npc-regeneration.mjs` hooks `createChatMessage` and recognizes the `FastHealing` turn-start card for an NPC (by speaker, healing roll and flavor key). It applies the rolled total as healing through the normal heal path and marks the card applied so a click cannot heal twice. The plan confirms the exact card marker in the installed system. If the card cannot be recognized reliably, the fallback evaluates the creature's non-ignored `FastHealing` rule elements directly at turn start. It covers fast healing and regeneration alike and honors `ignored` (#1556).
2. **Deactivation.** A regenerating creature about to take damage of a type in the rule element's `deactivatedBy` gets a `regenerationDeactivated` mark, recorded before the damage is applied and lasting until the end of its next turn. The plan finds the pre-damage hook. While deactivated, the turn-start card is not applied and a line says why.
3. **Dying cap.** While regeneration is active the module's dying handling caps Dying at 3 for that creature. Regeneration deactivated when the damage lands does not cap it.
4. **Predicate.** `regenerationActive` joins the #1858 predicate set, reading the creature's non-ignored regeneration rule element and the deactivation mark.
5. **Forced Regeneration.** A reviewed table entry per creature (healing amount hand-entered and cross-checked against the item's `@Damage[N[healing]]`), pinned by `descriptionHash`, with `regenerationActive` as its requirement, using the existing self-heal path.
6. **Audit.** The four `statefulResource` rows move to modeled; #1585 and #1671 pointers are updated. Other regenerators gain healing automatically.

## Testing

An NPC card heals once and a second click does not; a player-owned card is untouched; an `ignored` rule and a deactivated regeneration are not applied; the mark is set before listed damage and expires at the end of the next turn, unlisted damage does not deactivate; Dying is capped at 3 while active and not while deactivated; Forced Regeneration is offered only when active with the right amount per creature; the direct evaluation fallback heals the same amount; the hash pin and audit fixture pass.

## Architecture impact

A new `scripts/` file; the plan refreshes `docs/architecture.md`.

## Deployment impact

A runtime change with a new hook; the plan confirms whether a world reload is needed.

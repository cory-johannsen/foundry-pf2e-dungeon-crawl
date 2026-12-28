# Making a united companion known to the module's seams, without a combatant (#4113)

Refs #4113, #4015, #4077, #4089, #2960. Date 2026-12-27. Follows `docs/superpowers/specs/2026-12-27-unified-stance-united-companion-design.md` and `docs/superpowers/specs/2026-12-27-defend-our-union-design.md`.

## What was verified

- The refusal is in the system: `EncounterPF2e.createEmbeddedDocuments` (`pf2e.mjs`) drops any combatant whose token's actor is a loot actor or has the `minion` or `eidolon` trait, and tells the user why. `Combat.create` with combatants, or a static `Combatant.createDocuments`, would bypass it; nothing in the module uses either.
- The refusal is deliberate and is kept: the system's Minion trait text says "Your minion acts on your turn in combat, once per turn, when you spend an action to issue it commands." A minion has no initiative or turn of its own, so a combatant would put it in the tracker with its own turn and let the AI loop act for it independently, which contradicts that text.
- The extra action is the lord's Command: Unified Stance's Quickened companion "when Commanded, can use the extra action to Stride or Strike" belongs on the lord's turn.
- Three seams miss a token-only companion (worker-3's read, the dispatcher's note and the verifier's live check on #4015): `combatantOpponents` (`scripts/combat-leaves.mjs:664`, the AI's target pool) lists only `combat.combatants`; `moduleCombatFor` (`scripts/reaction-intercept.mjs:651`) finds no combatant for the hit target, so the reaction collector is never reached for a GM or player hit; `seedRestrictedExtraActions` reads `combat.combatants`.
- The module already has the stand-in: `tokenOnlyPartnerOf` in `scripts/united-companions.mjs` returns `{ id, token, actor, tokenOnly: true }` for the pair.

## Design (owner approved 2026-12-27)

The token-based route, with the system's rule kept; no combatant is created.

1. Reaction seam (unblocks #4089): `moduleCombatFor` falls back to the token's scene. If the damaged token is a united companion (pair flags both ways, #4015's `unitedCompanionOf`) of a combatant in a module combat, it returns that combat with the companion stand-in as `target`. #4089's partner pass then runs with the lord as reactor, so a GM or player hit on the companion reaches Defend Our Union.
2. Extra action: a new lord's-turn candidate "Command the companion", offered when the companion's Unified Stance effect is present and the companion token can Stride toward a foe or has one in reach. Executing it spends one of the lord's actions and runs the companion's Stride or Strike through the stand-in, reusing the extra-action restriction ("Stride or Strike only", once per turn, as #2960's merged seeds do). `seedRestrictedExtraActions` is not touched.
3. AI foes do not target the companion (named limit): `combatantOpponents` stays as it is. Widening the AI target pool to a stand-in touches detection, cover, flanking and targeting code that all assume real combatants and is a far larger change; it is a separate ticket if the owner wants companions attackable by the AI.
4. Stand-in compatibility is a Plan Task 1 check: if the Stride and Strike primitives refuse a stand-in (they may read combatant flags), the Command candidate becomes a named limit and only the reaction seam ships. Both outcomes are acceptable to this spec.

My calls, flagged for the owner: the Command spends a lord action (one action to Command, as the trait text says) in addition to the stance's own action, and the companion acts at most once per turn; the companion Strikes with its own best Strike at variant 0 (it has no turn-based multiple attack penalty of its own), as the reaction Strikes do.

## Left out

AI foes attacking a companion; a companion turn of its own; any other minion in the module (summons, eidolons).

## Plan Task 1 (live, read-only first)

Read what `moduleCombatFor` and `interceptDamage` see for a hit on a minion token, whether the Stride and Strike primitives accept a stand-in, and the live shape of the companion's `restrictedQuickened` effect. No write test (creating a combatant) is needed, because that route is rejected on rules grounds.

## Tests (live-shaped)

A live lord with Unified Stance and a live minion companion with no combatant, in a live combat:

- a GM-driven hit on the companion finds the combat and the lord (#4089's seam);
- a hit on a non-companion minion finds nothing;
- Command is offered with the effect and a foe in reach or Stride range, and not without the effect;
- the Command spends one lord action and the companion acts once;
- the companion's Strike and Stride run through the stand-in;
- `combatantOpponents` still excludes the companion.

## Architecture impact

Extensions in existing modules plus a new candidate; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).

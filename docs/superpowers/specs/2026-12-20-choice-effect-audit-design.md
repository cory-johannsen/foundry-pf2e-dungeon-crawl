# Audit the choice-effect stances and feats hidden from AI characters (#3147)

Refs #3147, #3134, #3146, #2240, #991. Builds on `scripts/combat-primitives.mjs` (`isUnsafeSelfEffect`), `scripts/feat-effect-choices.mjs` (`CHOICE_EFFECT_ALLOWLIST`, PR #3145, not merged when this was written) and `tests/choice-granted-item-effects-coverage.test.mjs`.

## Problem

`isUnsafeSelfEffect` silently drops every self-effect whose linked effect has a `ChoiceSet` and is not on `CHOICE_EFFECT_ALLOWLIST`. That is how Arcane Cascade was hidden from AI characters (#3134). Other stances and feats are probably hidden the same way, with no log.

## What the real data says (pf2e 8.7.2 packs)

- 645 effects carry a `ChoiceSet` or `GrantItem` rule (216 feat effects, 161 spell effects, 252 equipment effects, 16 other). The committed audit `tests/fixtures/choice-granted-item-effects-audit.json` holds 195 rows from pf2e 8.5.0, so it is stale.
- 116 of the 645 are linked from a feat or action. 79 of those have only a `ChoiceSet` (no `GrantItem`) and a duration that is not hours or days, so `isUnsafeSelfEffect` hides them for the choice alone. 49 of the 79 come from feats an AI character could use as an action (1 to 3 actions, or free); the rest are passives and reactions the vocabulary never offers.
- Stances: 14 effects named "Stance:". With a `ChoiceSet` only: Arcane Cascade (allowed by #3134), Intensified Element (already allowed), Assume Earth's Mantle, Devrin's Cunning, Fane's Fourberie, Masquerade of Seasons, Strategist, Thermal Nimbus, Twinned Defense. With a `GrantItem` (a different gate): Bullet Dancer, Defy Hell, Duelist's Form, Golden Erinys, Kaiju.

## Design

This ticket produces the audit and its ratchet, not the per-feat allowlist entries.

1. **A regenerable audit tool** `tools/audit-choice-effects.mjs` (reads `~/pf2e-data` like the other audit tools) classifies every effect by deterministic rules: the hiding reason (`ChoiceSet`, `GrantItem`, duration, no rules), the choice shape (a fixed list of N options, a query over items or weapons, or a list that needs a target), the source (an action feat of 1 to 3 actions or free, a stance, a passive or a reaction) and whether the module already allows it. It writes `tests/fixtures/choice-effects-audit.json`, replacing the stale 8.5.0 fixture (the name `tests/choice-granted-item-effects-coverage.test.mjs` pins is kept or the test is updated with it).
2. **The candidate list** is the 49 action-feat effects plus the stances, each marked one of: `allowed` (Arcane Cascade, Intensified Element, Hunt Runelord, Divine Weapon, Come and Get Me, Unfazed Assessment), `candidate: list` (a fixed list the model can pick from, as #3134), `candidate: query` (needs an item or weapon choice the module must supply), or `out of scope` (passive, reaction, aimed at another creature) with the reason.
3. **The ratchet.** A test fails if a new 8.7.2 effect appears without a status, so the list cannot rot (the pattern of `choice-granted-item-effects-coverage.test.mjs`).
4. **The log the ticket asks for.** Today a hidden feat is silent. When the AI vocabulary is built, a `console.debug` lists once per actor the feats it hid for a choice, with the reason (one line, no chat output).
5. **Per-feat follow-up.** Each `candidate` is its own reviewed entry (read the feat text, decide `allowedChoices` as #3134 did, or a `choicesFrom` where a prior state drives the options as #3146 does), ticketed by the reporter one feat or small group at a time after the audit lands. Nothing is allow-listed by this ticket.

## Left out

Deciding any single feat's allowlist entry; spell and equipment effects with choice sets (the AI vocabulary does not offer them as feat actions); `GrantItem`-only stances (Bullet Dancer, Defy Hell, Duelist's Form, Golden Erinys, Kaiju) beyond listing them with their gate.

## Owner-review points

Whether the audit should also cover spell effects; not recommended (a different offer path). Otherwise this follows the ticket.

## Testing

The tool is deterministic on a fixture slice (a list `ChoiceSet`, a query `ChoiceSet`, a `GrantItem`, an hours duration, a passive); the ratchet test passes on today's data and fails on an added effect; the debug line fires once per actor and names the reason. Fixtures use the live item shape (an effect's `system.rules` as a live document carries them, a feat's `system.actions` and `actionType`), not only the compendium JSON.

## Architecture impact

A new `tools/audit-choice-effects.mjs`; the plan refreshes `docs/architecture.md` if it imports `scripts/`.

## Deployment impact

`tools/`, `tests/` and a small `scripts/` debug line: a world reload after the update. The plan waits for PR #3145 (#3134) to merge.

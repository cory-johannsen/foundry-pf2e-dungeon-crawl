# AI-controlled target of a player's spell rolls its save automatically (#4259)

Refs #4259, #4184, #1391, #1021, #4005. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

Live (ops-verifier, hosted GM-less scratch run): a player cast Frostbite (basic Fortitude save) at an AI-controlled Gold Dragon. The Fortitude button on the card rolled for the player's own selected token; the dragon's save only rolled when the GM client selected the dragon and clicked the same button. A GM-less run has no GM to click. `interceptSpellMessage` (`scripts/reaction-intercept.mjs` ~386) hooks the player's spell-cast card at `preCreateChatMessage` and collects the targets' reactions, but rolls no save.

## What exists

`interceptSpellMessage` reads the player's client's live `game.user.targets`, stamps a reaction commit on the card, and the active GM runs `commitInterceptedSpell` on `createChatMessage`. `rollSaveWithReactions` (`scripts/combat-base-reactions.mjs` ~992) already rolls an AI target's save for an AI caster, with the `area-effect` option (#4005), cover, and Golden Luck and the other save reactions.

## Design

1. **Trigger.** The same cast-card filter as `interceptSpellMessage` (origin is a spell, context `spell-cast`, the caster human-driven in a module combat), only for a spell with `system.defense.save`. A new `createChatMessage` handler runs on the client that already acts for the AI (`isActiveGmClient`, as `commitInterceptedSpell`), once per message id. It never runs on a player's client.
2. **Which client, GM-less.** A hosted GM-less run uses whichever client already runs the AI turns, which is the client that commits #1391 spell reactions. The plan's Task 1 confirms it live (read-only, by the ops-verifier).
3. **Targets.** `preCreateChatMessage` (the player's client, where the targets are live) also stamps the targeted token ids, the DC and the save slug under `flags.<module>`; the handler reads that stamp and does not depend on pf2e's target data. The plan confirms whether pf2e 8.7.2 records the targets on the card and may use that as a fallback.
4. **Who rolls.** Only AI-controlled targets (not excluded from autoplay), alive, with that save. A player-controlled target keeps clicking its own button.
5. **The roll.** `rollSaveWithReactions(combat, caster, target, saveSlug, dc, { spell, area })`: it carries `area-effect` (#4005), cover, and the save reactions. `intercepted` is passed pre-filled with no cancellations, because the card's counterspell-style reactions are already committed by #1391 (no second counteract). The save card posts publicly, as for an AI caster.
6. **Double rolls and pf2e's own button.** The module stamps `flags.<module>.aiSavesRolled` (the target ids) on the card, so a repeated `createChatMessage` or a re-render never rolls twice. pf2e's card button cannot be removed; a later click by a GM rolls a second save as a new message. The module posts one GM-only line, "<target>'s <save> save was rolled automatically; do not click the card's button". A named limit.
7. **Scope.** Spells with a save from a human-driven caster, in GM runs and GM-less runs alike (same client). Not in this ticket: applying the damage or condition from the result (the player's Damage button and the GM apply it as today), saves from other cards (feat or action saves, trap saves), and spells with no save.

## Tests

One roll per AI target, none for a player target or a defeated target; a second `createChatMessage` for the same card rolls nothing; the call carries `area-effect` for an area spell and cover; no second interception; a spell with no save, or a non-module combat, rolls nothing; the handler runs only on the acting client. Fixtures use the live shape: the card flags, `game.user.targets` as a Set of `Token` objects, combatants for unlinked tokens. Live check: a player's Frostbite at an AI Gold Dragon in a hosted GM-less scratch run (the #4184 setup).

## Approaches considered

(a) A `createChatMessage` handler reusing `rollSaveWithReactions` (chosen: same path as an AI caster's saves). (b) Overriding pf2e's card button for AI tokens (rejected: pf2e-internal, fragile). (c) Rolling inside `preCreateChatMessage` on the player's client (rejected: a player client cannot roll for an AI token it does not own).

## Architecture impact

None expected: a handler beside `interceptSpellMessage` calling existing functions; the plan checks the import graph.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

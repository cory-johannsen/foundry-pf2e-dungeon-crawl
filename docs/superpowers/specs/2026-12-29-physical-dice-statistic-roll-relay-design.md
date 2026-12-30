# Physical dice for saves and skill checks: relay the system roll to the player's client (#2863, amendment)

Refs #2863, #2869 (the original spec, `2026-12-18-physical-dice-design.md`). Stays open as the tracker. This amends that
spec's mechanism for rolls pf2e builds itself; everything else in it stands (opt-in, GM Override, timeout, AI actors digital).

## Problem

`rollForActor` sends an UNEVALUATED roll to the player's client, which works for rolls the module builds (flat checks,
caster damage dice; merged). Saves, skill checks and attacks go through `statistic.roll()`; pf2e builds the roll inside
`Check.roll` on whichever client calls it (8.7.2 `pf2e.mjs` ~19354, `allowInteractive = messageMode !== "blind"`). The module
calls it on the GM client (`rollSkillAgainstDc`, `combat-primitives.mjs`; `rollSaveWithReactions`, `combat-base-reactions.mjs`),
so a player's Manual dice configuration never prompts. Source: worker-2's findings on #2863 (2026-12-19).

## Owner decision (2026-12-29)

Option 2: relay the whole system roll to the owner's client for **saves, skill checks and flat checks of player-owned
actors**, through ONE helper. Attack and damage rolls stay digital until the helper is proven live on a second client; a
later slice then adds them (not in this spec's first plan).

## Design

1. `rollStatisticForActor(actor, statisticSlug, args, deps)` in a new leaf `scripts/roll-statistic-for-actor.mjs`
   (imports only `roll-for-actor.mjs` and nothing from the combat files). For an actor with a `physicalRollUserFor` owner it
   sends a request; otherwise (AI actor, offline or opted-out owner, no player owner, blind or secret roll) it calls
   `statistic.roll(args)` locally exactly as today.
2. Request (socket `module.pf2e-dungeon-crawl`, new type `statisticRollRequest`): `{ id, actorUuid, statistic` (`"skill:<slug>"` |
   `"save:<slug>"` | `"perception"`), `dc` (a number), `targetUuid?`, `originUuid?`, `itemUuid?`, `extraRollOptions[]`,
   `modifiers[]` (each `modifier.toObject()`), `rollMode`, `skipDialog: true }`. Only UUIDs and plain data go over the wire.
3. The player's client resolves the UUIDs (`fromUuid`; token actors and world actors are loaded on every client), rebuilds
   the modifiers, and calls the same `statistic.roll(...)`, so Foundry's own dice fulfilment prompts the player's dice.
   Reply: `{ id, degreeOfSuccess, total, natural, messageId }`. The GM reads the card **by `messageId`**, never "the last
   message" (`rollSaveWithReactions` reads the last message's `context.outcome` today; the plan changes that read to the id).
4. The reply, the timeout (default 60 s, minimum 10), the closed dialog, the GM Override and the tracker's "waiting for
   <player>'s dice" line all reuse the existing `PENDING`/`CANCELLED` machinery of `roll-for-actor.mjs`. Any failure falls
   back to ONE local digital `statistic.roll(args)` with the same arguments; a late reply is ignored (the chat line "<player>
   did not answer; ..." already exists).
5. **Any argument that is not a UUID or plain data** (a live item, an actor with no UUID, a modifier that does not
   `toObject`) makes the call run digitally, with one console note naming the site. (My call: never drop an argument.)
6. The card is created on the player's client (`createMessage` true there), so it is player-authored, like a sheet roll. **My
   call (owner may overrule).** The plan checks every `createChatMessage` consumer (`isAiSource`, the save/damage handlers)
   tolerates a player-authored card, and keeps `createMessage:false` callers digital in this slice.
7. Sites in this slice: `rollSkillAgainstDc`, `rollSaveWithReactions`, the flat-check path already on `rollForActor` stays,
   and every other `statistic.roll()` call that rolls a save or skill for a player-owned actor (the plan lists them by grep;
   about 15 sites use `statistic.roll()` or `.damage()` in total, attacks and damage excluded here).
8. Stay digital by design: AI and NPC actors, blind and secret rolls (`allowInteractive:false`), module-internal rolls
   (recharge, durations, ids, shuffles), and any roll pf2e evaluates internally for strikes and spells (later slice).

## Tests

- Pure tests with `deps` (no Foundry): request shape (UUIDs and plain data only), reply read by id, timeout, Override,
  closed dialog, malformed reply, late reply, a non-serialisable argument falls back, AI actor never sends.
- Fixtures in the live shape: the live `actor.uuid`/`token.actor.uuid` strings, `modifier.toObject()` as the system
  emits it, and a statistic's `degreeOfSuccess` as a number 0-3 (check each with a read-only live query).
- Live gate (ops-verifier, a second client with Manual d20): a save and a skill check for the player's character prompt the
  player; Override and timeout fall back; the card reaches the GM code by id; an AI actor's save is unchanged. No slice
  merges as done without this run on both a save and a skill check.

## Non-goals

Attack and damage rolls (a later slice, after the live gate); changing the opt-in setting, the dialog or the timeout.

## Architecture impact

New leaf `scripts/roll-statistic-for-actor.mjs`, imported by `combat-primitives.mjs` and `combat-base-reactions.mjs`: refresh
`docs/architecture.md` prose and the GROUPS list in the same merge.

## Deployment impact

None (module code only).

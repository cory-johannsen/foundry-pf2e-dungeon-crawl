# Offer damage reactions on NPC area, burst, cone and emanation damage (#4236)

Refs #4236, #4189, #3602, #1030, #1887, #2388. Stays open as the tracker. Owner-approved design (2026-12-29), including that the helper serves characters as well as NPC reactors.

## Problem

An NPC reactor with a damage reaction (Iron Command, Archon's Protection) is never offered it when an enemy damages it through a burst, area, cone or emanation ability (e.g. Hurl Javelins!, Lower Spears! from a troop). Only a few paths call `resolveAllyProtection` before applying damage: Strikes (`combat-strike-executors.mjs`, 3 sites), spell attacks (`combat-spell-executors.mjs` ~746), paired shots and the reaction-intercept path; all pass `allowNpc: true` except `combat-three-ranged-strikes.mjs:95`, which passes `allowPlayers` and no `allowNpc`. The module applies damage in about 50 places; everything else goes straight to `actor.applyDamage`.

## RAW

The reaction triggers read "An enemy (within N feet) damages you" (Iron Command, NPC and champion) and "damages your ally" (the protectors). An enemy creature's damage from an ability counts however it is delivered; no text limits the trigger to Strikes.

## Design

1. **One shared helper**, `offerEnemyDamageReactions`, in a new leaf `scripts/damage-reactions.mjs`: it wraps the existing pair (`resolveAllyProtection(..., allowNpc: true)`, then `applyDamageWithProtection`, then the `after` step). Each wired path calls it instead of `actor.applyDamage`; no flag is added in 15 places and `dungeon-combat.mjs` is untouched (#2388).
2. **Which paths change** (decided per pack text and RAW):
   - **Wired** (an enemy creature's ability damage): the NPC save/area/burst/cone/emanation executors (`npc-area-degree-execute`, `smoke-cone-execute`, `npc-strike-save-execute`, `npc-move-save-execute`; the `combat-npc-abilities` sites at ~531, 599, 919/962, 1129, 1271; `giant-ant-army`, `spellshape-extra-targets`), the grab, drain, blood-drain and gnaw appliers, and `combat-three-ranged-strikes` (which gets `allowNpc`). The plan's inventory confirms each.
   - **Not offered:** persistent damage ticks (`persistent-now`; no creature acts at the tick; my call, debatable, flagged); traps and hazards (`trap-combat`, `hazard-reaction-runtime`, `hazard-reset`; not enemy creatures; my call, flagged); environmental damage (critical deck, falls, carry-landing); reaction counter-damage and the reactions' own riders (keeps #1030's no-re-entry rule); healing paths.
3. **Who is offered.** As for Strikes: NPC rows that carry `npcReactor` (Archon's Protection and kin; Iron Command NPC from #4189) and AI-controlled characters; player characters keep the awaitable prompt path with `allowPlayers`. Owner-approved: the helper serves characters too. This changes play: a player champion's Retributive Strike or Iron Command can now be offered on an area hit, as RAW says.
4. **Order.** A protector's resistance lands before the damage; Iron Command and other `after` steps run after, as on a Strike. A troop reactor or attacker reads the whole troop (#3480).
5. **Inventory and guard.** The plan's first task is a verified inventory of every `.applyDamage(` site with its family and decision, kept as a reviewed table in the plan. A scan test (the existing source-pin pattern) fails on an unclassified site, and requires a new damage call in a wired family to use the helper.
6. **Live check.** The #4188 hook forces the foe's choice; the verifier's Skeleton Infantry setup (Hurl Javelins!, Lower Spears!) against the Interrogator (#4189).

## Tests

Each wired path offers Iron Command to an NPC reactor within 15 ft with an NPC attacker; a target out of range is not offered it; persistent, hazard and counter-damage paths are never offered it; the three-ranged-strikes path passes `allowNpc`; protector resistance applies before the damage; the `after` step runs once with several targets; a troop attacker. Fixtures use the live shape (an unlinked NPC actor, `npcReactor` rows, a damage roll).

## Left out

The Strike path (already works); Drustan's area version (#4189); changing what persistent damage or traps do.

## Approaches considered

(a) One shared helper at each NPC-ability damage site (chosen). (b) Intercepting inside `actor.applyDamage` (rejected: the module's own calls pass no item, so the attacker is unknown, #1392). (c) Passing `allowNpc` only where a call already exists (rejected: the area paths have no call at all).

## Architecture impact

One new leaf, `damage-reactions.mjs`, imported by the wired modules; the plan runs `update-architecture-docs`.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

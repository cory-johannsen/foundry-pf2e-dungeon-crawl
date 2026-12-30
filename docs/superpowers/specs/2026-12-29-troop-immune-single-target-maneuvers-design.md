# Troops are immune to single-target maneuvers: Disarm (Success) against a troop (#4276)

Refs #4276, #4191, #3489, #2231, #3488. Stays open as the tracker. Owner-approved design (2026-12-29: option 1, every single-target maneuver).

## Problem

The #4191 live check "Disarm (Success) effect creator against a troop" cannot be driven: a Murxie offers only Strikes, and a Skeleton Infantry troop offers a Disarm maneuver only against a character holding a weapon, never against another troop (verifier, v0.134.720). The ticket asks whether a troop may Disarm a troop at all, and for a creature, setup or scratch fixture hook that drives it.

## Rules (read)

Troop Defenses (pf2e glossary, `PF2E.NPC.Abilities.Glossary.TroopDefenses`): "Troops are typically immune to non-damaging effects that target a single creature, such as a Charm spell or the Demoralize action. An ability that can target 5 or more creatures can target an entire segment ..." Disarm is an Athletics check against one creature and deals no damage, so under the rules as written a troop is typically immune to being Disarmed. Nothing stops a troop from being the Disarmer. The same holds for Trip, Grapple and Shove (each targets one creature, no damage). "Typically" is the glossary's word: the reading here is that it covers every troop in the packs; the plan re-reads the troops for any whose own text says otherwise.

## What exists

`troop-segments.mjs` `singleCreatureNonDamaging` drops `castDebuff`, Demoralize, Battle Medicine, single-target `npcAbility` and the reviewed `npcSelf` families for a troop target (`filterTroopImmune`, wired in `combat-agent-turn.mjs` ~1088 through `dropTroopImmune`). Its header says "the other maneuvers ... stay the GM's call" (#2231). `buildManeuverVocabulary` (`agent-candidates.mjs` ~1255) offers Disarm only when the attacker is eligible and the target `holdsItem` is not false. Why it offers none against a troop is not known; the plan reads it (held-item read on a synthetic actor, eligibility, or size).

## Design (option 1)

1. **Rule.** `singleCreatureNonDamaging` drops every maneuver candidate against a troop target: Disarm, Trip, Grapple, Shove (and Demoralize as before). The header comment is rewritten to record the decision and cite the glossary text. No Strike, damaging spell, area or 5+-target ability changes.
2. **Why no offer today.** Plan task 1 finds the cause of the missing Disarm offer and records it; if it is an incidental filter, the immunity rule makes it moot, and a test pins that the offer is gone for the stated reason.
3. **No fixture hook.** A hook offering Disarm against a troop would test a situation the rules prevent, so none is built. The Disarm (Success) effect creator keeps its `TROOP_EFFECT_VERDICTS` row (`wire`); its reason text is amended to say it is reachable only if a troop lacks the immunity (none in the 163 troops read, to be re-confirmed), and the row stays as a defensive record.
4. **Ticket and verification.** The #4191 item "Disarm (Success) against a troop" is recorded as unreachable by rule with this evidence, for the verifier to close. A troop as the Disarmer is unchanged and stays drivable (its effect lands on a character).
5. **Left out:** other single-target non-damaging kinds not named here (they stay as #3488/#3491 left them).

## Tests

A troop target gets no Disarm, Trip, Grapple or Shove candidate and still gets Strikes; a non-troop target is unchanged; a troop as attacker still offers maneuvers against a non-troop; the verdict row's amended text is pinned. Fixtures use the live shape (a troop actor with `flags.pf2e.troop`, unlinked tokens). Live check: a Skeleton Infantry troop's vocabulary against another troop shows no maneuver.

## Behaviour change (flagged)

The AI no longer tries Trip, Grapple or Shove on troops; earlier these were left to the GM's call (#2231).

## Approaches considered

(1) Immune to every single-target maneuver (chosen: rules as written, consistent). (2) Disarm only (rejected: inconsistent). (3) A fixture hook driving an impossible case (rejected).

## Architecture impact

None expected (edits inside `troop-segments.mjs`; no new imports).

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.

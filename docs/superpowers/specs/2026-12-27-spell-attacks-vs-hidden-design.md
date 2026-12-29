# Offer spell attacks against light-hidden opponents (#4108)

Refs #4108, #4075, #4081, #4107. Stays open as the tracker.

## Intent

RAW (Hidden): a creature targeting a hidden creature "with an attack, spell, or other effect" must first succeed at a DC 11 flat check. #4075 made Strike and the Elemental Blast offerable against an opponent the light model reads as hidden (`lightHiddenOpponents`, total darkness and no darkvision or precise non-visual sense). #4081 and #4107 put the flat check (`lightFlatCheckMisses`, `attackName: "spell attack"`) into every NPC spell-attack executor. What is still missing is the targeting: the spell-attack paths never see a hidden opponent, so the DC 11 case is unreachable.

## Goals / non-goals

- Goal: a spell attack (single `castAttack`, Cascading Ray, Split Shot, Split Hex) can be offered against and executed on a light-hidden opponent, with the flat check rolled first by the code that already rolls it.
- Non-goal: any new flat-check code. Non-goal: the single Elemental Blast not being offered in the dark (worker-1, #4130, merged). Non-goal: area spells (exempt from the check). Non-goal: opponents the stealth matrix holds as hidden, undetected or unnoticed (the existing #4075 named limit).
- Anti-goal: widening the observed-only resolver for executors that roll no flat check; `resolveOpponentForTurn` stays as is for them.

## Design (locate each site by symbol; #2728 moved code, see `tests/fixtures/dungeon-combat-exports.json` `movedTo`)

1. **Candidates.** In `buildCandidateList` (`agent-candidates.mjs`), pass `opponents: [...opponents, ...hiddenOpponents]` to `buildAttackSpellCandidates`, as Strike already gets. Remove the stale "not hiddenOpponents" comment. The hidden summaries carry `visibility: "hidden"`; the candidate summary names the DC 11 flat check the way the Strike summary does. `withinRangeAndSight` is unchanged (the hidden summary carries `hasLineOfSight` and `distanceSquares`).
2. **Single castAttack executor.** In the `castAttack` branch of `applyAgentDecision` (`combat-agent-loop.mjs`), resolve the target with `resolveAttackTargetForTurn` instead of `resolveOpponentForTurn`. `castAttackSpellAndApplyRoll` already rolls the check.
3. **Split Shot / Split Hex.** Pairing is derived from the `castAttack` candidate list (`spellshape-pending.mjs`), so step 1 makes hidden foes pairable. In `spellshape-extra-targets.mjs`, the first target (`castSplitShot`, `castSplitHex`) and the second (`legalSecond`) resolve through `resolveAttackTargetForTurn` (the injected `core.resolveOpponent` default). Each target already gets its own flat check (#4107).
4. **Cascading Ray.** The magus entry builder (`cascadingRay` branch in `combat-leaves-4.mjs`) is fed hidden foes alongside observed ones; the executor (`combat-npc-abilities.mjs`) resolves with `resolveAttackTargetForTurn`. The spec decision on #4107's comment is: **include**, not a named limit, because each executor already rolls the check and the change is the resolver and the pool only.
5. **Doc.** Update the `lightHiddenOpponents` comment ("a spell attack does not, so it is not offered") and the `resolveAttackTargetForTurn` comment ("ONLY the Strike execution calls it") to list the new callers.

Executors that roll no flat check (`cast`, `castDebuff`, area, the rest) keep the observed-only resolver, so a model-supplied id naming a hidden creature is still refused there.

## Named limits and follow-up (my call, flagged for the owner)

- Single-target save-based and debuff spells (`cast`, `castDebuff`) against a hidden or concealed creature roll no flat check and are not offered against hidden ones, though RAW covers "an attack, spell, or other effect". Out of scope here; the reporter is asked to ticket it.
- Stealth-matrix hidden/undetected/unnoticed opponents stay unlisted (#4075).

## Live data shape (plan task 1)

Read, live and read-only: the hidden opponent summary from `hiddenOpponentFacts` (`visibility`, `hasLineOfSight`, `distanceSquares`, `hp`), and the spell candidate's `rangeSquares` check against it. Fixtures give the live shape alongside the compendium shape.

## Tests

Live-shaped fixtures, a caster in total darkness against a foe:
- the ray/attack spell is offered against the hidden foe with the DC 11 note; a failed check spends the action and rolls no attack; a pass rolls it;
- Split Shot and Split Hex pair a hidden primary with an observed second (and the reverse); each target rolls its own check;
- Cascading Ray against a hidden foe rolls the check;
- `cast`/`castDebuff` are still not offered against a hidden foe, and a model-supplied hidden id is refused by them;
- a stealth-matrix hidden foe is still not offered.

## Approaches considered

(a) Builder pool plus resolver swap at the four call sites (chosen: the flat check is already in the executors). (b) A shared "attack-roll target" resolver everywhere (rejected: it would reach executors that roll no check). (c) Named limit for the three #4107 effects (rejected: leaves a flat-checked path unreachable for a one-line change each).

## Architecture impact

None (no new imports; `combat-agent-loop.mjs`, `spellshape-extra-targets.mjs` and `combat-npc-abilities.mjs` already import from `combat-leaves-4.mjs` or receive the resolver).

## Deployment impact

World reload (module scripts only).

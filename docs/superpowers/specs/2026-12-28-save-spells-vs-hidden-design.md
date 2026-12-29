# Flat check and offers for single-target save and debuff spells against concealed/hidden targets (#4132)

Refs #4132, #4108, #4075, #4081, #4107. Stays open as the tracker.

## RAW (pf2e 8.7.2 condition text)

- Hidden: the creature "must succeed at a flat check (DC 11) when targeting you with an attack, spell, or other effect or it fails to affect you. Area effects aren't subject to this flat check."
- Concealed: DC 5, "If the check fails, you aren't affected." Same area exemption.

So single-target save and debuff spells are covered; area spells are not.

## Gap

`cast` (`castSpellAndApplySave`), `castDebuff` (`castDebuffSpellAndApplyCondition`, which may route through `castDebuffViaDegreeRow` / `castSpellDegreeRow`) and `castDualHarm` (`castSpellAndApplySave`) resolve their target with the observed-only `resolveOpponentForTurn` and roll no flat check. Their builders (`buildSpellCandidates`, `buildDebuffSpellCandidates`, the dual-harm builder) get only observed `opponents`. Split Hex's save mode (`isSave` in `spellshape-extra-targets.mjs`) skips the check its attack mode has had since #4107. This mirrors #4108 for spell attacks.

## Design (locate sites by symbol; see `tests/fixtures/dungeon-combat-exports.json` `movedTo`)

1. **Candidates.** `buildCandidateList` passes `[...opponents, ...hiddenOpponents]` to the three builders; summaries carry the DC 11 note as the Strike summary does.
2. **Executors.** The `cast`, `castDebuff` and `castDualHarm` branches (`combat-agent-loop.mjs`) and Split Hex's first and second targets resolve with `resolveAttackTargetForTurn`. Update the stale comments on `resolveAttackTargetForTurn` and `lightHiddenOpponents` to list the new callers.
3. **Flat check.** `lightFlatCheckMisses(combat, combatant, target, { attackName: "spell" })` runs after the cast spends the action and before any save roll. A miss runs no save and applies no damage or condition.
   - `castDebuffViaDegreeRow`: the degree-row route casts and saves inside `castSpellDegreeRow`, so the check needs a hook there that runs after the cast and before the saves. Plan Task 1 reads that function and picks the seam. A spell with a reviewed row must not skip the check.
   - **Result on a miss (my call, flagged):** outcome strings on these paths are save degrees, where "failure" means the target failed its save, so a flat miss must not return "failure". Return the "unaffected" result (the save "success" with nothing applied) and post the chat card `lightFlatCheckMisses` already writes. Plan Task 1 confirms every consumer reads it as no effect.
4. **Named limits.** Area spells (exempt by RAW); stealth-matrix hidden, undetected and unnoticed opponents (#4075); ally-targeted (`castDualHeal`) and self-targeted spells; non-spell effects that target a hidden creature (NPC prose abilities, feat actions): separate surfaces, ticketed through the reporter if the owner wants them.

## Live data shape (plan Task 1)

Read live, read-only: the hidden opponent summary (`visibility`, `hasLineOfSight`, `distanceSquares`) against each builder's range test, and the shape of the degree-row result. Fixtures carry the live shape beside the compendium shape.

## Tests

- A hidden foe is offered a single-target save spell, a debuff and a dual-harm spell with the DC 11 note.
- A failed flat check spends the action, rolls no save and applies nothing; a pass rolls the save normally; a concealed foe rolls DC 5.
- A reviewed-row debuff rolls the check too.
- Split Hex's save mode rolls it per target.
- Area spells, ally-targeted spells and stealth-matrix-hidden foes are unchanged; a model-supplied hidden id is still refused by executors that roll no check.

## Approaches considered

(a) Mirror #4108: builder pool plus resolver swap plus a flat check in the three executors (chosen). (b) One shared wrapper around every targeted-spell executor (rejected: reaches executors that are exempt). (c) A named limit only (rejected: RAW is explicit and the pattern exists).

## Architecture impact

None.

## Deployment impact

World reload (module scripts only).

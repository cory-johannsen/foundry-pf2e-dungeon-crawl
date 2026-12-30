# `applyBasicSaveDamage` callers and their damage-reaction decision (#4318)

`applyBasicSaveDamage` (`scripts/combat-spell-executors.mjs`) offers the damaged creature's enemy damage reactions (#4236) **by default**
when an enemy creature's ability damages a creature on the other side; a caller that must not passes `reactions: false` and a
`// dmg-reaction: <family> <reason>` marker on its line. `tests/damage-reaction-sites-guard.test.mjs` reads this table: a caller in
`scripts/` that is not listed here, a row whose file no longer has that many callers, or a decision that disagrees with the call line fails it.

Rows are the nth call (in file order) of `applyBasicSaveDamage(` or `deps.applyFire(` in a file. The spec's proposed split was confirmed line by line.
RAW basis: a reaction needs a creature damaging a creature on the other side. Strikes, persistent ticks, hazards, terrain and a reaction's own
rider are not that; an enemy creature's ability damage is.

Offer conditions in the funnel (`offersBasicSaveReactions`): not `reactions: false`, the attacker a non-hazard creature combatant in a combat,
the target one of its opponents (`combatantOpponents`, which excludes hazards and honours forces and controlled creatures), and the target
damaged through its own actor (a troop segment keeps the plain call). A same-side, null, hazard or self pairing applies plainly. Any failure inside the
helper falls back to one plain `applyDamage`.

`iwrBypass` mapping: the one-shot `pf2edcIwr` key stays in the damage `args` the funnel builds, so it rides to the helper's final `applyDamage` exactly as
#4305 shipped it for `executeBasicBurst` (the helper's own `iwrAdjustments` option is for the Crush Chitin held-window path, #4263, and is not used here).
The wrapper-down limit (#4294) is unchanged.

| file | n | function | decision | reason |
|---|---|---|---|---|
| blood-engorged.mjs | 1 | executeBloodSpray | wire | a creature's emanation damages its foes |
| bond-lifecycle.mjs | 1 | applyRetaliateRiders | reactions:false counter | the Retaliate bleed is a reaction's own rider |
| combat-npc-abilities.mjs | 1 | applySaveSpellOutcomeMarked | wire | an NPC's cast spell damages its target |
| combat-npc-abilities.mjs | 2 | castAreaSpellAndApplySavesMarked | wire | an NPC's area spell damages its foes (same-side targets apply plainly) |
| combat-spell-executors.mjs | 1 | setOwnEventDeps (applyFullDamage) | wire | a reactor's psyche emanation damages creatures on both sides; the predicate keeps same-side targets plain |
| combat-spell-executors.mjs | 2 | spellInterceptDeps (feedbackDamage) | reactions:false counter | Alter Dweomer's feedback is a reaction's own damage to the caster |
| combat-spell-executors.mjs | 3 | applyRedirectedSpell | reactions:false self | a redirected spell hurts its own caster (null attacker, no foe) |
| combat-spell-executors.mjs | 4 | detonateBlast | wire (pass attacker) | Self-Destruct's blast is the dying creature's own ability; the attacker was null and is now the reactor's combatant when it is still in the combat |
| combat-spell-executors.mjs | 5 | applyErosionAuraTurnStart | wire | an aura bearer damages the creatures in its aura |
| combat-spell-executors.mjs | 6 | rollSharedDamageAndSaves | wire | a mover's shared-roll area damage |
| combat-spell-executors.mjs | 7 | executePointAreaSave | wire | a creature's point-area save |
| combat-spell-executors.mjs | 8 | executeConstrictLike | wire | Constrict damages the creature it holds |
| combat-spell-executors.mjs | 9 | executeLastActionFollowUp | wire | a last-action follow-up area |
| combat-spell-executors.mjs | 10 | castChainSpellAndApplySaves | wire | a chain spell's targets |
| combat-spell-executors.mjs | 11 | castDualAreaAndApplyMarked | wire | a dual-area spell's targets |
| combat-spell-executors.mjs | 12 | castTargetCountSpellAndApplyMarked | wire | a target-count spell's targets |
| combat-spell-executors.mjs | 13 | applyNpcEventHistory | reactions:false counter | a Strike's own damage line offers its reactions through the Strike seam |
| combat-spell-executors.mjs | 14 | applyNpcNearbyCreature (applyBasicSave) | wire | an NPC's nearby-creature rider damages its target |
| combat-spell-executors.mjs | 15 | applyAuraBasicDamage | wire (pass attacker) | an aura-linked ability's basic damage (attacker was null; the caller's combatant is now passed) |
| combat-strike-executors.mjs | 1 | applyBasicSaveDamagePlusCriticalDeath | reactions:false counter | the Pull Apart rider rides the Strike that offered its reactions |
| combat-strike-executors.mjs | 2 | applySpellshapeEffects | wire | a spell's damage |
| conflagration-walk-feat.mjs | 1 | runWhorl | wire | the whorl's emanation damages its foes |
| diabolic-impalement.mjs | 1 | executeDiabolicImpalement | wire | the impale hit damages its victim |
| diabolic-impalement.mjs | 2 | applyImpaleTurnEnd | reactions:false persistent | the impaled creature's end-of-turn damage is persistent, not a new attack |
| hazard-routine-room.mjs | 1 | applyLavaTurnStart | reactions:false hazard | a hazard's room routine |
| hazard-routine-save.mjs | 1 | applyDancingCount | reactions:false hazard | a hazard's save step |
| hazard-routine-save.mjs | 2 | runSaveStep | reactions:false hazard | a hazard's save step |
| lava-surface.mjs | 1 | onLavaTurnStart (applyFire) | reactions:false environment | lava is terrain, not a creature's damage |
| mandible-frenzy.mjs | 1 | executeCostScaledAreaSave | wire | a creature's emanation damages its foes |
| module.mjs | 1 | onCombatAutoResolved (applyFire) | wire | forwards its caller's options; its one caller (lava-surface) passes reactions:false and a null attacker, which applies plainly anyway |
| npc-aura-save.mjs | 1 | runOne | wire | an aura bearer damages the creatures in its aura |
| npc-basic-burst-execute.mjs | 1 | executeBasicBurst | wire | a basic-save burst (#4305); its one-shot immunity key rides in the damage args to the helper |
| npc-basic-burst-execute.mjs | 2 | applySplash | wire | a burst's splash damages its foes |
| pleroma-spheres.mjs | 1 | resolveEntered | wire | a sphere damages the creature that entered it |
| reaction-intercept.mjs | 1 | applyAiSpellDamage | reactions:false counter | a redirected spell is a reaction's own damage |
| swarming-bites.mjs | 1 | applyDegreeResults | wire | a degree's extra damage to its victim |
| swarming-bites.mjs | 2 | executeSwarmingBites | wire | the bite's basic-save damage |
| wall-of-fire-execute.mjs | 1 | hurt | wire | the caster's wall damages the creature passing through it |

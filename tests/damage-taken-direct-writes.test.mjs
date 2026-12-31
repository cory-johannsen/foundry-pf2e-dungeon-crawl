import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';

// #2833 (dispatcher ruling 1): the damage-taken flag is set from `updateActor` with options.damageTaken > 0, which pf2e 8.7.2 fills on a
// direct HP edit only for player-owned actors. Every module write of `system.attributes.hp.value` on a creature is classified here, so a NEW
// write fails this test until it is classified. Only a write that DEALS DAMAGE must record it (share-life's guardian share and the host's
// own share); heals, set-to-0 restorations, put-backs, deaths ("dies" is not damage), HP loss (RAW: not damage) and HP initialisation do not.
const CLASSES = {
  'combat-leaves-3.mjs': [['put-back', 1, 'executeFerocity: stays at 1 HP after the lethal hit (the hit itself went through applyDamage)']],
  'exit-stage.mjs': [['put-back', 1, 'executeExitStage: retains 1 HP after the lethal hit (the hit itself went through applyDamage)']], // #2458
  'npc-trigger-abilities.mjs': [['put-back', 1, 'useNeverFall: remains standing at standHp after the lethal hit']],
  'fated-duel-guards.mjs': [['put-back', 1, 'the duel revert writes the pre-hit HP back']],
  'suspend-soul.mjs': [['put-back', 1, 'the Suspend Soul backstop writes the frozen HP back after a write got through (#2766)']],
  'undying-myth.mjs': [['heal', 1, 'useUndyingMyth: restores HP']],
  'change-characters.mjs': [['heal', 1, 'the mask change heals'], ['put-back', 1, 'restores the pre-heal HP on a failed change']],
  'corpselight-hooks.mjs': [['put-back', 1, 'collapseMergedCorpselight: 1 HP instead of 0'], ['hp-loss', 1, 'wispEndOfTurn: "loses 1 Hit Point" is HP loss, not damage (the code comment says so)']],
  'hp-loss.mjs': [['hp-loss', 1, 'applyHpLoss (#3797): "loses N Hit Points" is HP loss, not damage (RAW), as the corpselight wisp']],
  'scratch-class-builder.mjs': [['init', 1, 'buildCharacter (#4474): a new scratch character is healed from 0 to its derived max once its class items are in (HP initialisation, not damage)']],
  'npc-summon.mjs': [['init', 2, 'summoned actor HP init / adjustment top-up']],
  'hazard-part-state.mjs': [['heal', 1, 'rebuildPart (#3581): a destroyed Telekinetic Swarm Trap cloud is rebuilt at its full HP (a restoration, not damage)']],
  'foundry-api.mjs': [['heal', 1, 'healAndClearConditions']],
  'share-life.mjs': [['put-back+damage', 1, 'host put back to its half (records its share)'], ['deals-damage', 1, "the guardian's share of the damage (records it)"], ['deals-damage', 1, "#2827: the guardian's remainder from the seam (records it through recordDamageTakenFor)"]],
  'curse-hooks.mjs': [['death', 1, 'killActor (#2763): a failed wasting-curse rest save at Drained 5 kills the creature']],
  'combat-strike-executors.mjs': [['death', 1, 'Pull Apart critical failure: the creature dies'], ['death', 1, 'killCombatant (Drain Soul / Trap Soul)']], // #2728 PR 8: both moved here from dungeon-combat.mjs
  'combat-ability-reactions.mjs': [['death', 1, 'Black Apoxia stage 4 killTarget']], // #2728 PR 4: moved here with its host table
};
const WRITE = /"system\.attributes\.hp\.value"\s*:/g;

describe('every direct HP write on a creature is classified', () => {
  it('the scripts/ HP writes are exactly the classified ones', () => {
    const found = {};
    for (const f of readdirSync(new URL('../scripts/', import.meta.url)).filter((n) => n.endsWith('.mjs'))) {
      const n = (readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8').match(WRITE) ?? []).length;
      if (n) found[f] = n;
    }
    const expected = Object.fromEntries(Object.entries(CLASSES).map(([f, rows]) => [f, rows.reduce((a, r) => a + r[1], 0)]));
    expect(found).toEqual(expected);
  });
  it('the sites that deal damage name the recorder (share-life), the others do not need one', () => {
    const src = readFileSync(new URL('../scripts/share-life.mjs', import.meta.url), 'utf8');
    expect(src).toMatch(/recordDamageTakenFor\(ga, split\.guardianTaken\)/);
    expect(src).toMatch(/recordDamageTakenFor\(actor, split\.hostTaken\)/);
  });
});

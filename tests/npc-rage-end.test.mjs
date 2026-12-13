import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  executeNpcSelfCandidate, checkRageEnds, handleRageEffectDeleted, endRagesAtCombatEnd, endRageOnDefeat, runSaveOutcomeTurnStart,
} from '../scripts/dungeon-combat.mjs';
import { realRage, rageScene, installRage, cleanupRage, rechargeAt, MODULE, eidolonScene, persistentCondition } from './helpers/rage-harness.mjs';

// #1668: every way a rage ends goes through one funnel: marker, the rage's own temp HP, Fatigued, cooldown, one line.
let state;
beforeEach(() => { state = installRage(); });
afterEach(cleanupRage);
const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'rage', targetId: null });
const start = async (actorName, abilityName, opts = {}) => {
  const item = realRage(actorName, abilityName);
  const s = rageScene([item], opts);
  const result = await executeNpcSelfCandidate(s.combat, s.combatant, cand(item));
  expect(result.performed).toBe(true);
  state.chat.length = 0;
  return { ...s, item };
};
const lines = () => state.chat.map((m) => m.content);

describe('end conditions', () => {
  it('duration: a minute of world time ends it (marker gone, own temp HP gone, cooldown 10 rounds, one line)', async () => {
    const { combat, combatant, actor, flags } = await start('Recon Scout', 'Rage');
    state.worldTime += 59;
    expect(await checkRageEnds(combat, combatant)).toBeNull();
    expect(actor.effects).toHaveLength(1);
    state.worldTime += 1;
    expect(await checkRageEnds(combat, combatant)).toMatchObject({ entryKey: 'rage|recon-scout' });
    expect(actor.effects).toHaveLength(0);
    expect(actor.system.attributes.hp.temp).toBe(0);
    expect(flags[MODULE].rage).toBeUndefined();
    expect(actor.increaseCondition).not.toHaveBeenCalled();
    expect(rechargeAt(combat, combatant, 'rage')).toBe(combat.round + 10);
    expect(lines()).toEqual([expect.stringMatching(/stops raging/)]);
  });
  it('noPerceivedEnemies: ends when no enemy is detectable, only for an entry that lists it', async () => {
    const a = await start('Recon Scout', 'Rage');
    a.foe.isDefeated = true;
    await checkRageEnds(a.combat, a.combatant);
    expect(a.actor.effects).toHaveLength(0);
    expect(rechargeAt(a.combat, a.combatant, 'rage')).toBe(a.combat.round + 10);
    const b = await start('Horba', 'Tainted Rage');
    b.foe.isDefeated = true;
    expect(await checkRageEnds(b.combat, b.combatant)).toBeNull();
    expect(b.actor.effects).toHaveLength(1);
  });
  it('unconscious: ends (a downed creature is cleaned)', async () => {
    const { combat, combatant, actor } = await start('Recon Scout', 'Rage');
    actor.conditions.push({ slug: 'unconscious' });
    await checkRageEnds(combat, combatant);
    expect(actor.effects).toHaveLength(0);
    expect(actor.system.attributes.hp.temp).toBe(0);
  });
  it('combat end: cleaned, no Fatigued and no cooldown', async () => {
    const { combat, actor, flags, combatant } = await start('Drunken Brawler', 'Drunken Rage');
    await endRagesAtCombatEnd(combat);
    expect(actor.effects).toHaveLength(0);
    expect(actor.system.attributes.hp.temp).toBe(0);
    expect(flags[MODULE].rage).toBeUndefined();
    expect(actor.increaseCondition).not.toHaveBeenCalled();
    expect(rechargeAt(combat, combatant, 'drunken-rage')).toBeNull();
  });
  it('a defeated actor is cleaned without error and gets no marker back', async () => {
    const { actor, flags } = await start('Recon Scout', 'Rage');
    await endRageOnDefeat(actor);
    expect(actor.effects).toHaveLength(0);
    expect(flags[MODULE].rage).toBeUndefined();
  });
});

describe('the turn-start seam', () => {
  it('the start of the creature\'s turn ends a rage whose end condition holds', async () => {
    const { combat, combatant, actor, foe } = await start('Recon Scout', 'Rage');
    combat.combatant = combatant;
    await runSaveOutcomeTurnStart(combat);
    expect(actor.effects).toHaveLength(1);
    foe.isDefeated = true;
    await runSaveOutcomeTurnStart(combat);
    expect(actor.effects).toHaveLength(0);
    expect(lines()).toHaveLength(1);
  });
});

describe('what an exit does', () => {
  it('fatiguedAfter applies Fatigued exactly when the entry says so', async () => {
    const { combat, combatant, actor } = await start('Drunken Brawler', 'Drunken Rage');
    state.worldTime += 60;
    await checkRageEnds(combat, combatant);
    expect(actor.increaseCondition).toHaveBeenCalledWith('fatigued');
    expect(actor.conditions.map((c) => c.slug)).toContain('fatigued');
    expect(actor.effects).toHaveLength(0); // #2703: the text states no duration, so no timed effect (the Fatigued stays until removed)
    expect(rechargeAt(combat, combatant, 'drunken-rage')).toBe(combat.round + 10);
  });
  it("Tempest Rage's cooldown is its rolled 1d10 minutes", async () => {
    const { combat, combatant } = await start('Akki (Level 2)', 'Tempest Rage');
    state.rolls = [40];
    state.worldTime += 60;
    await checkRageEnds(combat, combatant);
    expect(state.rolled).toContain('1d10*10');
    expect(rechargeAt(combat, combatant, 'tempest-rage')).toBe(combat.round + 40);
  });
  it('an entry without a cooldown starts none', async () => {
    const { combat, combatant } = await start('Horba', 'Tainted Rage');
    state.worldTime += 60;
    await checkRageEnds(combat, combatant);
    expect(rechargeAt(combat, combatant, 'tainted-rage')).toBeNull();
  });
  it('leaves a larger foreign temp HP alone and zeroes a smaller one', async () => {
    const big = await start('Recon Scout', 'Rage');
    big.actor.system.attributes.hp.temp = 20;
    state.worldTime += 60;
    await checkRageEnds(big.combat, big.combatant);
    expect(big.actor.system.attributes.hp.temp).toBe(20);
    state.worldTime = 10_000;
    const small = await start('Recon Scout', 'Rage');
    small.actor.system.attributes.hp.temp = 4;
    state.worldTime += 60;
    await checkRageEnds(small.combat, small.combatant);
    expect(small.actor.system.attributes.hp.temp).toBe(0);
  });
  it('a rage that granted nothing (a larger value was already held) leaves the held value', async () => {
    const { combat, combatant, actor } = await start('Recon Scout', 'Rage', { temp: 15 });
    state.worldTime += 60;
    await checkRageEnds(combat, combatant);
    expect(actor.system.attributes.hp.temp).toBe(15);
  });
  it('is idempotent: a second exit does nothing', async () => {
    const { combat, combatant, actor } = await start('Drunken Brawler', 'Drunken Rage');
    state.worldTime += 60;
    await checkRageEnds(combat, combatant);
    await endRageOnDefeat(actor);
    await endRagesAtCombatEnd(combat);
    expect(actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(lines()).toHaveLength(1);
  });
});

describe('the deleteItem hook', () => {
  it('a marker deleted by hand (or expired) ends the rage with its temp HP and cooldown', async () => {
    const { combat, combatant, actor, flags } = await start('Recon Scout', 'Rage');
    const marker = actor.effects[0];
    actor.effects.splice(0, 1);
    await handleRageEffectDeleted(marker);
    expect(flags[MODULE].rage).toBeUndefined();
    expect(actor.system.attributes.hp.temp).toBe(0);
    expect(rechargeAt(combat, combatant, 'rage')).toBe(combat.round + 10);
    expect(lines()).toHaveLength(1);
  });
  it('the deletion our own exit causes is a no-op, as is an unrelated effect', async () => {
    const { combat, combatant, actor } = await start('Recon Scout', 'Rage');
    const marker = actor.effects[0];
    state.worldTime += 60;
    await checkRageEnds(combat, combatant);
    await handleRageEffectDeleted(marker);
    await handleRageEffectDeleted({ type: 'effect', id: 'other', parent: actor });
    await handleRageEffectDeleted({ type: 'feat', id: 'x', parent: actor });
    expect(lines()).toHaveLength(1);
  });
  it('an actor that is itself being deleted is left alone', async () => {
    const { actor, flags } = await start('Recon Scout', 'Rage');
    const marker = actor.effects[0];
    actor._deleting = true;
    await handleRageEffectDeleted(marker);
    expect(flags[MODULE].rage).toBeDefined();
  });
});

// #2260: Scent of Blood ends only by its minute (not by having no enemy to perceive), then Fatigued; the other exits as every rage.
describe('Scent of Blood: how the frenzy ends (#2260)', () => {
  const begin = async () => {
    const item = realRage('Beast Eidolon', 'Scent of Blood');
    const s = eidolonScene({ foeFeet: 25, foeConditions: [persistentCondition('bleed')] });
    expect(await executeNpcSelfCandidate(s.combat, s.combatant, cand(s.item))).toMatchObject({ performed: true });
    state.chat.length = 0;
    return { ...s, item };
  };
  it('is not ended by having no perceived enemies', async () => {
    const s = await begin();
    s.foe.isDefeated = true;
    expect(await checkRageEnds(s.combat, s.combatant)).toBeNull();
    expect(s.actor.effects).toHaveLength(1);
    expect(s.actor.system.attributes.hp.temp).toBe(10);
  });
  it('ends at 60 seconds of world time (not at 59): marker and temp HP gone, then Fatigued, no cooldown', async () => {
    const { combat, combatant, actor, flags } = await begin();
    state.worldTime += 59;
    expect(await checkRageEnds(combat, combatant)).toBeNull();
    expect(actor.increaseCondition).not.toHaveBeenCalled();
    state.worldTime += 1;
    expect(await checkRageEnds(combat, combatant)).toMatchObject({ entryKey: 'scent-of-blood|beast-eidolon' });
    expect(actor.effects).toHaveLength(1); // #2703: the rage marker is gone; what remains is the timed Fatigued
    expect(actor.effects[0].system.duration).toMatchObject({ value: 1, unit: 'minutes' });
    expect(actor.effects[0].system.rules).toMatchObject([{ key: 'GrantItem', inMemoryOnly: true }]);
    expect(actor.system.attributes.hp.temp).toBe(0);
    expect(flags[MODULE].rage).toBeUndefined();
    expect(actor.increaseCondition).not.toHaveBeenCalled();
    expect(rechargeAt(combat, combatant, 'scent-of-blood')).toBeNull();
    expect(lines()).toEqual([expect.stringMatching(/stops raging/)]);
  });
  it('unconscious and death clear it as the shared exit does (Fatigued, as every fatiguedAfter rage); the end of combat clears it with no Fatigued', async () => {
    const a = await begin();
    a.actor.conditions.push({ slug: 'unconscious' });
    await checkRageEnds(a.combat, a.combatant);
    expect(a.actor.effects).toHaveLength(1); // #2703: only the timed Fatigued is left
    expect(a.actor.system.attributes.hp.temp).toBe(0);
    expect(a.actor.increaseCondition).not.toHaveBeenCalled();
    const b = await begin();
    await endRageOnDefeat(b.actor);
    expect(b.actor.effects).toHaveLength(1);
    const c = await begin();
    await endRagesAtCombatEnd(c.combat);
    expect(c.actor.effects).toHaveLength(0);
    expect(c.actor.system.attributes.hp.temp).toBe(0);
    expect(c.actor.increaseCondition).not.toHaveBeenCalled();
  });
});

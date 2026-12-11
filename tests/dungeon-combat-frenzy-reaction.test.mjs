import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resolveReactions, executeOwnEventReaction, getReactionUsed } from '../scripts/dungeon-combat.mjs';
import { emitOwnEvent } from '../scripts/npc-own-event.mjs';
import { reactionItemsFor } from '../scripts/npc-reactions.mjs';
import { realRage, rageScene, installRage, cleanupRage, MODULE } from './helpers/rage-harness.mjs';

// #1669: Blood Frenzy and Poison Frenzy offered as a free decision on the creature's own damage.
let seen;
beforeEach(() => { installRage(); seen = []; });
afterEach(cleanupRage);

const useAnswer = async ({ candidates }) => ({ candidateId: candidates[0].id });
const declineAnswer = async () => ({ candidateId: 'decline' });

/** Emits ownDamageDealt for the scene's creature; `answer(request)` plays the agent service (null: no service). */
async function damage(s, { types = ['bleed'], damaged = 6, answer = useAnswer } = {}) {
  const deps = {
    resolveReactions: (combat, event, execute) => resolveReactions(combat, event, execute, {
      requestDecisionFor: () => (answer ? async (req) => { seen.push(req); return answer(req); } : null),
    }),
    execute: executeOwnEventReaction,
    loadTriggerTable: async () => {},
    distanceFeet: () => 5,
  };
  return emitOwnEvent(s.combat, s.combatant, 'ownDamageDealt', { target: s.foe, damageTypes: types, damaged, outcome: 'success' }, deps);
}
const sea = (name = 'Sea Devil Invader') => realRage(name, 'Blood Frenzy');
const marker = (s) => s.effects.find((e) => e.flags?.[MODULE]?.rage);

describe('the frenzy reaction row', () => {
  it('is a free decision row on ownDamageDealt', () => {
    const { def } = reactionItemsFor({ items: [sea()] }).find((x) => x.def.id === 'frenzy');
    expect(def).toMatchObject({ kind: 'frenzy', triggers: ['ownDamageDealt'], free: true, decision: true });
    expect(reactionItemsFor({ items: [realRage('Poison Eater', 'Poison Frenzy')] }).some((x) => x.def.id === 'frenzy')).toBe(true);
  });
});

describe('Blood Frenzy offers', () => {
  it('is offered after bleed damage to a living creature, as Use and Decline with the costs and benefits', async () => {
    const s = rageScene([sea()]);
    await damage(s, { answer: declineAnswer });
    expect(seen).toHaveLength(1);
    expect(seen[0].candidates.map((c) => c.id)).toEqual(['reaction:frenzy:c1', 'decline']);
    expect(seen[0].candidates[0].summary).toBe(
      'Use Blood Frenzy: +1 attack and +4 damage with claws and jaws, 11 temporary HP for 1 minute; costs -2 AC, you cannot stop it, and you are Fatigued after',
    );
    expect(marker(s)).toBeUndefined();
  });
  it("the Bunyip's summary names no stop or Fatigued cost", async () => {
    const s = rageScene([realRage('Bunyip', 'Blood Frenzy')]);
    await damage(s, { answer: declineAnswer });
    expect(seen[0].candidates[0].summary).toBe('Use Blood Frenzy: +4 damage with jaws, 8 temporary HP for 1 minute; costs -2 AC');
  });
  it.each([
    ['fire damage', { types: ['fire'] }],
    ['slashing damage', { types: ['slashing'] }],
    ['no damage types', { types: [] }],
    ['no damage taken', { damaged: 0 }],
  ])('is not offered for %s', async (_n, opts) => {
    const s = rageScene([sea()]);
    await damage(s, opts);
    expect(seen).toEqual([]);
    expect(marker(s)).toBeUndefined();
  });
  it.each(['construct', 'undead'])('is not offered against a %s (not living)', async (trait) => {
    const s = rageScene([sea()]);
    s.foe.actor.system.traits = { value: [trait] };
    await damage(s);
    expect(seen).toEqual([]);
  });
  it('is not offered while Fatigued or already frenzied, and not twice', async () => {
    const a = rageScene([sea()]);
    a.actor.conditions.push({ slug: 'fatigued' });
    await damage(a);
    expect(seen).toEqual([]);
    const b = rageScene([sea()]);
    b.flags[MODULE] = { rage: { entryKey: 'blood-frenzy|sea-devil-invader', markerId: 'x' } };
    await damage(b);
    expect(seen).toEqual([]);
    const c = rageScene([sea()]);
    await damage(c);
    expect(c.effects).toHaveLength(1);
    seen = [];
    await damage(c);
    expect(seen).toEqual([]);
    expect(c.effects).toHaveLength(1);
  });
  it('is not offered to a creature whose Blood Frenzy text is not reviewed', async () => {
    const item = sea();
    item.system.description.value += ' Extra.';
    const s = rageScene([item]);
    await damage(s);
    expect(seen).toEqual([]);
  });
});

describe('taking, declining, failing', () => {
  it('an accept starts exactly one frenzy with the entry numbers and leaves the reaction unused', async () => {
    const s = rageScene([sea()], { temp: 3 });
    const ran = await damage(s);
    expect(ran).toHaveLength(1);
    expect(ran[0].decision.source).toBe('model');
    expect(s.effects).toHaveLength(1);
    const m = marker(s);
    expect(m.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(m.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'ac', type: 'status', value: -2, slug: 'module-rage' });
    expect(m.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'claw-damage', type: 'status', value: 4, slug: 'module-rage' });
    expect(s.actor.system.attributes.hp.temp).toBe(11);
    expect(s.flags[MODULE].rage).toMatchObject({ entryKey: 'blood-frenzy|sea-devil-invader', grantedTo: 11 });
    expect(getReactionUsed(s.combat, s.combatant.id, s.combat.round)).toBeFalsy();
  });
  it('keeps a larger existing temp HP value', async () => {
    const s = rageScene([sea()], { temp: 20 });
    await damage(s);
    expect(s.actor.system.attributes.hp.temp).toBe(20);
    expect(s.flags[MODULE].rage.grantedTo).toBe(0);
  });
  it.each([
    ['a decline', declineAnswer],
    ['an unknown answer', async () => ({ candidateId: 'reaction:nope:c1' })],
    ['a null answer', async () => null],
    ['an error', async () => { throw new Error('boom'); }],
    ['no agent service', null],
  ])('%s starts nothing and leaves the reaction available', async (_n, answer) => {
    const s = rageScene([sea()]);
    await damage(s, { answer });
    expect(s.effects).toHaveLength(0);
    expect(s.actor.system.attributes.hp.temp).toBe(0);
    expect(s.flags[MODULE]?.rage).toBeUndefined();
    expect(getReactionUsed(s.combat, s.combatant.id, s.combat.round)).toBeFalsy();
  });
  it('re-checks at execution: Fatigued between the offer and the answer starts nothing', async () => {
    const s = rageScene([sea()]);
    await damage(s, { answer: async (req) => { s.actor.conditions.push({ slug: 'fatigued' }); return useAnswer(req); } });
    expect(s.effects).toHaveLength(0);
  });
  it('a failed marker creation changes nothing', async () => {
    const s = rageScene([sea()]);
    s.actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error('boom'));
    await damage(s);
    expect(s.effects).toHaveLength(0);
    expect(s.actor.system.attributes.hp.temp).toBe(0);
  });
});

describe('Poison Frenzy', () => {
  const eater = () => realRage('Poison Eater', 'Poison Frenzy');
  it('is offered after any damage dealt while Consume Poison is on', async () => {
    const s = rageScene([eater()]);
    s.actor.rollOptions = { all: { 'consume-poison': true } };
    await damage(s, { types: ['slashing'] });
    expect(seen).toHaveLength(1);
    expect(seen[0].candidates[0].summary).toBe(
      'Use Poison Frenzy: +1 attack and +4 damage with melee Strikes, 20 temporary HP for 1 minute; costs -2 AC, you cannot stop it, and you are Fatigued after',
    );
    expect(s.actor.system.attributes.hp.temp).toBe(20);
    expect(s.effects).toHaveLength(1);
  });
  it('is not offered while Consume Poison is off or absent', async () => {
    const off = rageScene([eater()]);
    off.actor.rollOptions = { all: { 'consume-poison': false } };
    await damage(off, { types: ['poison'] });
    const absent = rageScene([eater()]);
    await damage(absent, { types: ['poison'] });
    expect(seen).toEqual([]);
  });
});

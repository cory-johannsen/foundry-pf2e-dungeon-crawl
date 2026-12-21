import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chantApplies, runChantRider, CHANT_EFFECT_UUID, CHANT_EFFECT_NAME, resetChantTurns } from '../scripts/chant-rider.mjs';
import { beginOwnDamage, applyTrackedDamage, finishOwnDamage } from '../scripts/npc-own-event.mjs';
import { executeNpcSelfCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { setOwnStateTable, LEFT_OUT } from '../scripts/npc-own-state.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { TABLE, realItem, world, actorOf, installEffectDocs } from './helpers/own-state-world.mjs';

// #3271: Chant of Dominance (Orc Skullcrushers, pf2e 8.7.2): "Any creature damaged by the skullcrushers this turn also takes 1d6 persistent spirit
// damage." The linked effect's own rule (a DamageDice on selector `inline-damage`) is inert for the module's own damage rolls, so a rider does it: while
// the Chant effect is live on the attacking segment, a creature that really loses Hit Points (temporary Hit Points absorbing it does not count) takes
// 1d6 persistent spirit once per turn, whichever segment damaged it.
// LIVE SHAPES: a troop's `combatant.tokens` is ONE entry and the other segments are `actor.otherSegments` (#3445); the tracked damage from
// `beginOwnDamage` / `applyTrackedDamage` carries `hpBefore` (HP + temp) and, new here, `hpValueBefore` / `hpLost` (Hit Points only); an effect item's source is
// `sourceId` / `_stats.compendiumSource`.
// UNVERIFIED LIVE (plan Task 3 Step 1, the ops-verifier's read-only query): a zz target with temporary Hit Points reports Hit Points lost excluding the temp HP.
beforeEach(() => { installGlobals(); installEffectDocs(); setOwnStateTable(TABLE); resetChantTurns(); });
afterEach(() => { setOwnStateTable(null); vi.restoreAllMocks(); });

const chantEffect = (over = {}) => ({ id: 'ch', name: CHANT_EFFECT_NAME, sourceId: CHANT_EFFECT_UUID, ...over });
const attacker = (effects = [chantEffect()]) => ({ id: 'c1', actor: { id: 'a1', itemTypes: { effect: effects } } });
const target = (id = 't1') => ({ id, isDefeated: false, token: { id: `tok${id}` }, actor: { id: `ta${id}` } });
const combatAt = (round = 1, turn = 0, id = 'cb1') => ({ id, round, turn });

describe('chantApplies', () => {
  it('is true when the attacking segment carries the Chant effect, matched by source or by name', () => {
    expect(chantApplies(attacker())).toBe(true);
    expect(chantApplies(attacker([chantEffect({ sourceId: undefined, _stats: { compendiumSource: CHANT_EFFECT_UUID } })]))).toBe(true);
    expect(chantApplies(attacker([chantEffect({ sourceId: null })]))).toBe(true);
  });
  it('is false with no Chant effect, another effect, or an unreadable attacker', () => {
    expect(chantApplies(attacker([]))).toBe(false);
    expect(chantApplies(attacker([{ id: 'x', name: 'Effect: Close Ranks', sourceId: 'Compendium.pf2e.bestiary-effects.Item.aYd6QDPx7qdo1Zju' }]))).toBe(false);
    expect(chantApplies(null)).toBe(false);
    expect(chantApplies({ actor: {} })).toBe(false);
  });
});

describe('runChantRider', () => {
  const deps = () => ({ applyPersistent: vi.fn(async () => true) });
  it('applies 1d6 persistent spirit once to a creature that lost Hit Points, and says so', async () => {
    const d = deps(), t = target();
    expect(await runChantRider(combatAt(), attacker(), t, 5, d)).toBe(true);
    expect(d.applyPersistent).toHaveBeenCalledTimes(1);
    expect(d.applyPersistent).toHaveBeenCalledWith(t, { formula: '1d6', damageType: 'spirit' });
  });
  it('two hits in one turn (from any segment) apply one; the next turn and the next round apply again; another creature is separate', async () => {
    const d = deps(), t = target();
    await runChantRider(combatAt(1, 0), attacker(), t, 3, d);
    expect(await runChantRider(combatAt(1, 0), attacker(), t, 4, d)).toBe(false);
    expect(d.applyPersistent).toHaveBeenCalledTimes(1);
    expect(await runChantRider(combatAt(1, 0), attacker(), target('t2'), 4, d)).toBe(true);
    expect(await runChantRider(combatAt(2, 0), attacker(), t, 3, d)).toBe(true);
    expect(d.applyPersistent).toHaveBeenCalledTimes(3);
  });
  it.each([[0], [-1], [NaN], [undefined]])('no Hit Points lost (%s) applies nothing and does not use up the turn', async (lost) => {
    const d = deps(), t = target();
    expect(await runChantRider(combatAt(), attacker(), t, lost, d)).toBe(false);
    expect(await runChantRider(combatAt(), attacker(), t, 2, d)).toBe(true);
  });
  it('no Chant effect on the attacking segment applies nothing (immune actor: the effect was never made), without an error', async () => {
    const d = deps();
    expect(await runChantRider(combatAt(), attacker([]), target(), 5, d)).toBe(false);
    expect(d.applyPersistent).not.toHaveBeenCalled();
  });
  it('a defeated target, a missing target and a missing combat apply nothing', async () => {
    const d = deps();
    expect(await runChantRider(combatAt(), attacker(), { ...target(), isDefeated: true }, 5, d)).toBe(false);
    expect(await runChantRider(combatAt(), attacker(), null, 5, d)).toBe(false);
    expect(await runChantRider(null, attacker(), target(), 5, d)).toBe(false);
  });
  it('a throwing or failing applier never escapes, is logged, and does not use up the turn', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = target();
    const bad = { applyPersistent: vi.fn(async () => { throw new Error('boom'); }) };
    expect(await runChantRider(combatAt(), attacker(), t, 5, bad)).toBe(false);
    expect(console.error).toHaveBeenCalled();
    expect(await runChantRider(combatAt(), attacker(), t, 5, { applyPersistent: async () => false })).toBe(false);
    expect(await runChantRider(combatAt(), attacker(), t, 5, deps())).toBe(true);
  });
  it('the default applier rolls the persistent damage through the actor (a DamageRoll [persistent,spirit], outcome success)', async () => {
    const roll = { evaluate: vi.fn(async () => {}) };
    const DamageRoll = vi.fn(function (f) { Object.assign(this, roll, { formula: f }); });
    DamageRoll.prototype.evaluate = roll.evaluate;
    globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
    const t = target(); t.actor.applyDamage = vi.fn(async () => {});
    expect(await runChantRider(combatAt(), attacker(), t, 5)).toBe(true);
    expect(DamageRoll.mock.calls[0][0]).toBe('1d6[persistent,spirit]');
    expect(t.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ token: t.token, outcome: 'success' }));
    delete globalThis.CONFIG;
  });
});

describe('the damage seam: Hit Points lost, not temporary Hit Points', () => {
  const hit = async (hp, temp, dmg, atk) => {
    const t = { id: 't1', isDefeated: false, token: { id: 'tk' }, actor: { id: 'ta', system: { attributes: { hp: { value: hp, temp } } }, applyDamage: vi.fn(async () => {}) } };
    const combat = { ...combatAt(), combatants: [] };
    const tracked = beginOwnDamage({ ...atk, parent: combat }, t, { damageTypes: ['bludgeoning'], kind: 'save' });
    await applyTrackedDamage(tracked, async () => {
      const h = t.actor.system.attributes.hp;
      const fromTemp = Math.min(h.temp, dmg);
      h.temp -= fromTemp;
      h.value -= dmg - fromTemp;
    });
    return { tracked, t, combat };
  };
  it('records the Hit Points lost apart from the pool: temp Hit Points absorbing the damage lose none', async () => {
    const { tracked } = await hit(20, 10, 6, attacker());
    expect(tracked.damaged).toBe(6); // the pool lost 6 (existing meaning, unchanged)
    expect(tracked.hpLost).toBe(0);
    const b = await hit(20, 4, 6, attacker());
    expect(b.tracked.hpLost).toBe(2);
  });
  it('finishOwnDamage runs the rider with the Hit Points lost: a real loss gets the persistent damage, a temp-absorbed hit does not', async () => {
    const chant = vi.fn(async () => true);
    const real = await hit(20, 0, 5, attacker());
    await finishOwnDamage(real.combat, real.tracked, 'failure', { loadTriggerTable: async () => {}, resolveReactions: async () => [], chantRider: chant });
    expect(chant).toHaveBeenCalledTimes(1);
    expect(chant).toHaveBeenCalledWith(real.combat, real.tracked.attacker, real.t, 5);
    chant.mockClear();
    const absorbed = await hit(20, 10, 5, attacker());
    await finishOwnDamage(absorbed.combat, absorbed.tracked, 'failure', { loadTriggerTable: async () => {}, resolveReactions: async () => [], chantRider: chant });
    expect(chant).not.toHaveBeenCalled();
  });
  it('a throwing rider never stops the own-damage events', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const real = await hit(20, 0, 5, attacker());
    await expect(finishOwnDamage(real.combat, real.tracked, 'failure', { loadTriggerTable: async () => {}, resolveReactions: async () => [], chantRider: async () => { throw new Error('x'); } })).resolves.toBeUndefined();
  });
});

describe('Chant of Dominance is offered and puts its effect on every segment (#3445 funnel)', () => {
  const troop = (n = 4) => {
    const item = realItem('Chant of Dominance');
    const w = world({ items: [item] });
    w.actor.system.traits.value = ['orc', 'humanoid', 'troop'];
    w.actor.system.attributes.immunities = [];
    w.npc.token.id = 'tk0'; w.npc.token.actor = w.actor;
    const others = [];
    for (let i = 1; i < n; i++) {
      const a = actorOf({ items: [] });
      a.id = `a${i + 1}`; a.uuid = `Scene.s.Token.tk${i}.Actor.a${i + 1}`;
      a.system.traits.value = ['orc', 'humanoid', 'troop'];
      others.push(a);
    }
    w.npc.tokens = [w.npc.token]; // LIVE: ONE entry
    w.actor.otherSegments = others;
    return { w, item, others };
  };
  it('the row exists, the LEFT_OUT row is gone, and the real item is offered at one action', async () => {
    expect(LEFT_OUT.find((l) => l.name === 'Chant of Dominance')).toBeUndefined();
    const t = troop();
    const out = await computeNpcSelfEntries(t.w.combat, t.w.npc, 3);
    expect(out).toEqual([expect.objectContaining({ itemId: t.item.id, name: 'Chant of Dominance', family: 'ownState', cost: 1 })]);
  });
  it('using it creates Effect: Chant of Dominance on the own actor and every other segment; it is not offered again while live', async () => {
    const t = troop();
    const [entry] = await computeNpcSelfEntries(t.w.combat, t.w.npc, 3);
    expect(await executeNpcSelfCandidate(t.w.combat, t.w.npc, { type: 'npcSelf', family: entry.family, itemId: t.item.id, targetId: null })).toMatchObject({ performed: true });
    for (const a of [t.w.actor, ...t.others]) {
      expect(a.created).toHaveLength(1);
      expect(a.created[0].system.rules).toEqual([{ category: 'persistent', damageType: 'spirit', diceNumber: 1, dieSize: 'd6', key: 'DamageDice', selector: 'inline-damage' }]);
    }
  });
});

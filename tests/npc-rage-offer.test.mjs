import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { realRage, rageScene, installRage, cleanupRage, rechargeAt, MODULE, eidolonScene, addCreature, persistentCondition, collectionOf, eidolonSenses } from './helpers/rage-harness.mjs';

// #1668: offering and starting a rage, on the real pf2e item texts.
let state;
beforeEach(() => { state = installRage(); });
afterEach(cleanupRage);
const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'rage', targetId: null });
const scout = () => realRage('Recon Scout', 'Rage');
const markerOf = (actor) => actor.effects.find((e) => e.flags?.[MODULE]?.rage);
const rageEntries = (entries) => entries.filter((e) => e.family === 'rage');

describe('parsing', () => {
  it('a table entry parses as the rage family; a changed text and a different action count do not', () => {
    expect(parseSelfAbility(scout())).toMatchObject({ family: 'rage', cost: 1, params: { entryKey: 'rage|recon-scout' } });
    const changed = scout();
    changed.system.description.value += ' Extra.';
    expect(parseSelfAbility(changed)).toBeNull();
    const twoActions = scout();
    twoActions.system.actions = { value: 2 };
    expect(parseSelfAbility(twoActions)).toBeNull();
    expect(parseSelfAbility(realRage('Armag Twice-Born', "Armag's Rage"))).toMatchObject({ family: 'rage', cost: 0 });
  });
});

describe('offering', () => {
  it('offers Rage once to a creature that is not fatigued, with a deterministic summary', async () => {
    const { combat, combatant } = rageScene([scout()]);
    const entries = rageEntries(await computeNpcSelfEntries(combat, combatant, 3));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: 'rage', cost: 1, name: 'Rage', targetId: null, entryKey: 'rage|recon-scout' });
    expect(entries[0].summary).toMatch(/9 temporary HP/);
    expect(entries[0].summary).toMatch(/-1 AC/);
    expect(await computeNpcSelfEntries(combat, combatant, 0)).toEqual([]);
  });
  it('is not offered when Fatigued, on cooldown, while a rage lives, or when no enemy can be perceived', async () => {
    const a = rageScene([scout()]);
    a.actor.conditions.push({ slug: 'fatigued' });
    expect(rageEntries(await computeNpcSelfEntries(a.combat, a.combatant, 3))).toEqual([]);
    const b = rageScene([scout()]);
    b.combat.combatFlags[`${MODULE}.abilityRecharge`] = { [b.combatant.id]: { rage: { availableAtRound: b.combat.round + 5 } } };
    expect(rageEntries(await computeNpcSelfEntries(b.combat, b.combatant, 3))).toEqual([]);
    const c = rageScene([scout()]);
    c.flags[MODULE] = { rage: { entryKey: 'rage|recon-scout', markerId: 'x' } };
    expect(rageEntries(await computeNpcSelfEntries(c.combat, c.combatant, 3))).toEqual([]);
    const d = rageScene([scout()]);
    d.foe.isDefeated = true;
    expect(rageEntries(await computeNpcSelfEntries(d.combat, d.combatant, 3))).toEqual([]);
  });
  it('a rage that does not end when enemies vanish (Tainted Rage) is offered with none perceivable', async () => {
    const d = rageScene([realRage('Horba', 'Tainted Rage')]);
    d.foe.isDefeated = true;
    expect(rageEntries(await computeNpcSelfEntries(d.combat, d.combatant, 3))).toHaveLength(1);
  });
  it('is not offered when the item text no longer matches its hash', async () => {
    const item = scout();
    item.system.description.value = item.system.description.value.replace('9 temporary', '90 temporary');
    const { combat, combatant } = rageScene([item]);
    expect(rageEntries(await computeNpcSelfEntries(combat, combatant, 3))).toEqual([]);
  });
  it('Renewed Vigor is offered only while it would raise the temp HP', async () => {
    const low = rageScene([realRage('Zashathal Head-Taker', 'Renewed Vigor')], { temp: 4 });
    expect(rageEntries(await computeNpcSelfEntries(low.combat, low.combatant, 3))).toHaveLength(1);
    const high = rageScene([realRage('Zashathal Head-Taker', 'Renewed Vigor')], { temp: 15 });
    expect(rageEntries(await computeNpcSelfEntries(high.combat, high.combatant, 3))).toEqual([]);
  });
});

describe('starting a rage', () => {
  it('grants the temp HP, creates one module-rage marker with the entry rules and 60 s, records it and does not start the cooldown', async () => {
    const item = scout();
    const { combat, combatant, actor, flags } = rageScene([item], { temp: 0 });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(result).toMatchObject({ performed: true });
    expect(actor.system.attributes.hp.temp).toBe(9);
    const marker = markerOf(actor);
    expect(actor.effects).toHaveLength(1);
    expect(marker.system.slug).toBe('module-rage');
    expect(marker.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(marker.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'ac', type: 'untyped', value: -1, slug: 'module-rage' });
    expect(marker.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'melee-strike-damage', type: 'untyped', value: 8, slug: 'module-rage' });
    expect(marker.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'land-speed', type: 'status', value: 10, slug: 'module-rage' });
    expect(JSON.stringify(marker.system.rules)).not.toMatch(/self:effect:rage/);
    expect(flags[MODULE].rage).toMatchObject({ entryKey: 'rage|recon-scout', itemId: item.id, grantedTo: 9, markerId: marker.id, startedRound: combat.round });
    expect(marker.flags[MODULE].rage).toMatchObject({ entryKey: 'rage|recon-scout', grantedTo: 9 });
    expect(rechargeAt(combat, combatant, 'rage')).toBeNull();
    expect(item.toMessage).toHaveBeenCalled();
  });
  it('keeps a larger existing temp HP and records that the rage granted none', async () => {
    const item = scout();
    const { combat, combatant, actor, flags } = rageScene([item], { temp: 15 });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(actor.system.attributes.hp.temp).toBe(15);
    expect(flags[MODULE].rage.grantedTo).toBe(0);
  });
  it('takes level plus Constitution from a formula entry', async () => {
    const item = realRage('Charau-ka Butcher', 'Rage');
    const { combat, combatant, actor } = rageScene([item], { level: 6, con: 3 });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(actor.system.attributes.hp.temp).toBe(9);
  });
  it('a failed marker creation leaves the temp HP unchanged and performs nothing', async () => {
    const item = scout();
    const { combat, combatant, actor, flags } = rageScene([item], { temp: 2 });
    actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error('boom'));
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(result).toEqual({ performed: false });
    expect(actor.system.attributes.hp.temp).toBe(2);
    expect(flags[MODULE]?.rage).toBeUndefined();
    expect(actor.effects).toHaveLength(0);
  });
  it('refuses a second rage while one lives and one while Fatigued', async () => {
    const item = scout();
    const { combat, combatant, actor } = rageScene([item]);
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    const other = rageScene([scout()]);
    other.actor.conditions.push({ slug: 'fatigued' });
    expect(await executeNpcSelfCandidate(other.combat, other.combatant, cand(other.actor.items[0]))).toEqual({ performed: false });
    expect(actor.effects).toHaveLength(1);
  });
  it('Renewed Vigor grants 12 temp HP only: no marker, no record, no cooldown', async () => {
    const item = realRage('Zashathal Head-Taker', 'Renewed Vigor');
    const { combat, combatant, actor, flags } = rageScene([item], { temp: 3 });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(result).toMatchObject({ performed: true });
    expect(actor.system.attributes.hp.temp).toBe(12);
    expect(actor.effects).toHaveLength(0);
    expect(flags[MODULE]?.rage).toBeUndefined();
    expect(rechargeAt(combat, combatant, 'renewed-vigor')).toBeNull();
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
  });
});

// #2260: Scent of Blood through the real offer and execution paths (computeNpcSelfEntries / executeNpcSelfCandidate), on the
// real Beast Eidolon item, its real senses and the real persistent-damage condition item.
describe('Scent of Blood: offering (#2260)', () => {
  const scentEntries = async (s) => rageEntries(await computeNpcSelfEntries(s.combat, s.combatant, 3));
  const KEY = 'scent-of-blood|beast-eidolon';

  it('parses as the rage family at one action', () => {
    expect(parseSelfAbility(realRage('Beast Eidolon', 'Scent of Blood'))).toMatchObject({ family: 'rage', cost: 1, params: { entryKey: KEY } });
  });
  it('is offered with a bleeding enemy inside the eidolon\'s own scent range, with a summary that says Off-Guard', async () => {
    const s = eidolonScene({ foeFeet: 25, foeConditions: [persistentCondition('bleed')] });
    const entries = await scentEntries(s);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: 'rage', cost: 1, name: 'Scent of Blood', targetId: null, entryKey: KEY });
    expect(entries[0].summary).toMatch(/10 temporary HP/);
    expect(entries[0].summary).toMatch(/off-guard/i);
    expect(await computeNpcSelfEntries(s.combat, s.combatant, 0)).toEqual([]);
  });
  it('the range edge: 30 ft is inside, 35 ft is outside (edge to edge, 5 ft squares)', async () => {
    expect(await scentEntries(eidolonScene({ foeFeet: 30, foeConditions: [persistentCondition('bleed')] }))).toHaveLength(1);
    expect(await scentEntries(eidolonScene({ foeFeet: 35, foeConditions: [persistentCondition('bleed')] }))).toEqual([]);
  });
  it('the range is the eidolon\'s own: a 60 ft scent reaches 55 ft, a 10 ft scent does not reach 15 ft', async () => {
    const far = eidolonScene({ foeFeet: 55, foeConditions: [persistentCondition('bleed')] });
    far.actor.system.perception.senses = [{ type: 'scent', acuity: 'imprecise', range: 60 }];
    expect(await scentEntries(far)).toHaveLength(1);
    const near = eidolonScene({ foeFeet: 15, foeConditions: [persistentCondition('bleed')] });
    near.actor.system.perception.senses = [{ type: 'scent', acuity: 'imprecise', range: 10 }];
    expect(await scentEntries(near)).toEqual([]);
  });
  it('needs no line of effect: a bleeder behind a wall is still scented (the offer reads no walls)', async () => {
    const s = eidolonScene({ foeFeet: 20, foeConditions: [persistentCondition('bleed')] });
    s.combat.scene.walls = [{ c: [50, -1000, 50, 1000], move: 20, sight: 20, sense: 20 }];
    expect(await scentEntries(s)).toHaveLength(1);
  });
  it('the live shapes: Collection-like senses, Collection-like conditions, `slug` instead of `type`', async () => {
    const s = eidolonScene({ foeFeet: 25, foeConditions: collectionOf([persistentCondition('bleed')]) });
    s.actor.system.perception.senses = collectionOf(eidolonSenses());
    expect(await scentEntries(s)).toHaveLength(1);
    const t = eidolonScene({ foeFeet: 25, foeConditions: collectionOf([persistentCondition('bleed')]) });
    t.actor.system.perception.senses = collectionOf([{ slug: 'scent', range: 30 }]);
    expect(await scentEntries(t)).toHaveLength(1);
  });
  it('an ally bleeding counts, and so does the eidolon itself', async () => {
    const ally = eidolonScene({ foeFeet: 80 });
    addCreature(ally, 'friend', 10, [persistentCondition('bleed')], {});
    expect(await scentEntries(ally)).toHaveLength(1);
    const self = eidolonScene({ foeFeet: 80 });
    self.actor.conditions.push(persistentCondition('bleed'));
    expect(await scentEntries(self)).toHaveLength(1);
  });
  it('is not offered with nothing bleeding, fire persistent damage, a bleed-named effect, a defeated bleeder, or a condition with no persistent data', async () => {
    expect(await scentEntries(eidolonScene({ foeFeet: 10 }))).toEqual([]);
    expect(await scentEntries(eidolonScene({ foeFeet: 10, foeConditions: [persistentCondition('fire')] }))).toEqual([]);
    const effect = { slug: 'bleed', name: 'Bleed', type: 'effect', system: { rules: [{ key: 'DamageDice', category: 'persistent', damageType: 'bleed', diceNumber: 1, dieSize: 'd6' }] } };
    expect(await scentEntries(eidolonScene({ foeFeet: 10, foeConditions: [effect] }))).toEqual([]);
    const dead = eidolonScene({ foeFeet: 10, foeConditions: [persistentCondition('bleed')] });
    dead.foe.isDefeated = true;
    expect(await scentEntries(dead)).toEqual([]);
    expect(await scentEntries(eidolonScene({ foeFeet: 10, foeConditions: [{ slug: 'persistent-damage', system: {} }] }))).toEqual([]);
  });
  it('is not offered without a readable scent sense: none, range 0, a missing or non-numeric range', async () => {
    for (const senses of [[{ type: 'darkvision' }], [{ type: 'scent', range: 0 }], [{ type: 'scent', acuity: 'imprecise' }], [{ type: 'scent', range: 'far' }], undefined]) {
      const s = eidolonScene({ foeFeet: 10, foeConditions: [persistentCondition('bleed')] });
      s.actor.system.perception.senses = senses;
      expect(await scentEntries(s), JSON.stringify(senses)).toEqual([]);
    }
  });
  it('is not offered when the item text no longer matches its hash', async () => {
    const s = eidolonScene({ foeFeet: 10, foeConditions: [persistentCondition('bleed')] });
    s.item.system.description.value = s.item.system.description.value.replace('10 temporary', '100 temporary');
    expect(await scentEntries(s)).toEqual([]);
  });
  it('is not offered while a rage lives (a second frenzy), but IS offered while Fatigued (the real text has no such restriction)', async () => {
    const raging = eidolonScene({ foeFeet: 10, foeConditions: [persistentCondition('bleed')] });
    raging.flags[MODULE] = { rage: { entryKey: KEY, markerId: 'x', itemId: raging.item.id } };
    expect(await scentEntries(raging)).toEqual([]);
    const marked = eidolonScene({ foeFeet: 10, foeConditions: [persistentCondition('bleed')] });
    marked.effects.push({ id: 'm', type: 'effect', flags: { [MODULE]: { rage: { entryKey: 'rage|other' } } } });
    expect(await scentEntries(marked)).toEqual([]);
    const tired = eidolonScene({ foeFeet: 10, foeConditions: [persistentCondition('bleed')] });
    tired.actor.conditions.push({ slug: 'fatigued' });
    expect(await scentEntries(tired)).toHaveLength(1);
  });
  it('the other rages are unchanged: Rage and Armag\'s Rage are still refused while Fatigued, offered otherwise', async () => {
    for (const [name, ability] of [['Recon Scout', 'Rage'], ['Armag Twice-Born', "Armag's Rage"], ['Horba', 'Tainted Rage']]) {
      const ok = rageScene([realRage(name, ability)]);
      expect(rageEntries(await computeNpcSelfEntries(ok.combat, ok.combatant, 3)), name).toHaveLength(1);
      const tired = rageScene([realRage(name, ability)]);
      tired.actor.conditions.push({ slug: 'fatigued' });
      expect(rageEntries(await computeNpcSelfEntries(tired.combat, tired.combatant, 3)), `${name} fatigued`).toEqual([]);
    }
  });
});

describe('Scent of Blood: the frenzy (#2260)', () => {
  const KEY = 'scent-of-blood|beast-eidolon';
  const go = async (s) => executeNpcSelfCandidate(s.combat, s.combatant, cand(s.item));
  const bleeding = (opts = {}) => eidolonScene({ foeFeet: 25, foeConditions: [persistentCondition('bleed')], ...opts });

  it('grants 10 temp HP, a status +4 to Horn and Hoof damage only, Off-Guard, the marker for 60 seconds, and records it with no cooldown', async () => {
    const s = bleeding();
    const result = await go(s);
    expect(result).toMatchObject({ performed: true, attacks: 0, tone: 'success' });
    expect(s.actor.system.attributes.hp.temp).toBe(10);
    const marker = markerOf(s.actor);
    expect(s.actor.effects).toHaveLength(1);
    expect(marker.system.slug).toBe('module-rage');
    expect(marker.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(marker.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'horn-damage', type: 'status', value: 4, slug: 'module-rage' });
    expect(marker.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'hoof-damage', type: 'status', value: 4, slug: 'module-rage' });
    expect(marker.system.rules).toContainEqual({ key: 'GrantItem', uuid: 'Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg', inMemoryOnly: true, slug: 'module-rage' });
    expect(marker.system.rules.some((r) => /^(strike|melee-strike)-damage$|^damage$/.test(r.selector ?? '') || r.type === 'untyped')).toBe(false);
    expect(s.flags[MODULE].rage).toMatchObject({ entryKey: KEY, itemId: s.item.id, grantedTo: 10, markerId: marker.id, startedRound: s.combat.round });
    expect(rechargeAt(s.combat, s.combatant, 'scent-of-blood')).toBeNull();
    expect(s.item.toMessage).toHaveBeenCalled();
  });
  it('the action line names the creature that is bleeding: the nearest, ties by id', async () => {
    const s = bleeding({ foeFeet: 20 });
    s.foe.name = 'Hero';
    addCreature(s, 'b-near', 10, [persistentCondition('bleed')]);
    addCreature(s, 'a-near', 10, [persistentCondition('bleed')]);
    addCreature(s, 'far', 5, [persistentCondition('fire')]);
    const result = await go(s);
    expect(result.text).toBe('uses Scent of Blood (10 temporary HP) (a-near is bleeding)');
  });
  it('the line names the eidolon itself when it is the bleeder', async () => {
    const s = eidolonScene({ foeFeet: 80 });
    s.actor.conditions.push(persistentCondition('bleed'));
    expect((await go(s)).text).toMatch(/\(Beast Eidolon is bleeding\)/);
  });
  it('can start while Fatigued, and refuses a second frenzy while one runs', async () => {
    const tired = bleeding();
    tired.actor.conditions.push({ slug: 'fatigued' });
    expect(await go(tired)).toMatchObject({ performed: true });
    expect(await go(tired)).toEqual({ performed: false });
    expect(tired.actor.effects).toHaveLength(1);
  });
  it('does nothing when the bleeding has stopped since the offer (the requirement is re-checked)', async () => {
    const s = bleeding();
    s.foe.actor.conditions = [];
    expect(await go(s)).toEqual({ performed: false });
    expect(s.actor.system.attributes.hp.temp).toBe(0);
    expect(s.actor.effects).toHaveLength(0);
  });
});

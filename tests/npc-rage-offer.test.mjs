import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { realRage, rageScene, installRage, cleanupRage, rechargeAt, MODULE } from './helpers/rage-harness.mjs';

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

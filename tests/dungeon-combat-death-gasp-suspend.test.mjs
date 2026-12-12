import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, handleTimedSelfStateEffectDeleted, endTimedSelfStatesOnDefeat, endTimedSelfStatesAtCombatEnd, sweepExpiredTimedSelfStates, endTimedSelfState } from '../scripts/dungeon-combat.mjs';
import { realItem, scene, installGlobals, cleanup, MODULE } from './helpers/timed-self-state-harness.mjs';
import { foundrySetFlag } from './helpers/foundry-flag-store.mjs';
import { data, persistentDamage, condition, effectItem, makeItem } from './helpers/death-gasp-items.mjs';

// #1932: using Death Gasp takes the creature's existing bleed, death, disease, Paralyzed, poison and sleep effects out of play.
let state;
beforeEach(() => { state = installGlobals(); });
afterEach(cleanup);
const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'timedSelfState', targetId: null });
const FLAG = 'suspendedEffects';

/** A harness scene whose actor owns `extra` items (in `actor.items`), with Foundry-faithful flags and item create/delete. */
function sceneWith(who, extra, opts) {
  const gasp = realItem(who, 'Death Gasp');
  const ctx = scene([gasp], opts);
  const { actor } = ctx;
  const stored = {};
  actor.getFlag = (m, k) => stored[m]?.[k];
  actor.setFlag = Object.assign(async (m, k, v) => { actor.order.push(`flag:${k}`); foundrySetFlag((stored[m] ??= {}), k, v); }, {});
  actor.setFlag = vi_fn(actor.setFlag);
  actor.items.push(...extra);
  actor.items.get = (id) => actor.items.find((i) => i.id === id);
  const origCreate = actor.createEmbeddedDocuments;
  actor.createEmbeddedDocuments = vi_fn(async (t, sources, o) => {
    if (sources.every((s) => s._id)) {
      if (actor.effects.some((e) => e.flags?.[MODULE]?.timedSelfState)) throw new Error('immune'); // Death Gasp's Immunity refuses while the effect exists
      for (const s of sources) actor.items.push(makeItem(s, { now: () => state.worldTime })); return []; }
    return origCreate(t, sources, o);
  });
  actor.deleteEmbeddedDocuments = vi_fn(async (_t, ids) => {
    actor.order.push('delete');
    if (actor.failDelete) throw new Error('boom');
    for (const id of ids) { const i = actor.items.findIndex((x) => x.id === id); if (i >= 0) actor.items.splice(i, 1); }
  });
  return { ...ctx, gasp, stored, record: () => stored[MODULE]?.[FLAG] };
}
import { vi } from 'vitest';
const vi_fn = (f) => vi.fn(f);

const bleeds = () => persistentDamage('bleed', { now: () => 10_000 });
const para = () => condition('paralyzed');
const venom = () => effectItem({ id: 'venomxxxxxxxxxx', name: 'Spider Venom', type: 'affliction', traits: ['poison'], duration: { unit: 'rounds', value: 10, expiry: 'turn-start', sustained: false }, start: 10_000 - 36 }, { now: () => 10_000 });
const venomChild = () => condition('sickened', { id: 'sickenchildxxxxx', references: { parent: { id: 'venomxxxxxxxxxx' } } });
const sleepFx = () => effectItem({ id: 'sleepxxxxxxxxxxx', name: 'Slumber', traits: ['sleep'] });
const names = (actor) => actor.items.map((i) => i.name);

describe.skipIf(data.missing)('Death Gasp suspends existing effects (#1932)', () => {
  it('removes bleed, Paralyzed, a poison affliction with its child, and a sleep effect; leaves other items', async () => {
    const fire = persistentDamage('fire');
    const { combat, combatant, actor, gasp, record } = sceneWith('Gray Gardener Enforcer', [bleeds(), para(), venom(), venomChild(), sleepFx(), fire]);
    const r = await executeNpcSelfCandidate(combat, combatant, cand(gasp));
    expect(r.performed).toBe(true);
    expect(actor.items.filter((i) => i !== gasp).map((i) => i.id)).toEqual([fire.id]);
    const deathGaspId = actor.effects[0].id;
    expect(Object.keys(record())).toEqual([deathGaspId]);
    const rec = record()[deathGaspId];
    expect(rec.entryKey).toBe('death-gasp-gray-gardener-enforcer');
    expect(rec.items.map((i) => i.source.name).sort()).toEqual(['Paralyzed', 'Persistent Damage', 'Sickened', 'Slumber', 'Spider Venom']);
    expect(rec.items.find((i) => i.source.name === 'Spider Venom').remainingSeconds).toBe(24);
    expect(rec.items.map((i) => i.source._id).indexOf('venomxxxxxxxxxx')).toBeLessThan(rec.items.map((i) => i.source._id).indexOf('sickenchildxxxxx'));
    expect(rec.unclassified).toEqual([]);
  });
  it('writes the flag before the first deletion, and after the Death Gasp effect exists', async () => {
    const { combat, combatant, actor, gasp } = sceneWith('Gurgist Mauler', [bleeds(), para()]);
    await executeNpcSelfCandidate(combat, combatant, cand(gasp));
    const order = actor.order.filter((o) => o === 'create' || o === 'delete' || o === `flag:${FLAG}`);
    expect(order).toEqual(['create', `flag:${FLAG}`, 'delete']);
  });
  it('a creature with nothing to suspend writes no flag and deletes nothing', async () => {
    const { combat, combatant, actor, gasp, stored } = sceneWith('Gurgist Mauler', [persistentDamage('fire')]);
    await executeNpcSelfCandidate(combat, combatant, cand(gasp));
    expect(stored[MODULE]).toBeUndefined();
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('Iloise keeps a sleep effect but suspends the rest', async () => {
    const sleep = sleepFx();
    const { combat, combatant, actor, gasp } = sceneWith('Iloise (7-8)', [sleep, bleeds()]);
    await executeNpcSelfCandidate(combat, combatant, cand(gasp));
    expect(names(actor)).toContain('Slumber');
    expect(names(actor)).not.toContain('Persistent Damage');
  });
  it('a bare unconscious condition stays and the GM is told', async () => {
    const uncon = condition('unconscious');
    const { combat, combatant, actor, gasp, record } = sceneWith('Relictner Eroder', [uncon, para()]);
    const r = await executeNpcSelfCandidate(combat, combatant, cand(gasp));
    expect(names(actor)).toContain('Unconscious');
    expect(r.gmNote).toMatch(/Unconscious/);
    expect(Object.values(record())[0].unclassified).toEqual(['Unconscious']);
  });
  it('a failed deletion puts back what was removed, tells the GM, and Death Gasp still applies', async () => {
    const ctx = sceneWith('Lifeleecher Brawler', [bleeds(), para()]);
    ctx.actor.failDelete = true;
    const r = await executeNpcSelfCandidate(ctx.combat, ctx.combatant, cand(ctx.gasp));
    expect(r.performed).toBe(true);
    expect(names(ctx.actor)).toEqual(expect.arrayContaining(['Paralyzed', 'Persistent Damage']));
    expect(r.gmNote).toMatch(/could not suspend/i);
    expect(ctx.record()?.[ctx.actor.effects[0].id]).toBeUndefined();
  });
});

describe.skipIf(data.missing)('Death Gasp restores or drops them when it ends (#1932)', () => {
  const four = () => [bleeds(), para(), venom(), venomChild(), sleepFx()];
  const effectOf = (actor) => actor.effects.find((e) => e.flags?.[MODULE]?.timedSelfState);
  const fullNames = ['Paralyzed', 'Persistent Damage', 'Sickened', 'Slumber', 'Spider Venom'];
  const start = async (who = 'Gray Gardener Enforcer') => {
    const ctx = sceneWith(who, four());
    state.combats = [ctx.combat];
    await executeNpcSelfCandidate(ctx.combat, ctx.combatant, cand(ctx.gasp));
    expect(names(ctx.actor)).not.toContain('Paralyzed');
    return ctx;
  };
  const back = (ctx) => names(ctx.actor).filter((n) => n !== 'Death Gasp').sort();
  const remaining = (ctx) => { const v = ctx.actor.items.find((i) => i.id === 'venomxxxxxxxxxx'); return v.remainingDuration.remaining; };

  it.each([
    ['expired', async (ctx) => { const e = effectOf(ctx.actor); await e.delete(); await handleTimedSelfStateEffectDeleted(e); }],
    ['swept', async (ctx) => { ctx.combat.round += 30; await sweepExpiredTimedSelfStates(ctx.combat); }],
    ['earlyEnd', async (ctx) => { await endTimedSelfState(ctx.combat, ctx.combatant, { reason: 'earlyEnd' }); }],
    ['combatEnd', async (ctx) => { await endTimedSelfStatesAtCombatEnd(ctx.combat); }],
  ])('on %s every item comes back with the time it had left, an hour of world time later', async (_reason, end) => {
    const ctx = await start();
    state.worldTime += 3600;
    await end(ctx);
    expect(effectOf(ctx.actor)).toBeUndefined();
    expect(back(ctx)).toEqual(fullNames);
    expect(remaining(ctx)).toBe(24);
    expect(ctx.record()).toEqual({});
  });
  it('defeated drops the snapshot and restores nothing', async () => {
    const ctx = await start();
    await endTimedSelfStatesOnDefeat(ctx.actor);
    expect(effectOf(ctx.actor)).toBeUndefined();
    expect(back(ctx)).toEqual([]);
    expect(ctx.record()).toEqual({});
  });
  it('Iloise restores what it suspended and keeps its sleep effect throughout', async () => {
    const ctx = await start('Iloise (7-8)');
    expect(names(ctx.actor)).toContain('Slumber');
    await endTimedSelfStatesAtCombatEnd(ctx.combat);
    expect(back(ctx)).toEqual(fullNames);
  });
  it('a creature with nothing to suspend ends without touching its items or flags', async () => {
    const ctx = sceneWith('Gurgist Mauler', []);
    await executeNpcSelfCandidate(ctx.combat, ctx.combatant, cand(ctx.gasp));
    await endTimedSelfStatesAtCombatEnd(ctx.combat);
    expect(ctx.actor.setFlag).not.toHaveBeenCalled();
  });
});

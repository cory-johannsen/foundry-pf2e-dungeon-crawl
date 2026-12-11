import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setCorpseTable } from '../scripts/npc-corpse-table.mjs';
import { executeNpcSelfCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { realItem, corpseToken, rec, scene, installGlobals, organEffectDoc, ORGAN_UUID, MODULE } from './helpers/corpse-exception-harness.mjs';

// #1685: executing the corpse exceptions through the existing corpse executor.
let state;
beforeEach(() => { state = installGlobals({ [ORGAN_UUID]: organEffectDoc }); });
afterEach(() => { setCorpseTable(null); delete globalThis.game; });
const cand = (item, family, targetId) => ({ type: 'npcSelf', itemId: item.id, family, targetId });

describe('heal entries', () => {
  it('Augrael heals and marks the undead corpse consumed once', async () => {
    const item = realItem('Augrael');
    const corpse = corpseToken('c', 100, 0, rec(state.worldTime - 60, { traits: ['undead'] }));
    const { combat, combatant, actor } = scene([item], { tokens: [corpse] });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item, 'selfHeal', 'c'));
    expect(result).toMatchObject({ performed: true, healed: 7 });
    expect(Roll.last.formula).toBe('2d6');
    expect(corpse.flag.consumedBy).toEqual(['Scene.s.Token.tk:consume-flesh']);
    expect(actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
  });

  it('a different eater may still consume a corpse another consumed', async () => {
    const item = realItem('Zeal-damned Ghoul');
    const corpse = corpseToken('c', 100, 0, rec(state.worldTime - 60, { traits: ['evil'], consumedBy: ['Scene.s.Token.other:consume-flesh'] }));
    const { combat, combatant } = scene([item], { tokens: [corpse] });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'selfHeal', 'c'))).toMatchObject({ performed: true });
    expect(Roll.last.formula).toBe('6d6');
  });

  it('Leshy Ghoul consumes the same corpse twice and never marks it', async () => {
    const item = realItem('Leshy Ghoul');
    const corpse = corpseToken('c', 100, 0, rec(state.worldTime - 60));
    const { combat, combatant } = scene([item], { tokens: [corpse] });
    for (let i = 0; i < 2; i++) expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'selfHeal', 'c'))).toMatchObject({ performed: true });
    expect(corpse.setFlag).not.toHaveBeenCalled();
  });

  it('refuses an invalid corpse at execution (wrong traits) without spending anything', async () => {
    const item = realItem('Zeal-damned Ghoul');
    const corpse = corpseToken('c', 100, 0, rec(state.worldTime - 60, { traits: ['good'] }));
    const { combat, combatant, actor } = scene([item], { tokens: [corpse] });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'selfHeal', 'c'))).toEqual({ performed: false });
    expect(actor.applyDamage).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe('Consume Organ', () => {
  const organ = async (temp, tokens) => {
    const item = realItem('Umasi');
    const ctx = scene([item], { hp: 30, temp, tokens });
    const result = await executeNpcSelfCandidate(ctx.combat, ctx.combatant, cand(item, 'corpseTempHp', tokens[0].id));
    return { item, result, ...ctx };
  };
  it('creates the compendium effect once (tagged agentSelfEffect) and sets 15 temp HP', async () => {
    const corpse = corpseToken('c', 100, 0, rec(state.worldTime - 30));
    const { result, actor } = await organ(0, [corpse]);
    expect(result).toMatchObject({ performed: true });
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [source]] = actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.flags[MODULE].agentSelfEffect).toBe(true);
    expect(source.name).toBe('Effect: Consume Organ');
    expect(actor.system.attributes.hp.temp).toBe(15);
    expect(corpse.flag.consumedBy).toEqual(['Scene.s.Token.tk:consume-organ']);
  });
  it('never lowers existing larger temp HP', async () => {
    const { actor } = await organ(20, [corpseToken('c', 100, 0, rec(state.worldTime - 30))]);
    expect(actor.system.attributes.hp.temp).toBe(20);
  });
  it('a second corpse refreshes the effect: the old one is removed first, never two at once', async () => {
    const item = realItem('Umasi');
    const old = { id: 'oldfx', slug: 'effect-consume-organ', system: { context: { origin: { item: item.uuid } } } };
    const corpse = corpseToken('c2', 100, 0, rec(state.worldTime - 30));
    const { combat, combatant, actor } = scene([item], { hp: 30, effects: [old], tokens: [corpse] });
    await executeNpcSelfCandidate(combat, combatant, cand(item, 'corpseTempHp', 'c2'));
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['oldfx']);
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it('a failed effect creation spends nothing and leaves the corpse unconsumed', async () => {
    const item = realItem('Umasi');
    const corpse = corpseToken('c', 100, 0, rec(state.worldTime - 30));
    const { combat, combatant, actor } = scene([item], { hp: 30, tokens: [corpse] });
    actor.createEmbeddedDocuments.mockRejectedValue(new Error('no'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'corpseTempHp', 'c'))).toMatchObject({ performed: false });
    expect(corpse.setFlag).not.toHaveBeenCalled();
    expect(actor.system.attributes.hp.temp).toBe(0);
    err.mockRestore();
  });
  it('refuses a Tiny corpse and one 61 s old', async () => {
    const item = realItem('Umasi');
    for (const record of [rec(state.worldTime - 30, { size: 'tiny' }), rec(state.worldTime - 61)]) {
      const { combat, combatant, actor } = scene([item], { hp: 30, tokens: [corpseToken('c', 100, 0, record)] });
      expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'corpseTempHp', 'c'))).toEqual({ performed: false });
      expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
});

describe('Extract Bones', () => {
  it('destroys the corpse in its space, gives 50 temp HP and a Stride-only Quickened for the next round', async () => {
    const item = realItem('Klacktel');
    const corpse = corpseToken('c', 0, 0, rec(state.worldTime - 5000));
    const { combat, combatant, actor } = scene([item], { hp: 30, tokens: [corpse] });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item, 'corpseExtractBones', 'c'));
    expect(result).toMatchObject({ performed: true });
    expect(actor.system.attributes.hp.temp).toBe(50);
    const created = actor.createEmbeddedDocuments.mock.calls.flatMap(([, docs]) => docs);
    const quick = created.find((d) => d.flags?.[MODULE]?.restrictedQuickened);
    expect(quick.flags[MODULE].restrictedQuickened).toEqual({ restrictTo: ['stride'], round: combat.round + 1 });
    expect(quick.flags[MODULE].agentSelfEffect).toBe(true);
    const tempEffect = created.find((d) => d.system.rules?.[0]?.key === 'TempHP');
    expect(tempEffect.system).toMatchObject({ rules: [{ key: 'TempHP', value: 50 }], duration: { value: 1, unit: 'hours' } });
    expect(corpse.flag.destroyed).toBe(true);
    // a destroyed corpse is nobody's: not offered again, not even to another creature
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
  });
  it('never lowers larger existing temp HP', async () => {
    const item = realItem('Klacktel');
    const { combat, combatant, actor } = scene([item], { hp: 30, temp: 60, tokens: [corpseToken('c', 0, 0, rec(state.worldTime - 60))] });
    await executeNpcSelfCandidate(combat, combatant, cand(item, 'corpseExtractBones', 'c'));
    expect(actor.system.attributes.hp.temp).toBe(60);
  });
  it('refuses a corpse one square away', async () => {
    const item = realItem('Klacktel');
    const { combat, combatant, actor } = scene([item], { hp: 30, tokens: [corpseToken('c', 100, 0, rec(state.worldTime - 60))] });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'corpseExtractBones', 'c'))).toEqual({ performed: false });
    expect(actor.update).not.toHaveBeenCalled();
  });
  it('a failed Quickened creation still keeps the benefit but reports a GM note', async () => {
    const item = realItem('Klacktel');
    const corpse = corpseToken('c', 0, 0, rec(state.worldTime - 60));
    const { combat, combatant, actor } = scene([item], { hp: 30, tokens: [corpse] });
    actor.createEmbeddedDocuments.mockRejectedValue(new Error('no'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item, 'corpseExtractBones', 'c'));
    expect(result.performed).toBe(true);
    expect(result.gmNote).toMatch(/Quickened/);
    expect(actor.system.attributes.hp.temp).toBe(50);
    err.mockRestore();
  });
});

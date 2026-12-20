import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { setCorpseTable } from '../scripts/npc-corpse-table.mjs';
import { computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { realItem, corpseToken, rec, scene, installGlobals, table, organEffectDoc, ORGAN_UUID } from './helpers/corpse-exception-harness.mjs';

// #1685: precedence in parseSelfAbility and the vocabulary offers for the reviewed corpse exceptions.
let state;
beforeEach(() => { state = installGlobals({ [ORGAN_UUID]: organEffectDoc }); });
afterEach(() => { setCorpseTable(null); delete globalThis.game; });

describe('parseSelfAbility consults the corpse table first', () => {
  it('every accepted item parses to its entry; with no table they do not (Klacktel etc.)', () => {
    for (const actor of ['Umasi', 'Ore Louse', 'Augrael', 'Zeal-damned Ghoul', 'Klacktel', 'Ghoul Stalker (BB)', 'Leshy Ghoul', 'Skaveling', 'Kanker', 'Ghast Cultist', 'Yurgak', 'Riftweasel']) { // #3041: + the four Consume Flesh texts; #3045: Carrion Eater
      expect(parseSelfAbility(realItem(actor))?.corpseEntryKey, actor).toBeTruthy();
    }
    setCorpseTable([]);
    for (const actor of ['Umasi', 'Ore Louse', 'Augrael', 'Zeal-damned Ghoul', 'Klacktel', 'Ghoul Stalker (BB)', 'Skaveling', 'Kanker', 'Ghast Cultist', 'Yurgak', 'Riftweasel']) expect(parseSelfAbility(realItem(actor)), actor).toBeNull();
  });
  it('the two left-out items stay unparsed (#3041: the other three are modeled)', () => {
    for (const actor of ['Leng Ghoul', 'Canker Cultist']) expect(parseSelfAbility(realItem(actor)), actor).toBeNull();
  });
  it('an action-cost mismatch disables the entry', () => {
    const item = realItem('Augrael');
    item.system.actions = { value: 2 };
    expect(parseSelfAbility(item)).toBeNull();
  });
  it('the standard #982 rows are unchanged (no entry key, same descriptor)', () => {
    const ghoul = { type: 'action', name: 'Consume Flesh', system: { actionType: { value: 'action' }, actions: { value: 1 }, traits: { value: ['manipulate'] }, frequency: null,
      description: { value: '<p><strong>Requirements</strong> The ghoul is adjacent to the corpse of a creature that died within the last hour</p><hr /><p><strong>Effect</strong> The ghoul devours a chunk of the corpse and regains @Damage[1d6[healing]] Hit Points. It can regain Hit Points from any given corpse only once.</p>' } } };
    const d = parseSelfAbility(ghoul);
    expect(d).toMatchObject({ family: 'selfHeal', corpse: { maxAgeSeconds: 3600, oncePerCorpse: true } });
    expect(d.corpseEntryKey).toBeUndefined();
  });
});

describe('computeNpcSelfEntries: each accepted entry is offered for a valid corpse and not an invalid one', () => {
  const offered = async (actorName, tokens, opts = {}) => {
    const item = realItem(actorName);
    const { combat, combatant } = scene([item], { tokens, ...opts });
    return (await computeNpcSelfEntries(combat, combatant, 3)).map((e) => e.targetId);
  };
  it('Consume Organ: Small or larger, within a minute, not a Tiny or 61 s corpse', async () => {
    const t = () => state.worldTime;
    const tokens = [
      corpseToken('ok', 100, 0, rec(t() - 30)),
      corpseToken('tiny', 100, 0, rec(t() - 30, { size: 'tiny' })),
      corpseToken('old', 100, 0, rec(t() - 61)),
    ];
    expect(await offered('Umasi', tokens, { hp: 30 })).toEqual(['ok']);
  });
  it('Consume Organ is offered at full HP (it is not a heal) with a summary naming the temp HP', async () => {
    const item = realItem('Umasi');
    const { combat, combatant } = scene([item], { hp: 30, tokens: [corpseToken('ok', 100, 0, rec(state.worldTime - 30))] });
    const [entry] = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entry).toMatchObject({ family: 'corpseTempHp', slug: 'consume-organ', targetId: 'ok' });
    expect(entry.summary).toContain('15 temporary HP');
  });
  it('Consume Organ is still offered when its effect is already active (it refreshes)', async () => {
    const item = realItem('Umasi');
    const { combat, combatant } = scene([item], { hp: 30, effects: [{ slug: 'effect-consume-organ', system: { context: { origin: { item: item.uuid } } } }], tokens: [corpseToken('ok', 100, 0, rec(state.worldTime - 30))] });
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toHaveLength(1);
  });
  it('Consume Living Metal: a metal corpse or another ore louse; others and old ones not', async () => {
    const t = state.worldTime;
    const tokens = [
      corpseToken('metal', 100, 0, rec(t - 60, { traits: ['metal', 'elemental'], name: 'Iron Elemental' })),
      corpseToken('louse', 0, 100, rec(t - 60, { traits: ['beast'], name: 'Ore Louse' })),
      corpseToken('goblin', 100, 100, rec(t - 60)),
      corpseToken('golem', -100, 0, rec(t - 60, { traits: ['metal', 'construct'], name: 'Iron Golem' })),
      corpseToken('stale', -100, 100, rec(t - 3601, { traits: ['metal'] })),
    ];
    expect((await offered('Ore Louse', tokens)).sort()).toEqual(['louse', 'metal']);
  });
  it('Augrael: only a destroyed undead creature, within the hour', async () => {
    const t = state.worldTime;
    const tokens = [
      corpseToken('zombie', 100, 0, rec(t - 60, { traits: ['undead', 'zombie'], name: 'Zombie' })),
      corpseToken('goblin', 100, 100, rec(t - 60)),
    ];
    expect(await offered('Augrael', tokens)).toEqual(['zombie']);
  });
  it('Zeal-damned Ghoul: evil or chaotic corpses only', async () => {
    const t = state.worldTime;
    const tokens = [
      corpseToken('evil', 100, 0, rec(t - 60, { traits: ['evil', 'humanoid'] })),
      corpseToken('chaotic', 0, 100, rec(t - 120, { traits: ['chaotic', 'humanoid'] })),
      corpseToken('good', 100, 100, rec(t - 60, { traits: ['good', 'humanoid'] })),
      corpseToken('plain', -100, 0, rec(t - 60)),
    ];
    expect((await offered('Zeal-damned Ghoul', tokens)).sort()).toEqual(['chaotic', 'evil']);
  });
  it('Ghoul Stalker (BB) is offered for an adjacent fresh corpse', async () => {
    expect(await offered('Ghoul Stalker (BB)', [corpseToken('c', 100, 0, rec(state.worldTime - 60))])).toEqual(['c']);
  });
  it('Leshy Ghoul is offered again for a corpse it already consumed (no limit), Augrael is not', async () => {
    const eaten = (traits) => rec(state.worldTime - 60, { consumedBy: ['Scene.s.Token.tk:consume-flesh'], traits });
    expect(await offered('Leshy Ghoul', [corpseToken('c', 100, 0, eaten(['goblin']))])).toEqual(['c']);
    expect(await offered('Augrael', [corpseToken('c', 100, 0, eaten(['undead']))])).toEqual([]);
  });
  it('Extract Bones: only a Small or larger corpse in its own space', async () => {
    const t = state.worldTime;
    const tokens = [
      corpseToken('here', 0, 0, rec(t - 99999)),
      corpseToken('adjacent', 100, 0, rec(t - 60)),
      corpseToken('tinyhere', 0, 0, rec(t - 60, { size: 'tiny' })),
    ];
    const entries = await (async () => {
      const item = realItem('Klacktel');
      const { combat, combatant } = scene([item], { hp: 30, tokens });
      return computeNpcSelfEntries(combat, combatant, 3);
    })();
    expect(entries.map((e) => e.targetId)).toEqual(['here']);
    expect(entries[0]).toMatchObject({ family: 'corpseExtractBones', slug: 'extract-bones' });
  });
  it('the table in use is the shipped one', () => {
    expect(table).toHaveLength(15); // #3045: + Carrion Eater; #2088: + the two Blood Soak entries; #2301: + Claim Corpse; #3041: + the four Consume Flesh texts
  });
});

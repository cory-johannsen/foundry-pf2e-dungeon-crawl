// tests/dungeon-combat-npc-brain-vocabulary.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from '../scripts/agent-candidates.mjs';

// #1062: Collect Brain per corpse and the Secure Brain follow-up, on the
// real jah-tohl text (tests/fixtures/npc-brain-passives.json).
const passives = JSON.parse(readFileSync(new URL('./fixtures/npc-brain-passives.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const HELD = { fromCorpse: 'Scene.s.Token.dead', name: 'Goblin Warrior', collectedAt: 9990 };

function collectItem(id = 'cb1') {
  const item = structuredClone(passives['jah-tohl']['Collect Brain']);
  return { ...item, id, slug: null, uuid: `Actor.jah.Item.${id}` };
}
function corpseToken(id, x, y, record) {
  let flag = record;
  return {
    id, x, y, width: 1, height: 1,
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'corpse' ? flag : undefined)),
    setFlag: vi.fn(async (_m, _k, v) => { flag = v; }),
  };
}
const rec = (diedAtWorldTime, extra = {}) => ({ diedAtWorldTime, x: 0, y: 0, name: 'Goblin Warrior', traits: ['goblin'], consumedBy: [], ...extra });

let worldTime;
beforeEach(() => {
  worldTime = 10_000;
  globalThis.game = { get time() { return { worldTime }; }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = { PF2E: { effectTraits: {} } };
});
afterEach(() => { delete globalThis.game; });

function scene(items, { state, tokens = [], hp = 30, maxHp = 60 } = {}) {
  const actor = {
    type: 'npc', name: 'Jah-Tohl', uuid: 'Actor.jah', level: 6,
    items, itemTypes: { action: items, effect: [], melee: [] }, conditions: [],
    system: { attributes: { hp: { value: hp, max: maxHp } } },
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'brainState' ? state : undefined)),
  };
  const token = { id: 'tk', uuid: 'Scene.s.Token.tk', x: 0, y: 0, width: 1, height: 1, disposition: -1 };
  const combatant = { id: 'c1', name: 'Jah-Tohl', actor, token, isDefeated: false };
  const combat = { round: 1, scene: { grid: { size: 100, distance: 5 }, tokens }, combatants: [combatant], getFlag: () => undefined };
  return { combat, combatant, actor };
}

const NOT_FULL = { filled: 5, destroyed: 0, heldBrain: null };

describe('computeNpcSelfEntries: Collect Brain (#1062)', () => {
  it('offers a corpse at 55 s old but not one at 61 s, and not a far one', async () => {
    const tokens = [
      corpseToken('fresh', 100, 0, rec(worldTime - 55, { name: 'Fresh' })),
      corpseToken('stale', 0, 100, rec(worldTime - 61)),
      corpseToken('far', 300, 0, rec(worldTime - 5)),
    ];
    const { combat, combatant } = scene([collectItem()], { state: NOT_FULL, tokens });
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries.map((e) => e.targetId)).toEqual(['fresh']);
    expect(entries[0]).toMatchObject({ family: 'corpseCollect', slug: 'collect-brain', cost: 1 });
    expect(entries[0].summary).toBe('collect a brain from Fresh (died just now)');
  });

  it('orders youngest first and drops one this actor already collected from and its own corpse', async () => {
    const tokens = [
      corpseToken('old', 100, 0, rec(worldTime - 50)),
      corpseToken('young', 0, 100, rec(worldTime - 10)),
      corpseToken('mine', 100, 100, rec(worldTime - 20, { consumedBy: ['Scene.s.Token.tk:collect-brain'] })),
      corpseToken('tk', 0, 0, rec(worldTime - 5)),
    ];
    const { combat, combatant } = scene([collectItem()], { state: NOT_FULL, tokens });
    expect((await computeNpcSelfEntries(combat, combatant, 3)).map((e) => e.targetId)).toEqual(['young', 'old']);
  });

  it('a corpse another creature collected from is still offered', async () => {
    const tokens = [corpseToken('c', 100, 0, rec(worldTime - 20, { consumedBy: ['Scene.s.Token.other:collect-brain'] }))];
    const { combat, combatant } = scene([collectItem()], { state: NOT_FULL, tokens });
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toHaveLength(1);
  });

  it('is not offered with all 7 blisters filled, or filled + destroyed == 7', async () => {
    const tokens = [corpseToken('c', 100, 0, rec(worldTime - 20))];
    for (const state of [undefined, { filled: 7, destroyed: 0, heldBrain: null }, { filled: 4, destroyed: 3, heldBrain: null }]) {
      const { combat, combatant } = scene([collectItem()], { state, tokens });
      expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
    }
  });

  it('is not offered without an affordable action', async () => {
    const tokens = [corpseToken('c', 100, 0, rec(worldTime - 20))];
    const { combat, combatant } = scene([collectItem()], { state: NOT_FULL, tokens });
    expect(await computeNpcSelfEntries(combat, combatant, 0)).toEqual([]);
  });

  it('a held brain blocks a second Collect and offers only Secure Brain', async () => {
    const tokens = [corpseToken('c', 100, 0, rec(worldTime - 20))];
    const { combat, combatant } = scene([collectItem()], { state: { ...NOT_FULL, heldBrain: HELD }, tokens });
    const entries = await computeNpcSelfEntries(combat, combatant, 1);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      family: 'brainSecure', slug: 'collect-brain-secure', cost: 1, itemId: 'cb1', targetId: null, pending: 'heldBrain',
      summary: 'secure the brain: +20 HP, Stupefied N -> N-1',
    });
  });

  it('Secure Brain needs a held brain, an empty blister and an action', async () => {
    const held = { heldBrain: HELD };
    const none = scene([collectItem()], { state: { filled: 5, destroyed: 0, heldBrain: null } });
    expect(await computeNpcSelfEntries(none.combat, none.combatant, 3)).toEqual([]);
    const full = scene([collectItem()], { state: { filled: 4, destroyed: 3, ...held } });
    expect(await computeNpcSelfEntries(full.combat, full.combatant, 3)).toEqual([]);
    const noAction = scene([collectItem()], { state: { filled: 5, destroyed: 0, ...held } });
    expect(await computeNpcSelfEntries(noAction.combat, noAction.combatant, 0)).toEqual([]);
  });
});

describe('Collect/Secure Brain vocabulary and validation (#1062)', () => {
  const sampleVocab = async (state, tokens) => {
    const { combat, combatant } = scene([collectItem()], { state, tokens });
    return buildNpcSelfVocabulary({ npcSelfEntries: await computeNpcSelfEntries(combat, combatant, 3), turnState: null });
  };

  it('ranks Secure Brain above other self entries and carries pending', () => {
    const vocab = buildNpcSelfVocabulary({
      npcSelfEntries: [
        { family: 'selfHeal', itemId: 'h', slug: 'heal', name: 'Heal', cost: 1, hpFraction: 0.1, summary: 's' },
        { family: 'brainSecure', itemId: 'cb1', slug: 'collect-brain-secure', name: 'Collect Brain', cost: 1, summary: 'sec', pending: 'heldBrain', targetId: null },
      ],
      turnState: null,
    });
    expect(vocab.map((v) => v.slug)).toEqual(['collect-brain-secure', 'heal']);
    expect(vocab[0].pending).toBe('heldBrain');
  });

  it('accepts the synthetic slug and rejects a stale pick (no brain held)', async () => {
    const held = await sampleVocab({ ...NOT_FULL, heldBrain: HELD }, []);
    const ok = buildNpcSelfCandidates({ npcSelfVocabulary: held, picks: [{ type: 'npcSelf', slug: 'collect-brain-secure', itemId: 'cb1' }] });
    expect(ok.map((c) => [c.id, c.family])).toEqual([['npcSelf:cb1', 'brainSecure']]);
    const stale = await sampleVocab(NOT_FULL, []);
    expect(buildNpcSelfCandidates({ npcSelfVocabulary: stale, picks: [{ type: 'npcSelf', slug: 'collect-brain-secure', itemId: 'cb1' }] })).toEqual([]);
  });

  it('carries the corpse token as targetId through pick validation', async () => {
    const vocab = await sampleVocab(NOT_FULL, [corpseToken('c', 100, 0, rec(worldTime - 20))]);
    const out = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: 'collect-brain', targetId: 'c' }] });
    expect(out.map((c) => [c.id, c.family])).toEqual([['npcSelf:cb1:c', 'corpseCollect']]);
  });
});

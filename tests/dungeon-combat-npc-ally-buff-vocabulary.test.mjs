// tests/dungeon-combat-npc-ally-buff-vocabulary.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from '../scripts/agent-candidates.mjs';

// #981: the Foundry-touching half of the ally-buff vocabulary, against real
// compiled bestiary items (the #934 coverage slice).
const { entries: SLICE } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'),
);
function realItem(actor, name, id = 'ab1') {
  const entry = SLICE.find((e) => e.actor === actor && e.name === name);
  if (!entry) throw new Error(`fixture has no ${actor}: ${name}`);
  return { ...structuredClone(entry.item), id, uuid: `Actor.cmd.Item.${id}`, slug: null };
}

const BATTLE_CRY = 'Compendium.pf2e.bestiary-effects.Item.Yqq4AkZ9lrm4CcID';
const ROUND = { expiry: 'turn-start', sustained: false, unit: 'rounds', value: 1 };
const DOCS = {
  [BATTLE_CRY]: { slug: 'effect-battle-cry', name: 'Effect: Battle Cry', system: { rules: [{ key: 'FlatModifier', selector: 'attack', type: 'status', value: 1 }], duration: ROUND } },
  'Compendium.pf2e.bestiary-effects.Item.u1Z7i2RyL6Sd9OVU': { slug: 'effect-take-them-down', name: 'Effect: Take Them Down!', system: { rules: [{ key: 'FlatModifier', selector: 'attack', type: 'status', value: 1 }], duration: ROUND } },
};
beforeEach(() => {
  globalThis.fromUuid = vi.fn(async (uuid) => DOCS[uuid] ?? null);
});

function actorOf({ traits = [], level = 1, effects = [], conditions = [], items = [] } = {}) {
  return {
    type: 'npc',
    items,
    itemTypes: { action: items, effect: effects, melee: [] },
    conditions,
    traits: new Set(traits),
    attributes: { immunities: [] }, // #3130: the live shape (an Array); always present on a live actor
    system: { traits: { value: traits }, details: { level: { value: level } }, attributes: { hp: { value: 10, max: 10 } } },
  };
}
const at = (gx, gy, disposition = -1) => ({ x: gx * 100, y: gy * 100, width: 1, height: 1, disposition });
function ally(id, gx, gy, opts = {}, disposition = -1) {
  return { id, name: id, actor: actorOf(opts), isDefeated: false, token: at(gx, gy, disposition) };
}

function setup(item, { actorOpts = {}, others = [] } = {}) {
  const actor = actorOf({ traits: ['orc'], items: [item], ...actorOpts });
  const combatant = { id: 'cmd', name: 'cmd', actor, token: at(0, 0), isDefeated: false };
  const combat = {
    round: 1,
    scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } },
    combatants: [combatant, ...others],
    getFlag: () => undefined,
  };
  return { combat, combatant };
}

describe('ally-buff vocabulary: allyEffectArea (#981)', () => {
  it('Battle Cry: affects the actor and the eligible orc allies, never an opponent or a non-orc', async () => {
    const item = realItem('Orc Commander', 'Battle Cry');
    const { combat, combatant } = setup(item, {
      others: [
        ally('orc1', 3, 0, { traits: ['orc'] }),
        ally('goblin', 4, 0, { traits: ['goblin'] }),
        ally('far-orc', 20, 0, { traits: ['orc'] }), // 100 ft away
        ally('enemy', 2, 0, { traits: ['orc'] }, 1),
      ],
    });
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: 'allyEffectArea', slug: expect.any(String), targetId: null, affectedIds: ['cmd', 'orc1'], cost: 1 });
    expect(entries[0].summary).toBe('buffs 2 allies within 60 ft (cmd, orc1): +attack; lasts 1 rounds');
  });

  it('never excludes a placement for catching an opponent in the radius (the opponent is simply absent)', async () => {
    const item = realItem('Orc Commander', 'Battle Cry');
    const { combat, combatant } = setup(item, {
      others: [ally('orc1', 3, 0, { traits: ['orc'] }), ally('enemy', 1, 0, { traits: ['orc'] }, 1), ally('enemy2', 2, 1, {}, 1)],
    });
    const [entry] = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entry.affectedIds).toEqual(['cmd', 'orc1']);
  });

  it('skips an ally that already has the effect (same origin item), and offers nothing when every candidate has it', async () => {
    const item = realItem('Orc Commander', 'Battle Cry');
    const has = (originItem) => ({ slug: 'effect-battle-cry', system: { context: { origin: { item: originItem } } } });
    const { combat, combatant } = setup(item, {
      actorOpts: { effects: [has(item.uuid)] },
      others: [ally('orc1', 3, 0, { traits: ['orc'], effects: [has(item.uuid)] }), ally('orc2', 4, 0, { traits: ['orc'] })],
    });
    const [entry] = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entry.affectedIds).toEqual(['orc2']);

    const all = setup(item, { actorOpts: { effects: [has(item.uuid)] }, others: [ally('orc1', 3, 0, { traits: ['orc'], effects: [has('other')] })] });
    expect(await computeNpcSelfEntries(all.combat, all.combatant, 3)).toEqual([]);
  });

  it('skips a placement whose affected set is empty (no eligible ally, actor excluded by the filter)', async () => {
    const item = realItem('Hryngar Taskmaster', 'Take Them Down!');
    const { combat, combatant } = setup(item, { actorOpts: { traits: ['hryngar'], level: 5 }, others: [ally('goblin', 1, 0, { traits: ['goblin'], level: 1 })] });
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
  });

  it('Take Them Down!: applies the ancestry and the level bound together; downed allies are skipped', async () => {
    const item = realItem('Hryngar Taskmaster', 'Take Them Down!');
    const { combat, combatant } = setup(item, {
      actorOpts: { traits: ['hryngar'], level: 5 },
      others: [
        ally('equal', 1, 0, { traits: ['hryngar'], level: 5 }),
        ally('lower', 2, 0, { traits: ['hryngar'], level: 2 }),
        ally('higher', 3, 0, { traits: ['hryngar'], level: 7 }),
        ally('wrong', 1, 1, { traits: ['duergar'], level: 1 }),
        ally('dying', 2, 1, { traits: ['hryngar'], level: 1, conditions: [{ slug: 'dying' }] }),
        ally('beyond-20ft', 5, 0, { traits: ['hryngar'], level: 1 }),
      ],
    });
    const [entry] = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entry.affectedIds).toEqual(['equal', 'lower']);
  });

  it('is gated by cost vs actions remaining', async () => {
    const item = realItem('Orc Commander', 'Battle Cry');
    const { combat, combatant } = setup(item, { others: [ally('orc1', 3, 0, { traits: ['orc'] })] });
    expect(await computeNpcSelfEntries(combat, combatant, 0)).toEqual([]);
  });
});

describe('ally-buff vocabulary: allyEffectSingle (#981)', () => {
  const SYNTHETIC = {
    id: 'ab2', uuid: 'Actor.cmd.Item.ab2', slug: null, name: 'Rally', type: 'action',
    system: {
      actionType: { value: 'action' }, actions: { value: 1 }, traits: { value: [] }, frequency: null, selfEffect: null,
      description: { value: `<p>The creature gives a willing humanoid within 10 feet a +1 status bonus to attack rolls for 1 round.</p><p>@UUID[${BATTLE_CRY}]{Effect: Battle Cry}</p>` },
    },
  };

  it('offers one entry per legal ally within range and filter, none for an opponent or one that already has the effect', async () => {
    const has = { slug: 'effect-battle-cry', system: { context: { origin: { item: SYNTHETIC.uuid } } } };
    const { combat, combatant } = setup(SYNTHETIC, {
      others: [
        ally('h1', 1, 0, { traits: ['humanoid'] }),
        ally('h2', 2, 0, { traits: ['humanoid'] }),
        ally('has', 1, 1, { traits: ['humanoid'], effects: [has] }),
        ally('beast', 1, 2, { traits: ['animal'] }),
        ally('far', 6, 0, { traits: ['humanoid'] }),
        ally('enemy', 1, 3, { traits: ['humanoid'] }, 1),
      ],
    });
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries.map((e) => [e.family, e.targetId, e.affectedIds])).toEqual([
      ['allyEffectSingle', 'h1', ['h1']],
      ['allyEffectSingle', 'h2', ['h2']],
    ]);
    expect(entries[0].summary).toBe('buffs h1: +attack; lasts 1 rounds');
  });
});

describe('buildNpcSelfVocabulary / buildNpcSelfCandidates with ally entries (#981)', () => {
  const area = { itemId: 'a', slug: 'battle-cry', name: 'Battle Cry', family: 'allyEffectArea', cost: 1, targetId: null, affectedIds: ['x', 'y'], tier: 2, summary: 's' };
  const single = (targetId) => ({ itemId: 'b', slug: 'rally', name: 'Rally', family: 'allyEffectSingle', cost: 1, targetId, affectedIds: [targetId], tier: 2, summary: 's' });

  it('carries targetId and affectedIds through and ranks the larger affected set first at equal tier', () => {
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: [single('h1'), area] });
    expect(vocab.map((v) => [v.slug, v.targetId, v.affectedIds])).toEqual([
      ['battle-cry', null, ['x', 'y']],
      ['rally', 'h1', ['h1']],
    ]);
  });

  it('validates a single-ally pick by (slug, targetId) and rejects an unknown target', () => {
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: [single('h1'), single('h2'), area] });
    const ok = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: 'rally', targetId: 'h2' }] });
    expect(ok.map((c) => [c.id, c.targetId])).toEqual([['npcSelf:b:h2', 'h2']]);
    expect(buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: 'rally', targetId: 'nobody' }] })).toEqual([]);
  });

  it('an area pick (targetId null) yields the plain npcSelf id with its affectedIds', () => {
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: [area] });
    const [candidate] = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: 'battle-cry', targetId: null }] });
    expect(candidate).toMatchObject({ id: 'npcSelf:a', targetId: null, affectedIds: ['x', 'y'], family: 'allyEffectArea' });
  });
});

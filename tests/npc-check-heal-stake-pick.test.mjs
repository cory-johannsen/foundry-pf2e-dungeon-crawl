// tests/npc-check-heal-stake-pick.test.mjs
// #1249: Instinctual Tinker's second mode: repair Vool's broken wooden stake
// pick with a flat Crafting DC 20 check.
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from '../scripts/agent-candidates.mjs';
import { STAKE_PICK_FLAG, STAKE_PICK_EFFECT_FLAG } from '../scripts/vool-stake-pick.mjs';
import { installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';

const MODULE = 'pf2e-dungeon-crawl';
const { entries: SLICE } = JSON.parse(readFileSync('tests/fixtures/npc-self-ability-slice.json', 'utf8'));
const real = (actor, name) => structuredClone(SLICE.find((e) => e.actor === actor && e.name === name).item);
const fixture = JSON.parse(readFileSync('tests/fixtures/vool-stake-pick.json', 'utf8'));
const table = JSON.parse(readFileSync('data/vool-stake-pick.json', 'utf8'));

let degreeValue;
let cursed;
beforeEach(() => {
  installGlobals();
  degreeValue = 2;
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => table }));
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; this.total = 7; }
    async evaluate() { return this; }
    async toMessage() {}
  };
  globalThis.CONFIG.Dice.rolls = [globalThis.Roll];
  Object.defineProperty(globalThis.Roll, 'name', { value: 'DamageRoll' });
  globalThis.fromUuid = vi.fn(async () => null);
  cursed = null;
});

/** The pick items with real flag state, plus the effect store. */
function pickItems({ broken }) {
  const flags = new Map();
  const mk = (src) => {
    const f = {};
    if (broken && src.type === 'weapon') f[STAKE_PICK_FLAG] = true;
    flags.set(src._id, f);
    return {
      ...structuredClone(src), id: src._id, flags: { [MODULE]: f },
      getFlag: (m, k) => f[k],
      setFlag: async (m, k, v) => { f[k] = v; },
      unsetFlag: async (m, k) => { delete f[k]; },
    };
  };
  const items = fixture.items.filter((i) => i.name !== 'Instinctual Tinker').map(mk);
  if (broken) {
    const ef = { [STAKE_PICK_EFFECT_FLAG]: true };
    items.push({ id: 'brokenfx', type: 'effect', name: 'Wooden stake pick: broken', flags: { [MODULE]: ef }, getFlag: (m, k) => ef[k] });
  }
  return items;
}

function setup({ who = 'Vool', broken = true, withPick = true } = {}) {
  const tinker = {
    ...real(who, 'Instinctual Tinker'), id: 't1', slug: 'instinctual-tinker', uuid: 'Actor.npc.Item.t1',
    getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
  const npc = makeCombatant({ id: 'npc', gx: 1, gy: 1, disposition: -1 });
  npc.actor.uuid = 'Actor.npc';
  npc.actor.system.details = { level: { value: 2 } };
  npc.actor.system.attributes.hp = { value: 30, max: 30 };
  const picks = withPick ? pickItems({ broken }) : [];
  npc.actor.items = [tinker, ...picks];
  npc.actor.itemTypes.action = [tinker];
  npc.actor.itemTypes.melee = [];
  npc.actor.getRollData = () => ({});
  npc.actor.applyDamage = vi.fn(async () => {});
  npc.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    npc.actor.items = npc.actor.items.filter((i) => !ids.includes(i.id));
  });
  npc.actor.skills.crafting = { roll: vi.fn(async () => ({ degreeOfSuccess: degreeValue, total: 20 })) };
  const combat = makeCombat(npc, [], { picks: [] });
  combat.turns = [npc];
  return { npc, tinker, combat, picks };
}
const pick = { type: 'npcSelf', family: 'checkHeal', itemId: 't1', targetId: null, checkMode: 'repairPick' };
const weaponOf = (ctx) => ctx.npc.actor.items.find((i) => i.type === 'weapon');
const warm = async () => {
  const { loadStakePickTable } = await import('../scripts/vool-stake-pick.mjs');
  await loadStakePickTable();
};

describe('repair mode vocabulary (#1249)', () => {
  it('offers exactly one repair entry while the pick is broken', async () => {
    await warm();
    const ctx = setup({ broken: true });
    const entries = await computeNpcSelfEntries(ctx.combat, ctx.npc, 3);
    const repair = entries.filter((e) => e.checkMode === 'repairPick');
    expect(repair).toHaveLength(1);
    expect(repair[0]).toMatchObject({ family: 'checkHeal', targetId: null, cost: 2 });
    expect(repair[0].summary).toBe('Tinker: repair wooden stake pick (Crafting DC 20)');
  });
  it('offers nothing with the pick intact', async () => {
    await warm();
    const ctx = setup({ broken: false });
    expect(await computeNpcSelfEntries(ctx.combat, ctx.npc, 3)).toEqual([]);
  });
  it('is never offered to a Tinker without the stake-pick tail (Morlock)', async () => {
    await warm();
    const ctx = setup({ who: 'Morlock', broken: true, withPick: true });
    expect((await computeNpcSelfEntries(ctx.combat, ctx.npc, 3)).filter((e) => e.checkMode === 'repairPick')).toEqual([]);
  });
  it('is never offered when the pick text drifted', async () => {
    await warm();
    const ctx = setup({ broken: true });
    ctx.picks.find((i) => i.type === 'action').system.description.value += ' changed';
    expect((await computeNpcSelfEntries(ctx.combat, ctx.npc, 3)).filter((e) => e.checkMode === 'repairPick')).toEqual([]);
  });
});

describe('repair mode execution (#1249)', () => {
  it('success clears the flag and the effect', async () => {
    await warm();
    const ctx = setup({ broken: true });
    degreeValue = 2;
    const res = await executeNpcSelfCandidate(ctx.combat, ctx.npc, pick);
    expect(res).toMatchObject({ performed: true, tone: 'success' });
    expect(res.text).toMatch(/repairs/);
    expect(weaponOf(ctx).getFlag(MODULE, STAKE_PICK_FLAG)).toBeUndefined();
    expect(ctx.npc.actor.items.some((i) => i.id === 'brokenfx')).toBe(false);
  });
  it('critical success also repairs', async () => {
    await warm();
    const ctx = setup({ broken: true });
    degreeValue = 3;
    expect((await executeNpcSelfCandidate(ctx.combat, ctx.npc, pick)).tone).toBe('success');
    expect(weaponOf(ctx).getFlag(MODULE, STAKE_PICK_FLAG)).toBeUndefined();
  });
  it('failure and critical failure leave it broken with no self-damage', async () => {
    await warm();
    for (const value of [1, 0]) {
      const ctx = setup({ broken: true });
      degreeValue = value;
      const res = await executeNpcSelfCandidate(ctx.combat, ctx.npc, pick);
      expect(res).toMatchObject({ performed: true, tone: 'failure' });
      expect(ctx.npc.actor.applyDamage).not.toHaveBeenCalled();
      expect(weaponOf(ctx).getFlag(MODULE, STAKE_PICK_FLAG)).toBe(true);
      expect(ctx.npc.actor.items.some((i) => i.id === 'brokenfx')).toBe(true);
    }
  });
  it('the DC is a flat 20', async () => {
    await warm();
    const ctx = setup({ broken: true });
    await executeNpcSelfCandidate(ctx.combat, ctx.npc, pick);
    const call = ctx.npc.actor.skills.crafting.roll.mock.calls[0][0];
    expect(JSON.stringify(call)).toContain('20');
  });
  it('re-checks live: a pick repaired meanwhile performs nothing', async () => {
    await warm();
    const ctx = setup({ broken: false });
    expect(await executeNpcSelfCandidate(ctx.combat, ctx.npc, pick)).toEqual({ performed: false });
    expect(ctx.npc.actor.skills.crafting.roll).not.toHaveBeenCalled();
  });
});

// #1249 live failure: checkMode was set on the entry but buildNpcSelfVocabulary
// and buildNpcSelfCandidates copy a fixed field list, so the executor never saw
// "repairPick" and ran the ordinary Tinker path ("could not be used").  This
// goes through the whole chain with the entry the real builder produced.
describe('repair mode through the whole chain (#1249)', () => {
  const chain = async (ctx) => {
    const entries = await computeNpcSelfEntries(ctx.combat, ctx.npc, 3);
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: entries });
    const repair = vocab.find((v) => v.summary.includes('repair wooden stake pick'));
    return { entries, vocab, repair };
  };
  const candidateFor = (vocab, repair) => buildNpcSelfCandidates({
    npcSelfVocabulary: vocab,
    picks: [{ type: 'npcSelf', slug: repair.slug, targetId: repair.targetId, itemId: repair.itemId }],
  })[0];

  it('a self pick the way the prompt tells the model to send it (targetId null, no itemId) still resolves', async () => {
    await warm();
    const { vocab } = await chain(setup({ broken: true }));
    const [c] = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: 'instinctual-tinker', targetId: null }] });
    expect(c.checkMode).toBe('repairPick');
  });

  it('the vocabulary entry and the candidate both carry checkMode', async () => {
    await warm();
    const { vocab, repair } = await chain(setup({ broken: true }));
    expect(repair.checkMode).toBe('repairPick');
    expect(candidateFor(vocab, repair).checkMode).toBe('repairPick');
  });

  it('executing the candidate built from the real entry repairs the pick', async () => {
    await warm();
    const ctx = setup({ broken: true });
    degreeValue = 2;
    const { vocab, repair } = await chain(ctx);
    const res = await executeNpcSelfCandidate(ctx.combat, ctx.npc, candidateFor(vocab, repair));
    expect(res).toMatchObject({ performed: true, tone: 'success' });
    expect(weaponOf(ctx).getFlag(MODULE, STAKE_PICK_FLAG)).toBeUndefined();
    expect(ctx.npc.actor.items.some((i) => i.id === 'brokenfx')).toBe(false);
  });

  it('a failed repair through the chain leaves it broken, no damage', async () => {
    await warm();
    const ctx = setup({ broken: true });
    degreeValue = 0;
    const { vocab, repair } = await chain(ctx);
    const res = await executeNpcSelfCandidate(ctx.combat, ctx.npc, candidateFor(vocab, repair));
    expect(res).toMatchObject({ performed: true, tone: 'failure' });
    expect(ctx.npc.actor.applyDamage).not.toHaveBeenCalled();
    expect(weaponOf(ctx).getFlag(MODULE, STAKE_PICK_FLAG)).toBe(true);
  });

  it('is not offered at all with the pick intact or for a plain Morlock', async () => {
    await warm();
    expect((await chain(setup({ broken: false }))).repair).toBeUndefined();
    expect((await chain(setup({ who: 'Morlock', broken: true }))).repair).toBeUndefined();
  });
});

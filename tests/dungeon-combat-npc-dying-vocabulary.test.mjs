// tests/dungeon-combat-npc-dying-vocabulary.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, resolveDyingTargets } from '../scripts/dungeon-combat.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { buildNpcSelfVocabulary } from '../scripts/agent-candidates.mjs';
import { readTrapSoulGems } from '../scripts/npc-dying-abilities.mjs';

// #1064: Drain Soul / Trap Soul vocabulary on the real pack text.
const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-dying-abilities-slice.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const G = 100;
const NOW = 500_000;

const DRAIN_STAKES = 'raises Doomed (death risk) and may cause an unrestorable death';
const TRAP_STAKES = 'traps the soul; body turns to dust (Fort DC 38)';

function flagStore(initial = {}) {
  const store = { ...initial };
  return {
    store,
    getFlag: vi.fn((m, k) => (m === MODULE ? store[k] : undefined)),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { if (m === MODULE) delete store[k]; }),
  };
}

/** A creature combatant. `dying`/`doomed` > 0 add that condition. */
function creature(id, gx, gy, { type = 'npc', disposition = -1, dying = 0, doomed = 0, level = 5, defeated = false } = {}) {
  const conditions = {};
  if (dying) conditions.dying = { value: dying };
  if (doomed) conditions.doomed = { value: doomed };
  const actor = {
    type, uuid: `Actor.${id}`, name: id, level, traits: new Set(),
    system: { attributes: { hp: { value: dying ? 0 : 20, max: 20 } }, traits: { value: [] }, details: { level: { value: level } } },
    getCondition: (slug) => conditions[slug] ?? null,
    conditions: Object.keys(conditions).map((slug) => ({ slug })),
  };
  const token = { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition, uuid: `Scene.s.Token.t-${id}`, getFlag: () => undefined };
  return { id, name: id, isDefeated: defeated, actor, token, getFlag: () => undefined };
}

function eater(which, { gems, others = [], walls = [], at = [5, 5] } = {}) {
  const row = which === 'drain' ? slice['Drain Soul'][0] : slice['Trap Soul'][0];
  const item = { ...structuredClone(row.item), id: `i-${which}`, slug: null, uuid: `Actor.eater.Item.i-${which}`, update: vi.fn(), toMessage: vi.fn(async () => {}) };
  const flags = flagStore(gems ? { trapSoulGems: gems } : {});
  const actor = {
    type: 'npc', uuid: 'Actor.eater', name: 'Eater', traits: new Set(), level: 12,
    items: [item], itemTypes: { action: [item], effect: [], melee: [] },
    system: { attributes: { hp: { value: 100, max: 100 } }, traits: { value: [] } },
    getCondition: () => null, ...flags,
  };
  const token = { id: 't-eater', uuid: 'Scene.s.Token.t-eater', x: at[0] * G, y: at[1] * G, width: 1, height: 1, disposition: -1, getFlag: () => undefined };
  const me = { id: 'eater', name: 'Eater', isDefeated: false, actor, token, getFlag: () => undefined };
  const combat = {
    id: 'c', round: 1, turn: 0, combatants: [me, ...others], getFlag: () => undefined, setFlag: vi.fn(),
    scene: { grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: walls }, tokens: [token, ...others.map((c) => c.token)] },
  };
  me.parent = combat;
  return { combat, me, actor, item, flags };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.game = { messages: { contents: [] }, time: { worldTime: NOW }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = { PF2E: { actionTraits: {}, effectTraits: {} } };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('Drain Soul targets (#1064)', () => {
  it('offers an adjacent dying player character (the #410 downed-PC filter does not apply)', async () => {
    const pc = creature('pc', 6, 5, { type: 'character', disposition: 1, dying: 2 });
    const { combat, me } = eater('drain', { others: [pc] });
    const entries = await computeNpcSelfEntries(combat, me, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      family: 'dyingDrain', slug: 'drain-soul', cost: 3, targetId: 'pc', affectedIds: ['pc'], stakes: DRAIN_STAKES,
      summary: `devour the soul of pc (party member, dying 2): ${DRAIN_STAKES}`,
    });
  });

  it('does not offer a conscious, a defeated, a non-adjacent dying creature or the eater itself', async () => {
    const others = [
      creature('awake', 6, 5, { type: 'character', disposition: 1 }),
      creature('dead', 4, 5, { dying: 1, defeated: true }),
      creature('far', 8, 5, { type: 'character', disposition: 1, dying: 1 }),
    ];
    const { combat, me } = eater('drain', { others });
    expect(await computeNpcSelfEntries(combat, me, 3)).toEqual([]);
    expect(resolveDyingTargets(combat, me, parseSelfAbility(me.actor.items[0])).map((t) => t.combatant.id)).toEqual([]);
  });

  it('needs the full 3 actions', async () => {
    const { combat, me } = eater('drain', { others: [creature('pc', 6, 5, { type: 'character', disposition: 1, dying: 1 })] });
    expect(await computeNpcSelfEntries(combat, me, 2)).toEqual([]);
  });

  it('tags enemy and ally targets and offers them without a side preference', async () => {
    const others = [creature('foe', 6, 5, { type: 'character', disposition: 1, dying: 1 }), creature('pal', 4, 5, { dying: 1 }), creature('orc', 5, 4, { disposition: 1, type: 'npc', dying: 1 })];
    const { combat, me } = eater('drain', { others });
    const summaries = (await computeNpcSelfEntries(combat, me, 3)).map((e) => e.summary);
    expect(summaries).toHaveLength(3);
    expect(summaries.some((s) => s.includes('(party member, '))).toBe(true);
    expect(summaries.some((s) => s.includes('(ally, '))).toBe(true);
    expect(summaries.some((s) => s.includes('(enemy, '))).toBe(true);
  });

  it('ranks higher dying first, a doomed condition breaks ties, and caps at 3', async () => {
    const others = [
      creature('d1', 6, 5, { dying: 1 }), creature('d3', 4, 5, { dying: 3 }), creature('d2a', 5, 4, { dying: 2 }),
      creature('d2doomed', 5, 6, { dying: 2, doomed: 1 }), creature('d1b', 6, 6, { dying: 1 }),
    ];
    const { combat, me } = eater('drain', { others });
    const targets = resolveDyingTargets(combat, me, parseSelfAbility(me.actor.items[0]));
    expect(targets.map((t) => t.combatant.id)).toEqual(['d3', 'd2doomed', 'd2a']);
    expect(targets[1]).toMatchObject({ dying: 2, doomed: 1 });
    expect((await computeNpcSelfEntries(combat, me, 3)).map((e) => e.targetId)).toEqual(['d3', 'd2doomed', 'd2a']);
  });
});

describe('Trap Soul targets (#1064)', () => {
  const trapEntries = (opts) => {
    const s = eater('trap', opts);
    return computeNpcSelfEntries(s.combat, s.me, 1);
  };
  it('offers a visible dying creature of level 17 but not 18, stating the Fortitude DC', async () => {
    const entries = await trapEntries({ others: [creature('l17', 9, 5, { disposition: 1, dying: 1, level: 17 }), creature('l18', 9, 6, { dying: 1, level: 18 })] });
    expect(entries.map((e) => e.targetId)).toEqual(['l17']);
    expect(entries[0]).toMatchObject({
      family: 'dyingTrap', slug: 'trap-soul', cost: 1, stakes: TRAP_STAKES, frequencyLabel: null,
      summary: `trap the soul of l17 (enemy, dying 1): ${TRAP_STAKES}`,
    });
  });
  it('ignores the generic once-per-day frequency (spent item frequency does not hide it)', async () => {
    const s = eater('trap', { others: [creature('v', 9, 5, { dying: 1 })] });
    s.item.system.frequency.value = 0;
    expect(await computeNpcSelfEntries(s.combat, s.me, 1)).toHaveLength(1);
  });
  it('is not offered without line of sight', async () => {
    const wall = { c: [7 * G, 0, 7 * G, 20 * G], move: 20, door: 0, ds: 0 };
    expect(await trapEntries({ others: [creature('hidden', 9, 5, { dying: 1 })], walls: [wall] })).toEqual([]);
  });
  it('is offered at range (no adjacency needed) to a dying PC too', async () => {
    const entries = await trapEntries({ others: [creature('pc', 15, 5, { type: 'character', disposition: 1, dying: 1 })] });
    expect(entries).toHaveLength(1);
    expect(entries[0].summary).toContain('(party member, dying 1)');
  });

  it('the tenth gem works and the eleventh is not offered', async () => {
    const victim = () => creature('v', 9, 5, { dying: 1 });
    expect(await trapEntries({ others: [victim()], gems: { used: 9, max: 10, resetAt: NOW + 100 } })).toHaveLength(1);
    expect(await trapEntries({ others: [victim()], gems: { used: 10, max: 10, resetAt: NOW + 100 } })).toEqual([]);
  });
  it('the daily reset restores the gems after 86400 s', async () => {
    const victim = () => creature('v', 9, 5, { dying: 1 });
    expect(await trapEntries({ others: [victim()], gems: { used: 10, max: 10, resetAt: NOW } })).toHaveLength(1);
    expect(readTrapSoulGems({ getFlag: () => ({ used: 10, max: 10, resetAt: NOW + 1 }) }, NOW)).toMatchObject({ used: 10 });
    expect(readTrapSoulGems({ getFlag: () => ({ used: 10, max: 10, resetAt: NOW }) }, NOW)).toMatchObject({ used: 0 });
    expect(readTrapSoulGems({ getFlag: () => undefined }, NOW)).toMatchObject({ used: 0 });
  });
});

describe('vocabulary pass-through (#1064)', () => {
  it('carries stakes and ranks the entries of one ability by dying value', async () => {
    const others = [creature('d1', 6, 5, { dying: 1 }), creature('d3', 4, 5, { dying: 3 })];
    const { combat, me } = eater('drain', { others });
    const entries = await computeNpcSelfEntries(combat, me, 3);
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: [...entries].reverse() });
    expect(vocab.map((v) => v.targetId)).toEqual(['d3', 'd1']);
    expect(vocab[0]).toMatchObject({ type: 'npcSelf', family: 'dyingDrain', stakes: DRAIN_STAKES, affectedIds: ['d3'] });
  });
});

// #1188: the soul-ability policy gate on the vocabulary entries.
describe('soul-ability policy gate (#1188)', () => {
  /** World settings + party for one test. `party` lists the party member actors' ids. */
  function world({ mode, party = [], gmLess = false } = {}) {
    const values = { dungeonRuns: gmLess ? { s1: { hostUserId: 'host' } } : {} };
    if (mode !== undefined) values.soulAbilitiesOnPcs = mode;
    globalThis.game = {
      ...globalThis.game,
      settings: { get: vi.fn((m, k) => values[k]) },
      actors: { party: { members: party.map((id) => ({ id, type: 'character', uuid: `Actor.${id}` })) } },
    };
  }
  const withScene = (s) => { s.combat.scene.id = 's1'; return s; };
  const pc = (id, gx = 6, gy = 5) => { const c = creature(id, gx, gy, { type: 'character', disposition: 1, dying: 2 }); c.actor.id = id; return c; };
  const npc = (id, gx, gy) => { const c = creature(id, gx, gy, { dying: 1 }); c.actor.id = id; return c; };

  it('automatic (and an unreadable/missing setting) produces entries identical to the pre-change output', async () => {
    const s = eater('drain', { others: [pc('pc'), npc('orc', 4, 5)] });
    world({ party: ['pc'] }); // no setting value at all
    const baseline = await computeNpcSelfEntries(s.combat, s.me, 3);
    world({ mode: 'automatic', party: ['pc'] });
    expect(await computeNpcSelfEntries(s.combat, s.me, 3)).toEqual(baseline);
    globalThis.game = { ...globalThis.game, settings: { get: () => { throw new Error('unregistered'); } }, actors: undefined };
    expect(await computeNpcSelfEntries(s.combat, s.me, 3)).toEqual(baseline);
    expect(baseline).toHaveLength(2);
    for (const e of baseline) {
      expect(e).not.toHaveProperty('needsConfirm');
      expect(e.summary).not.toMatch(/requires GM confirmation/);
    }
  });

  it('confirm with a GM keeps a PC target, marks needsConfirm and annotates the summary; a monster target is untouched', async () => {
    const s = eater('drain', { others: [pc('pc'), npc('orc', 4, 5)] });
    world({ mode: 'confirm', party: ['pc'] });
    const entries = await computeNpcSelfEntries(s.combat, s.me, 3);
    const byTarget = Object.fromEntries(entries.map((e) => [e.targetId, e]));
    expect(byTarget.pc.needsConfirm).toBe(true);
    expect(byTarget.pc.summary).toBe(`devour the soul of pc (party member, dying 2): ${DRAIN_STAKES} -- requires GM confirmation`);
    expect(byTarget.orc).not.toHaveProperty('needsConfirm');
    expect(byTarget.orc.summary).not.toMatch(/GM confirmation/);
  });

  it('confirm GM-less hides the PC entries but still offers non-PC dying targets', async () => {
    const s = withScene(eater('drain', { others: [pc('pc'), npc('orc', 4, 5)] }));
    world({ mode: 'confirm', party: ['pc'], gmLess: true });
    const entries = await computeNpcSelfEntries(s.combat, s.me, 3);
    expect(entries.map((e) => e.targetId)).toEqual(['orc']);
  });

  it('never hides PC entries (GM or not) and keeps non-PC dying targets', async () => {
    const s = withScene(eater('drain', { others: [pc('pc'), npc('orc', 4, 5)] }));
    world({ mode: 'never', party: ['pc'] });
    expect((await computeNpcSelfEntries(s.combat, s.me, 3)).map((e) => e.targetId)).toEqual(['orc']);
    world({ mode: 'never', party: ['pc'], gmLess: true });
    expect((await computeNpcSelfEntries(s.combat, s.me, 3)).map((e) => e.targetId)).toEqual(['orc']);
  });

  it('an AI-controlled party member counts as a PC; a character outside the party and an NPC ally do not', async () => {
    const ally = creature('ally', 4, 5, { type: 'npc', disposition: -1, dying: 1 }); ally.actor.id = 'ally';
    const stranger = pc('stranger', 5, 6);
    const aiPc = pc('aipc', 5, 4);
    const s = eater('drain', { others: [aiPc, stranger, ally] });
    world({ mode: 'never', party: ['aipc', 'ally'] }); // an NPC in the party list is still not type character
    const ids = (await computeNpcSelfEntries(s.combat, s.me, 3)).map((e) => e.targetId).sort();
    expect(ids).toEqual(['ally', 'stranger']);
  });

  it('an always-allowed ability for this combat is offered without confirmation', async () => {
    const s = eater('drain', { others: [pc('pc')] });
    s.combat.getFlag = (m, k) => (k === 'soulAlwaysAllowed' ? { 'drain-soul': true } : undefined);
    world({ mode: 'confirm', party: ['pc'] });
    const [e] = await computeNpcSelfEntries(s.combat, s.me, 3);
    expect(e).not.toHaveProperty('needsConfirm');
    expect(e.summary).not.toMatch(/GM confirmation/);
  });

  it('gates Trap Soul the same way', async () => {
    const s = eater('trap', { others: [pc('pc', 9, 5)] });
    world({ mode: 'confirm', party: ['pc'] });
    const [e] = await computeNpcSelfEntries(s.combat, s.me, 3);
    expect(e).toMatchObject({ family: 'dyingTrap', targetId: 'pc', needsConfirm: true });
    expect(e.summary).toMatch(/ -- requires GM confirmation$/);
    world({ mode: 'never', party: ['pc'] });
    expect(await computeNpcSelfEntries(s.combat, s.me, 3)).toEqual([]);
  });

  it('buildNpcSelfVocabulary carries needsConfirm through to the model-facing entry', () => {
    const vocab = buildNpcSelfVocabulary({
      npcSelfEntries: [{ family: 'dyingDrain', itemId: 'i', slug: 'drain-soul', name: 'Drain Soul', cost: 3, targetId: 'pc', affectedIds: ['pc'], traits: [], summary: 's', needsConfirm: true, dyingScore: 20 }],
      turnState: {},
    });
    expect(vocab[0].needsConfirm).toBe(true);
  });
});

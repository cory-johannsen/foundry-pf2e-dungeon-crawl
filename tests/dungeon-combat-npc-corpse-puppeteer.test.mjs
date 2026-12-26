// tests/dungeon-combat-npc-corpse-puppeteer.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, resolvePuppeteerSubjects } from '../scripts/dungeon-combat.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from '../scripts/agent-candidates.mjs';

// #1063: Necro Puppeteer on the real Resurrection Dragon (Ancient) text.
const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-corpse-targeting-slice.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const G = 100;
const DEGREES = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];

const puppeteerItem = () => ({
  ...structuredClone(slice['Necro Puppeteer'].find((r) => r.sample.includes('Ancient')).item),
  id: 'np1', slug: null, uuid: 'Actor.dragon.Item.np1', update: vi.fn(), toMessage: vi.fn(async () => {}),
});

function makeCreature(id, gx, gy, { disposition = 1, traits = [], dying = 0, defeated = false, outcome = 'failure', hp = 30 } = {}) {
  const actor = {
    type: 'npc', uuid: `Actor.${id}`, name: id, traits: new Set(traits),
    system: { attributes: { hp: { value: hp, max: 30 } }, traits: { value: traits } },
    getCondition: (slug) => (slug === 'dying' && dying ? { value: dying } : null),
    applyDamage: vi.fn(async () => {}),
    saves: { reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } },
  };
  const token = {
    id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition, uuid: `Scene.s.Token.t-${id}`,
    move: vi.fn(async function (to) { this.x = to.x; this.y = to.y; }), update: vi.fn(),
    getFlag: () => undefined,
  };
  return { id, name: id, isDefeated: defeated, actor, token, getFlag: () => undefined };
}

function corpseToken(id, gx, gy, extra = {}) {
  let flag = { diedAtWorldTime: 900, x: gx * G, y: gy * G, name: 'Corpse', level: 3, traits: [], consumedBy: [], ...extra };
  return {
    id, x: gx * G, y: gy * G, width: 1, height: 1, uuid: `Scene.s.Token.${id}`,
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'corpse' ? flag : undefined)),
    setFlag: vi.fn(async (_m, _k, v) => { flag = v; }),
    move: vi.fn(async function (to) { this.x = to.x; this.y = to.y; }),
    update: vi.fn(),
  };
}

function setup({ others = [], corpses = [], walls = [], item = puppeteerItem(), dragonAt = [0, 5] } = {}) {
  const dragon = makeCreature('dragon', dragonAt[0], dragonAt[1], { disposition: -1 });
  dragon.actor.items = [item];
  dragon.actor.itemTypes = { action: [item], effect: [], melee: [] };
  const combatants = [dragon, ...others];
  const combat = {
    id: 'c', round: 1, turn: 0, combatants, getFlag: () => undefined,
    scene: { grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: walls }, tokens: [...combatants.map((c) => c.token), ...corpses] },
  };
  return { combat, dragon, item };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.game = { messages: { contents: [] }, time: { worldTime: 1000 }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = {
    PF2E: { actionTraits: {}, effectTraits: {} },
    Dice: { rolls: [class DamageRoll {
      constructor(f) { this.formula = f; this.total = 20; }
      async evaluate() { return this; }
      async toMessage() {}
      async alter(m) { return { total: Math.floor(this.total * m) }; }
    }] },
  };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

const params = () => parseSelfAbility(puppeteerItem()).params;

describe('resolvePuppeteerSubjects (#1063)', () => {
  it('legal subjects: an ally undead, a dying creature and a corpse; not a healthy living creature', async () => {
    const undead = makeCreature('zombie', 3, 4, { disposition: -1, traits: ['undead'] });
    const dying = makeCreature('pc-dying', 5, 6, { disposition: 1, dying: 1 });
    const healthy = makeCreature('healthy', 7, 12, { disposition: 1 });
    const foes = [makeCreature('f1', 9, 3), makeCreature('f2', 11, 7), makeCreature('f3', 6, 9)];
    const corpse = corpseToken('corpse1', 0, 8);
    const { combat, dragon } = setup({ others: [undead, dying, healthy, ...foes], corpses: [corpse] });
    const subjects = resolvePuppeteerSubjects(combat, dragon, params());
    const byId = Object.fromEntries(subjects.map((s) => [s.subject.id, s.subject.kind]));
    expect(byId).toMatchObject({ 't-zombie': 'undead', 't-pc-dying': 'dying', corpse1: 'corpse' });
    expect(byId['t-healthy']).toBeUndefined();
    expect(byId['t-dragon']).toBeUndefined();
  });

  it('range: 60 ft is in, 61 ft (13 squares) is out', async () => {
    const inRange = corpseToken('in', 12, 5);
    const out = corpseToken('out', 13, 8);
    const { combat, dragon } = setup({ others: [makeCreature('e', 18, 6), makeCreature('e2', 19, 9)], corpses: [inRange, out] });
    const ids = resolvePuppeteerSubjects(combat, dragon, params()).map((s) => s.subject.id);
    expect(ids).toContain('in');
    expect(ids).not.toContain('out');
  });

  it('a subject without line of sight is not legal', async () => {
    const wall = { c: [2 * G, 0, 2 * G, 20 * G], move: 20, door: 0, ds: 0 };
    const { combat, dragon } = setup({ others: [makeCreature('e', 10, 5)], corpses: [corpseToken('behind', 4, 5)], walls: [wall] });
    expect(resolvePuppeteerSubjects(combat, dragon, params()).map((s) => s.subject.id)).not.toContain('behind');
  });

  it('prefers a destination with 2 enemies / 0 allies over 1 enemy / 1 ally', () => {
    // corpse at (5,5); dragon far west. Moving east 6 squares lands at (11,5) beside two enemies;
    // moving north lands at (5,-1)? out of bounds; south lands at (5,11) beside an enemy and an ally.
    const e1 = makeCreature('e1', 12, 5, { disposition: 1 });
    const e2 = makeCreature('e2', 12, 6, { disposition: 1 });
    const e3 = makeCreature('e3', 5, 12, { disposition: 1 });
    const ally = makeCreature('ally', 6, 12, { disposition: -1 });
    const { combat, dragon } = setup({ others: [e1, e2, e3, ally], corpses: [corpseToken('c', 5, 6)], dragonAt: [0, 6] });
    const [best] = resolvePuppeteerSubjects(combat, dragon, params()).filter((s) => s.subject.id === 'c');
    expect(best).toMatchObject({ enemies: 2, allies: 0, score: 2 });
    expect(best.destination).toEqual({ x: 11 * G, y: 6 * G });
  });

  it('a wall shortens the move; no catchable enemy offers nothing', () => {
    const e = makeCreature('e', 12, 6, { disposition: 1 });
    const open = setup({ others: [e], corpses: [corpseToken('c', 5, 6)], dragonAt: [0, 6] });
    expect(resolvePuppeteerSubjects(open.combat, open.dragon, params())[0].destination.x).toBe(11 * G);
    const wall = { c: [8 * G, 0, 8 * G, 30 * G], move: 20, door: 0, ds: 0 };
    const walled = setup({ others: [makeCreature('e', 12, 6), makeCreature('e2', 7, 7)], corpses: [corpseToken('c', 5, 6)], walls: [wall], dragonAt: [0, 6] });
    const [best] = resolvePuppeteerSubjects(walled.combat, walled.dragon, params());
    expect(best.destination.x).toBeLessThanOrEqual(7 * G);
    expect(best.score).toBe(1);
    const none = setup({ others: [], corpses: [corpseToken('c2', 5, 6)] });
    expect(resolvePuppeteerSubjects(none.combat, none.dragon, params())).toEqual([]);
  });

  it('is capped at three entries', () => {
    const enemies = [9, 10, 11, 12, 13].map((y) => makeCreature(`e${y}`, 12, y));
    const corpses = [9, 10, 11, 12, 13].map((y) => corpseToken(`cc${y}`, 5, y));
    const { combat, dragon } = setup({ others: enemies, corpses, dragonAt: [4, 5] });
    expect(resolvePuppeteerSubjects(combat, dragon, params())).toHaveLength(3);
  });
});

describe('Necro Puppeteer entries and execution (#1063)', () => {
  const build = () => {
    const e1 = makeCreature('e1', 12, 5, { disposition: 1 });
    const e2 = makeCreature('e2', 12, 6, { disposition: 1 });
    const corpse = corpseToken('corpse1', 5, 6);
    const ctx = setup({ others: [e1, e2], corpses: [corpse], dragonAt: [0, 6] });
    return { ...ctx, e1, e2, corpse };
  };

  it('offers a corpseMoveBlast entry per subject with a deterministic summary', async () => {
    const { combat, dragon } = build();
    const entries = await computeNpcSelfEntries(combat, dragon, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: 'corpseMoveBlast', targetId: 'corpse1', cost: 2, slug: 'necro-puppeteer' });
    expect(entries[0].summary).toBe('moves a corpse 30 ft and blasts 6d8 void in 10 ft (~2 enemies, 0 allies)');
    expect(await computeNpcSelfEntries(combat, dragon, 1)).toEqual([]);
  });

  it('survives vocabulary validation', async () => {
    const { combat, dragon } = build();
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: await computeNpcSelfEntries(combat, dragon, 3) });
    const out = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: 'necro-puppeteer', targetId: 'corpse1' }] });
    expect(out.map((c) => [c.id, c.family])).toEqual([['npcSelf:np1:corpse1', 'corpseMoveBlast']]);
  });

  it('moves the corpse token, blasts the enemies and spares the subject', async () => {
    const { combat, dragon, item, corpse, e1, e2 } = build();
    const result = await executeNpcSelfCandidate(combat, dragon, { type: 'npcSelf', itemId: 'np1', family: 'corpseMoveBlast', targetId: 'corpse1' });
    expect(result.performed).toBe(true);
    expect(corpse.move).toHaveBeenCalledWith({ x: 11 * G, y: 6 * G, action: 'displace' }, { pf2edcScripted: true });
    expect(e1.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(e2.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(item.toMessage).toHaveBeenCalled();
    expect(result.text).toMatch(/2 creatures/);
  });

  it('a creature subject takes no damage from its own wave and an allied undead is legal', async () => {
    const zombie = makeCreature('zombie', 5, 6, { disposition: -1, traits: ['undead'] });
    const e1 = makeCreature('e1', 12, 6, { disposition: 1 });
    const { combat, dragon } = setup({ others: [zombie, e1], dragonAt: [0, 6] });
    const entries = await computeNpcSelfEntries(combat, dragon, 3);
    expect(entries.map((e) => e.targetId)).toEqual(['t-zombie']);
    const result = await executeNpcSelfCandidate(combat, dragon, { type: 'npcSelf', itemId: 'np1', family: 'corpseMoveBlast', targetId: 't-zombie' });
    expect(result.performed).toBe(true);
    expect(zombie.token.move).toHaveBeenCalled();
    expect(zombie.actor.applyDamage).not.toHaveBeenCalled();
    expect(e1.actor.applyDamage).toHaveBeenCalled();
  });

  it('a stale subject at execution is performed:false and spends nothing', async () => {
    const { combat, dragon, item, corpse } = build();
    corpse.getFlag.mockImplementation(() => undefined); // record gone
    const result = await executeNpcSelfCandidate(combat, dragon, { type: 'npcSelf', itemId: 'np1', family: 'corpseMoveBlast', targetId: 'corpse1' });
    expect(result).toEqual({ performed: false });
    expect(corpse.move).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

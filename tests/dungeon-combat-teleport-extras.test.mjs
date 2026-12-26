import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { applyAgentDecision, getPendingAgentTurn, computeNpcMoveEntries, handleTimedSelfStateEffectDeleted, readSwallows } from '../scripts/dungeon-combat.mjs';
import { parseMovementAbility } from '../scripts/npc-move-parse.mjs';
import { setTimedTable, validateTimedTable, timedEntryFor } from '../scripts/npc-timed-self-state.mjs';
import { setCorpseTable } from '../scripts/npc-corpse-table.mjs';
import { setInhabitTable } from '../scripts/inhabit-body.mjs';
import { G, MODULE_ID, installGlobals, makeCombatant, makeCombat, turnState } from './helpers/feat-execution-fixture.mjs';

// #1743: Ride the Moonbeams, Forest Step and Shadow Step: teleports with extras, on the real pf2e 8.7.2 texts.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const sliceFile = load('tests/fixtures/npc-timed-self-state-slice.json');
const table = validateTimedTable(load('data/npc-timed-self-states.json')).entries;
const entryFor = (item) => timedEntryFor(null, item, table);

let totals;
let rolled;
beforeEach(() => {
  installGlobals();
  setTimedTable(table);
  setCorpseTable([]);
  setInhabitTable([]);
  totals = {};
  rolled = [];
  globalThis.game.settings = { get: (_m, key) => (key === 'movementStepDelayMs' ? 0 : undefined) };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.system = { id: 'pf2e' };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; rolled.push(formula); }
    async evaluate() { this.total = totals[this.formula] ?? 2; return this; }
    async toMessage() {}
  };
  globalThis.fromUuid = vi.fn(async (uuid) => {
    const e = sliceFile.effects[String(uuid).split('.').pop()];
    if (!e) return null;
    const source = { name: e.name, type: 'effect', system: { description: { value: '' }, duration: structuredClone(e.duration), rules: [{ key: 'BaseSpeed', selector: 'fly', value: 25 }], traits: { value: [] } }, flags: {} };
    return { name: e.name, slug: 'effect-ride-the-moonbeams', system: source.system, toObject: () => structuredClone(source) };
  });
});
afterEach(() => { setTimedTable(null); setCorpseTable(null); setInhabitTable(null); });

function real(actorName, abilityName, id = 'ab1') {
  const row = sliceFile.entries.find((x) => x.actor === actorName && x.name === abilityName);
  const item = structuredClone(row.item);
  const f = item.system.frequency;
  if (f && f.value === undefined) f.value = f.max;
  return {
    id, slug: null, ...item,
    update: vi.fn(async function (changes) { if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value']; }),
    toMessage: vi.fn(async () => {}),
  };
}

const forestEverywhere = () => ({ getFlag: () => undefined, behaviors: [{ type: 'pf2e-dungeon-crawl.terrain', disabled: false, system: { kind: 'forest' } }], testPoint: () => true });
const forestBetween = (x0, x1) => ({ getFlag: () => undefined, behaviors: [{ type: 'pf2e-dungeon-crawl.terrain', disabled: false, system: { kind: 'forest' } }], testPoint: ({ x }) => x >= x0 * G && x < x1 * G });

function setup({ item, opponents, picks, hp = 20, maxHp = 20, moverAt = [0, 1], width = 20, actionsRemaining = 3, regions = [], darkness, moonlight = false, effects = [] }) {
  const mover = makeCombatant({ id: 'npc', gx: moverAt[0], gy: moverAt[1], disposition: -1, action: [item], effect: effects });
  mover.actor.system.attributes.hp = { value: hp, max: maxHp };
  mover.actor.system.abilities = { con: { mod: 0 } };
  mover.actor.getActiveTokens = () => [mover.token];
  const combat = makeCombat(mover, opponents, { picks, width, actionsRemaining });
  combat.turns = [mover, ...opponents];
  combat.scene.regions = regions;
  if (darkness !== undefined) combat.scene.environment = { darknessLevel: darkness };
  combat.scene.getFlag = (_m, key) => (key === 'moonlight' ? moonlight : undefined);
  return { mover, combat };
}
const goblin = (gx, gy = 1) => makeCombatant({ id: 'gob', gx, gy, disposition: 1 });
const vocab = async (combat) => (await getPendingAgentTurn(combat)).npcMoveVocabulary;

describe('parsing', () => {
  it('a table-matched teleport parses to a teleport plan carrying its extras; a changed text or another table-less item does not', () => {
    const item = real('Zomok', 'Forest Step');
    const d = parseMovementAbility(item, { entryFor });
    expect(d).toMatchObject({ cost: 1, rechargeFormula: '1d6+1', plan: { kind: 'teleport', teleportFeet: 120, extras: { entryKey: 'forest-step-zomok', requireTerrain: 'forest', heal: '10d10', leaveSwallowed: true } } });
    expect(parseMovementAbility(item)).toBeNull();
    const changed = { ...item, system: { ...item.system, description: { value: `${item.system.description.value} Extra.` } } };
    expect(parseMovementAbility(changed, { entryFor })).toBeNull();
    expect(parseMovementAbility({ ...item, system: { ...item.system, actions: { value: 2 } } }, { entryFor })).toBeNull();
  });
  it('an unmatched teleport parses exactly as before, with or without the lookup', () => {
    const jaunt = { type: 'action', name: 'Jaunt', system: { actionType: { value: 'action' }, actions: { value: 1 }, traits: { value: [] }, frequency: null, description: { value: "<p>The poracha teleports up to 40 feet to a location it can see.</p>\n<p>It can't use Jaunt again for [[/gmr 1d4 #Recharge Jaunt]]{1d4 rounds}.</p>" } } };
    const plain = parseMovementAbility(jaunt);
    expect(plain.plan).toEqual({ kind: 'teleport', teleportFeet: 40, suppressReactions: false });
    expect(parseMovementAbility(jaunt, { entryFor })).toEqual(plain);
  });
  it('a once-per-round entry is limited by a one-round recharge, not a frequency count', () => {
    const d = parseMovementAbility(real('Moon Hag', 'Ride the Moonbeams'), { entryFor });
    expect(d.frequency).toBeNull();
    expect(d.rechargeFormula).toBe('1');
    expect(d.plan.extras).toMatchObject({ entryKey: 'ride-the-moonbeams-moon-hag', grantEffect: true, moonlightFeet: 60, effectUuid: expect.stringMatching(/eoIEdBBzgyChUmB9$/) });
    expect(d.plan.teleportFeet).toBe(30);
  });
});

describe('Ride the Moonbeams', () => {
  const MOON = () => real('Moon Hag', 'Ride the Moonbeams');
  it('teleports 30 feet, or 60 feet in moonlight', async () => {
    const far = goblin(10);
    const { combat } = setup({ item: MOON(), opponents: [far], picks: [] });
    expect(await vocab(combat)).toEqual([]);
    const lit = setup({ item: MOON(), opponents: [goblin(10)], picks: [], moonlight: true });
    const v = await vocab(lit.combat);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ kind: 'teleport', slug: 'ride-the-moonbeams', cost: 1 });
    const near = setup({ item: MOON(), opponents: [goblin(7)], picks: [] });
    expect(await vocab(near.combat)).toHaveLength(1);
  });
  it('teleports, then grants the fly effect (not agentSelfEffect) and records the one-round recharge', async () => {
    const item = MOON();
    const { mover, combat } = setup({ item, opponents: [goblin(7)], picks: [{ type: 'npcMove', slug: 'ride-the-moonbeams', targetId: 'gob' }] });
    await applyAgentDecision(combat, 'npc', 'npcMove:ab1:next-to:gob', 'r');
    expect(mover.token.move).toHaveBeenLastCalledWith({ x: 6 * G, y: 1 * G, action: 'displace' });
    const [type, [source]] = mover.actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe('Item');
    expect(source.name).toBe('Effect: Ride the Moonbeams');
    expect(source.flags[MODULE_ID].agentSelfEffect).toBeUndefined();
    expect(source.flags[MODULE_ID].timedSelfState).toEqual({ entryKey: 'ride-the-moonbeams-moon-hag', endsAtRound: combat.round + 1, startElevation: 0 });
    expect(source.system.duration).toMatchObject({ unit: 'rounds', value: 1, expiry: 'turn-end' });
    expect(combat.getFlag(MODULE_ID, 'abilityRecharge')).toEqual({ npc: { 'ride-the-moonbeams': { availableAtRound: combat.round + 2 } } });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('airborne when the effect ends, it lands with no fall damage; a creature with its own fly Speed stays up', async () => {
    const item = MOON();
    const { mover, combat } = setup({ item, opponents: [goblin(7)], picks: [] });
    const marked = { type: 'effect', name: 'Effect: Ride the Moonbeams', parent: mover.actor, flags: { [MODULE_ID]: { timedSelfState: { entryKey: 'ride-the-moonbeams-moon-hag', endsAtRound: 2, startElevation: 0 } } }, getFlag: () => undefined, setFlag: vi.fn(async () => {}) };
    mover.token.elevation = 25;
    await handleTimedSelfStateEffectDeleted(marked);
    expect(mover.token.elevation).toBe(0);
    expect(mover.actor.applyDamage).not.toHaveBeenCalled();
    const flier = setup({ item: MOON(), opponents: [goblin(7)], picks: [] });
    flier.mover.actor.system.movement.speeds.fly = { value: 30 }; // #3696: the live prepared shape (any source: innate or a granted BaseSpeed)
    flier.mover.token.elevation = 25;
    await handleTimedSelfStateEffectDeleted({ ...marked, parent: flier.mover.actor });
    expect(flier.mover.token.elevation).toBe(25);
    void combat;
  });
  it('a hag on a raised level (elevation 10) that never flew stays at 10 when the effect settles', async () => {
    const { mover } = setup({ item: MOON(), opponents: [goblin(7)], picks: [] });
    const marked = { type: 'effect', name: 'Effect: Ride the Moonbeams', parent: mover.actor, flags: {}, getFlag: () => undefined, setFlag: vi.fn(async () => {}) };
    marked.flags[MODULE_ID] = { timedSelfState: { entryKey: 'ride-the-moonbeams-moon-hag', endsAtRound: 2, startElevation: 10 } };
    mover.token.elevation = 10;
    await handleTimedSelfStateEffectDeleted(marked);
    expect(mover.token.elevation).toBe(10);
    mover.token.elevation = 35; // it flew up during the effect: back to where it started
    marked.flags[MODULE_ID].timedSelfState.settled = undefined;
    await handleTimedSelfStateEffectDeleted(marked);
    expect(mover.token.elevation).toBe(10);
  });
  it('a deleted actor (dungeon cleanup) does not settle its timed effect', async () => {
    const { mover } = setup({ item: MOON(), opponents: [goblin(7)], picks: [] });
    mover.actor.unsetFlag = vi.fn(async () => {});
    mover.actor.id = 'gone';
    mover.actor.collection = { has: () => false };
    const marked = { type: 'effect', parent: mover.actor, flags: { [MODULE_ID]: { timedSelfState: { entryKey: 'ride-the-moonbeams-moon-hag', endsAtRound: 2, startElevation: 0 } } }, getFlag: () => undefined, setFlag: vi.fn(async () => {}) };
    mover.token.elevation = 25;
    await handleTimedSelfStateEffectDeleted(marked);
    expect(marked.setFlag).not.toHaveBeenCalled();
    expect(mover.token.elevation).toBe(25);
  });
});

describe('Forest Step', () => {
  const ZOMOK = () => real('Zomok', 'Forest Step');
  const pick = [{ type: 'npcMove', slug: 'forest-step', targetId: 'gob' }];
  it('needs forest at both ends: offered in a forest, not with no terrain data, no forest, or forest at the start only', async () => {
    expect(await vocab(setup({ item: ZOMOK(), opponents: [goblin(7)], picks: [], regions: [forestEverywhere()] }).combat)).not.toEqual([]);
    expect(await vocab(setup({ item: ZOMOK(), opponents: [goblin(7)], picks: [], regions: [] }).combat)).toEqual([]);
    const water = { getFlag: () => undefined, behaviors: [{ type: 'pf2e-dungeon-crawl.terrain', disabled: false, system: { kind: 'water' } }], testPoint: () => true };
    expect(await vocab(setup({ item: ZOMOK(), opponents: [goblin(7)], picks: [], regions: [water] }).combat)).toEqual([]);
    expect(await vocab(setup({ item: ZOMOK(), opponents: [goblin(7)], picks: [], regions: [forestBetween(0, 3)] }).combat)).toEqual([]);
    expect(await vocab(setup({ item: ZOMOK(), opponents: [goblin(7)], picks: [], regions: [forestBetween(3, 20)] }).combat)).toEqual([]);
  });
  it('teleports, heals 10d10 (the system caps at max), spends a use and starts the 1d6+1 recharge', async () => {
    totals['10d10'] = 55;
    totals['1d6+1'] = 4;
    const item = ZOMOK();
    const { mover, combat } = setup({ item, opponents: [goblin(7)], picks: pick, hp: 80, maxHp: 100, regions: [forestEverywhere()] });
    await applyAgentDecision(combat, 'npc', 'npcMove:ab1:next-to:gob', 'r');
    expect(mover.token.move).toHaveBeenLastCalledWith({ x: 6 * G, y: 1 * G, action: 'displace' });
    expect(mover.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -55 }));
    expect(item.system.frequency.value).toBe(2);
    expect(combat.getFlag(MODULE_ID, 'abilityRecharge')).toEqual({ npc: { 'forest-step': { availableAtRound: combat.round + 4 } } });
    expect(await vocab(combat)).toEqual([]);
  });
  it('a swallowed creature is released where it was, not carried along', async () => {
    const item = ZOMOK();
    const victim = makeCombatant({ id: 'vic', gx: 0, gy: 1, disposition: 1 });
    const { mover, combat } = setup({ item, opponents: [goblin(7), victim], picks: pick, regions: [forestEverywhere()] });
    await combat.setFlag(MODULE_ID, 'swallows', { vic: { swallowerId: 'npc', appliedConditions: [], effectIds: [], restoreElevation: 0 } });
    await applyAgentDecision(combat, 'npc', 'npcMove:ab1:next-to:gob', 'r');
    expect(readSwallows(combat)).toEqual({});
    expect(mover.token.x).toBe(6 * G);
    expect(victim.token.x).not.toBe(6 * G);
  });
});

describe('Shadow Step', () => {
  const AVA = () => real('Avathrael Realmshaper', 'Shadow Step');
  const pick = [{ type: 'npcMove', slug: 'shadow-step', targetId: 'gob' }];
  it('needs dim light or darkness at both ends: offered in dim light and darkness, not in bright light, not when light cannot be read', () => {
    const offered = (opts) => {
      const g = goblin(7);
      const { combat, mover } = setup({ item: AVA(), opponents: [g], picks: [], ...opts });
      return computeNpcMoveEntries(combat, mover, [g], 3).length;
    };
    expect(offered({ darkness: 0.5 })).toBe(1);
    expect(offered({ darkness: 0.9 })).toBe(1);
    expect(offered({ darkness: 0 })).toBe(0);
    expect(offered({})).toBe(0);
  });
  it('is two distinct candidates: 1 action without the heal, 2 actions with the 8d10 heal', async () => {
    const { combat } = setup({ item: AVA(), opponents: [goblin(7)], picks: [], darkness: 0.5, hp: 10 });
    const v = await vocab(combat);
    const next = v.filter((e) => e.posture === 'next-to');
    expect(next.map((e) => [e.slug, e.cost, e.variant ?? null])).toEqual([['shadow-step', 1, null], ['shadow-step:heal', 2, 'heal']]);
    expect(next[1].summary).toMatch(/8d10/);
    expect(next[0].summary).not.toMatch(/8d10/);
    const cands = (await getPendingAgentTurn(combat)).candidates.filter((c) => c.type === 'npcMove');
    expect(new Set(cands.map((c) => c.id)).size).toBe(cands.length);
    const one = setup({ item: AVA(), opponents: [goblin(7)], picks: [], darkness: 0.5, actionsRemaining: 1 });
    expect([...new Set((await vocab(one.combat)).map((e) => e.cost))]).toEqual([1]);
  });
  it('at 1 action it heals nothing, spends 1 action and starts the 1d4 recharge', async () => {
    totals['1d4'] = 3;
    const item = AVA();
    const { mover, combat } = setup({ item, opponents: [goblin(7)], picks: [{ type: 'npcMove', slug: 'shadow-step', targetId: 'gob' }], hp: 50, maxHp: 100, darkness: 0.5 });
    await applyAgentDecision(combat, 'npc', 'npcMove:ab1:next-to:gob', 'r');
    expect(mover.token.move).toHaveBeenLastCalledWith({ x: 6 * G, y: 1 * G, action: 'displace' });
    expect(mover.actor.applyDamage).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(2);
    expect(combat.getFlag(MODULE_ID, 'abilityRecharge').npc['shadow-step']).toEqual({ availableAtRound: combat.round + 3 });
    expect(item.system.frequency.value).toBe(1);
  });
  it('at 2 actions it heals 8d10 and spends 2 actions', async () => {
    totals['8d10'] = 44;
    const item = AVA();
    const { mover, combat } = setup({ item, opponents: [goblin(7)], picks: [{ type: 'npcMove', slug: 'shadow-step:heal', targetId: 'gob' }], hp: 50, maxHp: 100, darkness: 0.5 });
    await applyAgentDecision(combat, 'npc', 'npcMove:ab1:next-to:gob:heal', 'r');
    expect(mover.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -44 }));
    expect(turnState(combat).actionsRemaining).toBe(1);
  });
  it('the heal variant is not offered to a creature at full Hit Points', async () => {
    const { combat } = setup({ item: AVA(), opponents: [goblin(7)], picks: [], hp: 100, maxHp: 100, darkness: 0.5 });
    expect([...new Set((await vocab(combat)).map((e) => e.cost))]).toEqual([1]);
  });
  it('the other Shadow Step variants stay unmatched', () => {
    for (const [actor] of [['Shadow Yai'], ['Svartalfar Killer'], ['Betobeto-San']]) {
      const row = sliceFile.entries.find((x) => x.actor === actor && x.name === 'Shadow Step');
      expect(parseMovementAbility({ ...row.item, id: 'x' }, { entryFor })?.plan?.extras).toBeUndefined();
    }
  });
});

describe('an unmatched teleport is unchanged', () => {
  it('an item with no table entry plans and runs as before (Jaunt)', async () => {
    const jaunt = { id: 'ab1', name: 'Jaunt', slug: null, type: 'action', system: { actionType: { value: 'action' }, actions: { value: 1 }, traits: { value: [] }, frequency: null, description: { value: "<p>The poracha teleports up to 40 feet to a location it can see.</p>\n<p>It can't use Jaunt again for [[/gmr 1d4 #Recharge Jaunt]]{1d4 rounds}.</p>" } }, update: vi.fn(), toMessage: vi.fn(async () => {}) };
    const { mover, combat } = setup({ item: jaunt, opponents: [goblin(7)], picks: [{ type: 'npcMove', slug: 'jaunt', targetId: 'gob' }] });
    await applyAgentDecision(combat, 'npc', 'npcMove:ab1:next-to:gob', 'r');
    expect(mover.token.move).toHaveBeenLastCalledWith({ x: 6 * G, y: 1 * G, action: 'displace' });
    expect(mover.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(computeNpcMoveEntries(combat, mover, [goblin(7)], 3)).toEqual([]);
  });
});

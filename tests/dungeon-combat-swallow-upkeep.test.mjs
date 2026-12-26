// tests/dungeon-combat-swallow-upkeep.test.mjs
// #1421 Task 3: a swallowed creature follows its swallower, takes the listed
// damage at the end of its own turns, and every exit path cleans up only what
// the module applied.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  strideByPosture, applyAgentDecision, getPendingAgentTurn, followSwallowed, endSwallow, endSwallowsAtCombatEnd,
  handleSwallowCombatantGone, handleSwallowerTokenDeleted, runSaveOutcomeTurnEnd, readSwallows, swallowRecordOf,
} from '../scripts/dungeon-combat.mjs';
import { G, installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';

const MODULE = 'pf2e-dungeon-crawl';
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });

function mk({ id, gx, gy, disposition, type = 'npc', conditions = [] }) {
  const c = makeCombatant({ id, gx, gy, disposition, type });
  c.actor.conditions = conditions.map((slug) => ({ slug }));
  c.token.elevation = 0;
  c.actor.itemTypes.effect = [];
  c.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
  c.actor.decreaseCondition = vi.fn(async function (slug) { this.conditions = this.conditions.filter((x) => x.slug !== slug); });
  return c;
}

async function board({ applied = ['grabbed', 'slowed'], pcConditions = ['grabbed', 'slowed'], extra = [] } = {}) {
  const npc = mk({ id: 'npc', gx: 3, gy: 1, disposition: -1 });
  const pc = mk({ id: 'pc', gx: 3, gy: 1, disposition: 1, type: 'character', conditions: pcConditions });
  pc.token.elevation = 0;
  const gob = mk({ id: 'gob', gx: 12, gy: 1, disposition: 1 });
  const air = { id: 'air1', delete: vi.fn(async () => { pc.actor.itemTypes.effect = pc.actor.itemTypes.effect.filter((e) => e.id !== 'air1'); }) };
  pc.actor.itemTypes.effect = [air];
  const others = [pc, gob, ...extra];
  const combat = makeCombat(npc, others, { picks: [], width: 20 });
  combat.turns = [npc, ...others];
  combat.combatants = Object.assign([npc, ...others], { get: (id) => [npc, ...others].find((c) => c.id === id) });
  for (const c of combat.combatants) { c.parent = combat; c.combat = combat; }
  combat.unsetFlag = vi.fn(async () => {});
  await combat.setFlag(MODULE, 'swallows', {
    pc: { swallowerId: 'npc', damage: '(2d10+6)[bludgeoning]', rupture: 20, size: 'huge', targetSize: 'med', escapeDc: 27, restoreElevation: 5, effectIds: ['air1'], appliedConditions: applied },
  });
  return { npc, pc, gob, combat, air };
}

let rolls;
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === 'movementStepDelayMs' ? 0 : undefined) };
  globalThis.game.users = { activeGM: { isSelf: true } };
  rolls = [];
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; this.total = 17; rolls.push(formula); }
    async evaluate() { return this; }
    async toMessage() {}
  };
  globalThis.CONFIG.Dice.rolls = [globalThis.Roll];
  Object.defineProperty(globalThis.Roll, 'name', { value: 'DamageRoll' });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('followSwallowed (#1421)', () => {
  it('places each swallowed token in the swallower cell and elevation with teleport', async () => {
    const { npc, pc, combat } = await board();
    npc.token.x = 8 * G; npc.token.y = 2 * G; npc.token.elevation = 10;
    await followSwallowed(combat, npc);
    expect(pc.token.move).toHaveBeenCalledWith({ x: 8 * G, y: 2 * G, elevation: 10, action: "displace" }, { pf2edcScripted: true });
  });
  it('ignores a swallower that holds nobody', async () => {
    const { pc, gob, combat } = await board();
    await followSwallowed(combat, gob);
    expect(pc.token.update).not.toHaveBeenCalled();
  });
  it('strideByPosture: the swallowed token ends in the swallower cell', async () => {
    const { npc, pc, gob, combat } = await board();
    expect(await strideByPosture(combat, npc, 'approach', gob)).toBe('moved');
    expect(cellOf(npc).gx).toBeGreaterThan(3);
    expect(cellOf(pc)).toEqual(cellOf(npc));
  });
  it('an NPC move ability: the swallowed token ends in the swallower cell', async () => {
    const { npc, pc, combat } = await board();
    const item = {
      id: 'g1', name: 'Gallop', slug: null, type: 'action',
      system: { actionType: { value: 'action' }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: '<p>The riding horse Strides twice. It has a +10-foot circumstance bonus to its Speed during these Strides.</p>' } },
      update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
    };
    npc.actor.itemTypes.action = [item];
    npc.actor.items = [item];
    combat.getFlag(MODULE, 'agentTurnState').maneuverPicks = [{ type: 'npcMove', slug: 'gallop', targetId: 'gob' }];
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, 'npc', 'npcMove:g1:approach:gob', 'r');
    expect(cellOf(npc).gx).toBeGreaterThan(8);
    expect(cellOf(pc)).toEqual(cellOf(npc));
  });
});

describe('per-turn damage (#1421)', () => {
  it('lands at the end of the swallowed creature own turn through the damage funnel', async () => {
    const { pc, combat } = await board();
    await runSaveOutcomeTurnEnd(pc);
    expect(rolls).toEqual(['(2d10+6)[bludgeoning]']);
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it('does not land at the end of another creature turn', async () => {
    const { npc, gob, pc, combat } = await board();
    await runSaveOutcomeTurnEnd(npc);
    await runSaveOutcomeTurnEnd(gob);
    expect(pc.actor.applyDamage).not.toHaveBeenCalled();
  });
  it('a comma damage list is rolled as one group', async () => {
    const { pc, combat } = await board();
    await combat.setFlag(MODULE, 'swallows', { pc: { ...swallowRecordOf(combat, 'pc'), damage: '2d6[bludgeoning],1d6[acid]' } });
    await runSaveOutcomeTurnEnd(pc);
    expect(rolls).toEqual(['{2d6[bludgeoning],1d6[acid]}']);
  });
});

describe('endSwallow (#1421)', () => {
  it('removes the applied conditions, the air effect and the record, and places the creature beside the swallower', async () => {
    const { npc, pc, combat, air } = await board();
    const out = await endSwallow(combat, 'pc', { reason: 'escaped' });
    expect(out).toEqual({ exited: true });
    expect(pc.actor.conditions).toEqual([]);
    expect(air.delete).toHaveBeenCalled();
    expect(readSwallows(combat)).toEqual({});
    const a = cellOf(pc); const b = cellOf(npc);
    expect(Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy))).toBe(1);
    expect(pc.token.move).toHaveBeenLastCalledWith(expect.objectContaining({ elevation: 5, action: "displace" }), { pf2edcScripted: true });
  });
  it('leaves a pre-existing Slowed and Grabbed from another source alone', async () => {
    const { pc, combat } = await board({ applied: [] });
    await endSwallow(combat, 'pc', { reason: 'escaped' });
    expect(pc.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(pc.actor.conditions.map((c) => c.slug).sort()).toEqual(['grabbed', 'slowed']);
  });
  it('removes the Off-Guard effect put on the swallower by this swallowed creature only', async () => {
    const { npc, combat } = await board();
    const mine = { id: 'og1', flags: { [MODULE]: { swallowOffGuardOrigin: 'pc' } }, delete: vi.fn(async () => {}) };
    const other = { id: 'og2', flags: { [MODULE]: { swallowOffGuardOrigin: 'zz' } }, delete: vi.fn(async () => {}) };
    npc.actor.itemTypes.effect = [mine, other];
    await endSwallow(combat, 'pc', { reason: 'escaped' });
    expect(mine.delete).toHaveBeenCalled();
    expect(other.delete).not.toHaveBeenCalled();
  });
  it('no free adjacent square: nearest free square and a GM note', async () => {
    const ring = [];
    for (let gx = 2; gx <= 4; gx += 1) for (let gy = 0; gy <= 2; gy += 1) if (!(gx === 3 && gy === 1)) ring.push(mk({ id: `r${gx}${gy}`, gx, gy, disposition: 1 }));
    const { npc, pc, combat } = await board({ extra: ring });
    ring.forEach((c) => { c.parent = combat; c.combat = combat; });
    await endSwallow(combat, 'pc', { reason: 'escaped' });
    const a = cellOf(pc); const b = cellOf(npc);
    expect(Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy))).toBe(2);
    expect(globalThis.ChatMessage.create).toHaveBeenCalled();
  });
  it('is a no-op without a record', async () => {
    const { combat } = await board();
    expect(await endSwallow(combat, 'nobody', { reason: 'x' })).toEqual({ exited: false });
  });
});

describe('combat end and swallower loss (#1421)', () => {
  it('combat end removes conditions, air and leaves no placement', async () => {
    const { pc, combat, air } = await board();
    await endSwallowsAtCombatEnd(combat);
    expect(pc.actor.conditions).toEqual([]);
    expect(air.delete).toHaveBeenCalled();
    expect(pc.token.update).not.toHaveBeenCalled();
  });
  it('a defeated swallower frees the creature beside it', async () => {
    const { npc, pc, combat } = await board();
    npc.isDefeated = true;
    await handleSwallowCombatantGone(npc, { defeated: true });
    expect(readSwallows(combat)).toEqual({});
    expect(pc.actor.conditions).toEqual([]);
    expect(cellOf(pc)).not.toEqual(cellOf(npc));
  });
  it('an unrelated defeat does nothing', async () => {
    const { gob, combat } = await board();
    await handleSwallowCombatantGone(gob, { defeated: true });
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
  });
  it('a deleted swallower token frees the creature in place and tells the GM', async () => {
    const { npc, pc, combat } = await board();
    npc.tokenId = 'tok-npc';
    npc.token = null;
    globalThis.game.combats = { contents: [combat] };
    await handleSwallowerTokenDeleted({ id: 'tok-npc' });
    expect(readSwallows(combat)).toEqual({});
    expect(pc.actor.conditions).toEqual([]);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringMatching(/token is gone/) }));
  });
});

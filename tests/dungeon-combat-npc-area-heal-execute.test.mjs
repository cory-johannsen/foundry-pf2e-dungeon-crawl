// tests/dungeon-combat-npc-area-heal-execute.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from './helpers/feat-execution-fixture.mjs';

// #1057: executeNpcSelfCandidate's areaHeal branch (Halo Pulse, real compiled
// text from the #934 coverage slice: Adult Spellcaster, 7d8, DC 34).
const { entries: SLICE } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'),
);

function pulse() {
  const entry = SLICE.find((e) => e.actor === 'Empyreal Dragon (Adult, Spellcaster)' && e.name === 'Halo Pulse');
  return {
    ...structuredClone(entry.item), id: 'hp1', slug: 'halo-pulse', uuid: 'Actor.drg.Item.hp1',
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}
const presence = (radius = 40) => ({
  id: 'ip1', type: 'action', name: 'Inspiring Presence',
  system: { rules: [{ key: 'Aura', radius }], description: { value: `<p>${radius} feet.</p>` }, traits: { value: ['aura'] } },
});

let rollTotal;
beforeEach(() => {
  installGlobals();
  rollTotal = 12;
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; this.total = rollTotal; }
    async evaluate() { return this; }
    async toMessage() { Roll.posted.push(this.formula); }
  };
  globalThis.Roll.posted = [];
});

function withHp(c, value, max = 40) {
  c.actor.system.attributes.hp = { value, max };
  c.actor.applyDamage = vi.fn(async ({ damage }) => {
    const hp = c.actor.system.attributes.hp;
    hp.value = Math.min(hp.max, hp.value - damage);
  });
  c.actor.getRollData = () => ({});
  c.actor.itemTypes.melee = [];
  return c;
}

function setup({ allyHps = [10, 20], enemyHps = [30], radius = 40 } = {}) {
  const item = pulse();
  const drg = withHp(makeCombatant({ id: 'drg', gx: 1, gy: 1, disposition: -1 }), 100, 100);
  drg.actor.items = [item, presence(radius)];
  drg.actor.itemTypes.action = drg.actor.items;
  const allies = allyHps.map((hp, i) => withHp(makeCombatant({ id: `a${i + 1}`, gx: 2 + i, gy: 1, disposition: -1 }), hp));
  const enemies = enemyHps.map((hp, i) => withHp(makeCombatant({ id: `e${i + 1}`, gx: 2 + i, gy: 2, disposition: 1 }), hp));
  const combat = makeCombat(drg, [...allies, ...enemies], { picks: [] });
  combat.turns = [drg, ...allies, ...enemies];
  return { drg, allies, enemies, item, combat };
}
const restoration = { type: 'npcSelf', family: 'areaHeal', itemId: 'hp1', effect: 'Restoration', targetId: null };

describe('applyNpcAreaHeal -- Restoration (#1057)', () => {
  it('each recipient\'s heal carries the ability item and its trait roll options (#3228, #3277)', async () => {
    const { drg, allies, item, combat } = setup();
    await executeNpcSelfCandidate(combat, drg, restoration);
    const args = allies[0].actor.applyDamage.mock.calls[0][0];
    expect(args.item.name).toBe(item.name);
    const traits = item.system.traits.value;
    expect(traits.length).toBeGreaterThan(0);
    expect([...args.rollOptions].sort()).toEqual(traits.map((t) => `item:trait:${t}`).sort());
  });
  it('rolls once and heals every recipient, enemies included', async () => {
    const { drg, allies, enemies, combat } = setup();
    const result = await executeNpcSelfCandidate(combat, drg, restoration);
    expect(Roll.posted).toEqual(['7d8']);
    expect(result).toMatchObject({ performed: true, healed: 12 + 12 + 10, attacks: 0 });
    expect(allies[0].actor.system.attributes.hp.value).toBe(22);
    expect(allies[1].actor.system.attributes.hp.value).toBe(32);
    expect(enemies[0].actor.system.attributes.hp.value).toBe(40); // capped: missing 10
    expect(result.perRecipient).toEqual([
      { id: 'a1', name: 'a1', healed: 12, side: 'ally' },
      { id: 'a2', name: 'a2', healed: 12, side: 'ally' },
      { id: 'e1', name: 'e1', healed: 10, side: 'enemy' },
    ]);
    expect(result.text).toBe('heals a1 for 12, a2 for 12, e1 for 10');
    expect(drg.actor.applyDamage).not.toHaveBeenCalled(); // the bearer is excluded
  });

  it('a recipient at full HP gets 0 and the heal is still one roll', async () => {
    const { drg, allies, combat } = setup({ allyHps: [40, 10], enemyHps: [] });
    const result = await executeNpcSelfCandidate(combat, drg, restoration);
    expect(Roll.posted).toEqual(['7d8']);
    expect(result.perRecipient.map((r) => r.healed)).toEqual([0, 12]);
    expect(allies[0].actor.system.attributes.hp.value).toBe(40);
  });

  it('skips a recipient whose applyDamage throws and heals the others', async () => {
    const { drg, allies, combat } = setup({ enemyHps: [] });
    allies[0].actor.applyDamage = vi.fn(async () => { throw new Error('gone'); });
    const result = await executeNpcSelfCandidate(combat, drg, restoration);
    expect(result.performed).toBe(true);
    expect(result.perRecipient.map((r) => r.id)).toEqual(['a2']);
    expect(allies[1].actor.system.attributes.hp.value).toBe(32);
  });

  it('skips a recipient defeated between enumeration and application', async () => {
    const { drg, allies, combat } = setup({ enemyHps: [] });
    const original = Roll.prototype.evaluate;
    Roll.prototype.evaluate = async function () { allies[0].isDefeated = true; return original.call(this); };
    const result = await executeNpcSelfCandidate(combat, drg, restoration);
    expect(result.perRecipient.map((r) => r.id)).toEqual(['a2']);
    expect(allies[0].actor.applyDamage).not.toHaveBeenCalled();
  });

  it('excludes a creature outside the aura and a defeated one before enumeration', async () => {
    const { drg, allies, combat } = setup({ enemyHps: [] });
    allies[0].isDefeated = true;
    allies[1].token.x = 12 * 100; // 11 squares = 55 ft > 40
    expect(await executeNpcSelfCandidate(combat, drg, restoration)).toEqual({ performed: false });
    expect(Roll.posted).toEqual([]);
  });

  it('spends nothing with no recipients, an unreadable aura or an unknown effect', async () => {
    const none = setup({ allyHps: [], enemyHps: [] });
    expect(await executeNpcSelfCandidate(none.combat, none.drg, restoration)).toEqual({ performed: false });
    const noAura = setup();
    noAura.drg.actor.items = [noAura.item];
    noAura.drg.actor.itemTypes.action = noAura.drg.actor.items;
    expect(await executeNpcSelfCandidate(noAura.combat, noAura.drg, restoration)).toEqual({ performed: false });
    const unknown = setup();
    expect(await executeNpcSelfCandidate(unknown.combat, unknown.drg, { ...restoration, effect: 'Restriction' })).toEqual({ performed: false });
    expect(Roll.posted).toEqual([]);
  });

  it('records the 1d4 recharge once and posts the usage card', async () => {
    const { drg, item, combat } = setup();
    await executeNpcSelfCandidate(combat, drg, restoration);
    expect(combat.getFlag(MODULE_ID, 'abilityRecharge')).toEqual({ drg: { 'halo-pulse': { availableAtRound: 1 + 12 } } });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
});

// --- Task 4: Repulsion -------------------------------------------------------
const DEGREES = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
const repulsion = { type: 'npcSelf', family: 'areaHeal', itemId: 'hp1', effect: 'Repulsion', targetId: null };

function withSave(c, outcome) {
  c.actor.saves = { fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } };
  return c;
}
/** dragon at (1,1); creatures on the same row so a push is a straight shove. */
function pushSetup(spec) {
  const item = pulse();
  const drg = withHp(makeCombatant({ id: 'drg', gx: 1, gy: 1, disposition: -1 }), 100, 100);
  drg.actor.items = [item, presence(40)];
  drg.actor.itemTypes.action = drg.actor.items;
  const others = spec.map(({ id, gx, gy = 1, side, outcome }) =>
    withSave(withHp(makeCombatant({ id, gx, gy, disposition: side === 'enemy' ? 1 : -1 }), 30), outcome));
  const combat = makeCombat(drg, others, { picks: [] });
  combat.turns = [drg, ...others];
  return { drg, others, combat };
}

// pushTokenAway paces its animation with timers; drive them with fake ones.
async function runPush(combat, drg) {
  const promise = executeNpcSelfCandidate(combat, drg, repulsion);
  await vi.runAllTimersAsync();
  return promise;
}

describe('applyNpcAreaHeal -- Repulsion (#1057)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('pushes a failing creature just out of the aura and leaves a passing one', async () => {
    const { drg, others, combat } = pushSetup([
      { id: 'e1', gx: 3, side: 'enemy', outcome: 'failure' },
      { id: 'e2', gx: 4, gy: 3, side: 'enemy', outcome: 'success' },
    ]);
    const result = await runPush(combat, drg);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    const args = others[0].actor.saves.fortitude.roll.mock.calls[0][0];
    expect(args.dc).toEqual({ value: 34 });
    expect(others[0].token.x / 100).toBe(10); // gap 2 -> 7 squares -> gap 9 = 45 ft > 40
    expect(others[1].token.x / 100).toBe(4);
    expect(result.text).toBe('pushes e1 out of the aura');
    expect(result.pushed).toEqual(['e1']);
  });

  it('also pushes on a critical failure and includes allies as written', async () => {
    const { drg, others, combat } = pushSetup([
      { id: 'e1', gx: 3, side: 'enemy', outcome: 'criticalFailure' },
      { id: 'a1', gx: 2, side: 'ally', outcome: 'failure' },
    ]);
    const result = await runPush(combat, drg);
    // Same row (#1631: a push is a straight line, never a diagonal dodge), so the
    // ally, shoved first, is stopped by the enemy standing directly behind it.
    expect(others[0].token.x / 100).toBeGreaterThan(3);
    expect(others[1].token.x / 100).toBe(2);
    expect(result.pushed.sort()).toEqual(['a1', 'e1']);
  });

  it('a creature exactly at the radius is pushed one square', async () => {
    const { drg, others, combat } = pushSetup([{ id: 'e1', gx: 9, side: 'enemy', outcome: 'failure' }]);
    await runPush(combat, drg);
    expect(others[0].token.x / 100).toBe(10);
  });

  it('with no save result whispers the GM and pushes nobody', async () => {
    const { drg, others, combat } = pushSetup([{ id: 'e1', gx: 3, side: 'enemy', outcome: 'failure' }]);
    others[0].actor.saves.fortitude.roll = vi.fn(async () => { throw new Error('boom'); });
    const result = await runPush(combat, drg);
    expect(others[0].token.x / 100).toBe(3);
    expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining('apply by hand') }));
    expect(result.pushed ?? []).toEqual([]);
  });

  it('does not heal anybody and still records the recharge', async () => {
    const { drg, others, combat } = pushSetup([{ id: 'e1', gx: 3, side: 'enemy', outcome: 'failure' }]);
    await runPush(combat, drg);
    expect(Roll.posted).toEqual([]);
    expect(others[0].actor.applyDamage).not.toHaveBeenCalled();
    expect(combat.getFlag(MODULE_ID, 'abilityRecharge').drg['halo-pulse']).toBeDefined();
  });
});

// #4431 (written after the implementation: added late): Repulsion's save and push are per troop SEGMENT inside the aura (fully within, NPC Core p. 231).
describe('applyNpcAreaHeal -- Repulsion against a troop (#4431)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  function troopSetup(gx2, size2 = 1) {
    const base = pushSetup([]);
    const lead = withSave(withHp(makeCombatant({ id: 'tr', gx: 3, gy: 1, disposition: 1 }), 30), 'failure');
    const other = withSave(withHp(makeCombatant({ id: 'tr-b', gx: gx2, gy: 1, disposition: 1 }), 30), 'failure');
    lead.token.id = 't-tr-1'; lead.token.actor = lead.actor;
    other.token.id = 't-tr-2'; other.token.actor = other.actor; other.token.width = size2; other.token.height = size2;
    for (const a of [lead.actor, other.actor]) a.system.traits.value = ['troop'];
    lead.actor.id = 'a-base'; other.actor.id = 'a-base'; // the live shape: segments' synthetic actors share the base actor id
    for (const k of [lead.token, other.token]) k.flags = { pf2e: { troop: { id: 'troop-tr', linked: false } } };
    lead.flags = { pf2e: { troop: 'troop-tr' } };
    lead.tokens = [lead.token, lead.token, other.token];
    lead.actor.otherSegments = [other.actor]; other.actor.otherSegments = [lead.actor];
    const combat = makeCombat(base.drg, [lead], { picks: [] });
    combat.turns = [base.drg, lead];
    return { drg: base.drg, lead, other, combat };
  }
  it('each segment inside the aura saves on its own and the failing ones are pushed on their own tokens', async () => {
    const t = troopSetup(6);
    await runPush(t.combat, t.drg);
    expect(t.lead.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(t.other.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(t.lead.token.x / 100).toBeGreaterThan(3);
    expect(t.other.token.x / 100).toBeGreaterThan(6); // the second segment was pushed on its own token
  });
  it('a 2x2 segment half inside the aura (near edge in, far edge out) does not save and is not pushed', async () => {
    const t = troopSetup(9, 2);
    await runPush(t.combat, t.drg);
    expect(t.lead.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(t.other.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(t.other.token.x / 100).toBe(9);
  });
});

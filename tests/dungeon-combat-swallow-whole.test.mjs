// tests/dungeon-combat-swallow-whole.test.mjs
// #1421: the swallowWhole self-ability family and its executor, against the
// real reviewed table and the real compendium item text.
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../scripts/save-outcome-effects.mjs', async (orig) => ({
  ...(await orig()),
  createRemainingAir: vi.fn(async () => ({ created: true, rounds: 5 })),
}));

import { createRemainingAir } from '../scripts/save-outcome-effects.mjs';
import { computeNpcSelfEntries, executeNpcSelfCandidate, applyNpcSwallowWhole, readSwallows, swallowRecordOf } from '../scripts/dungeon-combat.mjs';
import { setSwallowTable } from '../scripts/npc-swallow.mjs';
import { recordGrab, grabRecordOf } from '../scripts/dungeon-strike-riders.mjs';
import { installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const slice = load('tests/fixtures/npc-swallow-whole-slice.json').entries;
const table = load('data/npc-swallow-whole.json').entries;
const ENTRY = table.find((e) => e.size === 'huge' && e.damage === '(2d10+6)[bludgeoning]' && e.rupture === 20);
const REAL = slice.find((s) => s.descriptionHash === ENTRY.descriptionHash).item;

let degreeValue;
let rollTotal;
beforeEach(() => {
  installGlobals();
  degreeValue = 2;
  rollTotal = 0;
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; this.total = 17; }
    async evaluate() { return this; }
    async toMessage() { globalThis.Roll.posted.push(this.formula); }
  };
  globalThis.Roll.posted = [];
  globalThis.CONFIG.Dice.rolls = [globalThis.Roll];
  Object.defineProperty(globalThis.Roll, 'name', { value: 'DamageRoll' });
  createRemainingAir.mockClear();
  setSwallowTable([ENTRY]);
});

function withConditions(actor) {
  actor.conditions = [];
  actor.increaseCondition = vi.fn(async (slug, opts) => { actor.conditions.push({ slug, value: opts?.value ?? 1 }); });
  actor.decreaseCondition = vi.fn(async (slug) => { actor.conditions = actor.conditions.filter((c) => c.slug !== slug); });
}

function swallowItem(overrides = {}) {
  const item = structuredClone(REAL);
  return {
    ...item, id: 'sw1', name: 'Swallow Whole', slug: 'swallow-whole', uuid: 'Actor.npc.Item.sw1',
    toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), ...overrides,
  };
}

async function setup({ targetSize = 'lg', grabbed = true, itemOverrides = {}, preSlowed = false, swallowed = [], reflex = 20 } = {}) {
  const item = swallowItem(itemOverrides);
  const npc = makeCombatant({ id: 'npc', gx: 1, gy: 1, disposition: -1 });
  npc.token.elevation = 0;
  npc.actor.items = [item];
  npc.actor.itemTypes.action = [item];
  npc.actor.itemTypes.melee = [];
  npc.actor.getRollData = () => ({});
  npc.actor.skills.athletics = { dc: { value: 27 }, roll: vi.fn(async () => ({ degreeOfSuccess: degreeValue, total: 30 })) };
  withConditions(npc.actor);
  const pc = makeCombatant({ id: 'pc', gx: 2, gy: 1, disposition: 1, type: 'character' });
  pc.token.elevation = 5;
  pc.actor.system.traits.size.value = targetSize;
  pc.actor.saves = { reflex: { dc: { value: reflex } } };
  withConditions(pc.actor);
  pc.actor.itemTypes.effect = [];
  if (preSlowed) pc.actor.conditions.push({ slug: 'slowed', value: 2 });
  if (grabbed) pc.actor.conditions.push({ slug: 'grabbed', value: 1 });
  const combat = makeCombat(npc, [pc], { picks: [] });
  combat.turns = [npc, pc];
  combat.scene.tokens = [npc.token, pc.token];
  if (grabbed) await recordGrab(combat, npc, pc, { limb: 'jaws' });
  for (const [i, size] of swallowed.entries()) {
    const other = makeCombatant({ id: `eaten${i}`, gx: 1, gy: 1, disposition: 1, type: 'character' });
    other.actor.system.traits.size.value = size;
    combat.combatants.push(other);
    await combat.setFlag('pf2e-dungeon-crawl', 'swallows', {
      ...(combat.getFlag('pf2e-dungeon-crawl', 'swallows') ?? {}),
      [other.id]: { swallowerId: 'npc', damage: ENTRY.damage, rupture: 20, size: 'huge', escapeDc: 20, restoreElevation: 0, effectIds: [], appliedConditions: [] },
    });
  }
  return { npc, pc, item, combat };
}
const pick = (itemId = 'sw1') => ({ type: 'npcSelf', family: 'swallowWhole', itemId, targetId: 'pc' });

describe('swallowWhole candidates (#1421)', () => {
  it('is offered for a grabbed creature at or below the listed size', async () => {
    const { npc, combat } = await setup();
    const entries = await computeNpcSelfEntries(combat, npc, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: 'swallowWhole', cost: 1, targetId: 'pc', itemId: 'sw1' });
    expect(entries[0].summary).toMatch(/swallow/i);
    expect(entries[0].summary).toContain('pc');
  });
  it('is not offered with no grab', async () => {
    const { npc, combat } = await setup({ grabbed: false });
    expect(await computeNpcSelfEntries(combat, npc, 3)).toEqual([]);
  });
  it('is not offered for a stale grab record (the target no longer Grabbed)', async () => {
    const { npc, pc, combat } = await setup();
    pc.actor.conditions = [];
    expect(await computeNpcSelfEntries(combat, npc, 3)).toEqual([]);
  });
  it('is not offered when the target is one size above the listed size', async () => {
    const { npc, combat } = await setup({ targetSize: 'grg' });
    expect(await computeNpcSelfEntries(combat, npc, 3)).toEqual([]);
  });
  it('is not offered when the swallower already holds a creature of the listed maximum size', async () => {
    const { npc, combat } = await setup({ swallowed: ['huge'] });
    expect(await computeNpcSelfEntries(combat, npc, 3)).toEqual([]);
  });
  it('is not offered at the default capacity of one, even for a smaller first creature', async () => {
    const { npc, combat } = await setup({ swallowed: ['med'] });
    expect(await computeNpcSelfEntries(combat, npc, 3)).toEqual([]);
  });
  it('is offered for a smaller first creature when the entry capacity allows more', async () => {
    const { npc, combat } = await setup({ swallowed: ['med'] });
    setSwallowTable([{ ...ENTRY, capacity: 2 }]);
    expect(await computeNpcSelfEntries(combat, npc, 3)).toHaveLength(1);
  });
  it('is not offered when the item text changed (hash mismatch)', async () => {
    const changed = structuredClone(REAL);
    changed.system.description.value = changed.system.description.value.replace('Rupture 20', 'Rupture 2');
    const { npc, combat } = await setup({ itemOverrides: { system: changed.system } });
    expect(await computeNpcSelfEntries(combat, npc, 3)).toEqual([]);
  });
  it('is not offered when the table is empty (load failure)', async () => {
    setSwallowTable([]);
    const { npc, combat } = await setup();
    expect(await computeNpcSelfEntries(combat, npc, 3)).toEqual([]);
  });
  it('is not offered with no actions left', async () => {
    const { npc, combat } = await setup();
    expect(await computeNpcSelfEntries(combat, npc, 0)).toEqual([]);
  });
});

describe('applyNpcSwallowWhole (#1421)', () => {
  it('success: conditions, Remaining Air, damage once, record, grab released, token snapped', async () => {
    const { npc, pc, combat } = await setup();
    const result = await executeNpcSelfCandidate(combat, npc, pick());
    expect(result.performed).toBe(true);
    expect(npc.actor.skills.athletics.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 20 } }));
    // the grab is released (record gone) and the native conditions are re-applied by the module
    expect(grabRecordOf(combat, 'npc')).toBeNull();
    expect(pc.actor.conditions.map((c) => c.slug).sort()).toEqual(['grabbed', 'slowed']);
    expect(pc.actor.increaseCondition).toHaveBeenCalledWith('slowed', { value: 1 });
    expect(createRemainingAir).toHaveBeenCalledTimes(1);
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(globalThis.Roll.posted).toHaveLength(1);
    const record = swallowRecordOf(combat, 'pc');
    expect(record).toMatchObject({ swallowerId: 'npc', damage: ENTRY.damage, rupture: 20, size: 'huge', escapeDc: 27, restoreElevation: 5 });
    expect(record.appliedConditions.sort()).toEqual(['grabbed', 'slowed']);
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
    expect(pc.token.move).toHaveBeenCalledWith(expect.objectContaining({ x: npc.token.x, y: npc.token.y, action: "displace" }), { pf2edcScripted: true });
  });
  it('uses the original grab escape DC when the grab record stores one', async () => {
    const { npc, pc, combat } = await setup();
    await recordGrab(combat, npc, pc, { limb: 'jaws', expiresOnGrabberTurn: true, escapeDc: 31 });
    await executeNpcSelfCandidate(combat, npc, pick());
    expect(swallowRecordOf(combat, 'pc').escapeDc).toBe(31);
  });
  it('critical success also swallows', async () => {
    degreeValue = 3;
    const { npc, combat } = await setup();
    expect((await executeNpcSelfCandidate(combat, npc, pick())).performed).toBe(true);
    expect(swallowRecordOf(combat, 'pc')).not.toBeNull();
  });
  it('failure changes nothing and keeps the grab', async () => {
    degreeValue = 1;
    const { npc, pc, combat } = await setup();
    const result = await executeNpcSelfCandidate(combat, npc, pick());
    expect(result.performed).toBe(true); // the action was spent
    expect(grabRecordOf(combat, 'npc')).not.toBeNull();
    expect(pc.actor.conditions.map((c) => c.slug)).toEqual(['grabbed']);
    expect(pc.actor.increaseCondition).not.toHaveBeenCalled();
    expect(createRemainingAir).not.toHaveBeenCalled();
    expect(pc.actor.applyDamage).not.toHaveBeenCalled();
    expect(readSwallows(combat)).toEqual({});
    expect(pc.token.move).not.toHaveBeenCalled();
  });
  it('a pre-existing Slowed from another source is left alone and not recorded', async () => {
    const { npc, pc, combat } = await setup({ preSlowed: true });
    await executeNpcSelfCandidate(combat, npc, pick());
    expect(pc.actor.increaseCondition).not.toHaveBeenCalledWith('slowed', expect.anything());
    expect(pc.actor.conditions.find((c) => c.slug === 'slowed').value).toBe(2);
    expect(swallowRecordOf(combat, 'pc').appliedConditions).toEqual(['grabbed']);
  });
  it('refuses a target that is no longer legal at execution time', async () => {
    const { npc, pc, combat } = await setup();
    pc.actor.conditions = [];
    expect(await executeNpcSelfCandidate(combat, npc, pick())).toEqual({ performed: false });
    expect(npc.actor.skills.athletics.roll).not.toHaveBeenCalled();
  });
  it('refuses when the swallower is full', async () => {
    const { npc, combat } = await setup({ swallowed: ['huge'] });
    expect(await executeNpcSelfCandidate(combat, npc, pick())).toEqual({ performed: false });
  });
  it('is exported as a standalone executor taking the candidate', async () => {
    expect(typeof applyNpcSwallowWhole).toBe('function');
  });
});

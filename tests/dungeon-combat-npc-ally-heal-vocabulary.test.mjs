// tests/dungeon-combat-npc-ally-heal-vocabulary.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { computeNpcSelfEntries, resolveAllyHealTargets } from '../scripts/dungeon-combat.mjs';
import { buildNpcSelfVocabulary } from '../scripts/agent-candidates.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';

// #1056: the Foundry-touching half of the Dero Medicine vocabulary, against
// the real Dero Stalker item from the #934 coverage slice.
const { entries: SLICE } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'),
);
const entry = SLICE.find((e) => e.actor === 'Dero Stalker' && e.name === 'Dero Medicine');
const item = { ...structuredClone(entry.item), id: 'dm1', uuid: 'Actor.cmd.Item.dm1', slug: 'dero-medicine' };
const EFFECT_UUID = 'Compendium.pf2e.bestiary-effects.Item.vqKBIflXiAmCx5QQ';
const MODULE_ID = 'pf2e-dungeon-crawl';

beforeEach(() => {
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.game = { time: { worldTime: 1000 } };
  globalThis.fromUuid = vi.fn(async (uuid) =>
    uuid === EFFECT_UUID
      ? { slug: 'effect-dero-medicine', name: 'Effect: Dero Medicine', system: { rules: [{ key: 'Weakness', type: 'slashing', value: 2 }], duration: { unit: 'hours', value: 1 } } }
      : null);
});

const toolkit = { name: 'Cytillesh Toolkit', system: { equipped: { carryType: 'worn', handsHeld: 0 } } };
function actorOf({ hp = [10, 10], effects = [], conditions = [], immunity = null, items = [], melee = [] } = {}) {
  return {
    type: 'npc',
    items,
    itemTypes: { action: items.filter((i) => i.type === 'action'), effect: effects, melee },
    conditions,
    flags: immunity ? { [MODULE_ID]: { abilityImmunity: immunity } } : {},
    traits: new Set(['dero']),
    system: { traits: { value: ['dero'] }, details: { level: { value: 1 } }, attributes: { hp: { value: hp[0], max: hp[1] } } },
  };
}
const at = (gx, gy, disposition = -1) => ({ x: gx * 100, y: gy * 100, width: 1, height: 1, disposition });
const mate = (id, gx, gy, opts = {}) => ({ id, name: id, actor: actorOf(opts), isDefeated: false, token: at(gx, gy) });

function setup({ self = {}, others = [], walls = [], toolkitWorn = true, hands = 0, hpSelf = [20, 40] } = {}) {
  const gear = [...(toolkitWorn ? [toolkit] : []), ...(hands ? [{ name: 'Greatsword', system: { equipped: { carryType: 'held', handsHeld: hands } } }] : [])];
  const actor = actorOf({ hp: hpSelf, items: [item, ...gear], ...self });
  const combatant = { id: 'cmd', name: 'cmd', actor, token: at(0, 0), isDefeated: false };
  const combat = {
    round: 1,
    scene: { grid: { size: 100, distance: 5 }, walls: { contents: walls } },
    combatants: [combatant, ...others],
    getFlag: () => undefined,
  };
  return { combat, combatant };
}
const targetsOf = async (ctx) => (await computeNpcSelfEntries(ctx.combat, ctx.combatant, 3)).map((e) => e.targetId);

describe('allyHeal vocabulary (#1056)', () => {
  it('offers self and an adjacent wounded ally, lowest HP fraction first', async () => {
    const ctx = setup({ hpSelf: [30, 40], others: [mate('a1', 1, 0, { hp: [5, 40] })] });
    const entries = await computeNpcSelfEntries(ctx.combat, ctx.combatant, 3);
    expect(entries.map((e) => e.targetId)).toEqual(['a1', 'cmd']);
    expect(entries.every((e) => e.family === 'allyHeal' && e.name === 'Dero Medicine')).toBe(true);
    expect(entries[0].affectedIds).toEqual(['a1']);
    expect(entries[0].hpFraction).toBeCloseTo(5 / 40);
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: entries });
    expect(vocab[0].targetId).toBe('a1');
  });

  it('omits full-HP self and full-HP allies', async () => {
    const ctx = setup({ hpSelf: [40, 40], others: [mate('a1', 1, 0, { hp: [40, 40] })] });
    expect(await targetsOf(ctx)).toEqual([]);
  });

  it('omits a dying or unconscious ally', async () => {
    const ctx = setup({ hpSelf: [40, 40], others: [
      mate('a1', 1, 0, { hp: [0, 40], conditions: [{ slug: 'dying' }] }),
      mate('a2', 0, 1, { hp: [0, 40], conditions: [{ slug: 'unconscious' }] }),
    ] });
    expect(await targetsOf(ctx)).toEqual([]);
  });

  it('omits an ally 10 ft away', async () => {
    const ctx = setup({ hpSelf: [40, 40], others: [mate('a1', 3, 0, { hp: [5, 40] })] });
    expect(await targetsOf(ctx)).toEqual([]);
  });

  it('uses the creature\'s own melee reach (a reach-10 melee Strike reaches 10 ft)', async () => {
    const melee = [{ system: { traits: { value: ['reach-10'] } } }];
    const ctx = setup({ self: { melee }, hpSelf: [40, 40], others: [mate('a1', 2, 0, { hp: [5, 40] })] });
    expect(await targetsOf(ctx)).toEqual(['a1']);
  });

  it('omits an ally behind a wall (no line of sight)', async () => {
    const wall = { move: 20, door: 0, ds: 0, c: [100, -100, 100, 200] };
    const ctx = setup({ hpSelf: [40, 40], walls: [wall], others: [mate('a1', 1, 0, { hp: [5, 40] })] });
    expect(await targetsOf(ctx)).toEqual([]);
  });

  it('omits an ally already carrying the effect', async () => {
    const ctx = setup({ hpSelf: [40, 40], others: [mate('a1', 1, 0, { hp: [5, 40], effects: [{ slug: 'effect-dero-medicine' }] })] });
    expect(await targetsOf(ctx)).toEqual([]);
  });

  it('omits a target with a live abilityImmunity flag, offers it once the flag expired', async () => {
    const live = setup({ hpSelf: [40, 40], others: [mate('a1', 1, 0, { hp: [5, 40], immunity: { 'dero-medicine': 4600 } })] });
    expect(await targetsOf(live)).toEqual([]);
    const expired = setup({ hpSelf: [40, 40], others: [mate('a1', 1, 0, { hp: [5, 40], immunity: { 'dero-medicine': 999 } })] });
    expect(await targetsOf(expired)).toEqual(['a1']);
  });

  it('keeps the actor itself out when it is immune, but still offers the ally', async () => {
    const ctx = setup({ self: { immunity: { 'dero-medicine': 4600 } }, others: [mate('a1', 1, 0, { hp: [5, 40] })] });
    expect(await targetsOf(ctx)).toEqual(['a1']);
  });

  it('caps at three entries, most wounded first', async () => {
    const others = [mate('a1', 1, 0, { hp: [20, 40] }), mate('a2', 0, 1, { hp: [10, 40] }), mate('a3', 1, 1, { hp: [30, 40] }), mate('a4', -1, 0, { hp: [5, 40] })];
    const ctx = setup({ hpSelf: [35, 40], others });
    expect(await targetsOf(ctx)).toEqual(['a4', 'a2', 'a1']);
  });

  it('offers nothing when the toolkit is not worn, or no hand is free', async () => {
    const others = [mate('a1', 1, 0, { hp: [5, 40] })];
    expect(await targetsOf(setup({ toolkitWorn: false, others }))).toEqual([]);
    expect(await targetsOf(setup({ hands: 2, others }))).toEqual([]);
  });

  it('describes self and ally targets in the summary', async () => {
    const ctx = setup({ hpSelf: [12, 40], others: [mate('a1', 1, 0, { hp: [5, 30] })] });
    const entries = await computeNpcSelfEntries(ctx.combat, ctx.combatant, 3);
    expect(entries.find((e) => e.targetId === 'a1').summary).toBe('heals a1 for 2d8 (HP 5/30); gives slashing weakness 2 for 1 hour');
    expect(entries.find((e) => e.targetId === 'cmd').summary).toBe('heals itself for 2d8 (HP 12/40); gives slashing weakness 2 for 1 hour');
  });

  it('resolveAllyHealTargets is exported and re-resolves fresh', async () => {
    const ctx = setup({ hpSelf: [40, 40], others: [mate('a1', 1, 0, { hp: [5, 40] })] });
    const descriptor = parseSelfAbility(item);
    expect(resolveAllyHealTargets(ctx.combat, ctx.combatant, descriptor, item, 'effect-dero-medicine').map((c) => c.id)).toEqual(['a1']);
  });
});

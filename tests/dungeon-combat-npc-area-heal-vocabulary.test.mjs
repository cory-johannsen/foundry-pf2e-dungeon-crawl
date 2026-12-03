// tests/dungeon-combat-npc-area-heal-vocabulary.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  computeNpcSelfEntries,
  resolveAreaHealRecipients,
  rankAreaHealEntries,
  auraCenterOf,
} from '../scripts/dungeon-combat.mjs';
import { buildNpcSelfVocabulary } from '../scripts/agent-candidates.mjs';
import { averageHealFormula } from '../scripts/npc-area-heal.mjs';

// #1057: the Foundry-touching half of the Halo Pulse vocabulary, against the
// real Adult Spellcaster item from the #934 coverage slice (7d8, DC 34).
const { entries: SLICE } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'),
);
const entry = SLICE.find((e) => e.actor === 'Empyreal Dragon (Adult, Spellcaster)' && e.name === 'Halo Pulse');
const pulse = { ...structuredClone(entry.item), id: 'hp1', uuid: 'Actor.d.Item.hp1', slug: 'halo-pulse' };
const presence = (radius = 40) => ({
  id: 'ip1', type: 'action', name: 'Inspiring Presence',
  system: { rules: [{ key: 'Aura', radius }], description: { value: `<p>${radius} feet.</p>` }, traits: { value: ['aura'] } },
});

beforeEach(() => {
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.game = { time: { worldTime: 1000 } };
});

function actorOf({ hp = [10, 10], items = [], conditions = [] } = {}) {
  return {
    type: 'npc', items, itemTypes: { action: items.filter((i) => i.type === 'action'), effect: [], melee: [] },
    conditions, flags: {}, traits: new Set(),
    system: { traits: { value: [] }, details: { level: { value: 1 } }, attributes: { hp: { value: hp[0], max: hp[1] } } },
  };
}
const at = (gx, gy, disposition) => ({ x: gx * 100, y: gy * 100, width: 1, height: 1, disposition });
// allies share the dragon's disposition (-1); enemies are +1.
const ally = (id, gx, gy, hp, extra = {}) => ({ id, name: id, actor: actorOf({ hp, ...extra }), isDefeated: false, token: at(gx, gy, -1) });
const enemy = (id, gx, gy, hp, extra = {}) => ({ id, name: id, actor: actorOf({ hp, ...extra }), isDefeated: false, token: at(gx, gy, 1) });

function setup({ others = [], items, recharging = false, radius = 40 } = {}) {
  const actor = actorOf({ hp: [100, 100], items: items ?? [pulse, presence(radius)] });
  const combatant = { id: 'drg', name: 'drg', actor, token: at(0, 0, -1), isDefeated: false };
  const combat = {
    round: 2,
    scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } },
    combatants: [combatant, ...others],
    getFlag: (_m, key) => (key === 'abilityRecharge' && recharging ? { drg: { 'halo-pulse': { availableAtRound: 5 } } } : undefined),
  };
  return { combat, combatant };
}
const entriesOf = (ctx, actions = 3) => computeNpcSelfEntries(ctx.combat, ctx.combatant, actions);

describe('auraCenterOf / resolveAreaHealRecipients', () => {
  it('the aura is centered on the bearer token', () => {
    const { combatant } = setup();
    expect(auraCenterOf(combatant)).toBe(combatant.token);
  });

  it('excludes the bearer, defeated and outside-radius creatures; includes dying allies', () => {
    const dying = ally('dy', 1, 0, [0, 40], { conditions: [{ slug: 'dying' }] });
    const dead = { ...ally('dead', 2, 0, [0, 40]), isDefeated: true };
    const edge = ally('edge', 8, 0, [10, 40]); // 8 squares = 40 ft: inside
    const far = ally('far', 9, 0, [10, 40]); // 45 ft: outside
    const foe = enemy('foe', 0, 3, [10, 40]);
    const ctx = setup({ others: [dying, dead, edge, far, foe] });
    const { allies, enemies } = resolveAreaHealRecipients(ctx.combat, ctx.combatant, 40);
    expect(allies.map((c) => c.id).sort()).toEqual(['dy', 'edge']);
    expect(enemies.map((c) => c.id)).toEqual(['foe']);
  });
});

describe('averageHealFormula', () => {
  it('computes dice expectation plus flat bonus', () => {
    expect(averageHealFormula('7d8')).toBe(31.5);
    expect(averageHealFormula('2d8+10')).toBe(19);
    expect(averageHealFormula('11d8-1')).toBe(48.5);
    expect(averageHealFormula('max(1,@actor.level)')).toBeNull();
  });
});

describe('Halo Pulse vocabulary (#1057)', () => {
  it('ranks Restoration by net healing and names the counts and missing HP', async () => {
    const ctx = setup({ others: [
      ally('a1', 1, 0, [10, 50]), ally('a2', 2, 0, [20, 50]), ally('a3', 3, 0, [0, 20]), // missing 40,30,20 (caps at 31.5)
      enemy('e1', 4, 0, [30, 50]), // missing 20
    ] });
    const entries = await entriesOf(ctx);
    const restoration = entries.find((e) => e.effect === 'Restoration');
    expect(restoration).toMatchObject({ family: 'areaHeal', name: 'Halo Pulse', targetId: null, cost: 2, alliesHealed: 3, enemiesHealed: 1, hpMissingAllies: 90 });
    expect(restoration.slug).toBe('halo-pulse-restoration');
    expect(restoration.healAmountEstimate).toBe(31.5);
    expect(restoration.score).toBeCloseTo(31.5 + 30 + 20 - 20);
    expect(restoration.summary).toBe('Halo Pulse - Restoration: heals 7d8 (~32) to 3 allies (missing 90 HP) and 1 enemy (missing 20 HP)');
    expect(restoration.affectedIds.sort()).toEqual(['a1', 'a2', 'a3', 'e1']);
  });

  it('drops Restoration when the enemy-side healing outweighs the allies', async () => {
    const ctx = setup({ others: [ally('a1', 1, 0, [45, 50]), enemy('e1', 2, 0, [0, 50]), enemy('e2', 3, 0, [0, 50])] });
    const entries = await entriesOf(ctx);
    expect(entries.find((e) => e.effect === 'Restoration')).toBeUndefined();
  });

  it('offers nothing when everyone in the aura is at full HP', async () => {
    const ctx = setup({ others: [ally('a1', 1, 0, [50, 50]), enemy('e1', 2, 0, [50, 50])] });
    expect(await entriesOf(ctx)).toEqual([]);
  });

  it('offers nothing while Halo Pulse is recharging', async () => {
    const ctx = setup({ recharging: true, others: [ally('a1', 1, 0, [5, 50])] });
    expect(await entriesOf(ctx)).toEqual([]);
  });

  it('offers nothing when the aura radius cannot be read', async () => {
    const ctx = setup({ items: [pulse], others: [ally('a1', 1, 0, [5, 50])] });
    expect(await entriesOf(ctx)).toEqual([]);
  });

  it('offers nothing when the action cost does not fit', async () => {
    const ctx = setup({ others: [ally('a1', 1, 0, [5, 50])] });
    expect(await entriesOf(ctx, 1)).toEqual([]);
  });

  it('offers Repulsion only when more enemies than allies would be pushed', async () => {
    const more = setup({ others: [enemy('e1', 1, 0, [50, 50]), enemy('e2', 2, 0, [50, 50]), ally('a1', 3, 0, [50, 50])] });
    const push = (await entriesOf(more)).find((e) => e.effect === 'Repulsion');
    expect(push).toMatchObject({ family: 'areaHeal', slug: 'halo-pulse-repulsion', targetId: null });
    expect(push.summary).toBe('Halo Pulse - Repulsion: pushes 2 enemies and 1 ally out of the aura (Fortitude DC 34)');

    const tie = setup({ others: [enemy('e1', 1, 0, [50, 50]), ally('a1', 2, 0, [50, 50])] });
    expect((await entriesOf(tie)).find((e) => e.effect === 'Repulsion')).toBeUndefined();
    const none = setup({ others: [ally('a1', 2, 0, [50, 50])] });
    expect((await entriesOf(none)).find((e) => e.effect === 'Repulsion')).toBeUndefined();
  });
});

describe('rankAreaHealEntries', () => {
  const heal = (effect, score, enemiesHealed = 0) => ({ family: 'areaHeal', kind: 'heal', effect, score, enemiesHealed });
  it('drops non-positive heal scores, orders by score, then fewer enemies healed, then name', () => {
    const ranked = rankAreaHealEntries([
      heal('Zeta', 10, 0), heal('Beta', 20, 2), heal('Alpha', 20, 1), heal('Gamma', 20, 1), heal('Bad', 0), heal('Worse', -5),
    ]);
    expect(ranked.map((e) => e.effect)).toEqual(['Alpha', 'Gamma', 'Beta', 'Zeta']);
  });
  it('returns nothing when every entry would be dropped', () => {
    expect(rankAreaHealEntries([heal('a', 0), heal('b', -1)])).toEqual([]);
  });
});

describe('buildNpcSelfVocabulary with areaHeal', () => {
  it('passes the effect through and ranks by score ahead of a mild self-heal', () => {
    const area = { family: 'areaHeal', itemId: 'hp1', slug: 'halo-pulse-restoration', name: 'Halo Pulse', cost: 2, targetId: null, effect: 'Restoration', score: 90, summary: 's', affectedIds: ['a'] };
    const self = { family: 'selfHeal', itemId: 'x', slug: 'x', name: 'X', cost: 1, targetId: null, hpFraction: 0.5, summary: 'y' };
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: [self, area] });
    expect(vocab.map((v) => v.slug)).toEqual(['halo-pulse-restoration', 'x']);
    expect(vocab[0].effect).toBe('Restoration');
  });
});

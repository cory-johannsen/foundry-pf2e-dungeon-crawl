// tests/dungeon-combat-point-area-save.test.mjs
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { creaturesInShapeAt, executePointAreaSave } from '../scripts/dungeon-combat.mjs';

// #1063: the shared point-centered area save (Necro Puppeteer, Font of Death).
const G = 100;
const DEGREES = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];

function makeCombatant(id, gx, gy, { disposition = 1, outcome = 'failure', defeated = false, throws = false, noSave = false } = {}) {
  const actor = {
    type: 'npc', uuid: `Actor.${id}`, name: id,
    system: { attributes: { hp: { value: 30, max: 30 } } },
    applyDamage: vi.fn(async () => {}),
    saves: noSave ? {} : {
      reflex: { roll: vi.fn(async () => { if (throws) throw new Error('boom'); return { degreeOfSuccess: DEGREES.indexOf(outcome) }; }) },
      fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
    },
  };
  return { id, name: id, isDefeated: defeated, actor, token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition }, getFlag: () => undefined };
}

function makeCombat(combatants, walls = []) {
  return { id: 'c', round: 1, turn: 0, combatants, getFlag: () => undefined, scene: { grid: { size: G, distance: 5 }, width: 20 * G, height: 20 * G, walls: { contents: walls }, tokens: [] } };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.game = { messages: { contents: [] }, time: { worldTime: 1000 } };
  globalThis.CONFIG = {
    PF2E: { actionTraits: {} },
    Dice: {
      rolls: [class DamageRoll {
        constructor(f) { DamageRoll.formulas.push(f); this.formula = f; this.total = 20; }
        async evaluate() { return this; }
        async toMessage() { DamageRoll.posted += 1; }
        async alter(mult) { return { total: Math.floor(this.total * mult), mult }; }
        static formulas = [];
        static posted = 0;
      }],
    },
  };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

const center = (gx, gy) => ({ x: gx * G, y: gy * G, width: 1, height: 1 });
const ids = (list) => list.map((c) => c.id).sort();

describe('creaturesInShapeAt (#1063)', () => {
  it('10-ft emanation boundary: 2 squares in, 3 out', () => {
    const near = makeCombatant('near', 2, 0);
    const far = makeCombatant('far', 3, 0);
    const diag = makeCombatant('diag', 2, 2);
    const combat = makeCombat([near, far, diag]);
    expect(ids(creaturesInShapeAt(combat, center(0, 0), { shape: 'emanation', feet: 10 }))).toEqual(['diag', 'near']);
  });

  it('15-ft burst boundary: 3 squares in, 4 out', () => {
    const combat = makeCombat([makeCombatant('in', 0, 3), makeCombatant('out', 0, 4)]);
    expect(ids(creaturesInShapeAt(combat, center(0, 0), { shape: 'burst', feet: 15 }))).toEqual(['in']);
  });

  it('omits excluded (by combatant id or token id) and defeated creatures', () => {
    const combat = makeCombat([makeCombatant('a', 1, 0), makeCombatant('b', 0, 1), makeCombatant('dead', 1, 1, { defeated: true }), makeCombatant('c', 1, 2)]);
    expect(ids(creaturesInShapeAt(combat, center(0, 0), { shape: 'burst', feet: 15, exclude: ['a', 't-b'] }))).toEqual(['c']);
  });

  it('a wall between the center and a creature blocks it', () => {
    // vertical wall on the boundary between column 1 and 2, rows 0-1
    const wall = { c: [2 * G, 0, 2 * G, 2 * G], move: 20, door: 0, ds: 0 };
    const combat = makeCombat([makeCombatant('behind', 3, 0), makeCombatant('clear', 0, 2)], [wall]);
    expect(ids(creaturesInShapeAt(combat, center(0, 0), { shape: 'burst', feet: 15 }))).toEqual(['clear']);
  });
});

describe('executePointAreaSave (#1063)', () => {
  const params = (over = {}) => ({ center: center(0, 0), shape: 'burst', feet: 15, formula: '10d8', save: 'fortitude', dc: 32, damageType: 'void', exclude: [], ...over });
  const item = { name: 'Font of Death', system: { traits: { value: ['void'] } } };
  const caster = makeCombatant('giant', 9, 9, { disposition: -1 });

  it('rolls one damage roll for three creatures and applies basic-save scaling', async () => {
    const a = makeCombatant('a', 1, 0, { outcome: 'failure' });
    const b = makeCombatant('b', 0, 1, { outcome: 'success' });
    const c = makeCombatant('c', 1, 1, { outcome: 'criticalFailure' });
    const combat = makeCombat([caster, a, b, c]);
    const out = await executePointAreaSave(combat, caster, item, params());
    const Roll = CONFIG.Dice.rolls[0];
    expect(Roll.formulas).toEqual(['(10d8)[void]']);
    expect(Roll.posted).toBe(1);
    expect(a.actor.applyDamage.mock.calls[0][0].damage.total ?? 20).toBe(20);
    expect(b.actor.applyDamage.mock.calls[0][0].damage.total).toBe(10);
    expect(c.actor.applyDamage.mock.calls[0][0].damage.total).toBe(40);
    expect(out.results.map((r) => r.targetId).sort()).toEqual(['a', 'b', 'c']);
    expect(out.gmLines).toEqual([]);
  });

  it('#3385: a point-centered burst is area damage: applyDamage gets the area-damage roll option as a Set (a burst and an emanation alike)', async () => {
    for (const shape of ['burst', 'emanation']) {
      const a = makeCombatant('a', 1, 0, { outcome: 'failure' });
      const combat = makeCombat([caster, a]);
      await executePointAreaSave(combat, caster, item, params({ shape }));
      const opts = a.actor.applyDamage.mock.calls[0][0].rollOptions;
      expect(opts, shape).toBeInstanceOf(Set);
      expect([...opts], shape).toEqual(['area-damage']);
    }
  });

  it('a critical success takes no damage', async () => {
    const a = makeCombatant('a', 1, 0, { outcome: 'criticalSuccess' });
    const out = await executePointAreaSave(makeCombat([caster, a]), caster, item, params());
    expect(a.actor.applyDamage).not.toHaveBeenCalled();
    expect(out.results[0].text).toContain('critical success');
  });

  it('a missing save result gives a GM line and does not stop the others', async () => {
    const nosave = makeCombatant('nosave', 1, 0, { noSave: true });
    const ok = makeCombatant('ok', 0, 1, { outcome: 'failure' });
    const out = await executePointAreaSave(makeCombat([caster, nosave, ok]), caster, item, params());
    expect(out.gmLines.join('\n')).toMatch(/nosave.*resolve by hand/);
    expect(ok.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it('one creature throwing does not stop the rest', async () => {
    const bad = makeCombatant('bad', 1, 0, { throws: true });
    const ok = makeCombatant('ok', 0, 1, { outcome: 'failure' });
    const out = await executePointAreaSave(makeCombat([caster, bad, ok]), caster, item, params({ save: 'reflex' }));
    expect(ok.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(out.gmLines.join('\n')).toMatch(/bad/);
  });

  it('marks opposing creatures failing as success tone and allies as neutral', async () => {
    const enemy = makeCombatant('enemy', 1, 0, { disposition: 1, outcome: 'failure' });
    const ally = makeCombatant('ally', 0, 1, { disposition: -1, outcome: 'failure' });
    const out = await executePointAreaSave(makeCombat([caster, enemy, ally]), caster, item, params());
    expect(out.results.find((r) => r.targetId === 'enemy').tone).toBe('success');
    expect(out.results.find((r) => r.targetId === 'ally').tone).toBe('neutral');
  });

  it('does nothing when nobody is in the shape', async () => {
    const out = await executePointAreaSave(makeCombat([caster]), caster, item, params());
    expect(out.results).toEqual([]);
    expect(CONFIG.Dice.rolls[0].formulas).toEqual([]);
  });
});

import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { validateBasicBurstTable, burstFeetFor } from '../scripts/npc-basic-burst.mjs';
import { auditBasicBursts } from '../tools/audit-basic-burst-saves.mjs';

// #3651: a burst whose damage is several lines is ONE roll for the ability and ONE damage application per creature (one instance, several damage types).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const { entries: TABLE } = validateBasicBurstTable(RAW);
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const sliceItem = (actor, name) => structuredClone(SLICE.find((e) => e.actor === actor && e.name === name).item);
const { basicBurstEntryFor, setBasicBurstTable } = await import('../scripts/npc-basic-burst.mjs');
const { basicBurstEntries, executeBasicBurst } = await import('../scripts/npc-basic-burst-execute.mjs');
const { vi, beforeEach, afterEach } = await import('vitest');
const G = 100;
const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;

let degrees, saves, applied, created, coneCalls;
beforeEach(() => {
  setBasicBurstTable(TABLE);
  degrees = {}; saves = []; applied = []; created = []; coneCalls = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; created.push(f); } async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10 * (this.instances.length || 1); return this; } async toMessage() {} }] } };
  globalThis.game = { pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.CONFIG; delete globalThis.game; });

const mk = (id, gx, gy) => ({ id, name: id, isDefeated: false, actor: { id, name: id, type: 'npc', system: { traits: { value: ['humanoid'] } }, saves: { reflex: {}, fortitude: {}, will: {} } }, token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, disposition: 0 } });
/** `scene`: darkness 0 is bright everywhere; `lit` a list of foe ids with an ambient light on them in a dark (0.8) scene. */
function world({ actor, name, foes, row = null, darkness = 0, lit = [], scene = true }) {
  const item = { ...sliceItem(actor, name), id: 'burst', slug: name.toLowerCase().replace(/\W+/g, '-'), uuid: 'Actor.user.Item.burst', toMessage: vi.fn(async () => {}) };
  const user = mk('user', 0, 0);
  user.actor.items = [item];
  const foeCs = Object.entries(foes).map(([id, [gx, gy]]) => mk(id, gx, gy));
  const sc = scene ? { grid: { size: G, distance: 5 }, environment: { darknessLevel: darkness }, lights: lit.map((id) => { const f = foeCs.find((c) => c.id === id); return { id: `l-${id}`, x: f.token.x + 50, y: f.token.y + 50, config: { bright: 2, dim: 4, luminosity: 0.5 } }; }), tokens: [], regions: [] } : null;
  const combat = { id: 'cb', round: 3, scene: sc, combatants: [user, ...foeCs], getFlag: () => undefined };
  const core = {
    combatantTargets: vi.fn(() => foeCs), combatantAllies: vi.fn(() => []), pf2eDistanceFeet: vi.fn((a, b) => feetBetween(a, b)),
    computeAreaPlacements: vi.fn(async (_c, centers, foes2, _a, radius) => centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })), affectedAllies: [] }))),
    computeConePlacements: vi.fn(async (_c, _tok, foes2, feet) => { coneCalls.push(feet); return foes2.map((f) => ({ centerType: 'opponent', centerId: f.id, affected: foes2.filter((g) => feetBetween(user.token, g.token) <= feet).map((g) => ({ id: g.id, name: g.name })), affectedAllies: [] })); }),
    rollSaveWithReactions: vi.fn(async (_c, _caster, victim, type, dc, opts) => { saves.push({ victim: victim.id, type, dc, modifiers: opts?.modifiers ?? [], area: opts?.area }); return degrees[victim.id] ?? 'failure'; }),
    saveAreaFor: vi.fn((_c, _caster, shape) => ({ shape })),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target) => { applied.push({ target: target.id, outcome, formula: roll.formula, roll }); }),
    actionItemSlug: (i) => i.slug, featGatingTraits: () => [],
    isAbilityRecharged: vi.fn(() => true), setAbilityRecharge: vi.fn(), whisperGmContent: vi.fn(), strideByPosture: vi.fn(), applyDegree: vi.fn(),
  };
  return { combat, user, item, core };
}
const offers = (w, remaining = 3, row = basicBurstEntryFor(w.item, TABLE)) => basicBurstEntries(w.combat, w.user, w.item, row, remaining, w.core);

const BOLTS = ['Ratfolk Shank Squad', 'Poisoned Bolts'];
const SEIYA = ['Dancing Night Parade', 'Seiya! Soiya!'];
const SALVO = ['Orc Skullcrushers', 'Sacred Salvo'];
const undead = (w, ...ids) => { for (const id of ids) w.combat.combatants.find((c) => c.id === id).actor.system.traits.value = ['undead']; };

describe('one roll, one application per creature (#3651)', () => {
  it('Poisoned Bolts: both lines are one roll posted once, applied once to each creature, the same dice for all', async () => {
    const w = world({ actor: BOLTS[0], name: BOLTS[1], foes: { e1: [6, 0], e2: [6, 1] } });
    const [c] = await offers(w);
    const r = await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(r.performed).toBe(true);
    expect(created).toEqual(['(2d6)[piercing],(2d6)[poison]']);
    expect(w.core.applyBasicSaveDamage).toHaveBeenCalledTimes(2); // once per creature: a creature at 1 HP is brought to 0 once, dying raised once
    expect(applied.map((a) => a.target).sort()).toEqual(['e1', 'e2']);
    expect(applied[0].roll).toBe(applied[1].roll);
    expect(r.text).toMatch(/2d6 piercing and 2d6 poison/);
  });
  it('the basic save scales the one application: a critical success hands the roll on (the applier takes none), a success and a critical failure scale it', async () => {
    const w = world({ actor: BOLTS[0], name: BOLTS[1], foes: { e1: [6, 0], e2: [6, 1], e3: [7, 0] } });
    degrees = { e1: 'criticalSuccess', e2: 'success', e3: 'criticalFailure' };
    const [c] = await offers(w);
    await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(applied.map((a) => [a.target, a.outcome]).sort()).toEqual([['e1', 'criticalSuccess'], ['e2', 'success'], ['e3', 'criticalFailure']]);
  });
  it('Sacred Salvo: the undead takes the shared roll of both lines; a living creature a fresh roll of the bludgeoning total alone (no dice re-rolled, route C)', async () => {
    const w = world({ actor: SALVO[0], name: SALVO[1], foes: { living: [4, 0], dead: [5, 0] } });
    undead(w, 'dead');
    const [c] = await offers(w);
    await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(created).toEqual(['(3d6)[bludgeoning],(1d6)[vitality]', '(10)[bludgeoning]']);
    expect(applied.find((a) => a.target === 'dead').formula).toBe('(3d6)[bludgeoning],(1d6)[vitality]');
    expect(applied.find((a) => a.target === 'living').formula).toBe('(10)[bludgeoning]');
    expect(w.core.applyBasicSaveDamage).toHaveBeenCalledTimes(2);
  });
  it('the probe\'s live instance shape (type, total, "2d6 piercing" formula) is read by its total and its order', async () => {
    const w = world({ actor: SALVO[0], name: SALVO[1], foes: { living: [4, 0] } });
    globalThis.CONFIG.Dice.rolls = [class DamageRoll {
      constructor(f) { this.formula = f; created.push(f); }
      async evaluate() { this.instances = this.formula.includes(',') ? [{ type: 'bludgeoning', total: 10, formula: '3d6 bludgeoning' }, { type: 'vitality', total: 8, formula: '1d6 vitality' }] : [{ type: this.formula.match(/\[(\w+)\]/)[1], total: 10, formula: 'x' }]; this.total = 18; return this; }
      async toMessage() {}
    }];
    const [c] = await offers(w);
    await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(created).toEqual(['(3d6)[bludgeoning],(1d6)[vitality]', '(10)[bludgeoning]']);
  });
  it('two lines of one damage type stay two lines of one roll', async () => {
    const row = { name: 'Twin Volley', descriptionHash: 'aaaaaaaaaaaaaa', rangeFeet: 60, burst: [{ feet: 10 }], save: { type: 'reflex', dc: 22 }, damage: [{ formula: '2d6', type: 'piercing' }, { formula: '2d6', type: 'piercing' }] };
    expect(validateBasicBurstTable({ entries: [row] }).problems).toEqual([]);
  });
  it('a roll whose instances do not match its lines applies nothing and says so', async () => {
    const w = world({ actor: BOLTS[0], name: BOLTS[1], foes: { e1: [6, 0] } });
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { this.instances = [{ type: 'piercing', total: 10 }]; return this; } async toMessage() {} }];
    const [c] = await offers(w);
    const r = await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(applied).toEqual([]);
    expect(r.gmNote).toMatch(/the damage roll failed \(1 damage instances for 2 lines\); apply it by hand/);
  });
});

describe('the two rows (#3651)', () => {
  const rowOf = (a) => basicBurstEntryFor(sliceItem(...a), TABLE);
  it('Poisoned Bolts bursts 10 ft, 5 ft at 2 segments; Seiya! Soiya! 10 ft, 5 ft at 8 squares (2 segments)', () => {
    expect([4, 3, 2, 1, NaN].map((s) => burstFeetFor(rowOf(BOLTS), s))).toEqual([10, 10, 5, 5, 10]);
    expect([4, 3, 2, 1, NaN].map((s) => burstFeetFor(rowOf(SEIYA), s))).toEqual([10, 10, 5, 5, 10]);
    expect(rowOf(BOLTS).damage).toEqual([{ formula: '2d6', type: 'piercing' }, { formula: '2d6', type: 'poison' }]);
    expect(rowOf(SEIYA).damage).toEqual([{ formula: '3d10', type: 'sonic' }, { formula: '4d6', type: 'mental' }]);
  });
  it('a changed pack text disables each row; Fire in the Hole! matches no row (Apocalyptic Roar has one since #3653)', () => {
    for (const a of [BOLTS, SEIYA]) {
      const item = sliceItem(...a);
      item.system.description.value = item.system.description.value.replace('feet', 'foot');
      expect(basicBurstEntryFor(item, TABLE)).toBeNull();
    }
    expect(rowOf(['Brastlewark Sapper Squad', 'Fire in the Hole!'])).toBeNull();
    expect(rowOf(['Executor Archdragon', 'Apocalyptic Roar'])).not.toBeNull(); // #3653: its once-per-day frequency is enforced now
  });
  it('the audit reads the two lines as covered and keeps the waiting text uncovered', () => {
    const rows = auditBasicBursts(SLICE.map((e) => ({ name: e.actor, items: [e.item] })));
    const of = (n) => rows.find((r) => r.ability === n);
    expect(of('Poisoned Bolts').covered).toBe(true);
    expect(of('Seiya! Soiya!').covered).toBe(true);
    expect(of('Fire in the Hole!').covered).toBe(false);
    expect(of('Apocalyptic Roar').covered).toBe(true); // #3653
    expect(rows.some((r) => /second damage line/.test(r.reason ?? ''))).toBe(false);
  });
});

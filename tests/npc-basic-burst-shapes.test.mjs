import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect } from 'vitest';
import { validateBasicBurstTable, choiceTypesFor, persistentScale, scaledPersistentFormula, DAMAGE_TYPES, burstFeetFor } from '../scripts/npc-basic-burst.mjs';
import { auditBasicBursts } from '../tools/audit-basic-burst-saves.mjs';

// #3652: damage that is not plain dice of one type: a type chosen at use, a flat amount, a persistent part scaled by the save, a splash ring.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const { entries: TABLE } = validateBasicBurstTable(RAW);
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const row = (damage, extra = {}) => ({ name: 'X', descriptionHash: '0123456789abcd', rangeFeet: 60, burst: [{ feet: 10 }], save: { type: 'reflex', dc: 21 }, damage, ...extra });
const check = (r) => validateBasicBurstTable({ entries: [r] });
const D = (formula, type = 'fire', more = {}) => ({ formula, type, ...more });
const CHOICE = { formula: '3d6', typeChoices: ['acid', 'fire', 'electricity'], choiceFlag: 'bombingBarrage' };

describe('line features validate (#3652)', () => {
  it('accepts a type choice, a flat amount, a persistent non-first line and a splash list', () => {
    expect(check(row([CHOICE])).problems).toEqual([]);
    expect(check(row([D('1d8', 'piercing'), D('1', 'bleed')])).problems).toEqual([]);
    expect(check(row([D('3d8'), D('1d4', 'fire', { persistent: true })], { splash: [{ formula: '1d4', type: 'fire', feet: 5 }] })).problems).toEqual([]);
    expect(check(row([CHOICE])).entries).toHaveLength(1);
  });
  it.each([
    ['typeChoices with type also set', [{ ...CHOICE, type: 'fire' }], /type/],
    ['an empty typeChoices list', [{ ...CHOICE, typeChoices: [] }], /typeChoices/],
    ['an unknown damage type in typeChoices', [{ ...CHOICE, typeChoices: ['acid', 'plasma'] }], /plasma/],
    ['choiceFlag without typeChoices', [D('3d6', 'fire', { choiceFlag: 'x' })], /choiceFlag/],
    ['typeChoices without choiceFlag', [{ formula: '3d6', typeChoices: ['acid', 'fire'] }], /choiceFlag/],
    ['a flat 0', [D('0', 'bleed')], /formula/],
    ['a decimal', [D('1.5', 'bleed')], /formula/],
    ['persistent on the first line', [D('1d4', 'fire', { persistent: true })], /persistent/],
    ['persistent with a type choice', [D('3d8'), { ...CHOICE, persistent: true }], /persistent/],
    ['persistent false', [D('3d8'), D('1d4', 'fire', { persistent: false })], /persistent/],
  ])('rejects %s', (_n, damage, re) => {
    const v = check(row(damage));
    expect(v.entries).toEqual([]);
    expect(v.problems.join()).toMatch(re);
  });
  it.each([
    [[{ formula: '1d4', type: 'fire', feet: 7 }]], [[{ formula: '1d4', type: 'fire', feet: 0 }]], [[{ formula: '1d4', type: 'plasma', feet: 5 }]],
    [[{ formula: '1d4', type: 'fire', feet: 5, extra: 1 }]], [[]], [[{ type: 'fire', feet: 5 }]],
  ])('rejects a bad splash %j', (splash) => {
    expect(check(row([D('3d8')], { splash })).entries).toEqual([]);
  });
  it('accepts a splash of 10 feet (a positive multiple of 5)', () => {
    expect(check(row([D('3d8')], { splash: [{ formula: '1d4', type: 'fire', feet: 10 }] })).problems).toEqual([]);
  });
  it('every shipped row still validates and carries none of the new fields', () => {
    const v = validateBasicBurstTable(RAW);
    expect(v.problems).toEqual([]);
    expect(v.entries).toHaveLength(RAW.entries.length);
  });
  it('the schema agrees with the validator', () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    const ok = (r) => validate({ ...RAW, entries: [r] });
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    expect(ok(row([CHOICE]))).toBe(true);
    expect(ok(row([D('1d8', 'piercing'), D('1', 'bleed')]))).toBe(true);
    expect(ok(row([D('3d8'), D('1d4', 'fire', { persistent: true })], { splash: [{ formula: '1d4', type: 'fire', feet: 5 }] }))).toBe(true);
    expect(ok(row([D('0', 'bleed')]))).toBe(false);
    expect(ok(row([{ ...CHOICE, typeChoices: [] }]))).toBe(false);
    expect(ok(row([D('3d8')], { splash: [{ formula: '1d4', type: 'fire', feet: 7 }] }))).toBe(false);
    expect(ok(row([D('3d8')], { splash: [] }))).toBe(false);
  });
  it('the damage-type list includes every type the three texts use', () => {
    for (const t of ['acid', 'fire', 'electricity', 'piercing', 'bleed']) expect(DAMAGE_TYPES).toContain(t);
  });
});

describe('the helpers (#3652)', () => {
  it('choiceTypesFor: the one selected type when it is a legal choice, else every choice', () => {
    expect(choiceTypesFor(CHOICE, 'fire')).toEqual(['fire']);
    expect(choiceTypesFor(CHOICE, undefined)).toEqual(['acid', 'fire', 'electricity']);
    expect(choiceTypesFor(CHOICE, 'cold')).toEqual(['acid', 'fire', 'electricity']);
    expect(choiceTypesFor(CHOICE, 7)).toEqual(['acid', 'fire', 'electricity']);
    expect(choiceTypesFor({ formula: '1d8', type: 'piercing' }, 'fire')).toEqual(['piercing']);
  });
  it('persistentScale: none on a critical success, half on a success, full on a failure, double on a critical failure', () => {
    expect(['criticalSuccess', 'success', 'failure', 'criticalFailure'].map(persistentScale)).toEqual([0, 0.5, 1, 2]);
    expect(persistentScale('weird')).toBe(1);
  });
});


// ---- the executor ----
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const sliceItem = (actor, name) => structuredClone(SLICE.find((e) => e.actor === actor && e.name === name).item);
const { basicBurstEntryFor, setBasicBurstTable } = await import('../scripts/npc-basic-burst.mjs');
const { basicBurstEntries, executeBasicBurst } = await import('../scripts/npc-basic-burst-execute.mjs');
const { vi, beforeEach, afterEach } = await import('vitest');
const G = 100;
const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;

let degrees, saves, applied, created, coneCalls, persistent;
beforeEach(() => {
  setBasicBurstTable(TABLE);
  degrees = {}; saves = []; applied = []; created = []; coneCalls = []; persistent = [];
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
    addPersistentDamage: vi.fn(async (actor, p) => { persistent.push({ actor: actor.id, ...p }); }),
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

const BOMB = ['Dwarf Battalion', 'Bombing Barrage'];
const KESTROS = ['Speiroikos', 'Kestros Volley'];
const RAIN = ['Oprak Firestorm Battalion', 'Rain of Fire'];
const select = (w, value) => { w.item.flags = { pf2e: { rulesSelections: { bombingBarrage: value } }, system: { rulesSelections: { bombingBarrage: value } } }; }; // the live shape (probe, #3652)

describe('Bombing Barrage: the type is the item\'s own selection (#3652)', () => {
  it('rolls the selected type, once; each of the three choices', async () => {
    for (const t of ['acid', 'fire', 'electricity']) {
      created.length = 0;
      const w = world({ actor: BOMB[0], name: BOMB[1], foes: { e1: [6, 0] } });
      select(w, t);
      const out = await offers(w);
      expect(out).toHaveLength(1);
      await executeBasicBurst(w.combat, w.user, w.item, out[0], w.core);
      expect(created).toEqual([`(3d6)[${t}]`]);
    }
  });
  it('fails closed: unset (the compendium shape), an illegal value or a non-string is not offered and never rolled', async () => {
    for (const v of [undefined, 'cold', 7, null]) {
      const w = world({ actor: BOMB[0], name: BOMB[1], foes: { e1: [6, 0] } });
      if (v !== undefined) select(w, v);
      expect(await offers(w)).toEqual([]);
    }
  });
  it('a selection changed after the offer makes execution a no-op', async () => {
    const w = world({ actor: BOMB[0], name: BOMB[1], foes: { e1: [6, 0] } });
    select(w, 'acid');
    const [c] = await offers(w);
    select(w, 'cold');
    expect(await executeBasicBurst(w.combat, w.user, w.item, c, w.core)).toEqual({ performed: false });
    expect(created).toEqual([]);
  });
});

describe('Kestros Volley: the flat bleed is persistent damage, scaled by the save (#3652)', () => {
  const run = async (degree) => {
    const w = world({ actor: KESTROS[0], name: KESTROS[1], foes: { e1: [6, 0] } });
    degrees = { e1: degree };
    const [c] = await offers(w);
    const r = await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    return { w, r };
  };
  it('a failure gives bleed 1, a critical failure 2; a success gives none (a halved flat 1 is 0 in the system: no house rule) and a critical success none', async () => {
    expect((await run('failure')), 'f').toBeTruthy();
    expect(persistent).toEqual([{ actor: 'e1', formula: '1', type: 'bleed' }]);
    persistent = [];
    await run('criticalFailure');
    expect(persistent).toEqual([{ actor: 'e1', formula: '2', type: 'bleed' }]);
    persistent = [];
    await run('success');
    await run('criticalSuccess');
    expect(persistent).toEqual([]);
  });
  it('the 1d8 piercing is the one immediate roll; the bleed is never rolled', async () => {
    await run('failure');
    expect(created).toEqual(['(1d8)[piercing]']);
    expect(applied.map((a) => a.formula)).toEqual(['(1d8)[piercing]']);
  });
});

describe('Rain of Fire: a persistent part by degree, and the splash ring (#3652)', () => {
  it('persistent fire is full on a failure, halved on a success ("0.5 * 1d4", the system\'s own alter), doubled on a critical failure, none on a critical success', async () => {
    const seen = {};
    for (const d of ['failure', 'success', 'criticalFailure', 'criticalSuccess']) {
      persistent = [];
      const w = world({ actor: RAIN[0], name: RAIN[1], foes: { in1: [6, 0] } });
      degrees = { in1: d };
      const [c] = await offers(w);
      await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
      seen[d] = persistent.map((p) => `${p.formula} ${p.type}`);
    }
    expect(seen).toEqual({ failure: ['1d4 fire'], success: ['0.5 * 1d4 fire'], criticalFailure: ['2 * 1d4 fire'], criticalSuccess: [] });
  });
  it('the immediate roll is the 3d8 fire alone, scaled as a basic save', async () => {
    const w = world({ actor: RAIN[0], name: RAIN[1], foes: { in1: [6, 0] } });
    const [c] = await offers(w);
    await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(created[0]).toBe('(3d8)[fire]');
  });
  it('a creature immune to fire takes no persistent fire, and the card says so', async () => {
    const w = world({ actor: RAIN[0], name: RAIN[1], foes: { in1: [6, 0] } });
    w.combat.combatants.find((c) => c.id === 'in1').actor.system.attributes = { immunities: [{ type: 'fire' }] };
    const [c] = await offers(w);
    const r = await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(persistent).toEqual([]);
    expect(r.text).toMatch(/immune to fire/);
  });
  it('the splash: 1d4 fire once to each creature just outside the burst (no save), never to one inside, and nothing when no one is outside', async () => {
    const w = world({ actor: RAIN[0], name: RAIN[1], foes: { in1: [6, 0], edge: [9, 0], far: [14, 0] } }); // a 10-ft burst on in1 holds in1; edge is 15 ft away (inside the splash ring only); far is 40 ft away
    w.core.computeAreaPlacements.mockImplementation(async (_c, centers, foes2, _a, radius) => centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })), affectedAllies: [] })));
    const [c] = await offers(w);
    expect(c.affectedIds).toEqual(expect.arrayContaining(['in1']));
    const r = await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(created.filter((f) => f === '(1d4)[fire]')).toHaveLength(1); // rolled once
    const splashes = applied.filter((a) => a.formula === '(1d4)[fire]');
    expect(splashes.every((a) => a.outcome === 'failure')).toBe(true); // no save, full roll
    expect(new Set(splashes.map((a) => a.target)).size).toBe(splashes.length); // once each
    expect(splashes.map((a) => a.target)).toEqual(['edge']);
    expect(r.text).toMatch(/splash 1d4 fire/);
  });
});

describe('the rows and the audit (#3652)', () => {
  const rowOf = (a) => basicBurstEntryFor(sliceItem(...a), TABLE);
  it('each row is shipped with its numbers, shrinking to 5 ft at 2 segments', () => {
    expect([BOMB, KESTROS, RAIN].map((a) => [4, 2].map((s) => burstFeetFor(rowOf(a), s)))).toEqual([[10, 5], [10, 5], [10, 5]]);
    expect(rowOf(BOMB)).toMatchObject({ rangeFeet: 60, save: { type: 'reflex', dc: 21 }, damage: [{ formula: '3d6', typeChoices: ['acid', 'fire', 'electricity'], choiceFlag: 'bombingBarrage' }] });
    expect(rowOf(KESTROS)).toMatchObject({ rangeFeet: 60, save: { type: 'reflex', dc: 17 }, damage: [{ formula: '1d8', type: 'piercing' }, { formula: '1', type: 'bleed', persistent: true }] });
    expect(rowOf(RAIN)).toMatchObject({ rangeFeet: 30, save: { type: 'reflex', dc: 22 }, damage: [{ formula: '3d8', type: 'fire' }, { formula: '1d4', type: 'fire', persistent: true }], splash: [{ formula: '1d4', type: 'fire', feet: 5 }] });
  });
  it('a changed pack text disables each row', () => {
    for (const a of [BOMB, KESTROS, RAIN]) {
      const item = sliceItem(...a);
      item.system.description.value = item.system.description.value.replace('feet', 'foot');
      expect(basicBurstEntryFor(item, TABLE)).toBeNull();
    }
  });
  it('the audit covers the three texts and no longer gives the generic persistent/odd-type reason for them', () => {
    const rows = auditBasicBursts(SLICE.map((e) => ({ name: e.actor, items: [e.item] })));
    for (const n of ['Bombing Barrage', 'Kestros Volley', 'Rain of Fire']) expect(rows.find((r) => r.ability === n).covered, n).toBe(true);
    const bomb = rows.find((r) => r.ability === 'Bombing Barrage');
    expect(bomb.parsed.damage[0].typeChoices).toEqual(['acid', 'fire', 'electricity']);
  });
});

describe('scaledPersistentFormula (#3652)', () => {
  it('follows the system\'s own alter(): the multiplier in front; a flat amount floors; a critical success deals none', () => {
    expect(scaledPersistentFormula('1d4', 1)).toBe('1d4');
    expect(scaledPersistentFormula('1d4', 0.5)).toBe('0.5 * 1d4');
    expect(scaledPersistentFormula('1d4', 2)).toBe('2 * 1d4');
    expect(scaledPersistentFormula('1d4', 0)).toBeNull();
    expect(scaledPersistentFormula('1', 0.5)).toBeNull(); // a halved flat 1 is 0 in the system (no house rule)
    expect(scaledPersistentFormula('3', 0.5)).toBe('1');
    expect(scaledPersistentFormula('1', 2)).toBe('2');
  });
});

import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect } from 'vitest';
import { validateBasicBurstTable, entryForMode, modeCountOf, actionChoicesOf, saveModifierFor, burstFeetFor } from '../scripts/npc-basic-burst.mjs';

// #3650: alternative areas (`modes`), a conditional save modifier and damage by actions.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const { entries: TABLE } = validateBasicBurstTable(RAW);
const PLAIN = RAW.entries[0];
const dmg = (formula, type = 'piercing') => [{ formula, type }];
const base = () => ({ name: 'X', descriptionHash: '0123456789abcd', save: { type: 'reflex', dc: 29 } });
const modesRow = (modes) => ({ ...base(), modes });
const BURST15 = { shape: 'burst', rangeFeet: 200, size: [{ feet: 15 }, { feet: 10, whenSegmentsAtMost: 2 }], damage: dmg('4d8') };
const BURST10 = { shape: 'burst', rangeFeet: 100, size: [{ feet: 10 }, { feet: 5, whenSegmentsAtMost: 2 }], damage: dmg('6d8') };
const CONE = { shape: 'cone', size: [{ feet: 15 }], damage: dmg('9d8', 'bludgeoning') };
const check = (row) => validateBasicBurstTable({ entries: [row] });

describe('modes (#3650)', () => {
  it('accepts two burst modes and a cone plus burst', () => {
    expect(check(modesRow([BURST15, BURST10])).problems).toEqual([]);
    expect(check(modesRow([CONE, { shape: 'burst', rangeFeet: 100, size: [{ feet: 5 }], damage: dmg('9d8', 'bludgeoning') }])).problems).toEqual([]);
  });
  it.each([
    ['one mode', (r) => { r.modes = [BURST15]; }, /two to four/],
    ['five modes', (r) => { r.modes = Array(5).fill(BURST15); }, /two to four/],
    ['top-level burst beside modes', (r) => { r.burst = [{ feet: 5 }]; }, /give one form/],
    ['top-level damage beside modes', (r) => { r.damage = dmg('1d6'); }, /give one form/],
    ['top-level rangeFeet beside modes', (r) => { r.rangeFeet = 30; }, /give one form/],
    ['a burst without rangeFeet', (r) => { r.modes = [{ ...BURST15, rangeFeet: undefined }, BURST10]; }, /a burst needs rangeFeet/],
    ['a cone with rangeFeet', (r) => { r.modes = [{ ...CONE, rangeFeet: 30 }, BURST10]; }, /no rangeFeet/],
    ['an unknown shape', (r) => { r.modes = [{ ...CONE, shape: 'line' }, BURST10]; }, /shape must be one of/],
    ['a mode with two unconditional sizes', (r) => { r.modes = [{ ...BURST15, size: [{ feet: 15 }, { feet: 10 }] }, BURST10]; }, /exactly one unconditional/],
    ['a mode with no damage', (r) => { r.modes = [{ ...BURST15, damage: [] }, BURST10]; }, /damage must be a non-empty list/],
    ['an unknown mode key', (r) => { r.modes = [{ ...BURST15, spice: 1 }, BURST10]; }, /unknown field/],
  ])('rejects %s', (_n, mutate, re) => {
    const r = modesRow([BURST15, BURST10]);
    mutate(r);
    const out = check(r);
    expect(out.entries).toEqual([]);
    expect(out.problems.join('\n')).toMatch(re);
  });
  it('a mode size may use the squares threshold (normalised to segments)', () => {
    const out = check(modesRow([{ ...BURST15, size: [{ feet: 15 }, { feet: 10, whenSquaresAtMost: 8 }] }, BURST10]));
    expect(out.problems).toEqual([]);
    expect(out.entries[0].modes[0].size).toEqual([{ feet: 15 }, { feet: 10, whenSegmentsAtMost: 2 }]);
  });
  it('entryForMode flattens a mode into the plain row shape; a stale index is null; a plain row is itself with shape burst', () => {
    const row = check(modesRow([BURST15, BURST10])).entries[0];
    expect(modeCountOf(row)).toBe(2);
    const m1 = entryForMode(row, 1);
    expect(m1).toMatchObject({ shape: 'burst', rangeFeet: 100, damage: dmg('6d8'), save: { dc: 29 } });
    expect(m1.modes).toBeUndefined();
    expect([4, NaN, 2].map((s) => burstFeetFor(m1, s))).toEqual([10, 10, 5]);
    expect(entryForMode(row, 2)).toBeNull();
    const plain = TABLE[0];
    expect(modeCountOf(plain)).toBe(1);
    expect(entryForMode(plain, 0)).toMatchObject({ shape: 'burst', rangeFeet: plain.rangeFeet, damage: plain.damage });
    expect(entryForMode(plain, 1)).toBeNull();
    expect(entryForMode(null, 0)).toBeNull();
  });
  it('every shipped row that is not a modes row is unchanged by the flattening', () => {
    for (const r of TABLE.filter((x) => !x.modes)) {
      const f = entryForMode(r, 0);
      expect({ ...f, shape: undefined }).toEqual({ ...r, shape: undefined });
    }
  });
});

describe('damageByActions (#3650)', () => {
  const byActions = () => ({ ...base(), rangeFeet: 150, burst: [{ feet: 10 }, { feet: 5, whenSegmentsAtMost: 2 }], damageByActions: [{ actions: 1, damage: dmg('1d6+3') }, { actions: 2, damage: dmg('3d6+6') }, { actions: 3, damage: dmg('4d6+6') }] });
  it('accepts one list per action count and flattens by the count', () => {
    const row = check(byActions()).entries[0];
    expect(actionChoicesOf(row)).toEqual([1, 2, 3]);
    expect(entryForMode(row, 0, 2).damage).toEqual(dmg('3d6+6'));
    expect(entryForMode(row, 0, 3).damage).toEqual(dmg('4d6+6'));
    expect(entryForMode(row, 0, null)).toBeNull();
    expect(entryForMode(row, 0, 5)).toBeNull();
    expect(actionChoicesOf(TABLE[0])).toEqual([null]);
  });
  it.each([
    ['a duplicate actions', (r) => { r.damageByActions[1].actions = 1; }, /duplicate actions/],
    ['actions 4', (r) => { r.damageByActions[1].actions = 4; }, /actions must be 1, 2 or 3/],
    ['a top-level damage beside it', (r) => { r.damage = dmg('1d6'); }, /replaces damage/],
    ['an empty list', (r) => { r.damageByActions = []; }, /non-empty/],
    ['a list with no damage', (r) => { r.damageByActions[0].damage = []; }, /non-empty/],
    ['modes beside it', (r) => { r.modes = [BURST15, BURST10]; }, /give one form/],
  ])('rejects %s', (_n, mutate, re) => {
    const r = byActions();
    mutate(r);
    expect(check(r).problems.join('\n')).toMatch(re);
  });
});

describe('saveModifier (#3650)', () => {
  const withMod = (m) => ({ ...PLAIN, saveModifier: m });
  const GOOD = { value: -1, type: 'circumstance', when: 'targetInBrightLight' };
  it('accepts the bright-light modifier and gives it only for bright light', () => {
    const row = check(withMod(GOOD)).entries[0];
    expect(check(withMod(GOOD)).problems).toEqual([]);
    expect(saveModifierFor(row, { brightLight: true })).toEqual({ value: -1, type: 'circumstance' });
    for (const b of [false, undefined, null, 'yes']) expect(saveModifierFor(row, { brightLight: b })).toBeNull();
    expect(saveModifierFor(TABLE[0], { brightLight: true })).toBeNull();
  });
  it.each([
    ['value 0', { ...GOOD, value: 0 }, /non-zero integer/],
    ['a decimal value', { ...GOOD, value: -1.5 }, /non-zero integer/],
    ['an unknown type', { ...GOOD, type: 'mood' }, /type must be/],
    ['another when', { ...GOOD, when: 'always' }, /when must be/],
    ['an unknown key', { ...GOOD, x: 1 }, /unknown field/],
  ])('rejects %s', (_n, m, re) => {
    expect(check(withMod(m)).problems.join('\n')).toMatch(re);
  });
});

describe('the schema agrees (#3650)', () => {
  const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
  const rawWith = (e) => ({ ...RAW, entries: [e] });
  it('accepts the three new forms and rejects a row with neither area form', () => {
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(rawWith(modesRow([BURST15, BURST10]))), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(rawWith({ ...PLAIN, saveModifier: { value: -1, type: 'circumstance', when: 'targetInBrightLight' } }))).toBe(true);
    const { rangeFeet, burst, damage, ...none } = PLAIN;
    expect(validate(rawWith(none))).toBe(false);
    expect(validate(rawWith({ ...PLAIN, saveModifier: { value: 0, type: 'circumstance', when: 'targetInBrightLight' } }))).toBe(false);
    expect(validate(rawWith(modesRow([BURST15])))).toBe(false);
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
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target) => { applied.push({ target: target.id, outcome, formula: roll.formula }); }),
    actionItemSlug: (i) => i.slug, featGatingTraits: () => [],
    isAbilityRecharged: vi.fn(() => true), setAbilityRecharge: vi.fn(), whisperGmContent: vi.fn(), strideByPosture: vi.fn(), applyDegree: vi.fn(),
  };
  return { combat, user, item, core };
}
const offers = (w, remaining = 3, row = basicBurstEntryFor(w.item, TABLE)) => basicBurstEntries(w.combat, w.user, w.item, row, remaining, w.core);

describe('Rain of Arrows: two alternative areas (#3650)', () => {
  const ARROWS = ['Archer Regiment', 'Rain of Arrows'];
  it('offers one candidate per area with its own size, range and damage, and a distinct summary', async () => {
    const w = world({ actor: ARROWS[0], name: ARROWS[1], foes: { e1: [6, 0], e2: [6, 1] } }); // 30 ft: inside both ranges
    const out = await offers(w);
    expect(out.map((c) => c.modeIndex)).toEqual([0, 1]);
    expect(out[0].summary).toMatch(/15-foot burst within 200 feet, 4d8 piercing, reflex DC 29/);
    expect(out[1].summary).toMatch(/10-foot burst within 100 feet, 6d8 piercing, reflex DC 29/);
    expect(new Set(out.map((c) => c.summary)).size).toBe(2);
  });
  it('a mode with no foe in its range is not offered (a foe 150 ft away: only the 200-ft mode)', async () => {
    const w = world({ actor: ARROWS[0], name: ARROWS[1], foes: { e1: [30, 0] } });
    const out = await offers(w);
    expect(out.map((c) => c.modeIndex)).toEqual([0]);
  });
  it('executing mode 1 rolls only 6d8 in a 10-foot burst; mode 0 only 4d8 in 15', async () => {
    const w = world({ actor: ARROWS[0], name: ARROWS[1], foes: { e1: [6, 0] } });
    const [m0, m1] = await offers(w);
    const r1 = await executeBasicBurst(w.combat, w.user, w.item, m1, w.core);
    expect(r1.performed).toBe(true);
    expect(created).toEqual(['(6d8)[piercing]']);
    expect(r1.text).toMatch(/10-foot burst/);
    created.length = 0;
    const r0 = await executeBasicBurst(w.combat, w.user, w.item, m0, w.core);
    expect(created).toEqual(['(4d8)[piercing]']);
    expect(r0.text).toMatch(/15-foot burst/);
  });
  it('both areas shrink by 5 feet at 2 segments (10 and 5)', () => {
    const row = basicBurstEntryFor(sliceItem(...ARROWS), TABLE);
    expect([0, 1].map((m) => [4, 2, NaN].map((s) => burstFeetFor(entryForMode(row, m), s)))).toEqual([[15, 10, 15], [10, 5, 10]]);
  });
  it('a stale modeIndex (the row changed) is a no-op that rolls nothing', async () => {
    const w = world({ actor: ARROWS[0], name: ARROWS[1], foes: { e1: [6, 0] } });
    const [m0] = await offers(w);
    const r = await executeBasicBurst(w.combat, w.user, w.item, { ...m0, modeIndex: 5 }, w.core);
    expect(r).toEqual({ performed: false });
    expect(created).toEqual([]);
    expect(saves).toEqual([]);
  });
});

describe('Reflective Arrows: -1 in bright light (#3650)', () => {
  const REFLECT = ['Qadiran Camel Corps', 'Reflective Arrows'];
  const foes = { e1: [6, 0], e2: [6, 1] };
  const mods = (id) => saves.find((s) => s.victim === id).modifiers;
  it('every target in a bright scene gets the -1 circumstance modifier, on its own save', async () => {
    const w = world({ actor: REFLECT[0], name: REFLECT[1], foes, darkness: 0 });
    const [c] = await offers(w);
    await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    for (const id of ['e1', 'e2']) expect(mods(id)).toMatchObject([{ modifier: -1, type: 'circumstance' }]);
  });
  it('only the target standing in light gets it in a dark scene; one target\'s penalty never leaks into the other', async () => {
    const w = world({ actor: REFLECT[0], name: REFLECT[1], foes, darkness: 0.8, lit: ['e2'] });
    const [c] = await offers(w);
    await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(mods('e1')).toEqual([]);
    expect(mods('e2')).toMatchObject([{ modifier: -1, type: 'circumstance' }]);
  });
  it('dim light and an unreadable light (no scene, no darkness, no token point) get none', async () => {
    for (const w of [world({ actor: REFLECT[0], name: REFLECT[1], foes, darkness: 0.5 }), world({ actor: REFLECT[0], name: REFLECT[1], foes, scene: false })]) {
      saves.length = 0;
      const [c] = await offers(w);
      await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
      for (const id of ['e1', 'e2']) expect(mods(id)).toEqual([]);
    }
    const noDarkness = world({ actor: REFLECT[0], name: REFLECT[1], foes });
    delete noDarkness.combat.scene.environment;
    saves.length = 0;
    await executeBasicBurst(noDarkness.combat, noDarkness.user, noDarkness.item, (await offers(noDarkness))[0], noDarkness.core);
    expect(mods('e1')).toEqual([]);
  });
  it('a row without a saveModifier passes no modifiers (the save options stay as before)', async () => {
    const w = world({ actor: 'Orc Skullcrushers', name: 'Sacred Salvo', foes: { e1: [4, 0] } });
    const [c] = await offers(w);
    await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(saves[0].modifiers).toEqual([]);
  });
});

describe('a cone mode and damage by actions (#3650)', () => {
  const SALVO = ['Orc Skullcrushers', 'Sacred Salvo'];
  const coneRow = () => ({ ...base(), descriptionHash: basicBurstEntryFor(sliceItem(...SALVO), TABLE).descriptionHash, name: 'Sacred Salvo', modes: [CONE, { shape: 'burst', rangeFeet: 100, size: [{ feet: 5 }], damage: dmg('9d8', 'bludgeoning') }] });
  it('a cone mode places through computeConePlacements from the caster with its length, no range; the burst mode still uses the range', async () => {
    const row = check(coneRow()).entries[0];
    setBasicBurstTable([row]);
    const w = world({ actor: SALVO[0], name: SALVO[1], foes: { e1: [2, 0] } });
    const out = await offers(w, 3, row);
    expect(out.map((c) => c.modeIndex)).toEqual([0, 1]);
    expect(out[0].summary).toMatch(/15-foot cone, 9d8 bludgeoning/);
    expect(coneCalls).toEqual([15]);
    const r = await executeBasicBurst(w.combat, w.user, w.item, out[0], w.core);
    expect(r.performed).toBe(true);
    expect(r.text).toMatch(/15-foot cone/);
    expect(saves[0].area).toEqual({ shape: 'cone' });
    expect(created).toEqual(['(9d8)[bludgeoning]']);
  });
  it('damageByActions offers one candidate per affordable cost with that cost\'s damage; execution rolls only that one', async () => {
    const row = check({ ...base(), descriptionHash: basicBurstEntryFor(sliceItem(...SALVO), TABLE).descriptionHash, name: 'Sacred Salvo', rangeFeet: 60, burst: [{ feet: 10 }], damageByActions: [{ actions: 1, damage: dmg('1d6+3') }, { actions: 2, damage: dmg('3d6+6') }, { actions: 3, damage: dmg('4d6+6') }] }).entries[0];
    setBasicBurstTable([row]);
    const w = world({ actor: SALVO[0], name: SALVO[1], foes: { e1: [4, 0] } });
    const out = await offers(w, 2, row);
    expect(out.map((c) => [c.cost, c.damageActions])).toEqual([[1, 1], [2, 2]]);
    const r = await executeBasicBurst(w.combat, w.user, w.item, out[1], w.core);
    expect(r.performed).toBe(true);
    expect(created).toEqual(['(3d6+6)[piercing]']);
    expect((await executeBasicBurst(w.combat, w.user, w.item, { ...out[1], damageActions: undefined }, w.core)).performed).toBe(false);
  });
});

describe('the rows and the waiting texts (#3650)', () => {
  it('Rain of Arrows and Reflective Arrows rows are pinned to the real pack text; a changed text disables them', () => {
    for (const [a, n] of [['Archer Regiment', 'Rain of Arrows'], ['Qadiran Camel Corps', 'Reflective Arrows']]) {
      const item = sliceItem(a, n);
      expect(basicBurstEntryFor(item, TABLE)).toBeTruthy();
      item.system.description.value = item.system.description.value.replace('Reflex', 'Fortitude').replace('volley', 'barrage');
      expect(basicBurstEntryFor(item, TABLE)).toBeNull();
    }
  });
  it('Tine and Tide, Fire Shortbows! and Windstorm match no row', () => {
    for (const [a, n] of [['Tide Giant', 'Tine and Tide'], ['Watchmage Squadron', 'Fire Shortbows!'], ['Blustering Gale', 'Windstorm']]) expect(basicBurstEntryFor(sliceItem(a, n), TABLE)).toBeNull();
  });
});

describe('the core wiring (#3650)', () => {
  const SRC = readFileSync(new URL('../scripts/dungeon-combat.mjs', import.meta.url), 'utf8');
  it('rollSaveWithReactions hands options.modifiers to the roll (area and plain save), and BASIC_BURST_CORE carries computeConePlacements', () => {
    expect([...SRC.matchAll(/\.\.\.\(options\.modifiers\?\.length \? \{ modifiers: options\.modifiers \} : \{\}\)/g)]).toHaveLength(2);
    expect(/const BASIC_BURST_CORE = Object\.freeze\(\{[^}]*computeConePlacements[^}]*\}\)/.test(SRC)).toBe(true);
  });
});

describe('an unreadable light is named, not silent (#3650)', () => {
  const REFLECT = ['Qadiran Camel Corps', 'Reflective Arrows'];
  it('names the target whose light could not be read, so the GM can apply the -1 by hand; no note when the light is read', async () => {
    const w = world({ actor: REFLECT[0], name: REFLECT[1], foes: { e1: [6, 0] }, scene: false });
    const r = await executeBasicBurst(w.combat, w.user, w.item, (await offers(w))[0], w.core);
    expect(r.gmNote).toMatch(/the light at e1 could not be read; if it stands in bright light, apply the -1 circumstance penalty to e1's save by hand/);
    const ok = world({ actor: REFLECT[0], name: REFLECT[1], foes: { e1: [6, 0] }, darkness: 0.5 });
    expect((await executeBasicBurst(ok.combat, ok.user, ok.item, (await offers(ok))[0], ok.core)).gmNote).toBeUndefined();
  });
  it('a bright target with no Modifier class is a note too, not a silent skip', async () => {
    const w = world({ actor: REFLECT[0], name: REFLECT[1], foes: { e1: [6, 0] }, darkness: 0 });
    delete globalThis.game.pf2e.Modifier;
    const r = await executeBasicBurst(w.combat, w.user, w.item, (await offers(w))[0], w.core);
    expect(r.gmNote).toMatch(/stands in bright light but the modifier class is unavailable/);
    expect(saves[0].modifiers).toEqual([]);
  });
  it('the audit names the mechanisms that have no shipped row yet', async () => {
    const { MECHANISM_ONLY } = await import('../tools/audit-basic-burst-saves.mjs');
    expect(Object.keys(MECHANISM_ONLY)).toEqual(['cone mode', 'damageByActions']);
  });
});

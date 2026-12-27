// tests/cloak-of-high-tide-burst.test.mjs
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';
import { validateBasicBurstTable, basicBurstEntryFor, setBasicBurstTable, entryForMode, modeApplies } from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries, executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';
import { CLOAK_OPTION } from '../scripts/cloak-of-high-tide.mjs';

// #3729: Tine and Tide reads the Cloak of High Tide state: a 15-foot cone or 5-foot burst (within 100 feet) while the cloak is inactive, a 30-foot cone or
// 10-foot burst while it is active (pf2e 8.7.2, Tide Giant, pathfinder-monster-core-2). Each mode carries `when: { cloak: boolean }`. The state is read from
// the live shape, `actor.rollOptions.all` (a plain record, the key present only while on).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const data = checkPf2eDataDir();
const PACK = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core-2/tide-giant.json`, 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const { entries: TABLE, problems: TABLE_PROBLEMS } = validateBasicBurstTable(RAW);
const packItem = (name) => structuredClone(PACK.items.find((i) => i.name === name));
const dmg = [{ formula: '9d8', type: 'bludgeoning' }];
const base = () => ({ name: 'X', descriptionHash: '0123456789abcd', save: { type: 'reflex', dc: 33 } });
const CONE = { shape: 'cone', size: [{ feet: 15 }], damage: dmg };
const BURST = { shape: 'burst', rangeFeet: 100, size: [{ feet: 5 }], damage: dmg };
const row = (modes) => ({ ...base(), modes });
const check = (r) => validateBasicBurstTable({ entries: [r] });

describe('the `when: { cloak }` mode filter (#3729)', () => {
  it('accepts a boolean cloak on a mode', () => {
    expect(check(row([{ ...CONE, when: { cloak: false } }, { ...BURST, when: { cloak: true } }])).problems).toEqual([]);
  });
  it.each([
    ['a non-boolean cloak', { cloak: 'yes' }, /when\.cloak must be a boolean/],
    ['an empty when', {}, /when\.cloak must be a boolean/],
    ['another key beside cloak', { cloak: true, other: 1 }, /unknown field/],
    ['a non-object when', true, /when must be an object/],
  ])('rejects %s', (_n, when, re) => {
    const out = check(row([{ ...CONE, when }, BURST]));
    expect(out.entries).toEqual([]);
    expect(out.problems.join('\n')).toMatch(re);
  });
  it('is a mode field only: a top-level when is an unknown row field', () => {
    expect(check({ ...row([CONE, BURST]), when: { cloak: true } }).problems.join('\n')).toMatch(/unknown field "when"/);
  });
  it('modeApplies: a mode with no when always applies; with when it applies only on the matching state; a stale index is false', () => {
    const r = check(row([{ ...CONE, when: { cloak: false } }, { ...BURST, when: { cloak: true } }, CONE])).entries[0];
    expect([0, 1, 2].map((i) => modeApplies(r, i, { cloak: false }))).toEqual([true, false, true]);
    expect([0, 1, 2].map((i) => modeApplies(r, i, { cloak: true }))).toEqual([false, true, true]);
    expect(modeApplies(r, 3, { cloak: true })).toBe(false);
    expect(modeApplies(TABLE[0], 0, { cloak: true })).toBe(true); // a plain row has one mode and no condition
    expect(modeApplies(TABLE[0], 1, { cloak: true })).toBe(false);
    expect(modeApplies(null, 0, { cloak: true })).toBe(false);
  });
  it('the flattened mode does not carry `when` into the plain row shape', () => {
    const r = check(row([{ ...CONE, when: { cloak: false } }, BURST])).entries[0];
    expect(entryForMode(r, 0).when).toBeUndefined();
  });
  it('the schema agrees: accepts a boolean cloak, rejects the rest', () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    const raw = (modes) => ({ ...RAW, entries: [row(modes)] });
    expect(validate(raw([{ ...CONE, when: { cloak: false } }, { ...BURST, when: { cloak: true } }])), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(raw([{ ...CONE, when: { cloak: 'yes' } }, BURST]))).toBe(false);
    expect(validate(raw([{ ...CONE, when: {} }, BURST]))).toBe(false);
    expect(validate(raw([{ ...CONE, when: { cloak: true, x: 1 } }, BURST]))).toBe(false);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
  });
});

describe('the Tine and Tide row (#3729)', () => {
  it('the shipped table validates and the row has the four modes of the pack text', () => {
    expect(TABLE_PROBLEMS).toEqual([]);
    const r = TABLE.find((e) => e.name === 'Tine and Tide');
    expect(r).toBeTruthy();
    expect(r.save).toEqual({ type: 'reflex', dc: 33 });
    expect(r.modes.map((m) => [m.shape, m.rangeFeet ?? null, m.size[0].feet, m.when.cloak, m.damage[0].formula, m.damage[0].type])).toEqual([
      ['cone', null, 15, false, '9d8', 'bludgeoning'], ['burst', 100, 5, false, '9d8', 'bludgeoning'],
      ['cone', null, 30, true, '9d8', 'bludgeoning'], ['burst', 100, 10, true, '9d8', 'bludgeoning'],
    ]);
  });
  it('is pinned to the real pack text: the real item matches, a changed text does not', () => {
    const item = packItem('Tine and Tide');
    expect(basicBurstEntryFor(item, TABLE)?.descriptionHash).toBe('0fd5350c931a7d');
    item.system.description.value = item.system.description.value.replace('Reflex', 'Fortitude').replace('dc:33', 'dc:30');
    expect(basicBurstEntryFor(item, TABLE)).toBeNull();
  });
  it('the pack text agrees with the row: 15 or 5, 30 or 10, within 100 feet, 9d8 bludgeoning, Reflex DC 33 basic, 2 actions', () => {
    const item = packItem('Tine and Tide');
    const text = item.system.description.value;
    expect(text).toMatch(/type:cone\|distance:15\] or a @Template\[type:burst\|distance:5\] within 100 feet/);
    expect(text).toMatch(/active, this is a @Template\[type:cone\|distance:30\] or a @Template\[type:burst\|distance:10\]/);
    expect(text).toMatch(/9d8\[bludgeoning\]/);
    expect(text).toMatch(/reflex\|dc:33\|basic/);
    expect(item.system.actions.value).toBe(2);
  });
});

// ---- the offer and the execution ----
const G = 100;
const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;
let created, saves, coneCalls;
beforeEach(() => {
  setBasicBurstTable(TABLE);
  created = []; saves = []; coneCalls = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; created.push(f); } async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10; return this; } async toMessage() {} }] } };
  globalThis.game = { pf2e: { Modifier: class {} } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.CONFIG; delete globalThis.game; });

const mk = (id, gx, gy) => ({ id, name: id, isDefeated: false, actor: { id, name: id, type: 'npc', system: { traits: { value: ['humanoid'] } }, saves: { reflex: {}, fortitude: {}, will: {} } }, token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, disposition: 0 } });
function arena({ foes, on = false }) {
  const item = { ...packItem('Tine and Tide'), id: 'tine', slug: 'tine-and-tide', uuid: 'Actor.user.Item.tine', toMessage: vi.fn(async () => {}) };
  const user = mk('user', 0, 0);
  user.actor.items = [item];
  user.actor.rollOptions = { all: on ? { [CLOAK_OPTION]: true } : {} };
  const foeCs = Object.entries(foes).map(([id, [gx, gy]]) => mk(id, gx, gy));
  const combat = { id: 'cb', round: 3, scene: { grid: { size: G, distance: 5 }, environment: { darknessLevel: 0 }, lights: [], tokens: [], regions: [] }, combatants: [user, ...foeCs], getFlag: () => undefined };
  const core = {
    combatantTargets: vi.fn(() => foeCs), combatantAllies: vi.fn(() => []), pf2eDistanceFeet: vi.fn((a, b) => feetBetween(a, b)),
    computeAreaPlacements: vi.fn(async (_c, centers, foes2, _a, radius) => centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })), affectedAllies: [] }))),
    computeConePlacements: vi.fn(async (_c, _tok, foes2, feet) => { coneCalls.push(feet); return foes2.map((f) => ({ centerType: 'opponent', centerId: f.id, affected: foes2.filter((g) => feetBetween(user.token, g.token) <= feet).map((g) => ({ id: g.id, name: g.name })), affectedAllies: [] })); }),
    rollSaveWithReactions: vi.fn(async (_c, _caster, victim, type, dc, opts) => { saves.push({ victim: victim.id, type, dc, area: opts?.area }); return 'failure'; }),
    saveAreaFor: vi.fn((_c, _caster, shape) => ({ shape })),
    applyBasicSaveDamage: vi.fn(async () => {}),
    actionItemSlug: (i) => i.slug, featGatingTraits: () => [],
    isAbilityRecharged: vi.fn(() => true), setAbilityRecharge: vi.fn(), whisperGmContent: vi.fn(), strideByPosture: vi.fn(), applyDegree: vi.fn(),
  };
  return { combat, user, item, core };
}
const offers = (w) => basicBurstEntries(w.combat, w.user, w.item, basicBurstEntryFor(w.item, TABLE), 3, w.core);

describe('Tine and Tide offers the areas of the cloak state (#3729)', () => {
  it('inactive: the 15-foot cone and the 5-foot burst only', async () => {
    const out = await offers(arena({ foes: { e1: [3, 0] }, on: false })); // 15 feet away
    expect(out.map((c) => c.modeIndex)).toEqual([0, 1]);
    expect(out[0].summary).toMatch(/15-foot cone, 9d8 bludgeoning, reflex DC 33 basic/);
    expect(out[1].summary).toMatch(/5-foot burst within 100 feet, 9d8 bludgeoning/);
    expect(out.every((c) => c.cost === 2)).toBe(true);
  });
  it('active: the 30-foot cone and the 10-foot burst only', async () => {
    const out = await offers(arena({ foes: { e1: [3, 0] }, on: true }));
    expect(out.map((c) => c.modeIndex)).toEqual([2, 3]);
    expect(out[0].summary).toMatch(/30-foot cone, 9d8 bludgeoning/);
    expect(out[1].summary).toMatch(/10-foot burst within 100 feet, 9d8 bludgeoning/);
  });
  it('an actor with no roll options at all reads inactive; the state is read per offer', async () => {
    const w = arena({ foes: { e1: [3, 0] }, on: false });
    delete w.user.actor.rollOptions;
    expect((await offers(w)).map((c) => c.modeIndex)).toEqual([0, 1]);
    w.user.actor.rollOptions = { all: { [CLOAK_OPTION]: true } };
    expect((await offers(w)).map((c) => c.modeIndex)).toEqual([2, 3]);
    delete w.user.actor.rollOptions.all[CLOAK_OPTION];
    expect((await offers(w)).map((c) => c.modeIndex)).toEqual([0, 1]);
  });
  it('a foe 12 squares (60 feet) away: only the burst modes reach, and the cone length differs by state', async () => {
    const off = await offers(arena({ foes: { e1: [12, 0] }, on: false }));
    expect(off.map((c) => c.modeIndex)).toEqual([1]);
    const on = await offers(arena({ foes: { e1: [12, 0] }, on: true }));
    expect(on.map((c) => c.modeIndex)).toEqual([3]);
  });
  it('executing an offered mode rolls 9d8 in that area: cone 15 inactive, cone 30 active, burst 10 active', async () => {
    const off = arena({ foes: { e1: [3, 0] }, on: false });
    const [cone15] = await offers(off);
    coneCalls.length = 0;
    const r = await executeBasicBurst(off.combat, off.user, off.item, cone15, off.core);
    expect(r.performed).toBe(true);
    expect(r.text).toMatch(/15-foot cone/);
    expect(created).toEqual(['(9d8)[bludgeoning]']);
    expect(saves[0]).toMatchObject({ type: 'reflex', dc: 33, area: { shape: 'cone' } });
    created.length = 0;
    const on = arena({ foes: { e1: [3, 0] }, on: true });
    const [cone30, burst10] = await offers(on);
    expect((await executeBasicBurst(on.combat, on.user, on.item, cone30, on.core)).text).toMatch(/30-foot cone/);
    expect((await executeBasicBurst(on.combat, on.user, on.item, burst10, on.core)).text).toMatch(/10-foot burst/);
  });
  it('a stale mode is a no-op: offered inactive then executed active (and the reverse) rolls nothing', async () => {
    const w = arena({ foes: { e1: [3, 0] }, on: false });
    const [cone15, burst5] = await offers(w);
    w.user.actor.rollOptions.all[CLOAK_OPTION] = true; // the cloak turned on between the offer and the execution
    for (const c of [cone15, burst5]) expect(await executeBasicBurst(w.combat, w.user, w.item, c, w.core)).toEqual({ performed: false });
    expect(created).toEqual([]);
    expect(w.item.toMessage).not.toHaveBeenCalled();
    const [cone30] = await offers(w);
    delete w.user.actor.rollOptions.all[CLOAK_OPTION];
    expect(await executeBasicBurst(w.combat, w.user, w.item, cone30, w.core)).toEqual({ performed: false });
    expect(created).toEqual([]);
  });
});

describe('Blood Tide is a move-save row, not a basic-burst row (#3729, #3849)', () => {
  it('has no row in the basic-burst table; #3849 gives it a move-save row whose Swim count follows the cloak', () => {
    const blood = packItem('Blood Tide');
    expect(basicBurstEntryFor(blood, TABLE)).toBeNull();
    const moves = load('data/npc-move-save-abilities.json').entries.filter((e) => e.name === 'Blood Tide' || e.descriptionHash === '110cc69f9c6a16');
    expect(moves).toHaveLength(1);
    expect(moves[0].move.repeatWhen).toEqual({ cloakActive: 2 });
    expect(blood.system.description.value).toMatch(/Swims twice if their cloak of high tide is active/);
  });
});

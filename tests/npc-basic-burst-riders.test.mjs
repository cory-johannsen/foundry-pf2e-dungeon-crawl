import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import {
  validateBasicBurstTable, setBasicBurstTable, damageLinesFor, rangeFeetFor, rechargeFormulaOf, basicBurstEntryFor, GM_NOTES, BASIC_BURST_FAMILY,
} from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries, executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';
import { auditBasicBursts, parseBurstAbility, classify } from '../tools/audit-basic-burst-saves.mjs';

// #3647: the five optional rider fields (recharge, gmNote, a hidden-from-target precision line, rangeBonus, after.move) and the 14 rows that use them.
// Live shapes: the detection matrix is combat flag { [sneakerCombatantId]: { [hostileCombatantId]: state } }; token elevation a number of feet on the token;
// the recharge store is the combat's `abilityRecharge` flag read by isAbilityRecharged.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const { entries: TABLE, problems } = validateBasicBurstTable(RAW);
const sliceItem = (actor, name) => structuredClone(SLICE.find((e) => e.actor === actor && e.name === name).item);
const rowOf = (name, hash) => TABLE.find((r) => r.name === name && (!hash || r.descriptionHash === hash));
const clone = (v) => structuredClone(v);
const base = () => clone(TABLE[0]);
const bad = (mutate) => { const r = base(); mutate(r); return validateBasicBurstTable({ entries: [r] }); };

describe('validation of the rider fields (#3647)', () => {
  it('accepts a row with each new field', () => {
    const r = base();
    r.recharge = { dice: '1d4' };
    r.gmNote = 'extinguishFire';
    r.rangeBonus = { feet: 15, when: 'userAbove' };
    r.after = { move: { feet: 15, toward: 'burstCenter' } };
    r.damage.push({ formula: '2d6', type: r.damage[0].type, precision: true, when: 'userHiddenFromTarget' });
    expect(validateBasicBurstTable({ entries: [r] }).problems).toEqual([]);
    expect(GM_NOTES).toEqual(['extinguishFire', 'tremorTerrain', 'plantsItself', 'criticalFailureExtraDamage']); // #3718: Take Root's
  });
  it.each([
    ['recharge.dice not NdM', (r) => { r.recharge = { dice: '4' }; }, /recharge.dice/],
    ['recharge with another key', (r) => { r.recharge = { dice: '1d4', x: 1 }; }, /unknown field/],
    ['an unknown gmNote', (r) => { r.gmNote = 'smite'; }, /gmNote/],
    ['rangeBonus.when other than userAbove', (r) => { r.rangeBonus = { feet: 15, when: 'always' }; }, /rangeBonus.when/],
    ['rangeBonus.feet not a positive integer', (r) => { r.rangeBonus = { feet: 0, when: 'userAbove' }; }, /rangeBonus.feet/],
    ['after.move.toward other than burstCenter', (r) => { r.after = { move: { feet: 15, toward: 'foe' } }; }, /toward/],
    ['after.move.feet not a multiple of 5', (r) => { r.after = { move: { feet: 12, toward: 'burstCenter' } }; }, /multiple of 5/],
    ['after without move', (r) => { r.after = {}; }, /after.move/],
    ['an unknown key on the row', (r) => { r.spice = 1; }, /unknown field/],
    ['a precision line as damage[0]', (r) => { r.damage[0] = { ...r.damage[0], precision: true, when: 'userHiddenFromTarget' }; }, /damage\[0\]/],
    ['a precision line without when', (r) => { r.damage.push({ formula: '2d6', type: r.damage[0].type, precision: true }); }, /when must be/],
    ['when on a line that is not precision', (r) => { r.damage.push({ formula: '2d6', type: 'x', onlyTraits: ['undead'], when: 'userHiddenFromTarget' }); }, /needs precision/],
    ['a precision line that is also trait-limited', (r) => { r.damage.push({ formula: '2d6', type: r.damage[0].type, precision: true, when: 'userHiddenFromTarget', onlyTraits: ['undead'] }); }, /trait-limited/],
    ['a precision line of another type', (r) => { r.damage.push({ formula: '2d6', type: 'fire', precision: true, when: 'userHiddenFromTarget' }); }, /first line's type/],
    ['precision: false', (r) => { r.damage.push({ formula: '2d6', type: r.damage[0].type, precision: false, when: 'userHiddenFromTarget' }); }, /precision must be true/],
  ])('rejects %s', (_n, mutate, re) => {
    const out = bad(mutate);
    expect(out.entries).toEqual([]);
    expect(out.problems.join('\n')).toMatch(re);
  });
  it('the shipped table validates (runtime and schema) and every pre-existing row is unchanged in shape', () => {
    expect(problems).toEqual([]);
    expect(TABLE).toHaveLength(101); // #3729: Tine and Tide; #3718: Take Root; #3726: the two Pistol Salvo rows
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    for (const r of TABLE.slice(0, 49)) for (const k of ['recharge', 'gmNote', 'rangeBonus', 'after']) expect(r[k]).toBeUndefined();
  });
  it('the schema rejects a bad rider the runtime rejects', () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    const raw = clone(RAW);
    raw.entries[0].recharge = { dice: 'soon' };
    expect(validate(raw)).toBe(false);
    const raw2 = clone(RAW);
    raw2.entries[0].after = { move: { feet: 7, toward: 'burstCenter' } };
    expect(validate(raw2)).toBe(false);
  });
});

describe('the pure helpers (#3647)', () => {
  const row = { rangeFeet: 30, rangeBonus: { feet: 15, when: 'userAbove' }, damage: [{ formula: '5d4', type: 'piercing' }, { formula: '2d6', type: 'piercing', precision: true, when: 'userHiddenFromTarget' }] };
  it('rangeFeetFor adds the bonus only when the user is above a readable target', () => {
    expect(rangeFeetFor(row, { userElevation: 10, targetElevation: 0 })).toBe(45);
    expect(rangeFeetFor(row, { userElevation: 0, targetElevation: 0 })).toBe(30);
    expect(rangeFeetFor(row, { userElevation: 0, targetElevation: 10 })).toBe(30);
    expect(rangeFeetFor(row, { userElevation: NaN, targetElevation: 0 })).toBe(30);
    expect(rangeFeetFor(row, {})).toBe(30);
    expect(rangeFeetFor({ rangeFeet: 30 }, { userElevation: 10, targetElevation: 0 })).toBe(30);
  });
  it('damageLinesFor includes the precision line, with the first line\'s type, only when hidden from the target', () => {
    expect(damageLinesFor(row, {})).toEqual([{ formula: '5d4', type: 'piercing' }]);
    expect(damageLinesFor(row, {}, { hiddenFromTarget: true })).toEqual([{ formula: '5d4', type: 'piercing' }, { formula: '2d6', type: 'piercing', precision: true }]);
  });
  it('rechargeFormulaOf reads the dice or null', () => {
    expect(rechargeFormulaOf({ recharge: { dice: '1d4' } })).toBe('1d4');
    expect(rechargeFormulaOf({})).toBeNull();
  });
});

describe('the 14 rows and the audit (#3647)', () => {
  const REAL = [
    ['Black Water Breath', 4, { recharge: '1d4', gmNote: 'extinguishFire' }],
    ['Crystal Burst', 3, { recharge: '1d4' }],
    ['Steel Lightning Breath', 4, { recharge: '1d4' }],
    ['Longbow Barrage', 1, { precision: '2d6' }],
    ['Storm of Daggers', 1, { rangeBonus: 15 }],
    ['Sharpened Advance', 1, { move: 15 }],
  ];
  it.each(REAL)('%s: %i row(s) with the rider fields, each hash equal to the real item text', (name, count, fields) => {
    const rows = TABLE.filter((r) => r.name === name);
    expect(rows).toHaveLength(count);
    for (const r of rows) {
      const entry = SLICE.find((e) => e.name === name && e.descriptionHash === r.descriptionHash);
      expect(descriptionHash(entry.item.system.description.value)).toBe(r.descriptionHash);
      if (fields.recharge) expect(r.recharge).toEqual({ dice: fields.recharge });
      else expect(r.recharge).toBeUndefined();
      if (fields.gmNote) expect(r.gmNote).toBe(fields.gmNote);
      if (fields.precision) expect(r.damage[1]).toEqual({ formula: '2d6', type: 'piercing', precision: true, when: 'userHiddenFromTarget' });
      if (fields.rangeBonus) expect(r.rangeBonus).toEqual({ feet: 15, when: 'userAbove' });
      if (fields.move) expect(r.after).toEqual({ move: { feet: 15, toward: 'burstCenter' } });
    }
  });
  it('the audit marks exactly those texts covered and names why Acid Rain is not (Take Root is covered since #3718)', () => {
    const actors = [...new Map(SLICE.map((e) => [`${e.actor}|${e.name}|${e.descriptionHash}`, { name: e.actor, items: [e.item] }])).values()];
    const rows = auditBasicBursts(actors);
    const covered = rows.filter((r) => r.covered && r.parsed.riders && !r.parsed.failureRiders && !r.parsed.riders.saveModifier).map((r) => r.ability).sort();
    expect(covered).toEqual(['(Naval Crew) Pistol Salvo', 'Black Water Breath', 'Black Water Breath', 'Black Water Breath', 'Black Water Breath', 'Crystal Burst', 'Crystal Burst', 'Crystal Burst', 'Longbow Barrage', 'Pistol Salvo', 'Sharpened Advance', 'Steel Lightning Breath', 'Steel Lightning Breath', 'Steel Lightning Breath', 'Steel Lightning Breath', 'Storm of Daggers']);
    const acid = rows.find((r) => r.ability === 'Acid Rain');
    expect(acid).toMatchObject({ covered: false, reason: 'its amnesia venom has no affliction row' });
  });
  it('a rider sentence the table does not model keeps the text uncovered', () => {
    const p = parseBurstAbility(sliceItem('Sea Dragon (Young, Spellcaster)', 'Black Water Breath').system.description.value + '<p>The water also blinds a creature that critically fails.</p>');
    expect(classify(p).covered).toBe(false);
  });
});

// ---- the executor ----
const G = 100;
const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;
let degrees, applied, saves, created, whispers, recharges, strides;
beforeEach(() => {
  setBasicBurstTable(TABLE);
  degrees = {}; applied = []; saves = []; created = []; whispers = []; recharges = []; strides = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; created.push(formula); }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10 * (this.instances.length || 1); return this; }
    async toMessage() {}
  }] } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.CONFIG; });

const mkActor = (id, type = 'npc') => ({ id, name: id, type, system: { traits: { value: ['humanoid'] }, attributes: { hp: { value: 100, max: 100 } } }, saves: { reflex: {} } });
const mk = (id, gx, gy, { elevation = 0 } = {}) => ({ id, name: id, isDefeated: false, actor: mkActor(id), token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation, disposition: 0 } });

/** `realm`: { actor, name } of the slice item; the user is combatant "user" at (0,0); foes { id: [gx, gy, elevation?] }. */
function world({ actor, name, foes = {}, userElevation = 0, detection = null, recharged = true, strideStatus = 'moved' }) {
  const item = { ...sliceItem(actor, name), id: 'burst', slug: name.toLowerCase().replace(/\W+/g, '-'), uuid: 'Actor.user.Item.burst', toMessage: vi.fn(async () => {}) };
  const user = mk('user', 0, 0, { elevation: userElevation });
  user.actor.items = [item];
  const foeCs = Object.entries(foes).map(([id, [gx, gy, el]]) => mk(id, gx, gy, { elevation: el ?? 0 }));
  const flags = detection ? { detection } : {};
  const combat = { id: 'cb', round: 3, scene: { grid: { size: G, distance: 5 } }, combatants: [user, ...foeCs], getFlag: (_m, k) => flags[k] };
  const core = {
    combatantTargets: vi.fn(() => foeCs), combatantAllies: vi.fn(() => []), pf2eDistanceFeet: vi.fn((a, b) => feetBetween(a, b)),
    computeAreaPlacements: vi.fn(async (_c, centers, foes2, allies2, radius) => centers.map((c) => ({
      centerType: c.centerType, centerId: c.centerId,
      affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })),
      affectedAllies: [],
    }))),
    rollSaveWithReactions: vi.fn(async (_c, caster, victim, type, dc) => { saves.push({ victim: victim.id, type, dc }); return degrees[victim.id] ?? 'failure'; }),
    saveAreaFor: vi.fn(() => ({})),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target) => { applied.push({ target: target.id, outcome, formula: roll.formula }); }),
    actionItemSlug: (i) => i.slug, featGatingTraits: () => [],
    isAbilityRecharged: vi.fn(() => recharged),
    setAbilityRecharge: vi.fn(async (_c, id, slug, formula) => { recharges.push({ id, slug, formula }); }),
    whisperGmContent: vi.fn(async (html) => { whispers.push(html); }),
    strideByPosture: vi.fn(async (_c, mover, posture, foe, opts) => { strides.push({ mover: mover.id, posture, foe: foe.id, opts }); return strideStatus; }),
  };
  return { combat, user, item, core };
}
const entryOf = (w) => basicBurstEntryFor(w.item, TABLE);
const offer = (w, remaining = 3) => basicBurstEntries(w.combat, w.user, w.item, entryOf(w), remaining, w.core);
const run = (w, cand) => executeBasicBurst(w.combat, w.user, w.item, cand, w.core);
const YOUNG = ['Sea Dragon (Young, Spellcaster)', 'Black Water Breath'];

describe('recharge and the extinguish note (#3647)', () => {
  it('an unrecharged ability is not offered and not run; a recharged one rolls the dice into the store once', async () => {
    const off = world({ actor: YOUNG[0], name: YOUNG[1], foes: { e1: [4, 0] }, recharged: false });
    expect(await offer(off)).toEqual([]);
    expect(off.core.isAbilityRecharged).toHaveBeenCalledWith(off.combat, 'user', 'black-water-breath');
    const w = world({ actor: YOUNG[0], name: YOUNG[1], foes: { e1: [4, 0] } });
    const [cand] = await offer(w);
    expect(cand.family).toBe(BASIC_BURST_FAMILY);
    const r = await run(w, cand);
    expect(r.performed).toBe(true);
    expect(recharges).toEqual([{ id: 'user', slug: 'black-water-breath', formula: '1d4' }]);
    expect(r.text).toMatch(/recharges \(1d4 rounds\)/);
    w.core.isAbilityRecharged.mockReturnValue(false); // used: a stale offer is refused at execution too
    expect((await run(w, cand)).performed).toBe(false);
    expect(recharges).toHaveLength(1);
  });
  it('the extinguish note goes to the GM only, naming the radius and the centre; nothing else is posted', async () => {
    const w = world({ actor: YOUNG[0], name: YOUNG[1], foes: { e1: [4, 0] } });
    const [cand] = await offer(w);
    await run(w, cand);
    expect(whispers).toHaveLength(1);
    expect(whispers[0]).toMatch(/non-magical fire in the 20-foot burst around e1 is extinguished/);
  });
  it('a recharge or whisper failure becomes a GM note and the burst still resolves', async () => {
    const w = world({ actor: YOUNG[0], name: YOUNG[1], foes: { e1: [4, 0] } });
    w.core.setAbilityRecharge.mockRejectedValue(new Error('flag'));
    w.core.whisperGmContent.mockRejectedValue(new Error('chat'));
    const [cand] = await offer(w);
    const r = await run(w, cand);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/recharge could not be recorded/);
    expect(r.gmNote).toMatch(/non-magical fire/);
    expect(applied).toHaveLength(1);
  });
  it('a row with no recharge is unaffected (no store read, no write)', async () => {
    const w = world({ actor: 'Orc Skullcrushers', name: 'Sacred Salvo', foes: { e1: [4, 0] } });
    await offer(w);
    expect(w.core.isAbilityRecharged).not.toHaveBeenCalled();
  });
});

describe('the hidden-from-target precision line (#3647)', () => {
  const SCOUTS = ['Woodland Scouts', 'Longbow Barrage'];
  const foes = { e1: [5, 0], e2: [5, 1], e3: [6, 0] };
  it('is rolled once and applied only to a target the user is hidden, undetected or unnoticed from, scaled by that target\'s own degree', async () => {
    degrees = { e1: 'failure', e2: 'success', e3: 'failure' };
    const detection = { user: { e1: 'hidden', e2: 'undetected', e3: 'observed' } };
    const w = world({ actor: SCOUTS[0], name: SCOUTS[1], foes, detection });
    const [cand] = await offer(w);
    await run(w, cand);
    expect(created.filter((f) => f.includes('2d6'))).toHaveLength(1);
    const precision = applied.filter((a) => a.formula.includes('2d6'));
    expect(precision.map((a) => [a.target, a.outcome]).sort()).toEqual([['e1', 'failure'], ['e2', 'success']]);
    expect(applied.map((a) => a.target).sort()).toEqual(['e1', 'e2', 'e3']); // #3651: one application each; the observed e3 takes a roll of the 3d8's total alone
  });
  it('an unnoticed state counts, a critical success gets scaled to none by the basic save, an observed target never gets it', async () => {
    degrees = { e1: 'criticalSuccess' };
    const w = world({ actor: SCOUTS[0], name: SCOUTS[1], foes: { e1: [5, 0], e3: [6, 0] }, detection: { user: { e1: 'unnoticed' } } });
    const [cand] = await offer(w);
    await run(w, cand);
    expect(applied.filter((a) => a.formula.includes('2d6')).map((a) => [a.target, a.outcome])).toEqual([['e1', 'criticalSuccess']]);
  });
  it('no detection matrix, or a matrix with no NPC row (the usual case), never rolls the precision dice: it is inert', async () => {
    for (const detection of [null, { somePc: { e1: 'hidden' } }]) {
      applied = []; created = [];
      const w = world({ actor: SCOUTS[0], name: SCOUTS[1], foes, detection });
      const [cand] = await offer(w);
      await run(w, cand);
      expect(created.some((f) => f.includes('2d6'))).toBe(false);
      expect(applied.every((a) => a.formula.includes('3d8'))).toBe(true);
    }
  });
});

describe('the range bonus when above the target (#3647)', () => {
  const CREW = ['Charau-ka Shrieker Crew', 'Storm of Daggers'];
  const far = { e1: [8, 0] }; // 40 ft: beyond 30, within 45
  it('reaches 45 feet only when the user is above the target, at the offer and at execution', async () => {
    const level = world({ actor: CREW[0], name: CREW[1], foes: far });
    expect(await offer(level)).toEqual([]);
    const above = world({ actor: CREW[0], name: CREW[1], foes: far, userElevation: 10 });
    const [cand] = await offer(above);
    expect(cand).toBeTruthy();
    expect((await run(above, cand)).performed).toBe(true);
    above.user.token.elevation = 0; // came down before the action resolved: the re-read refuses
    expect((await run(above, cand)).performed).toBe(false);
  });
  it('a target above the crew, an equal elevation and an unreadable one keep the base range', async () => {
    for (const w of [world({ actor: CREW[0], name: CREW[1], foes: { e1: [8, 0, 10] }, userElevation: 0 }), world({ actor: CREW[0], name: CREW[1], foes: far, userElevation: 0 })]) expect(await offer(w)).toEqual([]);
    const unreadable = world({ actor: CREW[0], name: CREW[1], foes: far });
    unreadable.user.token.elevation = undefined;
    expect(await offer(unreadable)).toEqual([]);
  });
  it('a foe within the base range is offered whatever the elevations', async () => {
    const w = world({ actor: CREW[0], name: CREW[1], foes: { e1: [5, 0] } });
    expect(await offer(w)).toHaveLength(1);
  });
});

describe('the Stride toward the burst after Sharpened Advance (#3647)', () => {
  const RAVENING = ['Xulgath Ravening', 'Sharpened Advance'];
  it('strides the troop toward the centre by at most 15 feet, with reactions suppressed', async () => {
    const w = world({ actor: RAVENING[0], name: RAVENING[1], foes: { e1: [8, 0] } });
    const [cand] = await offer(w);
    w.user.token.x = 0;
    const r = await run(w, cand);
    expect(r.performed).toBe(true);
    expect(strides).toEqual([{ mover: 'user', posture: 'approach', foe: 'e1', opts: { mode: 'land', maxSquares: 3, suppressReactions: true } }]);
  });
  it('also when every target critically succeeded (nothing damaged)', async () => {
    degrees = { e1: 'criticalSuccess' };
    const w = world({ actor: RAVENING[0], name: RAVENING[1], foes: { e1: [8, 0] } });
    const [cand] = await offer(w);
    const r = await run(w, cand);
    expect(r.damagedIds).toEqual([]);
    expect(strides).toHaveLength(1);
  });
  it('a blocked Stride is a GM note and does not fail the burst; a throwing Stride too', async () => {
    const w = world({ actor: RAVENING[0], name: RAVENING[1], foes: { e1: [8, 0] }, strideStatus: 'blocked' });
    const [cand] = await offer(w);
    const r = await run(w, cand);
    expect(r).toMatchObject({ performed: true });
    expect(r.gmNote).toMatch(/could not move toward e1/);
    const t = world({ actor: RAVENING[0], name: RAVENING[1], foes: { e1: [8, 0] } });
    t.core.strideByPosture.mockRejectedValue(new Error('wall'));
    const [c2] = await offer(t);
    expect((await run(t, c2)).performed).toBe(true);
  });
  it('a row without after.move strides nowhere', async () => {
    const w = world({ actor: 'Orc Skullcrushers', name: 'Sacred Salvo', foes: { e1: [4, 0] } });
    const [cand] = await offer(w);
    await run(w, cand);
    expect(strides).toEqual([]);
  });
});

describe('a changed text disables the row; Acid Rain stays a card (#3647, #3718)', () => {
  it('a changed pack text matches no row', () => {
    const item = sliceItem('Sea Dragon (Young, Spellcaster)', 'Black Water Breath');
    expect(basicBurstEntryFor(item, TABLE)).toBeTruthy();
    item.system.description.value = item.system.description.value.replace('1d4 rounds', '1d6 rounds');
    expect(basicBurstEntryFor(item, TABLE)).toBeNull();
  });
  it('the real Acid Rain item matches no row; the real Take Root is a row since #3718 (tests/npc-basic-burst-zone.test.mjs)', () => {
    for (const [actor, name] of [['Dezullon Thicket', 'Acid Rain']]) {
      const e = SLICE.find((x) => x.actor === actor && x.name === name);
      if (e) expect(basicBurstEntryFor(e.item, TABLE)).toBeNull();
      expect(TABLE.some((r) => r.name === name)).toBe(false);
    }
    expect(basicBurstEntryFor(SLICE.find((x) => x.actor === 'Lomori Sprout' && x.name === 'Take Root').item, TABLE)).toBeTruthy();
  });
});

describe('the candidate summary shows the range that applies (#3774)', () => {
  // Live numbers (ops-verifier, v0.134.541, Charau-ka Shrieker Crew): not offered level at 8+ squares, offered when the crew token is 15 ft above, out to about 40 ft.
  const CREW = ['Charau-ka Shrieker Crew', 'Storm of Daggers'];
  it('says 45 feet when the crew is above the target, 30 when level, and 30 for a target above the crew', async () => {
    const above = world({ actor: CREW[0], name: CREW[1], foes: { e1: [8, 0] }, userElevation: 15 });
    expect((await offer(above))[0].summary).toMatch(/burst within 45 feet,/);
    const level = world({ actor: CREW[0], name: CREW[1], foes: { e1: [5, 0] } });
    expect((await offer(level))[0].summary).toMatch(/burst within 30 feet,/);
    const below = world({ actor: CREW[0], name: CREW[1], foes: { e1: [5, 0, 15] } });
    expect((await offer(below))[0].summary).toMatch(/burst within 30 feet,/);
  });
  it('a row with no rangeBonus keeps its own range in the summary', async () => {
    const w = world({ actor: 'Orc Skullcrushers', name: 'Sacred Salvo', foes: { e1: [4, 0] }, userElevation: 15 });
    expect((await offer(w))[0].summary).toMatch(/within 50 feet,/);
  });
});

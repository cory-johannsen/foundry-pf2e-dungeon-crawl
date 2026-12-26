// #3726: Pistol Salvo ("Each creature uses the weaker of its resistance or immunity to piercing or bludgeoning damage") on the real pf2e 8.7.2 items: the
// Black Powder Crew's and the glossary's (Naval Crew) copy. The row carries `iwr: { weakerOf }`; the executor sends it in the one-shot `pf2edcIwr` key on
// the burst's base damage only; a missing wrapper whispers the GM and applies nothing. Live shape: an unlinked token's actor item has a numeric
// `system.frequency.value`; the core's `wrapperInstalled` / `keysSeen` are the damage-wrapper-state.mjs seams.
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { validateBasicBurstTable, setBasicBurstTable, basicBurstEntryFor } from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries, executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';
import { markDamageWrapperInstalled, noteIwrKeySeen, resetDamageWrapperState } from '../scripts/damage-wrapper-state.mjs';
import { parseBurstAbility, classify } from '../tools/audit-basic-burst-saves.mjs';
import { requirePf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const { entries: TABLE, problems } = validateBasicBurstTable(RAW);
const { packsDir } = requirePf2eDataDir();
const clone = (v) => structuredClone(v);
const BPC = () => JSON.parse(readFileSync(`${packsDir}/lost-omens-bestiary/high-seas/black-powder-crew.json`, 'utf8')).items.find((i) => i.name === 'Pistol Salvo');
const NAVAL = () => JSON.parse(readFileSync(`${packsDir}/bestiary-family-ability-glossary/naval-crew/naval-crew-pistol-salvo.json`, 'utf8'));
const SOURCES = [['Black Powder Crew', 'Pistol Salvo', BPC], ['the glossary Naval Crew', '(Naval Crew) Pistol Salvo', NAVAL]];
const WEAKER = (source) => [{ source, kind: 'weakerOf', types: ['piercing', 'bludgeoning'], appliesTo: 'both' }];

const G = 100;
const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;
let applied, whispers;
beforeEach(() => {
  setBasicBurstTable(TABLE);
  applied = []; whispers = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10 * (this.instances.length || 1); return this; }
    async toMessage() {}
  }] } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.CONFIG; });

const mkActor = (id) => ({ id, name: id, type: 'npc', system: { traits: { value: ['humanoid'] }, attributes: { hp: { value: 100, max: 100 } } }, saves: { reflex: {} } });
const mk = (id, gx, gy) => ({ id, name: id, isDefeated: false, actor: mkActor(id), token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, disposition: 0 } });

function world(source, { degrees = {}, wrapper = true, keysSeen, foes = { e1: [4, 0], e2: [4, 1] } } = {}) {
  const item = { ...clone(source), id: 'pistol-salvo', toMessage: vi.fn(async () => {}) };
  if (item.system.frequency) item.system.frequency.value = item.system.frequency.max; // live: the actor item carries a numeric `value`
  const user = mk('user', 0, 0);
  user.actor.items = [item];
  const foeCs = Object.entries(foes).map(([id, [gx, gy]]) => mk(id, gx, gy));
  const combat = { id: 'cb', round: 3, scene: { grid: { size: G, distance: 5 } }, combatants: [user, ...foeCs], getFlag: () => undefined };
  const store = {};
  const core = {
    combatantTargets: vi.fn(() => foeCs), combatantAllies: vi.fn(() => []), pf2eDistanceFeet: vi.fn((a, b) => feetBetween(a, b)),
    computeAreaPlacements: vi.fn(async (_c, centers, foes2, _a, radius) => centers.map((c) => ({
      centerType: c.centerType, centerId: c.centerId,
      affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })),
      affectedAllies: [],
    }))),
    rollSaveWithReactions: vi.fn(async (_c, _caster, victim) => degrees[victim.id] ?? 'failure'),
    saveAreaFor: vi.fn(() => ({})),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target, _attacker, opts) => { applied.push({ target: target.id, outcome, opts }); }),
    actionItemSlug: (i) => i.slug ?? 'pistol-salvo', featGatingTraits: () => [],
    isAbilityRecharged: vi.fn((c, id, slug) => { const r = store[`${id}|${slug}`]; return !r || c.round >= r.availableAtRound; }), setAbilityRecharge: vi.fn(async () => {}),
    whisperGmContent: vi.fn(async (h) => { whispers.push(h); }),
    wrapperInstalled: vi.fn(() => wrapper),
    ...(keysSeen ? { keysSeen } : {}),
  };
  return { combat, user, item, core };
}
const entryOf = (w) => basicBurstEntryFor(w.item, TABLE);
const offer = async (w) => (await basicBurstEntries(w.combat, w.user, w.item, entryOf(w), 3, w.core))[0];
const run = async (w) => executeBasicBurst(w.combat, w.user, w.item, await offer(w), w.core);

describe('the validator and schema accept iwr.weakerOf (#3726)', () => {
  const row = (iwr) => ({ ...clone(TABLE.find((r) => r.name === 'Sacred Salvo')), iwr });
  it('the shipped table validates (runtime and schema)', () => {
    expect(problems).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
  });
  it.each([[['piercing', 'bludgeoning']], [['piercing']], [['slashing', 'bludgeoning', 'piercing']]])('accepts weakerOf %j', (types) => {
    expect(validateBasicBurstTable({ entries: [row({ weakerOf: types })] })).toMatchObject({ problems: [], entries: [{ iwr: { weakerOf: types } }] });
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    const raw = clone(RAW);
    raw.entries[0].iwr = { weakerOf: types };
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
  it.each([
    ['an unknown key', { weakerOf: ['piercing'], x: 1 }],
    ['an empty list', { weakerOf: [] }],
    ['a non-physical type', { weakerOf: ['fire'] }],
    ['a duplicate type', { weakerOf: ['piercing', 'piercing'] }],
    ['not an array', { weakerOf: 'piercing' }],
    ['no weakerOf', {}],
    ['not an object', ['piercing']],
  ])('rejects %s', (_n, iwr) => {
    const out = validateBasicBurstTable({ entries: [row(iwr)] });
    expect(out.entries).toEqual([]);
    expect(out.problems.join('\n')).toMatch(/iwr/);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    const raw = clone(RAW);
    raw.entries[0].iwr = iwr;
    expect(validate(raw), JSON.stringify(iwr)).toBe(false);
  });
});

describe.each(SOURCES)('Pistol Salvo from %s (#3726)', (_label, itemName, getItem) => {
  it('has a row whose hash is the real item\'s, with the pack text\'s numbers', () => {
    const real = getItem();
    expect(real.name).toBe(itemName);
    const row = TABLE.find((r) => r.name === itemName);
    expect(row.descriptionHash).toBe(descriptionHash(real.system.description.value));
    expect(row).toMatchObject({
      rangeFeet: 40, burst: [{ feet: 5, whenSegmentsAtMost: 2 }, { feet: 10 }], save: { type: 'reflex', dc: 23 },
      damage: [{ formula: '7d4', type: 'piercing' }], iwr: { weakerOf: ['piercing', 'bludgeoning'] }, gmNote: 'criticalFailureExtraDamage',
    });
    expect(row.frequency).toBeUndefined(); // PT10M is the item's own (#3653)
    expect(basicBurstEntryFor(real, TABLE)).toBe(row);
  });
  it('the audit reads the text as covered, with the override and the by-hand critical-failure damage', () => {
    const p = parseBurstAbility(getItem().system.description.value);
    expect(classify(p)).toEqual({ covered: true, reason: null });
    expect(p.iwr).toEqual({ weakerOf: ['piercing', 'bludgeoning'] });
    expect(p.riders.gmNote).toBe('criticalFailureExtraDamage');
    expect(p.damage).toEqual([{ formula: '7d4', type: 'piercing' }]);
    expect(p.segmentShrink).toEqual({ feet: 5, whenSegmentsAtMost: 2 });
  });
  it('changed text disables the row: a different DC or a dropped weaker-of sentence matches nothing', () => {
    for (const edit of [(t) => t.replace('dc:23', 'dc:24'), (t) => t.replace('weaker of its resistance or immunity', 'stronger of its resistance or immunity')]) {
      const changed = clone(getItem());
      changed.system.description.value = edit(changed.system.description.value);
      expect(basicBurstEntryFor(changed, TABLE)).toBeNull();
    }
  });
  it('sends the weaker-of key with the BASE damage of every creature in the burst, with the area option, and spends nothing the wrapper would not', async () => {
    const w = world(getItem());
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(w.core.applyBasicSaveDamage).toHaveBeenCalledTimes(2);
    for (const a of applied) {
      expect(a.opts.iwrBypass).toEqual(WEAKER(itemName));
      expect(a.opts.rollOptions).toEqual(['area-damage']);
      expect(a.opts.skipIWR).toBeUndefined();
    }
    expect(r.damagedIds).toEqual(['e1', 'e2']);
  });
  it('a missing wrapper: the GM is whispered, NO damage is applied, and the burst still reports', async () => {
    const w = world(getItem(), { wrapper: false });
    const r = await run(w);
    expect(w.core.applyBasicSaveDamage).not.toHaveBeenCalled();
    expect(whispers).toHaveLength(1);
    expect(whispers[0]).toMatch(/apply the weaker of the resistance or immunity by hand/);
    expect(whispers[0]).toContain('e1');
    expect(whispers[0]).toContain('e2');
    expect(r.performed).toBe(true);
    expect(r.damagedIds).toEqual([]);
  });
  it('if the key did not reach the wrapper (the counter did not move) the GM is told to check', async () => {
    const w = world(getItem(), { keysSeen: () => 0 });
    const r = await run(w);
    expect(r.gmNote).toMatch(/e1: the applyDamage wrapper did not receive the weaker-of override/);
    expect(r.gmNote).toMatch(/e2: the applyDamage wrapper did not receive the weaker-of override/);
  });
  it('when the counter moves there is no such note', async () => {
    let n = 0;
    const w = world(getItem(), { keysSeen: () => n });
    w.core.applyBasicSaveDamage.mockImplementation(async () => { n += 1; });
    const r = await run(w);
    expect(r.gmNote ?? '').not.toMatch(/did not receive/);
  });
  it('a creature that critically fails is listed for the extra damage the module does not apply; nobody critically failing adds no note', async () => {
    const w = world(getItem(), { degrees: { e1: 'criticalFailure', e2: 'success' } });
    const r = await run(w);
    expect(r.gmNote).toMatch(/e1/);
    expect(r.gmNote).toMatch(/additional damage .* after doubling: apply it by hand/);
    expect(r.gmNote).not.toMatch(/e2[^;]*after doubling/);
    const none = await run(world(getItem(), { degrees: { e1: 'failure', e2: 'success' } }));
    expect(none.gmNote ?? '').not.toMatch(/after doubling/);
  });
});

describe('the missing-wrapper fallbacks and the real wrapper state (#3726)', () => {
  afterEach(() => resetDamageWrapperState());
  it('a failing whisper puts the by-hand text on the card instead, and still applies no damage', async () => {
    const w = world(BPC(), { wrapper: false });
    w.core.whisperGmContent.mockRejectedValue(new Error('no gm'));
    const r = await run(w);
    expect(w.core.applyBasicSaveDamage).not.toHaveBeenCalled();
    expect(r.gmNote).toMatch(/apply the weaker of the resistance or immunity by hand/);
  });
  it('with no injected seam the executor reads the real wrapper state: not installed means no damage, installed means the key is sent', async () => {
    const down = world(BPC());
    delete down.core.wrapperInstalled;
    await run(down);
    expect(down.core.applyBasicSaveDamage).not.toHaveBeenCalled();
    expect(whispers).toHaveLength(1);
    markDamageWrapperInstalled();
    const up = world(BPC());
    delete up.core.wrapperInstalled;
    up.core.applyBasicSaveDamage.mockImplementation(async () => { noteIwrKeySeen(); });
    const r = await run(up);
    expect(up.core.applyBasicSaveDamage).toHaveBeenCalledTimes(2);
    expect(r.gmNote ?? '').not.toMatch(/did not receive/); // the real counter moved
    const silent = world(BPC());
    delete silent.core.wrapperInstalled;
    const r2 = await run(silent); // installed, but the key never reached the wrapper (the real counter did not move)
    expect(r2.gmNote).toMatch(/did not receive the weaker-of override/);
  });
});

describe('the override rides only on rows that carry it (#3726)', () => {
  it('a row without iwr sends no iwrBypass key and needs no wrapper', async () => {
    const sacred = load('tests/fixtures/npc-basic-burst-slice.json').entries.find((e) => e.name === 'Sacred Salvo').item;
    const w = world(sacred, { wrapper: false });
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(w.core.applyBasicSaveDamage).toHaveBeenCalled();
    for (const a of applied) expect('iwrBypass' in a.opts).toBe(false);
    expect(w.core.wrapperInstalled).not.toHaveBeenCalled();
    expect(whispers).toEqual([]);
  });
});

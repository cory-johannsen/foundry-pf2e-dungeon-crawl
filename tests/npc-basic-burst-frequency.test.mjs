// #3653: Arrow Volley (Merztorlegon) and Hail of Thorns (Fangwood Sentinel Corps), the two basic-save bursts with a "once per round" frequency, on
// the real pf2e 8.7.2 pack items. Live shape: an unlinked token's synthetic actor item carries `system.frequency { max, per, value }` with a numeric
// `value` (= max) as pf2e prepares it (the pack item has none); the recharge store is the combat flag read by isAbilityRecharged and keyed by the
// COMBATANT id (one combatant per troop, #2530). The `core` is a spy over a fake combat whose round advances.
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { validateBasicBurstTable, setBasicBurstTable, basicBurstEntryFor } from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries, executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';
import { burstFrequencyOf } from '../scripts/burst-frequency.mjs';
import { requirePf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const { entries: TABLE, problems } = validateBasicBurstTable(RAW);
const { packsDir } = requirePf2eDataDir();
const PACK = {
  'Arrow Volley': 'hells-destiny-bestiary/merztorlegon.json',
  'Hail of Thorns': 'lost-omens-bestiary/hellfire-dispatches/fangwood-sentinel-corps.json',
  'Apocalyptic Roar': 'lost-omens-bestiary/draconic-codex/executor/executor-archdragon.json',
};
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const packItem = (name) => JSON.parse(readFileSync(`${packsDir}/${PACK[name]}`, 'utf8')).items.find((i) => i.name === name);
const clone = (v) => structuredClone(v);

/** The item as it lives on an unlinked actor: the pack item, `value` numeric (= max), a toMessage spy. */
function liveItem(name) {
  const item = { ...clone(packItem(name)), id: `id-${slugify(name)}`, toMessage: vi.fn(async () => {}) };
  item.system.frequency.value = item.system.frequency.max;
  return item;
}

const G = 100;
const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;
let applied, spends, order;
beforeEach(() => {
  setBasicBurstTable(TABLE);
  applied = []; spends = []; order = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10 * (this.instances.length || 1); return this; } // #3651: the executor reads the per-line instances
    async toMessage() {}
  }] } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.CONFIG; delete globalThis.game; });

const mkActor = (id) => ({ id, name: id, type: 'npc', system: { traits: { value: ['humanoid'] }, attributes: { hp: { value: 100, max: 100 } } }, saves: { reflex: {} } });
const mk = (id, gx, gy) => ({ id, name: id, isDefeated: false, actor: mkActor(id), token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, disposition: 0 } });

/** The user "user" (combatant id differs from the actor id) at (0,0) and foes { id: [gx, gy] }; `store` is the recharge flag. */
function world(abilityName, foes = { e1: [4, 0] }) {
  const item = liveItem(abilityName);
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
    rollSaveWithReactions: vi.fn(async () => 'failure'),
    saveAreaFor: vi.fn(() => ({})),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target) => { applied.push(target.id); order.push('damage'); }),
    actionItemSlug: (i) => slugify(i.name), featGatingTraits: () => [],
    isAbilityRecharged: vi.fn((c, id, slug) => { const r = store[`${id}|${slug}`]; return !r || c.round >= r.availableAtRound; }),
    setAbilityRecharge: vi.fn(async (c, id, slug, formula) => { spends.push({ id, slug, formula }); order.push('spend'); store[`${id}|${slug}`] = { availableAtRound: c.round + 1 }; }),
  };
  return { combat, user, item, core, store };
}
const entryOf = (w) => basicBurstEntryFor(w.item, TABLE);
const offer = (w, remaining = 3) => basicBurstEntries(w.combat, w.user, w.item, entryOf(w), remaining, w.core);
const run = (w, cand) => executeBasicBurst(w.combat, w.user, w.item, cand, w.core);

describe.each([['Arrow Volley', 38, 'Merztorlegon'], ['Hail of Thorns', 18, 'Fangwood Sentinel Corps']])('%s (%s)', (name, dc) => {
  it('is offered with its frequency label, spent once per use, not offered again that round, offered again next round', async () => {
    const w = world(name);
    const [cand] = await offer(w);
    expect(cand).toMatchObject({ name, frequencyLabel: 'once per round' });
    expect(cand.summary).toContain(`reflex DC ${dc} basic`);
    const r = await run(w, cand);
    expect(r.performed).toBe(true);
    expect(spends).toEqual([{ id: 'user', slug: slugify(name), formula: '1' }]); // the COMBATANT id keys the store
    expect(w.item.system.frequency.value).toBe(1); // a round frequency never touches the use counter
    expect(await offer(w)).toEqual([]);
    expect((await run(w, cand)).performed).toBe(false);
    expect(spends).toHaveLength(1);
    w.combat.round = 4;
    expect(await offer(w)).toHaveLength(1);
  });
  it('a stale offer (spent between the offer and the execution) costs nothing', async () => {
    const w = world(name);
    const [cand] = await offer(w);
    w.store[`user|${slugify(name)}`] = { availableAtRound: 4 };
    const r = await run(w, cand);
    expect(r).toEqual({ performed: false });
    expect(spends).toEqual([]);
    expect(applied).toEqual([]);
    expect(w.item.toMessage).not.toHaveBeenCalled();
  });
  it('a no-op burst (nobody in it) never spends', async () => {
    const w = world(name);
    const [cand] = await offer(w);
    w.core.computeAreaPlacements.mockResolvedValue([]);
    expect((await run(w, cand)).performed).toBe(false);
    expect(spends).toEqual([]);
  });
  it('the spend happens after the burst resolved, and a spend failure becomes a GM note, not a throw', async () => {
    const w = world(name);
    const [cand] = await offer(w);
    w.core.setAbilityRecharge.mockRejectedValueOnce(new Error('flag'));
    const r = await run(w, cand);
    expect(r.performed).toBe(true);
    expect(applied).toEqual(['e1']);
    expect(r.gmNote).toMatch(/use frequency could not be recorded \(flag\)/);
    order = [];
    const ok = world(name);
    await run(ok, (await offer(ok))[0]);
    expect(order).toEqual(['damage', 'spend']);
  });
  it('a changed pack text disables the row (hash)', async () => {
    const w = world(name);
    w.item.system.description.value += '<p>It also does something new.</p>';
    expect(basicBurstEntryFor(w.item, TABLE)).toBeNull();
  });
});

describe('Apocalyptic Roar (#3653, the row #3651 left waiting): once per day, two damage lines, Will DC 44', () => {
  it('is offered once per day and spent with an item update after the burst', async () => {
    const w = world('Apocalyptic Roar');
    for (const c of w.combat.combatants) c.actor.saves.will = {};
    w.item.update = vi.fn(async (diff) => { w.item.system.frequency.value = diff['system.frequency.value']; });
    globalThis.game = { time: { worldTime: 5000 } };
    const [cand] = await offer(w);
    expect(cand).toMatchObject({ name: 'Apocalyptic Roar', frequencyLabel: 'once per day' });
    expect(cand.summary).toContain('will DC 44 basic');
    expect((await run(w, cand)).performed).toBe(true);
    expect(w.item.update).toHaveBeenCalledTimes(1);
    expect(await offer(w)).toEqual([]);
  });
});

describe('Hail of Thorns shrinks with the troop and keeps its frequency', () => {
  it('the row is 100 feet, a 10-foot burst shrinking to 5 at 2 segments, 4d4 piercing', () => {
    const row = TABLE.find((r) => r.name === 'Hail of Thorns');
    expect(row).toMatchObject({ rangeFeet: 100, burst: [{ feet: 5, whenSegmentsAtMost: 2 }, { feet: 10 }], save: { type: 'reflex', dc: 18 }, damage: [{ formula: '4d4', type: 'piercing' }] });
    expect(row.descriptionHash).toBe(descriptionHash(packItem('Hail of Thorns').system.description.value));
    expect(TABLE.find((r) => r.name === 'Arrow Volley' && r.rangeFeet === 200).descriptionHash).toBe(descriptionHash(packItem('Arrow Volley').system.description.value));
  });
});

describe('the clock reaches a counter frequency through globalThis.game (#3653)', () => {
  it('a day frequency on the item is gated by its counter and spent with an item update after the burst', async () => {
    const w = world('Arrow Volley');
    w.item.system.frequency = { max: 1, per: 'day', value: 1 };
    w.item.update = vi.fn(async (diff) => { w.item.system.frequency.value = diff['system.frequency.value']; });
    globalThis.game = { time: { worldTime: 5000 } };
    const [cand] = await offer(w);
    expect(cand.frequencyLabel).toBe('once per day');
    expect((await run(w, cand)).performed).toBe(true);
    expect(w.item.update).toHaveBeenCalledTimes(1);
    expect(w.core.setAbilityRecharge).not.toHaveBeenCalled();
    expect(await offer(w)).toEqual([]);
  });
});

describe('the world clock reaches the 10-minute refill through globalThis.game (#3653)', () => {
  it('a PT10M use stamps now + 600 and is offered again only once the clock reaches it', async () => {
    const w = world('Arrow Volley');
    w.item.system.frequency = { max: 1, per: 'PT10M', value: 1 };
    w.item.update = vi.fn(async (diff) => {
      w.item.system.frequency.value = diff['system.frequency.value'];
      w.item.flags = { 'pf2e-dungeon-crawl': { frequencyRefillAt: diff['flags.pf2e-dungeon-crawl.frequencyRefillAt'] } };
    });
    globalThis.game = { time: { worldTime: 5000 } };
    expect((await run(w, (await offer(w))[0])).performed).toBe(true);
    expect(w.item.update).toHaveBeenCalledWith({ 'system.frequency.value': 0, 'flags.pf2e-dungeon-crawl.frequencyRefillAt': 5600 });
    globalThis.game.time.worldTime = 5599;
    expect(await offer(w)).toEqual([]);
    globalThis.game.time.worldTime = 5600;
    expect(await offer(w)).toHaveLength(1);
  });
});

describe('the table (#3653)', () => {
  it('validates (runtime and schema); a row-only frequency of per day is rejected, of per round accepted', () => {
    expect(problems).toEqual([]);
    expect(TABLE).toHaveLength(101); // #3729: Tine and Tide; #3718: Take Root; #3726: the two Pistol Salvo rows
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    const row = (frequency) => ({ ...clone(TABLE[0]), frequency });
    expect(validateBasicBurstTable({ entries: [row({ max: 1, per: 'round' })] }).problems).toEqual([]);
    for (const f of [{ max: 1, per: 'day' }, { max: 0, per: 'round' }, { max: 1.5, per: 'round' }, { max: 1, per: 'round', x: 1 }, 'once', null]) {
      const out = validateBasicBurstTable({ entries: [row(f)] });
      expect(out.entries, JSON.stringify(f)).toEqual([]);
      expect(out.problems.join('\n')).toMatch(/frequency/);
      const raw = clone(RAW);
      raw.entries[0].frequency = f;
      expect(validate(raw), JSON.stringify(f)).toBe(false);
    }
    const raw = clone(RAW);
    raw.entries[0].frequency = { max: 1, per: 'round' };
    expect(validate(raw)).toBe(true);
  });
  it("every shipped row's frequency (when present) equals its item's own; the two new rows carry none (the item has it)", () => {
    for (const row of TABLE) {
      if (!row.frequency) continue;
      const entry = SLICE.find((e) => e.name === row.name && e.descriptionHash === row.descriptionHash);
      expect(entry, row.name).toBeTruthy();
      if (!entry.item.system.frequency) { expect(row.name).toBe('Grem-a-pult'); expect(row.frequency).toEqual({ max: 1, per: 'round' }); continue; } // #3797: the one row-only frequency (the item has none: the text says once per round)
      expect(row.frequency).toEqual({ max: entry.item.system.frequency.max, per: entry.item.system.frequency.per });
    }
    for (const name of ['Arrow Volley', 'Hail of Thorns']) {
      const row = TABLE.find((r) => r.name === name && r.descriptionHash === descriptionHash(packItem(name).system.description.value));
      expect(row.frequency).toBeUndefined();
      expect(burstFrequencyOf(packItem(name), row)).toEqual({ max: 1, per: 'round' });
    }
  });
  it('the offer for every other shipped row is unchanged: no frequency read, no store read, a null label', async () => {
    const real = SLICE.filter((e) => !e.item.system.frequency && TABLE.some((r) => r.name === e.name && r.descriptionHash === e.descriptionHash && !r.recharge && !r.frequency && !r.damage?.some((d) => d.typeChoices))); // #3652: a type-choice row is offered only with the item's own selection
    expect(real.length).toBeGreaterThan(40);
    for (const e of real) {
      const item = { ...clone(e.item), id: 'x', toMessage: async () => {} };
      const user = mk('user', 0, 0);
      const foe = mk('e1', 2, 0);
      const combat = { id: 'cb', round: 3, scene: { grid: { size: G, distance: 5 } }, combatants: [user, foe], getFlag: () => undefined };
      const core = {
        combatantTargets: () => [foe], combatantAllies: () => [], pf2eDistanceFeet: (a, b) => feetBetween(a, b),
        computeAreaPlacements: async (_c, centers) => centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: [{ id: 'e1', name: 'e1' }], affectedAllies: [] })),
        computeConePlacements: async (_c, _t, foes) => foes.map((f) => ({ centerType: 'opponent', centerId: f.id, affected: [{ id: f.id, name: f.name }], affectedAllies: [] })), // #3729: Tine and Tide has cone modes
        actionItemSlug: (i) => slugify(i.name), featGatingTraits: () => [],
        isAbilityRecharged: vi.fn(() => false), setAbilityRecharge: vi.fn(),
      };
      const out = await basicBurstEntries(combat, user, item, basicBurstEntryFor(item, TABLE), 3, core);
      expect(out.length, e.name).toBeGreaterThanOrEqual(1); // #3650: a row with modes offers one per mode
      for (const o of out) expect(o.frequencyLabel, e.name).toBeNull();
      expect(core.isAbilityRecharged).not.toHaveBeenCalled();
    }
  });
  it('a troop combatant (one per troop) keys the recharge store by its combatant id, not the actor id', async () => {
    const w = world('Hail of Thorns');
    w.user.id = 'troop-combatant';
    w.user.actor.id = 'troop-actor';
    const [cand] = await offer(w);
    await run(w, cand);
    expect(spends).toEqual([{ id: 'troop-combatant', slug: 'hail-of-thorns', formula: '1' }]);
    expect(await offer(w)).toEqual([]);
  });
});

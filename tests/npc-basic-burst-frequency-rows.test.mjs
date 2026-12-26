// #3797: Grem-a-pult (Gremlin Swarm), Firecracker Salvo (Bill-Band) and Storm of Paper (Willowshore Waldgeist), the three basic-save bursts that waited on a
// use frequency, on the REAL pf2e 8.7.2 pack items (tests/fixtures/npc-basic-burst-slice.json). Live shapes as in tests/npc-basic-burst-failure-riders.test.mjs
// and tests/npc-basic-burst-frequency.test.mjs: a swarm/troop is one combatant, the degree applier returns the card text, an unlinked actor's item carries a
// numeric `frequency.value` (= max), the one-round recharge store is keyed by the COMBATANT id.
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { validateBasicBurstTable, setBasicBurstTable, basicBurstEntryFor } from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries, executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';
import { auditBasicBursts } from '../tools/audit-basic-burst-saves.mjs';

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const { entries: TABLE, problems } = validateBasicBurstTable(RAW);
const GREM = ['Gremlin Swarm', 'Grem-a-pult'];
const SALVO = ['Bill-Band', 'Firecracker Salvo'];
const STORM = ['Willowshore Waldgeist', 'Storm of Paper'];
const sliceEntry = ([actor, name]) => SLICE.find((e) => e.actor === actor && e.name === name);
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const G = 100;
const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;

let degrees, degreeCalls, spends, applied;
beforeEach(() => {
  setBasicBurstTable(TABLE);
  degrees = {}; degreeCalls = []; spends = []; applied = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10 * (this.instances.length || 1); return this; }
    async toMessage() {}
  }] } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 3; return this; } async toMessage() {} };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.CONFIG; delete globalThis.Roll; });

const mk = (id, gx, gy) => ({ id, name: id, isDefeated: false, actor: { id, name: id, type: 'npc', system: { traits: { value: ['humanoid'] }, attributes: { hp: { value: 50, max: 50 } } }, saves: { reflex: {} } }, token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, disposition: 0 } });
function world(pair, { foes = { e1: [4, 0] }, segments = null, day = false } = {}) {
  const base = structuredClone(sliceEntry(pair).item);
  const item = { ...base, id: `id-${slugify(pair[1])}`, slug: slugify(pair[1]), uuid: `Actor.user.Item.${slugify(pair[1])}`, toMessage: vi.fn(async () => {}) };
  if (item.system.frequency) item.system.frequency.value = item.system.frequency.max; // the live prepared shape
  item.update = vi.fn(async (u) => { if ('system.frequency.value' in u) item.system.frequency.value = u['system.frequency.value']; });
  const user = mk('user', 0, 0);
  // the live troop shape: an Array of { hp, segments } derived by the system (tier = the last threshold above the current HP)
  if (segments !== null) user.actor.system.attributes.hp = { value: segments === 3 ? 30 : segments === 2 ? 15 : 5, max: 30, thresholds: [{ hp: 30, segments: 3 }, { hp: 20, segments: 2 }, { hp: 10, segments: 1 }] };
  user.actor.items = [item];
  const foeCs = Object.entries(foes).map(([id, [gx, gy]]) => mk(id, gx, gy));
  const combat = { id: 'cb', round: 3, scene: { grid: { size: G, distance: 5 } }, combatants: [user, ...foeCs], getFlag: () => undefined };
  const store = {};
  const core = {
    combatantTargets: vi.fn(() => foeCs), combatantAllies: vi.fn(() => []), pf2eDistanceFeet: vi.fn((a, b) => feetBetween(a, b)),
    computeAreaPlacements: vi.fn(async (_c, centers, foes2, _a, radius) => centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })), affectedAllies: [] }))),
    rollSaveWithReactions: vi.fn(async (_c, _caster, victim) => degrees[victim.id] ?? 'failure'),
    saveAreaFor: vi.fn(() => ({})),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target) => { applied.push({ target: target.id, outcome, formula: roll.formula }); }),
    actionItemSlug: (i) => i.slug, featGatingTraits: () => [],
    isAbilityRecharged: vi.fn((c, id, slug) => { const r = store[`${id}|${slug}`]; return !r || c.round >= r.availableAtRound; }),
    setAbilityRecharge: vi.fn(async (c, id, slug, formula) => { spends.push({ id, slug, formula }); store[`${id}|${slug}`] = { availableAtRound: c.round + 1 }; }),
    whisperGmContent: vi.fn(async () => {}), strideByPosture: vi.fn(),
    applyDegree: vi.fn(async (_c, _caster, _item, target, degree) => { degreeCalls.push({ target: target.id, degree }); return degree.conditions.map((c) => c.slug).join(', '); }),
    applyHpLoss: vi.fn(async () => {}),
  };
  return { combat, user, item, core, store };
}
const entryOf = (w) => basicBurstEntryFor(w.item, TABLE);
const offer = (w) => basicBurstEntries(w.combat, w.user, w.item, entryOf(w), 3, w.core);
const run = async (w) => { const [cand] = await offer(w); return executeBasicBurst(w.combat, w.user, w.item, cand, w.core); };

describe('the three rows are loaded and pinned to the real text', () => {
  it('the table validates against the schema with no problems, and each row is hash-pinned to its real item', () => {
    expect(problems).toEqual([]);
    expect(new Ajv({ allErrors: true, strict: false }).compile(SCHEMA)(RAW)).toBe(true);
    for (const pair of [GREM, SALVO, STORM]) {
      const e = sliceEntry(pair);
      expect(e, pair[1]).toBeTruthy();
      const row = TABLE.find((r) => r.name === pair[1] && r.descriptionHash === descriptionHash(e.item.system.description.value));
      expect(row, pair[1]).toBeTruthy();
      expect(e.item.system.actions.value).toBe(2);
    }
  });
  it('one changed word in each real text disables its row (not offered)', () => {
    for (const pair of [GREM, SALVO, STORM]) {
      const w = world(pair);
      w.item.system.description.value = w.item.system.description.value.replace(/\d+/, (n) => String(Number(n) + 1));
      expect(basicBurstEntryFor(w.item, TABLE)).toBeNull();
    }
  });
  it('the audit tool counts all three covered', () => {
    const rows = auditBasicBursts(SLICE.filter((e) => [GREM, SALVO, STORM].some((p) => p[1] === e.name)).map((e) => ({ name: e.actor, items: [e.item] })));
    expect(rows.filter((r) => r.covered).map((r) => r.ability).sort()).toEqual(['Firecracker Salvo', 'Grem-a-pult', 'Storm of Paper']);
  });
});

describe('Grem-a-pult', () => {
  it('3d6 bludgeoning, Reflex DC 21 in a 5-ft burst; Clumsy 1 for 1 round on a critical failure ONLY; then the swarm loses 1d4 HP once (HP loss, not damage)', async () => {
    degrees = { e1: 'criticalFailure', e2: 'failure', e3: 'success' };
    const w = world(GREM, { foes: { e1: [4, 0], e2: [4, 1], e3: [5, 0] } });
    const [cand] = await offer(w);
    expect(cand).toMatchObject({ name: 'Grem-a-pult', frequencyLabel: 'once per round' });
    expect(cand.summary).toContain('reflex DC 21 basic');
    const r = await executeBasicBurst(w.combat, w.user, w.item, cand, w.core);
    expect(r.performed).toBe(true);
    expect(applied.map((a) => a.formula)).toEqual(expect.arrayContaining([expect.stringContaining('3d6')]));
    const clumsy = degreeCalls.filter((c) => c.degree.conditions.some((x) => x.slug === 'clumsy'));
    expect(clumsy.map((c) => c.target)).toEqual(['e1']);
    expect(clumsy[0].degree.conditions).toEqual([{ slug: 'clumsy', value: 1, durationSeconds: 6 }]);
    expect(w.core.applyHpLoss).toHaveBeenCalledTimes(1);
    expect(w.core.applyHpLoss).toHaveBeenCalledWith(w.combat, w.user, 3);
  });
  it('the text is unconditional ("then loses 1d4 Hit Points"): the swarm loses it when EVERY creature succeeds, and once', async () => {
    degrees = { e1: 'success', e2: 'criticalSuccess' };
    const w = world(GREM, { foes: { e1: [4, 0], e2: [4, 1] } });
    expect((await run(w)).performed).toBe(true);
    expect(w.core.applyHpLoss).toHaveBeenCalledTimes(1);
    expect(degreeCalls).toEqual([]);
  });
  it('and with no creature able to save in the burst (nobody to roll for) it still scuttles back: the loss is taken, the use is spent', async () => {
    const w = world(GREM);
    for (const c of w.combat.combatants) if (c.id !== 'user') c.actor.saves = {};
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(w.core.applyHpLoss).toHaveBeenCalledTimes(1);
    expect(spends).toHaveLength(1);
  });
  it('once per round: spent by the COMBATANT id, not offered again that round, offered next round', async () => {
    const w = world(GREM);
    expect((await run(w)).performed).toBe(true);
    expect(spends).toEqual([{ id: 'user', slug: 'grem-a-pult', formula: '1' }]);
    expect(await offer(w)).toEqual([]);
    w.combat.round = 4;
    expect(await offer(w)).toHaveLength(1);
  });
});

describe('Firecracker Salvo', () => {
  it('1d12 sonic, Reflex DC 19, 10-ft burst within 60 ft; Dazzled for 1 round on a failure AND a critical failure, none on a success', async () => {
    degrees = { e1: 'failure', e2: 'criticalFailure', e3: 'success' };
    const w = world(SALVO, { foes: { e1: [4, 0], e2: [4, 1], e3: [5, 0] }, segments: 3 });
    const [cand] = await offer(w);
    expect(cand.summary).toContain('reflex DC 19 basic');
    expect(cand.frequencyLabel).toBe('once per round');
    await executeBasicBurst(w.combat, w.user, w.item, cand, w.core);
    const dazzled = degreeCalls.filter((c) => c.degree.conditions.some((x) => x.slug === 'dazzled'));
    expect(dazzled.map((c) => c.target).sort()).toEqual(['e1', 'e2']);
    expect(dazzled[0].degree.conditions).toEqual([{ slug: 'dazzled', durationSeconds: 6 }]);
    expect(applied.some((a) => a.formula.includes('1d12'))).toBe(true);
  });
  it('the burst is 5 ft at 2 or fewer segments and 10 ft at 3 (a foe 10 ft away is hit only at 3)', async () => {
    const at = async (segments) => {
      const w = world(SALVO, { foes: { e1: [2, 0] }, segments }); // 10 ft from the user, within 60 ft
      const [cand] = await offer(w);
      await executeBasicBurst(w.combat, w.user, w.item, cand, w.core);
      return w.core.computeAreaPlacements.mock.calls[0][4];
    };
    expect(await at(3)).toBe(10);
    expect(await at(2)).toBe(5);
  });
  it('once per round (structured on the item): not offered a second time that round', async () => {
    const w = world(SALVO);
    await run(w);
    expect(await offer(w)).toEqual([]);
  });
});

describe('Storm of Paper', () => {
  it('8d6 slashing, Reflex DC 24, 20-ft burst within 90 ft; Slowed 1 for 1 round on a critical failure only', async () => {
    degrees = { e1: 'criticalFailure', e2: 'failure' };
    const w = world(STORM, { foes: { e1: [8, 0], e2: [8, 1] } });
    const [cand] = await offer(w);
    expect(cand.summary).toContain('reflex DC 24 basic');
    expect(cand.frequencyLabel).toBe('once per day');
    await executeBasicBurst(w.combat, w.user, w.item, cand, w.core);
    const slowed = degreeCalls.filter((c) => c.degree.conditions.some((x) => x.slug === 'slowed'));
    expect(slowed.map((c) => c.target)).toEqual(['e1']);
    expect(slowed[0].degree.conditions).toEqual([{ slug: 'slowed', value: 1, durationSeconds: 6 }]);
    expect(applied.some((a) => a.formula.includes('8d6'))).toBe(true);
  });
  it('once per day: spent on the item counter, not offered again that day, offered again after a rest restores it', async () => {
    const w = world(STORM, { foes: { e1: [8, 0] } });
    expect((await run(w)).performed).toBe(true);
    expect(w.item.update).toHaveBeenCalled();
    expect(w.item.system.frequency.value).toBe(0);
    expect(await offer(w)).toEqual([]);
    w.item.system.frequency.value = 1; // a rest refills the counter
    expect(await offer(w)).toHaveLength(1);
  });
});

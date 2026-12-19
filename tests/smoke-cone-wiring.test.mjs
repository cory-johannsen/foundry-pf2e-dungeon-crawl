import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { applyAgentDecision, getPendingAgentTurn, runSaveOutcomeTurnStart, runSaveOutcomeTurnEnd } from '../scripts/dungeon-combat.mjs';
import { removeCombatSpellRegions, sweepExpiredSpellRegions } from '../scripts/spell-region.mjs';
import { setSmokeTable, validateSmokeTable } from '../scripts/smoke-cone.mjs';
import { liveUpdate } from './helpers/live-region-update.mjs';
import { installGlobals, makeCombatant, makeCombat, G } from './helpers/feat-execution-fixture.mjs';

// #2418: the Tor Linnorm's Pyroclastic Breath smoke, through the REAL breath path (getPendingAgentTurn ->
// applyAgentDecision -> castBreathWeaponAndApplyDamage), then the REAL turn hooks (runSaveOutcomeTurnStart / runSaveOutcomeTurnEnd)
// and the existing spell-Region removal. The item is the verbatim pf2e 8.7.2 pack item (tests/fixtures/pyroclastic-breath-real.json).
const MODULE = 'pf2e-dungeon-crawl';
const REAL = JSON.parse(readFileSync(new URL('./fixtures/pyroclastic-breath-real.json', import.meta.url), 'utf8')).items;
const TABLE = validateSmokeTable(JSON.parse(readFileSync(new URL('../data/npc-smoke-cones.json', import.meta.url), 'utf8'))).entries;

class DamageRoll {
  constructor(formula, instances = null) {
    this.formula = formula;
    this.instances = instances ?? formula.split(/,(?![^(]*\))/).map((part) => {
      const m = /^\((\d+)d(\d+)\)\[(\w+)\]$/.exec(part.trim());
      return m ? { type: m[3], total: Number(m[1]) * Number(m[2]) } : { type: 'untyped', total: 0 };
    });
  }
  get total() { return this.instances.reduce((s, i) => s + i.total, 0); }
  async evaluate() { return this; }
  async alter(mult) { return new DamageRoll(this.formula, this.instances.map((i) => ({ ...i, total: Math.floor(i.total * mult) }))); }
}

/** A creature whose Reflex and Fortitude saves come out as `outcomes.<save>`; it records every roll. */
function creature(id, gx, gy, disposition, outcomes = {}) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const rolled = [];
  const save = (slug) => ({ roll: vi.fn(async ({ dc }) => { rolled.push({ slug, dc: dc?.value }); globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[slug] ?? 'failure' } } } }); }) });
  c.actor.saves = { reflex: save('reflex'), fortitude: save('fortitude') };
  c.actor.getCondition = vi.fn(() => null);
  c.actor.applyDamage = vi.fn(async () => {});
  c.rolled = rolled;
  return c;
}
const formulas = (c) => c.actor.applyDamage.mock.calls.map((x) => x[0].damage.formula);
const blinded = (c) => c.actor.increaseCondition.mock.calls.filter((x) => x[0] === 'blinded');

/** A live-shaped Region document: `shapes` is an Array, `behaviors` a Collection-like, `update` takes dotted paths. */
function regionDoc(id, data, scene) {
  const doc = { id, name: data.name, shapes: data.shapes, behaviors: { contents: [], size: 0 }, flags: structuredClone(data.flags), parent: scene };
  doc.getFlag = (scope, key) => doc.flags?.[scope]?.[key];
  doc.update = vi.fn(async (changes) => { liveUpdate(doc, changes); });
  return doc;
}

function world({ linnorm = {}, foes = [] } = {}) {
  const item = { ...structuredClone(REAL.find((r) => r.actor === 'Tor Linnorm').item), id: 'b1', slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
  const items = [item];
  const mover = makeCombatant({ id: 'npc', gx: 0, gy: 1, disposition: -1, action: items });
  mover.actor.items = items;
  mover.actor.items.get = (id) => items.find((i) => i.id === id);
  const aimed = creature('aimed', 2, 1, 1);
  const inside = creature('inside', 5, 1, 1, linnorm.insideSaves);
  const outside = creature('outside', 0, 2, 1);
  const far = creature('far', 14, 1, 1);
  const ally = creature('ally', 4, 1, -1);
  const combat = makeCombat(mover, [aimed, inside, outside, far, ally, ...foes], { picks: [], actionsRemaining: 3, width: 16 });
  combat.turns = [mover, aimed, inside, outside, far, ally];
  // a Foundry Collection: iterable, filter/some/find, and `.contents` (the module's readers use all three)
  class RegionCollection extends Array { get contents() { return [...this]; } }
  const regions = new RegionCollection();
  combat.scene.regions = regions;
  const created = [];
  combat.scene.createEmbeddedDocuments = vi.fn(async (type, data) => data.map((d, i) => {
    if (type !== 'Region') return { id: `tpl${i}` };
    const doc = regionDoc(`region${regions.length}`, d, combat.scene);
    created.push(d);
    regions.push(doc);
    return doc;
  }));
  combat.scene.deleteEmbeddedDocuments = vi.fn(async (type, ids) => { if (type === 'Region') ids.forEach((id) => { const i = regions.findIndex((r) => r.id === id); if (i >= 0) regions.splice(i, 1); }); });
  combat.getCombatant = (id) => combat.combatants.find((c) => c.id === id);
  combat.combatants.get = (id) => combat.combatants.find((c) => c.id === id);
  combat.combatants.forEach((c) => { c.parent = combat; c.combat = combat; }); // live: a combatant's parent is its Combat
  globalThis.game.scenes = { viewed: { id: 's' } };
  globalThis.game.settings = { get: () => 0 };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  return { combat, mover, aimed, inside, outside, far, ally, regions, created };
}

const breathe = async (w) => {
  const candidate = (await getPendingAgentTurn(w.combat)).candidates.find((c) => c.id.startsWith('breathWeapon:'));
  expect(candidate, 'the breath must be a candidate').toBeTruthy();
  await applyAgentDecision(w.combat, 'npc', candidate.id, 'r');
};
const nextRound = (w, round = 2) => { w.combat.round = round; w.combat.turn = 0; w.combat.combatant = w.mover; };
const turnOf = (w, c, round) => { w.combat.round = round; w.combat.combatant = c; };

beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
  setSmokeTable(TABLE);
});

describe('the breath leaves one smoke Region (plan Task 1)', () => {
  it('stores one cone Region with the module flags and the smoke record', async () => {
    const w = world();
    await breathe(w);
    expect(w.created).toHaveLength(1);
    const [region] = w.created;
    expect(region.shapes).toHaveLength(1);
    expect(region.shapes[0]).toMatchObject({ type: 'cone', x: G / 2, y: 1.5 * G, radius: 12 * G, angle: 90, rotation: 0 });
    const flags = region.flags[MODULE];
    expect(flags.spellRegion).toMatchObject({ expiresAtWorldTime: 1060, endsWithCombat: true });
    expect(flags.smoke).toMatchObject({ sourceCombatantId: 'npc', itemName: 'Pyroclastic Breath', dcReflex: 46, dcFortitude: 44, damage: '10d6', type: 'fire', blastDone: false, insideSince: {} });
  });
  it('a changed description records nothing', async () => {
    const w = world();
    w.mover.actor.items[0].system.description.value += '<p>Changed.</p>';
    await breathe(w);
    expect(w.created).toHaveLength(0);
    const control = world(); // the same breath with its pinned text records the smoke
    await breathe(control);
    expect(control.created).toHaveLength(1);
  });
});

describe('the extra blast at the linnorm\'s next turn start (plan Task 2)', () => {
  it('hits the creatures inside the cone once, scaled by the save, and nobody outside', async () => {
    const w = world({ linnorm: { insideSaves: { reflex: 'success' } } });
    await breathe(w);
    w.inside.actor.applyDamage.mockClear();
    w.aimed.actor.applyDamage.mockClear();
    w.ally.actor.applyDamage.mockClear();
    nextRound(w);
    await runSaveOutcomeTurnStart(w.combat);
    expect(w.inside.rolled.filter((r) => r.slug === 'reflex').at(-1).dc).toBe(46);
    expect(w.inside.actor.applyDamage.mock.calls.map((c) => [c[0].damage.formula, c[0].damage.total])).toEqual([['(10d6)[fire]', 30]]);
    expect(formulas(w.aimed)).toEqual(['(10d6)[fire]']);
    expect(formulas(w.ally)).toEqual(['(10d6)[fire]']);
    expect(formulas(w.outside)).not.toContain('(10d6)[fire]');
    expect(formulas(w.far)).not.toContain('(10d6)[fire]');
    await runSaveOutcomeTurnStart(w.combat);
    expect(formulas(w.inside)).toEqual(['(10d6)[fire]']);
  });
  it("another creature's turn start does not trigger it", async () => {
    const w = world();
    await breathe(w);
    w.inside.actor.applyDamage.mockClear();
    turnOf(w, w.inside, 2);
    await runSaveOutcomeTurnStart(w.combat);
    expect(formulas(w.inside)).toEqual([]);
    nextRound(w, 3); // the linnorm's own turn start is the one that fires it
    await runSaveOutcomeTurnStart(w.combat);
    expect(formulas(w.inside)).toEqual(['(10d6)[fire]']);
  });
  it('an expired smoke rolls nothing', async () => {
    const w = world();
    await breathe(w);
    expect(w.regions).toHaveLength(1);
    w.inside.actor.applyDamage.mockClear();
    globalThis.game.time.worldTime = 1100;
    await sweepExpiredSpellRegions(w.combat.scene, 1100);
    nextRound(w);
    await runSaveOutcomeTurnStart(w.combat);
    expect(formulas(w.inside)).toEqual([]);
  });
});

describe('Blinded after a full round in the smoke (plan Task 3)', () => {
  it('a creature that ends two of its turns inside makes the Fortitude DC 44 save, and is Blinded on a failure', async () => {
    const w = world();
    await breathe(w);
    nextRound(w);
    await runSaveOutcomeTurnStart(w.combat);
    turnOf(w, w.inside, 2);
    await runSaveOutcomeTurnEnd(w.inside);
    expect(w.inside.rolled.filter((r) => r.slug === 'fortitude')).toEqual([]);
    turnOf(w, w.inside, 3);
    await runSaveOutcomeTurnEnd(w.inside);
    expect(w.inside.rolled.filter((r) => r.slug === 'fortitude')).toEqual([{ slug: 'fortitude', dc: 44 }]);
    expect(blinded(w.inside)).toHaveLength(1);
  });
  it('a creature that steps out and back in must spend a fresh round: the stamp is removed with -= under the live merging update (#2418)', async () => {
    const w = world();
    await breathe(w);
    const fort = () => w.inside.rolled.filter((r) => r.slug === 'fortitude');
    const end = async (round, gx) => { w.inside.token.x = gx * G; turnOf(w, w.inside, round); await runSaveOutcomeTurnEnd(w.inside); };
    await end(2, 5); // A: inside, stamped
    expect(w.regions[0].flags[MODULE].smoke.insideSince).toEqual({ inside: 2 });
    await end(3, 0); // B: outside, stamp gone from the merged flag
    expect(w.regions[0].flags[MODULE].smoke.insideSince).toEqual({});
    await end(4, 5); // C: inside again, only stamps
    expect(fort()).toEqual([]);
    await end(5, 5); // D: rolls
    expect(fort()).toHaveLength(1);
  });
  it('one that arrived this round, or left, rolls nothing', async () => {
    const w = world();
    await breathe(w);
    turnOf(w, w.inside, 2);
    await runSaveOutcomeTurnEnd(w.inside);
    turnOf(w, w.inside, 3);
    await runSaveOutcomeTurnEnd(w.inside);
    expect(w.inside.rolled.filter((r) => r.slug === 'fortitude')).toHaveLength(1); // control: one that stayed does roll
    turnOf(w, w.outside, 2);
    await runSaveOutcomeTurnEnd(w.outside);
    w.outside.token.x = 5 * G; // walks in
    turnOf(w, w.outside, 3);
    await runSaveOutcomeTurnEnd(w.outside);
    expect(w.outside.rolled.filter((r) => r.slug === 'fortitude')).toEqual([]);
    w.outside.token.x = 0; // and out again
    turnOf(w, w.outside, 4);
    await runSaveOutcomeTurnEnd(w.outside);
    turnOf(w, w.outside, 5);
    await runSaveOutcomeTurnEnd(w.outside);
    expect(w.outside.rolled.filter((r) => r.slug === 'fortitude')).toEqual([]);
  });
});

describe('the smoke ends with the combat or after a minute (plan Task 3)', () => {
  it('the existing combat-end removal deletes it, after which nothing rolls', async () => {
    const w = world();
    await breathe(w);
    expect(await removeCombatSpellRegions(w.combat.scene)).toBe(1);
    w.inside.actor.applyDamage.mockClear();
    nextRound(w);
    await runSaveOutcomeTurnStart(w.combat);
    expect(formulas(w.inside)).toEqual([]);
  });
});

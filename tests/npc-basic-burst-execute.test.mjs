// tests/npc-basic-burst-execute.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { validateBasicBurstTable, setBasicBurstTable, BASIC_BURST_FAMILY } from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries, executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';

// #3481: offering and executing a reviewed basic-save burst against a fake core (the real pipeline is tests/npc-basic-burst-wiring.test.mjs).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const TABLE = validateBasicBurstTable(load('data/npc-basic-burst-saves.json')).entries;
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const G = 100;
const THRESHOLDS = [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }]; // the live derived shape (Array of { hp, segments })

let degrees; // victim id -> save outcome
let applied; // [{ target, outcome, formula, caster, rollOptions }]
let saves; // [{ victim, caster, type, dc, opts }]
let areaCalls; // [{ centers, foes, allies, radius }]
let created; // every DamageRoll built
let posted; // formulas of the damage rolls posted to chat
beforeEach(() => {
  setBasicBurstTable(TABLE);
  degrees = {};
  applied = [];
  saves = [];
  areaCalls = [];
  created = [];
  posted = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; created.push(this); }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10 * (this.instances.length || 1); return this; }
    async toMessage() { posted.push(this.formula); }
  }] } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); });

const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;
const token = (id, gx, gy) => ({ id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition: 0 });
const mkActor = (id, { traits = [], type = 'npc' } = {}) => ({ id, type, name: id, system: { traits: { value: traits }, attributes: { hp: { value: 100, max: 100 } } }, itemTypes: { effect: [] }, saves: { reflex: { dc: { value: 20 } } } });
const mk = (id, gx, gy, opts = {}) => ({ id, name: id, isDefeated: false, actor: mkActor(id, opts), token: token(id, gx, gy) });

function salvoItem(over = {}) {
  const real = structuredClone(SLICE.find((e) => e.name === 'Sacred Salvo').item);
  return { ...real, id: 'salvo', uuid: 'Actor.troop.Item.salvo', slug: 'sacred-salvo', traits: new Set(real.system.traits.value), toMessage: vi.fn(async () => {}), ...over };
}

/** The Orc Skullcrushers troop (ONE combatant, live shape: Array traits, derived thresholds, `tokens` with its segments) at gx 0, gy 0. */
function world({ hp = 120, foes = {}, allies = {}, undead = [], item = salvoItem(), segmentTokens = true } = {}) {
  const troop = mk('troop', 0, 0, { traits: ['humanoid', 'orc', 'troop'] });
  troop.actor.system.attributes.hp = { value: hp, max: 120, thresholds: THRESHOLDS };
  troop.actor.items = [item];
  troop.name = 'Orc Skullcrushers';
  if (segmentTokens) troop.tokens = [troop.token, token('seg2', 0, 1), token('seg3', 1, 0)];
  const mkAt = (map, undeadIds = []) => Object.entries(map).map(([id, [gx, gy]]) => mk(id, gx, gy, { traits: undeadIds.includes(id) ? ['undead'] : ['humanoid'] }));
  const foeCs = mkAt(foes, undead);
  const allyCs = mkAt(allies);
  const combat = { id: 'cb', scene: { grid: { size: G, distance: 5 } }, combatants: [troop, ...foeCs, ...allyCs] };
  const byId = (id) => combat.combatants.find((c) => c.id === id);
  const core = {
    combatantTargets: vi.fn(() => foeCs),
    combatantAllies: vi.fn(() => allyCs),
    pf2eDistanceFeet: vi.fn((a, b) => feetBetween(a, b)),
    computeAreaPlacements: vi.fn(async (_combat, centers, foes2, allies2, radius) => {
      areaCalls.push({ centers: centers.map((c) => c.centerId), foes: foes2.map((c) => c.id), allies: allies2.map((c) => c.id), radius });
      return centers.map((c) => ({
        centerType: c.centerType, centerId: c.centerId,
        affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })),
        affectedAllies: allies2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })),
      }));
    }),
    rollSaveWithReactions: vi.fn(async (_combat, caster, victim, type, dc, opts) => { saves.push({ victim: victim.id, caster: caster.id, type, dc, opts }); return degrees[victim.id] ?? 'failure'; }),
    saveAreaFor: vi.fn((_c, _caster, shape, ctx) => ({ origin: ctx.centerId, shape })),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target, caster, opts) => { applied.push({ target: target.id, outcome, roll, formula: roll.formula, caster: caster.id, rollOptions: opts?.rollOptions }); }),
    actionItemSlug: (i) => i.slug ?? null,
    featGatingTraits: (i) => [...(i.traits ?? [])],
  };
  return { combat, troop, item, core, byId };
}
const entryOf = (item) => TABLE.find((r) => r.name === item.name);
const offer = (w, remaining = 3) => basicBurstEntries(w.combat, w.troop, w.item, entryOf(w.item), remaining, w.core);
const run = async (w, entry) => executeBasicBurst(w.combat, w.troop, w.item, entry, w.core);

describe('the burst shrinks with the troop (#3481)', () => {
  it.each([[120, 4, 10], [100, 4, 10], [79, 3, 10], [40, 3, 10], [39, 2, 5], [30, 2, 5]])('at %i HP (%i segments) the burst is %i feet', async (hp, _segments, feet) => {
    const w = world({ hp, foes: { e1: [4, 0] } });
    const [entry] = await offer(w);
    expect(entry.summary).toContain(`${feet}-foot burst within 50 feet`);
    expect(areaCalls.at(-1).radius).toBe(feet);
    await run(w, entry);
    expect(areaCalls.at(-1).radius).toBe(feet);
  });
  it('an unreadable segment count (a non-troop user, or no derived thresholds) is the larger burst', async () => {
    const w = world({ foes: { e1: [4, 0] } });
    delete w.troop.actor.system.attributes.hp.thresholds;
    w.troop.actor.system.traits.value = ['humanoid'];
    await offer(w);
    expect(areaCalls.at(-1).radius).toBe(10);
  });
});

describe('the offer (#3481)', () => {
  it('is one entry, the family, the item cost, at the centre that catches the most foes, naming them', async () => {
    const w = world({ foes: { e1: [5, 0], e2: [6, 0], e3: [5, 3] } });
    const out = await offer(w);
    expect(out).toEqual([expect.objectContaining({ family: BASIC_BURST_FAMILY, name: 'Sacred Salvo', cost: 2, itemId: 'salvo', slug: 'sacred-salvo', centerType: 'opponent' })]);
    expect(out[0].affectedIds.sort()).toEqual(['e1', 'e2']);
    expect(['e1', 'e2']).toContain(out[0].targetId);
    expect(out[0].targetId).toBe(out[0].centerId);
    expect(out[0].traits).toEqual(['divine', 'vitality']); // the item's own traits, for the gating filters
    expect(out[0].summary).toMatch(/Sacred Salvo \(2 actions\): 10-foot burst within 50 feet, reflex DC 22 basic \(hits e\d, e\d\)/);
  });
  it('is not offered with no foe within 50 feet (a foe at 55 feet), with no foe at all, or with too few actions', async () => {
    expect(await offer(world({ foes: { far: [12, 0] } }))).toEqual([]);
    expect(await offer(world({ foes: {} }))).toEqual([]);
    const none = world({ foes: { far: [12, 0] } });
    await offer(none);
    expect(none.core.computeAreaPlacements).not.toHaveBeenCalled();
    expect(await offer(world({ foes: { e1: [4, 0] } }), 1)).toEqual([]);
  });
  it('a foe exactly 50 feet away is in range, 55 is not; the range is measured from the nearest segment of the troop', async () => {
    expect((await offer(world({ foes: { e1: [10, 0] } }))).map((e) => e.targetId)).toEqual(['e1']);
    const w = world({ foes: { e1: [10, 3] } }); // from the troop's own token 10 squares and more; the segment at (1,0) is as near; still 50 ft
    expect(await offer(w)).toHaveLength(1);
    const far = world({ foes: { e1: [0, 12] } }); // 55 feet from every segment
    expect(await offer(far)).toEqual([]);
    const viaSegment = world({ foes: { e1: [0, 12] } });
    viaSegment.troop.tokens.push(token('seg4', 0, 2)); // a segment 10 squares (50 ft) from the foe
    expect(await offer(viaSegment)).toHaveLength(1);
  });
  it('skips a centre whose burst would catch an ally, and offers the next best', async () => {
    const w = world({ foes: { e1: [5, 0], e2: [6, 0], e3: [5, 5] }, allies: { friend: [7, 0] } });
    const [entry] = await offer(w);
    expect(entry).toMatchObject({ targetId: 'e3', affectedIds: ['e3'] });
  });
  it('is not offered when every centre catches an ally, or the troop itself', async () => {
    expect(await offer(world({ foes: { e1: [5, 0] }, allies: { friend: [6, 0] } }))).toEqual([]);
    expect(await offer(world({ foes: { e1: [1, 1] } }))).toEqual([]); // 10 ft from the troop: the burst would catch its own caster
    expect(areaCalls.at(-1).allies).toContain('troop');
  });
  it('does not count a defeated foe or a foe with no token', async () => {
    const w = world({ foes: { e1: [4, 0] } });
    w.byId('e1').isDefeated = true;
    expect(await offer(w)).toEqual([]);
    const w2 = world({ foes: { e1: [4, 0] } });
    w2.byId('e1').token = null;
    expect(await offer(w2)).toEqual([]);
  });
  it('a changed text (a different hash) is matched by no row, so execution is a no-op', async () => {
    const item = salvoItem();
    item.system.description.value = item.system.description.value.replace('3d6', '4d6');
    const w = world({ foes: { e1: [4, 0] }, item });
    expect(await executeBasicBurst(w.combat, w.troop, item, { cost: 2, targetId: 'e1' }, w.core)).toEqual({ performed: false });
    expect(w.core.computeAreaPlacements).not.toHaveBeenCalled();
  });
  it('an item that is not a 1-3 action activity is not offered; a core that throws offers nothing', async () => {
    for (const value of [null, 0, 4]) {
      const item = salvoItem();
      item.system.actions = { value };
      expect(await offer(world({ foes: { e1: [4, 0] }, item }), 5)).toEqual([]);
    }
    const w = world({ foes: { e1: [4, 0] } });
    w.core.computeAreaPlacements.mockRejectedValue(new Error('boom'));
    expect(await offer(w)).toEqual([]);
    expect(console.warn).toHaveBeenCalled();
  });
});

describe('the troop acts as ONE creature (#2530)', () => {
  it("the caster of every save and every damage application is the troop's own combatant, never a segment", async () => {
    const w = world({ foes: { e1: [4, 0], e2: [5, 0] } });
    const [entry] = await offer(w);
    await run(w, entry);
    expect(saves.map((s) => s.caster)).toEqual(['troop', 'troop']);
    expect(applied.every((a) => a.caster === 'troop')).toBe(true);
    expect(w.core.combatantTargets).toHaveBeenCalledWith(w.combat, w.troop);
    expect(w.core.saveAreaFor).toHaveBeenCalledWith(w.combat, w.troop, 'burst', { centerType: 'opponent', centerId: entry.targetId });
  });
});

describe('execution (#3481)', () => {
  it('rolls each damage line ONCE for the ability; an undead target takes both lines, a living target only the first', async () => {
    const w = world({ foes: { living: [4, 0], dead: [5, 0] }, undead: ['dead'] });
    const [entry] = await offer(w);
    const result = await run(w, entry);
    expect(result).toMatchObject({ performed: true });
    // #3651: ONE roll of both lines for the ability, ONE application per creature: the undead takes the shared roll itself, the living one a fresh roll
    // of just the bludgeoning's evaluated total (route C: no dice re-rolled)
    expect(applied.map((a) => [a.target, a.formula])).toEqual([['living', '(10)[bludgeoning]'], ['dead', '(3d6)[bludgeoning],(1d6)[vitality]']]);
    expect(created.map((r) => r.formula)).toEqual(['(3d6)[bludgeoning],(1d6)[vitality]', '(10)[bludgeoning]']);
    expect(applied.find((a) => a.target === 'dead').roll).toBe(created[0]);
    expect(result.damagedIds.sort()).toEqual(['dead', 'living']);
  });
  it("each target rolls its own save against the row's DC, with the item traits and a burst area; the outcome is handed to the applier unchanged", async () => {
    const w = world({ foes: { e1: [4, 0], e2: [5, 0], e3: [4, 1], e4: [5, 1] } });
    degrees = { e1: 'criticalSuccess', e2: 'success', e3: 'failure', e4: 'criticalFailure' };
    const [entry] = await offer(w);
    const result = await run(w, entry);
    expect(saves.map((s) => [s.victim, s.type, s.dc]).sort()).toEqual([['e1', 'reflex', 22], ['e2', 'reflex', 22], ['e3', 'reflex', 22], ['e4', 'reflex', 22]]);
    expect(saves[0].opts).toEqual({ traits: ['divine', 'vitality'], area: { origin: entry.targetId, shape: 'burst' } });
    expect(Object.fromEntries(applied.map((a) => [a.target, a.outcome]))).toEqual({ e1: 'criticalSuccess', e2: 'success', e3: 'failure', e4: 'criticalFailure' });
    expect(result.damagedIds.sort()).toEqual(['e2', 'e3', 'e4']); // a critical success takes nothing
    expect(w.item.toMessage).toHaveBeenCalledTimes(1); // one usage card for the whole burst
    expect(result.text).toMatch(/^Sacred Salvo \(10-foot burst\): /);
    expect(result.text).toMatch(/e1 critically succeeds the reflex save/);
  });
  it('every damage application passes the item\'s own area-damage option (the pack text decides, #3385)', async () => {
    const w = world({ foes: { e1: [4, 0] }, undead: ['e1'] });
    const [entry] = await offer(w);
    await run(w, entry);
    expect(applied).toHaveLength(1); // #3651: one application, both lines
    expect(applied.map((a) => a.rollOptions)).toEqual([['area-damage']]);
  });
  it('a row whose item text carries no options:area-damage passes none (the item decides, not the geometry)', async () => {
    const item = salvoItem({ name: 'Plain Salvo' });
    item.system.description.value = item.system.description.value.replaceAll('|options:area-damage', '');
    const row = { ...TABLE[0], name: 'Plain Salvo', descriptionHash: descriptionHash(item.system.description.value) };
    setBasicBurstTable([row]);
    const w = world({ foes: { e1: [4, 0] }, item });
    const [entry] = await basicBurstEntries(w.combat, w.troop, item, row, 3, w.core);
    await run(w, entry);
    expect(applied.map((a) => a.rollOptions)).toEqual([[]]);
  });
  it('an ally who walked into the burst after the offer is rolled too (an area affects every creature in it), and so is the user', async () => {
    const w = world({ foes: { e1: [5, 0] }, allies: { friend: [5, 4] } });
    const [entry] = await offer(w);
    expect(entry.affectedIds).toEqual(['e1']);
    w.byId('friend').token.x = 6 * G; w.byId('friend').token.y = 0; // steps into the burst
    degrees = { friend: 'failure' };
    const result = await run(w, entry);
    expect(result.performed).toBe(true);
    expect(applied.map((a) => a.target).sort()).toEqual(['e1', 'friend']);
  });
  it('the inline DC bonus of a live effect (Commanding Shout-shaped) raises the DC', async () => {
    const w = world({ foes: { e1: [4, 0] } });
    w.troop.actor.itemTypes.effect = [{ system: { rules: [{ key: 'FlatModifier', selector: 'sacred-salvo-inline-dc', value: 2, type: 'circumstance' }] } }];
    const [entry] = await offer(w);
    await run(w, entry);
    expect(saves[0].dc).toBe(24);
  });
  it('is a no-op when the centre is gone or defeated, nobody is in the burst now, or the cost no longer fits', async () => {
    const w = world({ foes: { e1: [4, 0] } });
    const [entry] = await offer(w);
    expect(await executeBasicBurst(w.combat, w.troop, w.item, { ...entry, targetId: 'nobody' }, w.core)).toEqual({ performed: false });
    w.byId('e1').isDefeated = true;
    expect(await run(w, entry)).toEqual({ performed: false });
    w.byId('e1').isDefeated = false;
    w.byId('e1').token.x = 40 * G; // out of range now
    expect(await run(w, entry)).toEqual({ performed: false });
    expect(applied).toEqual([]);
    const w2 = world({ foes: { e1: [4, 0] } });
    expect(await executeBasicBurst(w2.combat, w2.troop, w2.item, { cost: 1, targetId: 'e1' }, w2.core)).toEqual({ performed: false });
  });
  it('a creature that cannot roll the save is skipped; a null result or a throw becomes a GM note and the rest still resolve', async () => {
    const w = world({ foes: { e1: [4, 0], e2: [5, 0], e3: [4, 1] } });
    delete w.byId('e1').actor.saves.reflex;
    w.core.rollSaveWithReactions.mockImplementation(async (_c, _caster, victim) => {
      if (victim.id === 'e2') return null;
      if (victim.id === 'e3') throw new Error('boom');
      return 'failure';
    });
    const [entry] = await offer(w);
    const result = await run(w, entry);
    expect(result.performed).toBe(true);
    expect(result.gmNote).toMatch(/e2: no save result; resolve Sacred Salvo by hand/);
    expect(result.gmNote).toMatch(/e3: Sacred Salvo failed \(boom\); resolve it by hand/);
    expect(applied).toEqual([]);
    expect(result.damagedIds).toEqual([]);
  });
  it('a damage roll that fails to evaluate is a GM note, the other line still applies', async () => {
    const w = world({ foes: { e1: [4, 0] }, undead: ['e1'] });
    const Real = globalThis.CONFIG.Dice.rolls[0];
    globalThis.CONFIG.Dice.rolls = [class DamageRoll extends Real { async evaluate() { if (this.formula.includes('vitality')) throw new Error('bad dice'); return super.evaluate(); } }];
    const [entry] = await offer(w);
    const result = await run(w, entry);
    expect(result.gmNote).toMatch(/the damage roll failed \(bad dice\); apply it by hand/);
    expect(applied).toEqual([]); // #3651: one roll for every line, so a failed roll applies nothing
    expect(result.text).not.toMatch(/bludgeoning|vitality/); // a line whose roll failed is not claimed
    expect(result.gmNote).not.toMatch(/Cannot|undefined/);
  });
  it('each damage roll is posted to chat once, and a burst nobody can save against is a no-op', async () => {
    const w = world({ foes: { e1: [4, 0] }, undead: ['e1'] });
    const [entry] = await offer(w);
    await run(w, entry);
    expect(posted).toEqual(['(3d6)[bludgeoning],(1d6)[vitality]']); // #3651: one roll, one chat message
    delete w.byId('e1').actor.saves.reflex;
    expect(await run(w, entry)).toEqual({ performed: false });
  });
  it('a usage card that fails to post does not stop the burst', async () => {
    const item = salvoItem({ toMessage: vi.fn(async () => { throw new Error('no chat'); }) });
    const w = world({ foes: { e1: [4, 0] }, item });
    const [entry] = await offer(w);
    expect((await run(w, entry)).performed).toBe(true);
  });
});

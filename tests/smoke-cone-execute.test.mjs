import { liveUpdate } from './helpers/live-region-update.mjs';
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { recordSmoke, runSmokeBlast, runSmokeTurnEnd } from '../scripts/smoke-cone-execute.mjs';
import { validateSmokeTable, setSmokeTable } from '../scripts/smoke-cone.mjs';

// #2418: the executors against injected deps, in both the plain shape and the live Foundry 14 shape (a Collection of Region documents with
// `shapes`/`behaviors`, a flag read through getFlag only, a combatant with no actor, a Set of traits).
const MODULE = 'pf2e-dungeon-crawl';
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const TABLE = validateSmokeTable(load('data/npc-smoke-cones.json')).entries;
const REAL_ITEM = () => ({ ...structuredClone(load('tests/fixtures/pyroclastic-breath-real.json').items.find((r) => r.actor === 'Tor Linnorm').item), id: 'b1' });

class DamageRoll {
  constructor(formula) { this.formula = formula; this.total = 60; }
  async evaluate() { return this; }
  async alter(mult) { const r = new DamageRoll(this.formula); r.total = Math.floor(this.total * mult); return r; }
}

const smokeFlags = (over = {}) => ({
  spellRegion: { castKey: 'k', expiresAtWorldTime: 1060, endsWithCombat: true },
  smoke: { sourceCombatantId: 'npc', itemId: 'b1', itemName: 'Pyroclastic Breath', dcReflex: 46, dcFortitude: 44, damage: '10d6', type: 'fire', blindSeconds: 60, blastDone: false, insideSince: {}, ...over },
});
const cone = { type: 'cone', x: 50, y: 150, radius: 1200, angle: 90, rotation: 0 };
/** `live: true` is a Region document (flags only readable through getFlag, shapes an Array, behaviors a collection); else a plain object. */
function region(over, live = false) {
  const flags = { [MODULE]: smokeFlags(over) };
  const doc = { id: 'r1', shapes: [cone], update: vi.fn(async (c) => { liveUpdate({ flags }, c); }) };
  doc.stored = () => flags[MODULE].smoke; // the smoke flag as the live (merging) update leaves it
  if (live) Object.assign(doc, { behaviors: { contents: [], size: 0 }, getFlag: (s, k) => flags[s]?.[k], _source: { flags } });
  else doc.flags = flags;
  return doc;
}
const person = (id, gx, gy, { saves = {}, actor = true } = {}) => ({
  id, name: id, isDefeated: false, token: { x: gx * 100, y: gy * 100, width: 1, height: 1 },
  actor: actor ? { applyDamage: vi.fn(async () => {}), getCondition: vi.fn(() => null), saves, items: { get: () => REAL_ITEM() } } : null,
});

function setup({ regions = [region()], combatants = [], active = true, module = true } = {}) {
  const linnorm = { ...person('npc', 0, 1), actor: { items: { get: () => ({ ...REAL_ITEM(), system: { ...REAL_ITEM().system, traits: { value: new Set(['fire', 'primal']) } } }) } } };
  const all = [linnorm, ...combatants];
  const scene = { id: 's', grid: { size: 100 }, regions: { contents: regions }, createEmbeddedDocuments: vi.fn(async () => []) };
  const combat = { id: 'c', round: 2, turn: 0, scene, combatants: { contents: all } };
  const outcomes = {};
  const core = {
    isActiveGm: () => active, isModuleCombat: () => module,
    rollSave: vi.fn(async (_c, _s, target, slug) => outcomes[`${target.id}:${slug}`] ?? 'failure'),
    saveAreaFor: vi.fn(() => ({ origin: { x: 0, y: 1 }, shape: 'cone' })),
    applyDegree: vi.fn(async () => 'blinded'), applyDefeat: vi.fn(async () => {}),
  };
  return { linnorm, combat, scene, core, outcomes };
}

beforeEach(() => {
  globalThis.game = { time: { worldTime: 1006 } };
  globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: 'gm' }] };
  setSmokeTable(TABLE);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe.each([['plain', false], ['live-shaped', true]])('runSmokeBlast, %s Region', (_n, live) => {
  const damages = (c) => c.actor.applyDamage.mock.calls.map((x) => [x[0].damage.formula, x[0].damage.total, x[0].outcome]);
  it.each([
    ['criticalSuccess', []],
    ['success', [['(10d6)[fire]', 30, 'success']]],
    ['failure', [['(10d6)[fire]', 60, 'failure']]],
    ['criticalFailure', [['(10d6)[fire]', 120, 'criticalFailure']]],
  ])('a %s on the Reflex DC 46 save', async (degree, expected) => {
    const inside = person('in', 5, 1);
    const w = setup({ regions: [region({}, live)], combatants: [inside] });
    w.outcomes['in:reflex'] = degree;
    await runSmokeBlast(w.combat, w.linnorm, w.core);
    expect(damages(inside)).toEqual(expected);
    expect(w.core.rollSave).toHaveBeenCalledWith(w.combat, w.linnorm, inside, 'reflex', 46, expect.objectContaining({ traits: expect.anything() }));
  });
  it('a creature outside, a defeated one and one with no actor are skipped; an ally inside is hit, the breather in its own space is not', async () => {
    const out = person('out', 0, 2);
    const dead = { ...person('dead', 5, 1), isDefeated: true };
    const ghost = person('ghost', 6, 1, { actor: false });
    const ally = person('ally', 4, 1);
    const w = setup({ regions: [region({}, live)], combatants: [out, dead, ghost, ally] });
    await runSmokeBlast(w.combat, w.linnorm, w.core);
    expect(w.core.rollSave.mock.calls.map((c) => c[2].id)).toEqual(['ally']);
    expect(damages(out)).toEqual([]);
  });
  it('the breather is hit once it has moved into its own cone', async () => {
    const w = setup({ regions: [region({}, live)], combatants: [] });
    w.linnorm.actor = { ...person('npc', 0, 0).actor, items: w.linnorm.actor.items };
    w.linnorm.token.x = 400;
    await runSmokeBlast(w.combat, w.linnorm, w.core);
    expect(w.core.rollSave.mock.calls.map((c) => c[2].id)).toEqual(['npc']);
  });
  it('stores blastDone first, once', async () => {
    const w = setup({ regions: [region({}, live)], combatants: [person('in', 5, 1)] });
    const reg = w.scene.regions.contents[0];
    await runSmokeBlast(w.combat, w.linnorm, w.core);
    expect(reg.update).toHaveBeenCalledTimes(1);
    expect(reg.stored().blastDone).toBe(true);
    const before = w.core.rollSave.mock.calls.length;
    await runSmokeBlast(w.combat, w.linnorm, w.core);
    expect(w.core.rollSave.mock.calls.length).toBe(before);
  });
  it('skips another creature\'s turn, an expired record, a non-GM client, and a non-module combat', async () => {
    const mk = (opts) => setup({ regions: [region({}, live)], combatants: [person('in', 5, 1)], ...opts });
    let w = mk(); await runSmokeBlast(w.combat, w.combat.combatants.contents[1], w.core); expect(w.core.rollSave).not.toHaveBeenCalled();
    w = mk(); globalThis.game.time.worldTime = 1060; await runSmokeBlast(w.combat, w.linnorm, w.core); expect(w.core.rollSave).not.toHaveBeenCalled();
    globalThis.game.time.worldTime = 1006;
    w = mk({ active: false }); await runSmokeBlast(w.combat, w.linnorm, w.core); expect(w.core.rollSave).not.toHaveBeenCalled();
    w = mk({ module: false }); await runSmokeBlast(w.combat, w.linnorm, w.core); expect(w.core.rollSave).not.toHaveBeenCalled();
  });
  it('one creature\'s failure does not stop the rest', async () => {
    const a = person('a', 4, 1);
    const b = person('b', 5, 1);
    const w = setup({ regions: [region({}, live)], combatants: [a, b] });
    w.core.rollSave.mockRejectedValueOnce(new Error('boom'));
    await runSmokeBlast(w.combat, w.linnorm, w.core);
    expect(damages(b)).toHaveLength(1);
  });
  it('posts one GM card naming the smoke, its DCs and the remaining time', async () => {
    const w = setup({ regions: [region({}, live)], combatants: [person('in', 5, 1)] });
    await runSmokeBlast(w.combat, w.linnorm, w.core);
    const content = globalThis.ChatMessage.create.mock.calls[0][0].content;
    expect(content).toMatch(/Pyroclastic Breath: smoke/);
    expect(content).toMatch(/DC 46/);
    expect(content).toMatch(/DC 44/);
    expect(content).toMatch(/about 9 more rounds/);
    expect(content).toMatch(/open eyes are not checked/);
  });
});

describe('runSmokeTurnEnd', () => {
  const stamp = (id, round) => region({ insideSince: { [id]: round } });
  it('rolls Fortitude DC 44 once a stamp from an earlier round exists, and Blinded 60 seconds on a failure', async () => {
    const c = person('in', 5, 1);
    const w = setup({ regions: [stamp('in', 1)], combatants: [c] });
    await runSmokeTurnEnd(w.combat, c, w.core);
    expect(w.core.rollSave).toHaveBeenCalledWith(w.combat, w.linnorm, c, 'fortitude', 44, {});
    expect(w.core.applyDegree).toHaveBeenCalledWith(w.combat, w.linnorm, expect.anything(), c, { conditions: [{ slug: 'blinded', durationSeconds: 60 }], penalties: [], effects: [] });
    expect(w.scene.regions.contents[0].stored().insideSince).toEqual({ in: 2 });
  });
  it('a success is no condition; a creature already Blinded is not blinded again', async () => {
    const c = person('in', 5, 1);
    let w = setup({ regions: [stamp('in', 1)], combatants: [c] });
    w.outcomes['in:fortitude'] = 'success';
    await runSmokeTurnEnd(w.combat, c, w.core);
    expect(w.core.applyDegree).not.toHaveBeenCalled();
    const d = person('in', 5, 1);
    d.actor.getCondition = vi.fn(() => ({ slug: 'blinded' }));
    w = setup({ regions: [stamp('in', 1)], combatants: [d] });
    await runSmokeTurnEnd(w.combat, d, w.core);
    expect(w.core.applyDegree).not.toHaveBeenCalled();
  });
  it('the first end inside only stamps; a second end in the same round rolls nothing', async () => {
    const c = person('in', 5, 1);
    const w = setup({ regions: [region()], combatants: [c] });
    await runSmokeTurnEnd(w.combat, c, w.core);
    expect(w.core.rollSave).not.toHaveBeenCalled();
    expect(w.scene.regions.contents[0].stored().insideSince).toEqual({ in: 2 });
    const w2 = setup({ regions: [stamp('in', 2)], combatants: [c] });
    await runSmokeTurnEnd(w2.combat, c, w2.core);
    expect(w2.core.rollSave).not.toHaveBeenCalled();
  });
  it('a creature outside loses its stamp; a defeated one and a non-GM client do nothing', async () => {
    const out = person('in', 0, 2);
    let w = setup({ regions: [stamp('in', 1)], combatants: [out] });
    await runSmokeTurnEnd(w.combat, out, w.core);
    expect(w.scene.regions.contents[0].stored().insideSince).toEqual({});
    expect(w.core.rollSave).not.toHaveBeenCalled();
    const dead = { ...person('in', 5, 1), isDefeated: true };
    w = setup({ regions: [stamp('in', 1)], combatants: [dead] });
    await runSmokeTurnEnd(w.combat, dead, w.core);
    expect(w.core.rollSave).not.toHaveBeenCalled();
    const c = person('in', 5, 1);
    w = setup({ regions: [stamp('in', 1)], combatants: [c], active: false });
    await runSmokeTurnEnd(w.combat, c, w.core);
    expect(w.core.rollSave).not.toHaveBeenCalled();
  });
  it('a Region that is not a smoke cone (another spell\'s) is ignored', async () => {
    const c = person('in', 5, 1);
    const other = { id: 'x', shapes: [{ type: 'circle', x: 0, y: 0, radius: 9999 }], flags: { [MODULE]: { spellRegion: { castKey: 'z', expiresAtWorldTime: 9999, endsWithCombat: false } } }, update: vi.fn() };
    const w = setup({ regions: [other], combatants: [c] });
    await runSmokeTurnEnd(w.combat, c, w.core);
    expect(other.update).not.toHaveBeenCalled();
  });
});

describe('recordSmoke', () => {
  const breath = (over = {}) => ({ item: REAL_ITEM(), centerType: 'opponent', centerId: 'aim', ...over });
  it('creates exactly one Region, and not twice for the same cast', async () => {
    const aim = person('aim', 2, 1);
    const w = setup({ regions: [], combatants: [aim] });
    expect(await recordSmoke(w.combat, w.linnorm, breath(), w.core)).toEqual({ placed: true });
    expect(w.scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const data = w.scene.createEmbeddedDocuments.mock.calls[0][1][0];
    w.scene.regions.contents.push({ id: 'r', flags: { [MODULE]: { spellRegion: data.flags[MODULE].spellRegion } }, shapes: data.shapes });
    expect((await recordSmoke(w.combat, w.linnorm, breath(), w.core)).reason).toBe('already placed for this cast');
    expect(w.scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it('records nothing for another item text, a non-GM client, an unknown aim, or a thrown error', async () => {
    const aim = person('aim', 2, 1);
    const w = setup({ regions: [], combatants: [aim] });
    const changed = REAL_ITEM(); changed.system.description.value += 'x';
    expect((await recordSmoke(w.combat, w.linnorm, breath({ item: changed }), w.core)).placed).toBe(false);
    expect((await recordSmoke(w.combat, w.linnorm, breath({ centerId: 'nobody' }), w.core)).reason).toBe('no cone');
    expect((await recordSmoke(w.combat, w.linnorm, breath(), { ...w.core, isActiveGm: () => false })).reason).toBe('not the active GM');
    w.scene.createEmbeddedDocuments.mockRejectedValueOnce(new Error('boom'));
    expect(await recordSmoke(w.combat, w.linnorm, breath(), w.core)).toEqual({ placed: false, reason: 'boom' });
    expect(globalThis.console.warn).toHaveBeenCalled();
  });
});

describe('runSmokeTurnEnd against a MERGING Region update (live)', () => {
  for (const live of [false, true]) {
    it(`${live ? 'live-shaped' : 'plain'}: out then back in loses the stamp (removed with -=), so the re-entry only stamps`, async () => {
      const c = person('in', 5, 1);
      const w = setup({ regions: [region({}, live)], combatants: [c] });
      const reg = w.scene.regions.contents[0];
      const end = async (round, x) => { c.token.x = x * 100; w.combat.round = round; await runSmokeTurnEnd(w.combat, c, w.core); };
      await end(2, 5); // A: inside, stamped
      expect(reg.stored().insideSince).toEqual({ in: 2 });
      await end(3, 0); // B: outside, the stamp must be GONE from the merged flag
      expect(reg.stored().insideSince).toEqual({});
      await end(4, 5); // C: inside again, only stamps
      expect(w.core.rollSave).not.toHaveBeenCalled();
      expect(reg.stored().insideSince).toEqual({ in: 4 });
      await end(5, 5); // D: a full round later, rolls
      expect(w.core.rollSave).toHaveBeenCalledTimes(1);
    });
  }
});

// #4393: a troop is in or out of the smoke segment by segment, and each segment makes its own save (Troop Defenses, NPC Core p. 231).
describe('a troop in the smoke saves per segment (#4393)', async () => {
  const { troopCombatant, stubGlobals } = await import('./helpers/troop-fixture.mjs');
  const troop = (cells) => { const t = troopCombatant('tr', cells, { size: 1 }); t.combatant.token.x = cells[0][0] * 100; return t; };
  it('the blast rolls one Reflex per segment inside the cone (the segment outside rolls none), each named by segment', async () => {
    stubGlobals();
    globalThis.game.time = { worldTime: 1006 };
    globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: 'gm' }] };
    const t = troop([[5, 1], [6, 1], [0, 9]]);
    const w = setup({ regions: [region({})], combatants: [t.combatant] });
    await runSmokeBlast(w.combat, w.linnorm, w.core);
    const rolled = w.core.rollSave.mock.calls.filter((c) => c[3] === 'reflex').map((c) => c[2].segmentTokenId);
    expect(rolled).toEqual([t.tokens[0].id, t.tokens[1].id]);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toMatch(/segment 1 of 3/);
  });
  it('the turn-end Fortitude is per segment: each segment is stamped under its own key, a segment that left drops only its own stamp', async () => {
    stubGlobals();
    globalThis.game.time = { worldTime: 1006 };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: 'gm' }] };
    const t = troop([[5, 1], [0, 9]]);
    const w = setup({ regions: [region({ insideSince: { 'tr:t-tr-0': 1, 'tr:t-tr-1': 1 } })], combatants: [t.combatant] });
    await runSmokeTurnEnd(w.combat, t.combatant, w.core);
    const forts = w.core.rollSave.mock.calls.filter((c) => c[3] === 'fortitude').map((c) => c[2].segmentTokenId);
    expect(forts).toEqual([t.tokens[0].id]);
    expect(Object.keys(w.scene.regions.contents[0].stored().insideSince).sort()).toEqual(['tr:t-tr-0']);
    expect(w.core.applyDegree.mock.calls[0][3].segmentTokenId).toBe(t.tokens[0].id); // the Blinded goes to the segment that failed
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toMatch(/segment 1 of 2: /);
  });
});

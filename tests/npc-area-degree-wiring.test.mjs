// tests/npc-area-degree-wiring.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { validateAreaDegreeTable, setAreaDegreeTable } from '../scripts/npc-area-degree.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #2846: Zogototaru's Thrash through the real vocabulary builder, dispatcher and executor, against the real pf2e 8.7.2 item and the
// shipped table, with a real cone placement (a fake MeasuredTemplate whose shape is the cone) and real saves.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const FIXTURE = load('tests/fixtures/npc-area-degree-slice.json').entries[0];
const TABLE = validateAreaDegreeTable(load('data/npc-area-degree-abilities.json')).entries;

let degrees; // target id -> PF2e degreeOfSuccess (0 crit fail, 1 fail, 2 success, 3 crit success)
let damageApplied; // [{ id, formula }]
beforeEach(() => {
  installGlobals();
  setAreaDegreeTable(TABLE);
  degrees = {};
  damageApplied = [];
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 20; return this; }
    async toMessage() {}
  }];
});
afterEach(() => setAreaDegreeTable(null));

const DEGREE_NAMES = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
const CELL = 100;
/** A scene whose created cone templates are real shapes: 90 degrees, `distance` feet (5 ft = one cell), aimed by `direction`. */
function sceneWith(templates = new Map()) {
  const scene = {
    id: 's1', grid: { size: CELL, distance: 5 },
    createEmbeddedDocuments: vi.fn(async (_type, data) => data.map((d, i) => {
      const id = `t${templates.size + i}`;
      templates.set(id, d);
      return { id };
    })),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  globalThis.game.scenes = { viewed: { id: 's1' } };
  globalThis.canvas = {
    templates: {
      get: (id) => {
        const d = templates.get(id);
        if (!d) return undefined;
        const reach = (d.distance / 5) * CELL;
        return { shape: { contains: (dx, dy) => {
          const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
          let delta = Math.abs(((angle - d.direction + 540) % 360) - 180);
          delta = Math.abs(delta);
          return Math.hypot(dx, dy) <= reach && delta <= d.angle / 2;
        } } };
      },
    },
  };
  return scene;
}

function actorOf(id, { type = 'npc', hp = 100, max = 100 } = {}) {
  const store = new Map();
  const actor = {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], itemTypes: { action: [], effect: [], melee: [] },
    system: { attributes: { hp: { value: hp, max, temp: 0 } }, traits: { value: [] } },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
      const c = store.get(slug) ?? { slug, value: 0, system: {}, setFlag: async () => {} };
      c.value += value; store.set(slug, c); return c;
    }),
    toggleStatusEffect: vi.fn(async (slug, { active } = {}) => {
      if (active) store.set(slug, { slug, value: null, system: {} });
    }),
    applyDamage: vi.fn(async ({ damage }) => { damageApplied.push({ id, formula: damage.formula }); }),
    update: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async () => []),
    saves: { reflex: { dc: { value: 20 }, roll: vi.fn(async () => {
      const outcome = DEGREE_NAMES[degrees[id] ?? 2];
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } });
      return { total: 20, dice: [{ total: 10 }], degreeOfSuccess: degrees[id] ?? 2 };
    }) } },
  };
  return actor;
}

function thrash(over = {}) {
  const item = structuredClone(FIXTURE.item);
  return { ...item, id: 'thrash', uuid: 'Actor.c1.Item.thrash', slug: null, system: { ...item.system }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }), ...over };
}

/** squares: { id: [x, y] } in cells from the Zogototaru at (0, 0). `allies` are the NPC's own side (disposition -1). */
function world({ enemies = {}, allies = {}, item = thrash() } = {}) {
  const templates = new Map();
  const scene = sceneWith(templates);
  const actor = actorOf('c1');
  actor.items = [item];
  actor.itemTypes.action = [item];
  const tok = (id, [x, y], disposition) => ({ x: x * CELL, y: y * CELL, width: 1, height: 1, disposition, uuid: `Scene.s1.Token.${id}`, setFlag: vi.fn(async () => {}), getFlag: () => undefined });
  const mk = (id, sq, disposition, type) => ({ id, name: id, isDefeated: false, actor: actorOf(id, { type }), token: tok(id, sq, disposition) });
  const npc = { id: 'c1', name: 'Zogototaru', isDefeated: false, actor, token: tok('c1', [0, 0], -1) };
  const foes = Object.entries(enemies).map(([id, sq]) => mk(id, sq, 1, 'character'));
  const friends = Object.entries(allies).map(([id, sq]) => mk(id, sq, -1, 'npc'));
  const flags = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = { id: 'cb', round: 2, turn: 0, scene, combatants: [npc, ...foes, ...friends], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async () => {}) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, item, templates, who: (id) => combat.combatants.find((c) => c.id === id) };
}
const offered = (w, remaining = 3) => computeNpcSelfEntries(w.combat, w.npc, remaining);
const run = async (w, entry) => executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: entry.family, itemId: entry.itemId, targetId: entry.targetId });

describe('Thrash is offered by the real vocabulary builder (#2846)', () => {
  it('is offered once, at the best placement, naming the creatures it hits', async () => {
    const w = world({ enemies: { e1: [2, 0], e2: [3, 1] } });
    const out = await offered(w);
    expect(out).toEqual([expect.objectContaining({ family: 'areaDegree', name: 'Thrash', cost: 1, itemId: 'thrash' })]);
    expect(out[0].affectedIds.sort()).toEqual(['e1', 'e2']); // one cone catches both
    expect(out[0].summary).toMatch(/Thrash/);
    expect(out[0].summary).toMatch(/30-foot cone/);
  });
  it('is not offered with nobody in reach, with too few actions, or when its text has changed', async () => {
    expect(await offered(world({ enemies: { far: [9, 0] } }))).toEqual([]); // beyond 30 ft
    expect(await offered(world({ enemies: {} }))).toEqual([]);
    expect(await offered(world({ enemies: { e1: [2, 0] } }), 0)).toEqual([]);
    const item = thrash();
    item.system.description.value = item.system.description.value.replace('DC 29', 'DC 28').replace('dc:29', 'dc:28');
    expect(await offered(world({ enemies: { e1: [2, 0] }, item }))).toEqual([]);
  });
  it('picks the ally-free placement when another placement would catch an ally (the #915 convention)', async () => {
    // aimed at e1 the cone also catches the ally behind it; aimed at e2 it catches e2 only
    const w = world({ enemies: { e1: [2, 0], e2: [2, 3] }, allies: { friend: [4, 0] } });
    const out = await offered(w);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ targetId: 'e2', affectedIds: ['e2'] });
  });
  it('prefers the ally-free placement that catches the most foes', async () => {
    // aimed at e1 (with e2 behind it) the cone catches two; aimed at e3 it catches only e3
    const w = world({ enemies: { e1: [2, 0], e2: [3, 0], e3: [0, 4] } });
    const [entry] = await offered(w);
    expect(entry.affectedIds.sort()).toEqual(['e1', 'e2']);
    expect(['e1', 'e2']).toContain(entry.targetId);
  });
  it('is not offered when every placement catches an ally', async () => {
    const w = world({ enemies: { e1: [2, 0], e2: [2, 3] }, allies: { friend: [2, 1] } });
    expect(await offered(w)).toEqual([]);
  });
  it('does not count a defeated creature or the user itself', async () => {
    const w = world({ enemies: { e1: [2, 0] } });
    w.who('e1').isDefeated = true;
    expect(await offered(w)).toEqual([]);
  });
});

describe('Thrash resolves through the real executor (#2846)', () => {
  it('rolls every creature in the cone and applies each one its own degree', async () => {
    const w = world({ enemies: { e1: [2, 0], e2: [3, 1], e3: [3, 0], e4: [4, 0] } });
    degrees = { e1: 3, e2: 2, e3: 1, e4: 0 };
    const [entry] = await offered(w);
    const result = await run(w, entry);
    expect(result).toMatchObject({ performed: true });
    for (const id of ['e1', 'e2', 'e3', 'e4']) expect(w.who(id).actor.saves.reflex.roll, id).toHaveBeenCalledTimes(1);
    // critical success: nothing; success: fire only; failure: both types; critical failure: both types doubled
    expect(damageApplied).toEqual([
      { id: 'e2', formula: '(4d6)[fire]' },
      { id: 'e3', formula: '(4d6)[fire],(4d6)[bludgeoning]' },
      { id: 'e4', formula: '(6d6)[fire],(6d6)[bludgeoning]' },
    ]);
    expect(w.who('e1').actor.getCondition('clumsy')).toBeNull();
    expect(w.who('e1').actor.getCondition('prone')).toBeNull();
    expect(w.who('e2').actor.getCondition('clumsy')).toBeNull();
    expect(w.who('e3').actor.getCondition('clumsy').value).toBe(1);
    expect(w.who('e3').actor.getCondition('prone')).toBeNull();
    expect(w.who('e4').actor.getCondition('prone')).not.toBeNull();
    expect(w.who('e4').actor.getCondition('clumsy')).toBeNull();
    expect(result.damagedIds.sort()).toEqual(['e2', 'e3', 'e4']);
    expect(result.gmNote).toMatch(/F2a/); // the Special paragraph as a GM note
    expect(w.item.toMessage).toHaveBeenCalledTimes(1); // one usage card for the whole cone
  });
  it('the save is Reflex at DC 29 (not basic), carrying the item traits and a cone area', async () => {
    const w = world({ enemies: { e1: [2, 0] } });
    const [entry] = await offered(w);
    await run(w, entry);
    const [options] = w.who('e1').actor.saves.reflex.roll.mock.calls[0];
    expect(JSON.stringify(options)).toContain('29');
  });
  it('an ally who walked into the cone after the offer is rolled too (RAW: an area affects every creature in it)', async () => {
    const w = world({ enemies: { e1: [2, 0] }, allies: { friend: [2, 6] } });
    const [entry] = await offered(w);
    expect(entry.affectedIds).toEqual(['e1']);
    w.who('friend').token.x = 3 * CELL; // steps into the cone
    w.who('friend').token.y = 0;
    degrees = { friend: 1 };
    const result = await run(w, entry);
    expect(result).toMatchObject({ performed: true });
    expect(w.who('friend').actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(damageApplied.map((d) => d.id).sort()).toEqual(['e1', 'friend']);
    expect(w.who('friend').actor.getCondition('clumsy').value).toBe(1);
  });
  it('a creature the damage takes to 0 HP is defeated', async () => {
    const w = world({ enemies: { e1: [2, 0] } });
    const foe = w.who('e1');
    foe.actor.type = 'npc';
    foe.toggleDefeated = vi.fn(async () => { foe.isDefeated = true; });
    foe.actor.applyDamage = vi.fn(async () => { foe.actor.system.attributes.hp.value = 0; });
    degrees = { e1: 1 };
    const [entry] = await offered(w);
    const result = await run(w, entry);
    expect(result.performed).toBe(true);
    expect(foe.toggleDefeated).toHaveBeenCalledTimes(1);
  });
  it('loads the shipped table itself when it is not cached yet (offer and dispatch)', async () => {
    setAreaDegreeTable(null);
    const body = JSON.stringify(load('data/npc-area-degree-abilities.json'));
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => JSON.parse(body) })));
    try {
      const w = world({ enemies: { e1: [2, 0] } });
      const out = await offered(w);
      expect(out).toHaveLength(1);
      setAreaDegreeTable(null);
      expect((await run(w, out[0])).performed).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('a creature that is already Prone gains nothing new on a critical failure', async () => {
    const w = world({ enemies: { e1: [2, 0] } });
    w.who('e1').actor.toggleStatusEffect('prone', { active: true });
    degrees = { e1: 0 };
    const [entry] = await offered(w);
    const result = await run(w, entry);
    expect(result.performed).toBe(true);
    expect(w.who('e1').actor.increaseCondition).not.toHaveBeenCalledWith('prone', expect.anything());
  });
  it('spends nothing when the aimed creature is gone or no creature is left in the cone', async () => {
    const w = world({ enemies: { e1: [2, 0] } });
    const [entry] = await offered(w);
    w.who('e1').isDefeated = true;
    expect(await run(w, entry)).toMatchObject({ performed: false });
    expect(damageApplied).toEqual([]);
    expect(w.item.toMessage).not.toHaveBeenCalled();
  });
  it('a target with no Reflex save is skipped, not an error', async () => {
    const w = world({ enemies: { e1: [2, 0], e2: [3, 0] } });
    delete w.who('e1').actor.saves.reflex;
    degrees = { e2: 1 };
    const [entry] = await offered(w);
    const result = await run(w, entry);
    expect(result.performed).toBe(true);
    expect(damageApplied.map((d) => d.id)).toEqual(['e2']);
  });
});

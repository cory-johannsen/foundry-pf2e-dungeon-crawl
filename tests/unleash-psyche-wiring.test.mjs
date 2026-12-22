// tests/unleash-psyche-wiring.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setTriggerTable, validateTriggerTable } from '../scripts/npc-trigger-abilities.mjs';
import { REACTION_DEFS, reactionItemsFor } from '../scripts/npc-reactions.mjs';
import { collectOwnEventOptions } from '../scripts/npc-own-event.mjs';
import { emitTurnStart, executeTurnStartPsyche } from '../scripts/turn-start-feat-trigger.mjs';
import { handleUnconsciousCreated, registerUnleashPsycheHooks, unleashPsycheOptions, executeUnleashPsyche } from '../scripts/unleash-psyche.mjs';
import { setOwnEventDeps } from '../scripts/dungeon-combat.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { makeModuleCombat, FakeCollection, MODULE_ID } from './helpers/kineticist-turn-start-fixture.mjs';

// #2845: Tisbah's Unleash Psyche through the real turn-start path (emitTurnStart -> collector -> resolveReactions -> executor), against the
// real pf2e 8.7.2 items and the shipped rows. Live shapes: `actor.items` an EmbeddedCollection, `itemTypes.effect` an Array, an action item
// `slug` derived from the name, saves roll a chat message whose `flags.pf2e.context.outcome` the module reads.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const [FOUR, TWO] = load('tests/fixtures/unleash-psyche-slice.json').entries;
const TABLE = validateTriggerTable(load('data/npc-trigger-abilities.json')).entries;
const sluggify = (n) => String(n).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const DEGREE_NAMES = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
const CELL = 100;

let degrees; // creature id -> degreeOfSuccess index (0 crit fail .. 3 crit success)
let damaged; // [{ id, formula }]
let damageOptions; // the rollOptions each applyDamage received (#3385)
beforeEach(() => {
  installGlobals();
  setTriggerTable(TABLE);
  degrees = {};
  damaged = [];
  damageOptions = [];
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 7; return this; }
    async toMessage() {}
  }];
});
afterEach(() => { setTriggerTable(null); setOwnEventDeps(null); });

function creature(id, { type = 'npc', at = [0, 0], disposition = 1, hp = 60, max = 60, items = [], effects = [] } = {}) {
  const conditions = new Map();
  const actor = {
    id: `a-${id}`, uuid: `Actor.a-${id}`, type, name: id, flags: {},
    items: new FakeCollection(items), itemTypes: { action: items.filter((i) => i.type === 'action'), effect: effects, feat: [], condition: [] },
    system: { attributes: { hp: { value: hp, max, temp: 0 } }, traits: { value: [] } },
    get conditions() { return [...conditions.values()]; },
    getCondition: (slug) => conditions.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { const c = conditions.get(slug) ?? { slug, value: 0, system: {}, setFlag: async () => {} }; c.value += value; conditions.set(slug, c); return c; }),
    toggleStatusEffect: vi.fn(async (slug, { active } = {}) => { if (active) conditions.set(slug, { slug, value: null, system: {} }); }),
    applyDamage: vi.fn(async ({ damage, rollOptions }) => { damaged.push({ id, formula: damage.formula }); damageOptions.push(rollOptions ? [...rollOptions] : undefined); }),
    update: vi.fn(async () => {}), getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => ({ id: `new-${i}`, ...s }))),
    deleteEmbeddedDocuments: vi.fn(async () => []),
    getFlag: () => undefined, setFlag: vi.fn(async () => {}),
    saves: { reflex: { dc: { value: 20 }, roll: vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: DEGREE_NAMES[degrees[id] ?? 2] } } } });
      return { total: 20, dice: [{ total: 10 }], degreeOfSuccess: degrees[id] ?? 2 };
    }) } },
  };
  const flags = { agentControlled: type === 'npc' };
  return { id: `cb-${id}`, name: id, isDefeated: false, actor, actorId: actor.id, initiative: 10, getFlag: (s, k) => (s === MODULE_ID ? flags[k] : undefined),
    token: { id: `tok-${id}`, uuid: `Scene.s1.Token.${id}`, x: at[0] * CELL, y: at[1] * CELL, width: 1, height: 1, disposition, setFlag: vi.fn(async () => {}), getFlag: () => undefined } };
}

function liveAction(fx) {
  return { ...structuredClone(fx.item), id: 'up', uuid: 'Actor.a-tisbah.Item.up', slug: sluggify(fx.item.name), flags: {}, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
}

/** Tisbah (an agent NPC, disposition -1 like her allies) plus others: `others` is { id: [x, y, role] } with role 'ally' | 'foe'. */
function arena({ fx = FOUR, hp = 30, max = 60, others = {}, effects = [] } = {}) {
  const item = liveAction(fx);
  const tisbah = creature('tisbah', { at: [0, 0], disposition: -1, hp, max, items: [item], effects });
  const rest = Object.entries(others).map(([id, [x, y, role]]) => creature(id, { at: [x, y], disposition: role === 'ally' ? -1 : 1, type: role === 'ally' ? 'npc' : 'character' }));
  for (const r of rest) r.getFlag = () => undefined; // only Tisbah is agent-controlled
  const combat = makeModuleCombat(tisbah, rest);
  combat.scene = { id: 's1', grid: { size: CELL, distance: 5 } };
  return { combat, tisbah, item, who: (id) => combat.combatants.find((c) => c.id === `cb-${id}`) };
}
const offer = (a) => collectOwnEventOptions(a.combat, a.tisbah, 'turnStart', {});
const fire = async (a) => {
  setOwnEventDeps({ loadTriggerTable: async () => {} });
  await emitTurnStart(a.combat);
};
const effectsCreated = (a) => a.tisbah.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]).filter((s) => s.type === 'effect');

describe('the registry row (#2845)', () => {
  it('unleash-psyche is a free turnStart action that runs on its own', () => {
    const def = REACTION_DEFS.find((d) => d.id === 'unleash-psyche');
    expect(def).toMatchObject({ label: 'Unleash Psyche', triggers: ['turnStart'], kind: 'unleashPsyche', free: true });
    expect(def.decision).toBeFalsy();
    expect(def.featItem).toBeFalsy(); // an action item, not a feat
    expect(def.match.test('Unleash Psyche')).toBe(true);
  });
  it("matches Tisbah's real item through the registry", () => {
    const a = arena();
    expect(reactionItemsFor(a.tisbah.actor).map((r) => r.def.id)).toEqual(['unleash-psyche']);
  });
});

describe('the offer: only at half HP or less (#2845)', () => {
  it('is offered at exactly half HP and below, for both texts', () => {
    for (const fx of [FOUR, TWO]) for (const hp of [30, 12]) {
      const options = offer(arena({ fx, hp }));
      expect(options, `${fx.actor} at ${hp}`).toHaveLength(1);
      expect(options[0].ctx.entry.key).toBe(fx === FOUR ? 'unleash-psyche|tisbah-3-4' : 'unleash-psyche|tisbah');
    }
  });
  it('is not offered above half HP, for a changed text, or when the table is not loaded', () => {
    expect(offer(arena({ hp: 31 }))).toEqual([]);
    expect(offer(arena({ hp: 60 }))).toEqual([]);
    const a = arena();
    a.item.system.description.value = a.item.system.description.value.replace('+4 status', '+9 status');
    expect(offer(a)).toEqual([]);
    setTriggerTable([]);
    expect(offer(arena())).toEqual([]);
  });
});

describe('Unleash Psyche (3-4) through emitTurnStart (#2845)', () => {
  it('rolls every creature in the 20-foot emanation (allies too, never Tisbah), damages on a failure or critical failure only', async () => {
    const a = arena({ others: { ally: [1, 0, 'ally'], e1: [2, 0, 'foe'], e2: [3, 1, 'foe'], e3: [4, 0, 'foe'], far: [6, 0, 'foe'] } });
    degrees = { ally: 1, e1: 0, e2: 2, e3: 3, far: 1 };
    await fire(a);
    for (const id of ['ally', 'e1', 'e2', 'e3']) expect(a.who(id).actor.saves.reflex.roll, id).toHaveBeenCalledTimes(1);
    expect(a.who('far').actor.saves.reflex.roll).not.toHaveBeenCalled(); // 30 feet away
    expect(a.tisbah.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(damaged.sort((x, y) => x.id.localeCompare(y.id))).toEqual([
      { id: 'ally', formula: '(2d6)[force]' }, { id: 'e1', formula: '(2d6)[force]' },
    ]);
    // #3385: Tisbah's pack text is @Damage[2d6[force]] with no options:area-damage, so the damage is not area damage (an empty option Set)
    expect(damageOptions).toEqual([[], []]);
    expect(a.item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('the save is Reflex DC 21 (no basic): a critical failure is not doubled and a success is not halved', async () => {
    const a = arena({ others: { e1: [1, 0, 'foe'], e2: [2, 0, 'foe'] } });
    degrees = { e1: 0, e2: 2 };
    await fire(a);
    expect(damaged).toEqual([{ id: 'e1', formula: '(2d6)[force]' }]);
    const [first] = a.who('e1').actor.saves.reflex.roll.mock.calls[0];
    expect(first.dc).toEqual({ value: 21 });
  });
  it('Tisbah is Stunned 1 and gains one +4 effect', async () => {
    const a = arena({ others: { e1: [1, 0, 'foe'] } });
    await fire(a);
    expect(a.tisbah.actor.getCondition('stunned')?.value).toBe(1);
    const made = effectsCreated(a);
    expect(made).toHaveLength(1);
    expect(made[0].system.rules.map((r) => r.value)).toEqual([4, 4]);
    expect(made[0].system.rules.map((r) => r.predicate[0])).toEqual(['item:slug:telekinetic-projectile', 'item:slug:telekinetic-rend']);
  });
  it('with nobody in the emanation she is still Stunned 1 and gains the effect', async () => {
    const a = arena();
    await fire(a);
    expect(damaged).toEqual([]);
    expect(a.tisbah.actor.getCondition('stunned')?.value).toBe(1);
    expect(effectsCreated(a)).toHaveLength(1);
  });
  it('a creature the damage takes to 0 HP is defeated', async () => {
    const a = arena({ others: { e1: [1, 0, 'foe'] } });
    const foe = a.who('e1');
    foe.actor.type = 'npc';
    foe.toggleDefeated = vi.fn(async () => { foe.isDefeated = true; });
    foe.actor.applyDamage = vi.fn(async () => { foe.actor.system.attributes.hp.value = 0; });
    degrees = { e1: 1 };
    await fire(a);
    expect(foe.toggleDefeated).toHaveBeenCalledTimes(1);
  });
  it('a second use replaces the effect already on her instead of stacking', async () => {
    const old = { id: 'old1', type: 'effect', name: 'Effect: Unleash Psyche', slug: 'unleash-psyche', system: {}, flags: { [MODULE_ID]: { unleashPsyche: true } } };
    const a = arena({ effects: [old], others: { e1: [1, 0, 'foe'] } });
    await fire(a);
    expect(a.tisbah.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['old1']);
    expect(effectsCreated(a)).toHaveLength(1);
  });
  it('fires once per turn start and not above half HP', async () => {
    const a = arena({ others: { e1: [1, 0, 'foe'] } });
    await fire(a);
    await fire(a);
    expect(a.who('e1').actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    const b = arena({ hp: 40, others: { e1: [1, 0, 'foe'] } });
    await fire(b);
    expect(b.who('e1').actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(effectsCreated(b)).toEqual([]);
    expect(b.tisbah.actor.getCondition('stunned')).toBeNull();
  });
  it('a changed text does nothing', async () => {
    const a = arena({ others: { e1: [1, 0, 'foe'] } });
    a.item.system.description.value = a.item.system.description.value.replace('2d6', '9d6');
    await fire(a);
    expect(damaged).toEqual([]);
    expect(effectsCreated(a)).toEqual([]);
  });
});

describe('Unleash Psyche (level 2) through emitTurnStart (#2845)', () => {
  it('does no damage and no Stunned; gains one +2 effect', async () => {
    const a = arena({ fx: TWO, others: { ally: [1, 0, 'ally'], e1: [2, 0, 'foe'] } });
    degrees = { e1: 0, ally: 0 };
    await fire(a);
    expect(damaged).toEqual([]);
    expect(a.who('e1').actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(a.tisbah.actor.getCondition('stunned')).toBeNull();
    const made = effectsCreated(a);
    expect(made).toHaveLength(1);
    expect(made[0].system.rules.map((r) => r.value)).toEqual([2, 2]);
  });
});

describe('the effect ends when she becomes Unconscious (#2845)', () => {
  const psycheEffect = { id: 'old1', type: 'effect', slug: 'unleash-psyche', flags: { [MODULE_ID]: { unleashPsyche: true, endsWhenUnconscious: true } } };
  const unconscious = (actor) => ({ type: 'condition', slug: 'unconscious', parent: actor });
  it('removes the flagged effect on the createItem of an Unconscious condition', async () => {
    const a = arena({ effects: [psycheEffect] });
    await handleUnconsciousCreated(unconscious(a.tisbah.actor), { isActiveGm: () => true });
    expect(a.tisbah.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['old1']);
  });
  it('leaves it for another condition, a non-GM client, or an unflagged effect', async () => {
    const a = arena({ effects: [psycheEffect, { id: 'x', type: 'effect', slug: 'other', flags: {} }] });
    await handleUnconsciousCreated({ type: 'condition', slug: 'prone', parent: a.tisbah.actor }, { isActiveGm: () => true });
    await handleUnconsciousCreated(unconscious(a.tisbah.actor), { isActiveGm: () => false });
    expect(a.tisbah.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    const b = arena({ effects: [{ id: 'x', type: 'effect', slug: 'other', flags: {} }] });
    await handleUnconsciousCreated(unconscious(b.tisbah.actor), { isActiveGm: () => true });
    expect(b.tisbah.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('registerUnleashPsycheHooks wires createItem to the handler, and module.mjs registers it', async () => {
    const handlers = {};
    registerUnleashPsycheHooks({ on: (name, fn) => { (handlers[name] ??= []).push(fn); } }, { isActiveGm: () => true });
    expect(Object.keys(handlers)).toEqual(['createItem']);
    const a = arena({ effects: [psycheEffect] });
    await handlers.createItem[0](unconscious(a.tisbah.actor));
    expect(a.tisbah.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['old1']);
    expect(readFileSync(new URL('../scripts/module.mjs', import.meta.url), 'utf8')).toMatch(/safeRegister\("registerUnleashPsycheHooks", \(\) => registerUnleashPsycheHooks\(Hooks, \{ isActiveGm: isActiveGmClient \}\)\)/);
  });
});

describe('the pure seams on their own (#2845)', () => {
  it("unleashPsycheOptions offers only for the row's own trigger and a satisfied gate", () => {
    const a = arena();
    const entry = TABLE.find((e) => e.key === 'unleash-psyche|tisbah-3-4');
    const base = { reactor: a.tisbah, def: {}, item: a.item, ctx: {} };
    expect(unleashPsycheOptions({ ...base, trigger: 'turnStart' }, entry)).toHaveLength(1);
    expect(unleashPsycheOptions({ ...base, trigger: 'ownDamageDealt' }, entry)).toEqual([]);
    expect(unleashPsycheOptions({ ...base, trigger: 'turnStart' }, null)).toEqual([]);
    expect(unleashPsycheOptions({ ...base, trigger: 'turnStart' }, { ...entry, psyche: undefined })).toEqual([]);
  });
  it('#3385: executeUnleashPsyche hands the ability item to applyFullDamage so the core can read its @Damage options', async () => {
    const entry = TABLE.find((e) => e.key === 'unleash-psyche|tisbah-3-4');
    const a = arena({ others: { e1: [1, 0, 'foe'] } });
    const foe = a.who('e1');
    const deps = { emanation: vi.fn(() => ({ allies: [], enemies: [foe] })), rollSave: vi.fn(async () => 'failure'), applyFullDamage: vi.fn(async () => {}), applyCondition: vi.fn(async () => true), postUsage: vi.fn(async () => {}) };
    await executeUnleashPsyche({ combat: a.combat, reactor: a.tisbah, item: a.item, entry }, deps);
    expect(deps.applyFullDamage).toHaveBeenCalledTimes(1);
    expect(deps.applyFullDamage.mock.calls[0][3]).toBe(a.item);
  });
  it('executeUnleashPsyche refuses a defeated Tisbah, one above half HP, and spends nothing', async () => {
    const entry = TABLE.find((e) => e.key === 'unleash-psyche|tisbah-3-4');
    const deps = { emanation: vi.fn(() => ({ allies: [], enemies: [] })), rollSave: vi.fn(), applyFullDamage: vi.fn(), applyCondition: vi.fn(), postUsage: vi.fn() };
    const dead = arena();
    dead.tisbah.isDefeated = true;
    expect(await executeUnleashPsyche({ combat: dead.combat, reactor: dead.tisbah, item: dead.item, entry }, deps)).toEqual({ performed: false });
    const healthy = arena({ hp: 60 });
    expect(await executeUnleashPsyche({ combat: healthy.combat, reactor: healthy.tisbah, item: healthy.item, entry }, deps)).toEqual({ performed: false });
    expect(deps.postUsage).not.toHaveBeenCalled();
    expect(deps.applyCondition).not.toHaveBeenCalled();
  });
});

describe('the turn-start executor re-checks the pinned row (#2845)', () => {
  it('a stale ctx entry (another row than the item matches) performs nothing', async () => {
    const a = arena({ others: { e1: [1, 0, 'foe'] } });
    const stale = TABLE.find((e) => e.key === 'unleash-psyche|tisbah');
    const out = await executeTurnStartPsyche({ combat: a.combat, reactor: a.tisbah, ctx: { item: a.item, entry: stale } }, { psyche: { postUsage: vi.fn() } });
    expect(out).toEqual({ performed: false });
  });
});

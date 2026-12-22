import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, nearbyCandidate } from '../scripts/dungeon-combat.mjs';
import { validateNearbyTable, setNearbyTable } from '../scripts/npc-nearby-creature.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1687 Task 4: executing the nearby-creature abilities against the real pf2e 8.7.2 items and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-nearby-slice.json').entries;
const GO_DARK = load('tests/fixtures/npc-nearby-slice.json').sicklightGoDark; // #3234: the real Sicklight Wisp Go Dark
const PROSE_TABLE = load('data/npc-prose-abilities.json');
const TABLE = validateNearbyTable(load('data/npc-nearby-creature-abilities.json')).entries;

let saveDegree;
let rolled;
beforeEach(() => {
  installGlobals();
  setNearbyTable(TABLE);
  saveDegree = 1; // PF2e degreeOfSuccess: 0 crit fail, 1 fail, 2 success, 3 crit success
  rolled = [];
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = Number(this.formula) || 9; return this; }
    async toMessage() {}
  };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; rolled.push(formula); }
    async evaluate() { this.total = 20; return this; }
    async alter(mult) { return { total: Math.floor(20 * mult), formula: this.formula }; }
  }];
  globalThis.fromUuid = vi.fn(async (uuid) => ({
    slug: `effect-${uuid.split('.').at(-1)}`, name: 'Effect',
    toObject() { return { _id: 'o', name: 'Effect', type: 'effect', system: { rules: [], duration: {} } }; },
  }));
});
afterEach(() => { setNearbyTable(null); });

function actorOf(id, { hp = 10, max = 20, temp = 0, conditions = [], traits = [], effects = [] } = {}) {
  const store = new Map();
  const actor = {
    id, uuid: `Actor.${id}`, type: 'npc', flags: {}, items: [], conditions, itemTypes: { action: [], effect: effects },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: traits } },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
      const c = store.get(slug) ?? { slug, value: 0 };
      c.value += value; store.set(slug, c); return c;
    }),
    applyDamage: vi.fn(async ({ damage }) => {
      const amount = typeof damage === 'object' ? damage.total : damage;
      const h = actor.system.attributes.hp;
      h.value = Math.max(0, Math.min(h.max, h.value - amount));
    }),
    update: vi.fn(async (changes) => {
      if ('system.attributes.hp.temp' in changes) actor.system.attributes.hp.temp = changes['system.attributes.hp.temp'];
    }),
    createEmbeddedDocuments: vi.fn(async function (_type, sources = []) { const docs = sources.map((s, i) => ({ ...s, id: `fx${i}` })); this?.itemTypes?.effect?.push?.(...docs); return docs; }), // live shape: the created documents (#3445)
    getRollData: () => ({}),
    saves: { fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: saveDegree })) } },
  };
  return actor;
}

const troopSeg = (id) => ({ id, uuid: `Scene.s.Token.${id}.Actor.${id}`, type: 'npc', system: { traits: { value: ['troop'] } }, itemTypes: { effect: [] }, createEmbeddedDocuments: vi.fn(async function (_t, src) { const docs = (src ?? []).map((x, i) => ({ ...x, id: `${id}-fx${i}` })); this?.itemTypes?.effect?.push?.(...docs); return docs; }) });

let nextId = 0;
function realItem(name, overrides = {}) {
  const f = SLICE.find((e) => e.name === name && e.actor !== 'Junth Rundel');
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return {
    ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, ...overrides,
    system: { ...item.system, ...(overrides.system ?? {}) },
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) {
      if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value'];
    }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

/** others: { id, square, actor, name?, enemy? }. */
function world(item, { npcActor = {}, others = [] } = {}) {
  const actor = actorOf('c1', npcActor);
  actor.items = [item];
  actor.itemTypes.action = [item];
  const tok = (c) => ({
    id: c.id, name: c.name ?? c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}),
    token: { x: c.square * 100, y: 0, width: 1, height: 1, disposition: c.enemy === false ? -1 : 1 },
  });
  const npc = { id: 'c1', name: 'c1', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = {
    round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } },
    combatants: [npc, ...others.map(tok)], getFlag: (_m, k) => flags[k],
  };
  combat.turns = combat.combatants;
  return { combat, npc, actor, foe: (id) => combat.combatants.find((c) => c.id === id) };
}

async function run(w, item) {
  const live = await nearbyCandidate(w.combat, w.npc, item);
  expect(live, 'the ability must be offered before executing').not.toBeNull();
  const candidate = { type: 'npcSelf', family: 'nearbyCreature', itemId: item.id, targetId: live.entry.rider ? live.hit.id : null };
  return { candidate, result: await executeNpcSelfCandidate(w.combat, w.npc, candidate) };
}

const cond = (slug, extra = {}) => ({ slug, system: {}, ...extra });
const scared = (o = {}) => ({ id: 'f1', square: 3, actor: actorOf('f1', { hp: 30, max: 30, conditions: [cond('frightened')] }), ...o });

describe('Feed on Despair (#1687)', () => {
  const setup = () => {
    const item = realItem('Feed on Despair');
    const w = world(item, { others: [scared()] });
    return { item, w };
  };
  // degreeOfSuccess 0..3 -> outcome; damage is 20 in the fake roll: full 20, half 10, none, double 40 (capped at the 30 HP).
  for (const [degree, label, hpLeft] of [[3, 'critical success', 30], [2, 'success', 20], [1, 'failure', 10], [0, 'critical failure', 0]]) {
    it(`heals 2d8 (fake 9) and deals basic-save damage on a ${label}`, async () => {
      saveDegree = degree;
      const { item, w } = setup();
      const { result } = await run(w, item);
      expect(result).toMatchObject({ performed: true, attacks: 0, healed: 9 });
      expect(w.actor.system.attributes.hp.value).toBe(19);
      expect(w.foe('f1').actor.system.attributes.hp.value).toBe(hpLeft);
      expect(rolled).toEqual(['(3d8)[void]']);
      expect(w.foe('f1').actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
      expect(result.gmNote).toMatch(/Gone Dark/);
      // #3385: Feed on Despair's pack @Damage[3d8[void]] has no options:area-damage, so the rider is not area damage
      if (degree !== 3) expect([...w.foe('f1').actor.applyDamage.mock.calls[0][0].rollOptions]).toEqual([]);
    });
  }
  it('frequency is decremented exactly once and the usage card posted once', async () => {
    const { item, w } = setup();
    await run(w, item);
    expect(item.update).toHaveBeenCalledTimes(1);
    expect(item.system.frequency.value).toBe(0);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('a target gone or no longer matching aborts with nothing spent, no heal and the frequency untouched', async () => {
    const { item, w } = setup();
    const live = await nearbyCandidate(w.combat, w.npc, item);
    const candidate = { type: 'npcSelf', family: 'nearbyCreature', itemId: item.id, targetId: live.hit.id };
    w.foe('f1').actor.conditions = []; // no longer frightened
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidate)).toEqual({ performed: false });
    expect(w.actor.system.attributes.hp.value).toBe(10);
    expect(item.update).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(item.system.frequency.value).toBe(1);
    // the nearest match changed (another frightened creature stepped closer): the stored target is stale
    w.foe('f1').actor.conditions = [cond('frightened')];
    w.combat.combatants.push({ id: 'f0', name: 'f0', isDefeated: false, actor: scared().actor, token: { x: 100, y: 0, width: 1, height: 1, disposition: 1 } });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidate)).toEqual({ performed: false });
    expect(item.update).not.toHaveBeenCalled();
  });
});

describe('Consume Essence (#1687)', () => {
  const setup = (foe) => {
    const item = realItem('Consume Essence', { system: { frequency: { max: 1, per: 'day', value: 1 } } });
    return { item, w: world(item, { others: [foe] }) };
  };
  const wood = () => ({ id: 'w1', square: 1, enemy: false, actor: actorOf('w1', { hp: 30, max: 30, traits: ['wood'] }) });
  for (const [degree, drained] of [[1, 1], [0, 2], [2, null], [3, null]]) {
    it(`save degree ${degree} -> ${drained ? `Drained ${drained}` : 'nothing'}, and heals 5d6`, async () => {
      saveDegree = degree;
      const { item, w } = setup(wood());
      const { result } = await run(w, item);
      expect(result).toMatchObject({ performed: true, healed: 9 });
      const target = w.foe('w1').actor;
      expect(target.getCondition('drained')?.value ?? null).toBe(drained);
      expect(item.system.frequency.value).toBe(0);
    });
  }
  it('a creature matched by name only is not saved against and gets no condition', async () => {
    const { item, w } = setup({ id: 's1', square: 1, name: 'Coiled Conifer', actor: actorOf('s1', { hp: 30, max: 30 }) });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true });
    expect(w.foe('s1').actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(w.foe('s1').actor.increaseCondition).not.toHaveBeenCalled();
  });
});

describe('Drink Emotions, Blood in the Water, Siphon Blood (#1687)', () => {
  const emotion = { id: 'f1', square: 4, actor: actorOf('f1', { hp: 30, max: 30, effects: [{ slug: 'fear-1', system: { traits: { value: ['emotion'] } } }] }) };
  const bleeding = () => ({ id: 'f1', square: 6, actor: actorOf('f1', { hp: 30, max: 30, conditions: [cond('persistent-damage', { system: { persistent: { damageType: 'bleed' } } })] }) });

  it('Drink Emotions heals and creates the effect on the user once', async () => {
    const item = realItem('Drink Emotions');
    const w = world(item, { others: [emotion] });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.actor.createEmbeddedDocuments.mock.calls[0][0]).toBe('Item');
    expect(globalThis.fromUuid).toHaveBeenCalledWith('Compendium.pf2e.bestiary-effects.Item.wL4QI1h4YvdHoOuG');
    expect(w.actor.system.attributes.hp.value).toBeGreaterThan(10);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('#3445: a troop caster gets the effect on every segment actor (live shape: otherSegments, one combatant token)', async () => {
    const item = realItem('Drink Emotions');
    const w = world(item, { others: [emotion] });
    w.actor.system.traits.value = [...w.actor.system.traits.value, 'troop'];
    const segs = [troopSeg('s2'), troopSeg('s3')];
    w.actor.otherSegments = segs;
    w.npc.tokens = [w.npc.token];
    expect((await run(w, item)).result).toMatchObject({ performed: true });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    for (const sg of segs) expect(sg.createEmbeddedDocuments, sg.id).toHaveBeenCalledTimes(1);
  });
  it('Blood in the Water creates the effect once and does not also write temp HP', async () => {
    const item = realItem('Blood in the Water');
    const w = world(item, { others: [bleeding()] });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.actor.update).not.toHaveBeenCalled();
    expect(w.actor.system.attributes.hp.value).toBe(10); // no heal
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('Turkek heals 7', async () => {
    const item = realItem('Siphon Blood');
    const actor = bleeding().actor;
    const w = world(item, { others: [{ id: 'f1', square: 6, actor }] });
    // Turkek's aura radius comes from his Sanguine Aura rule
    w.actor.items.push({ type: 'feat', system: { rules: [{ key: 'Aura', radius: 30, slug: 'sanguine-aura' }] } });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 7 });
    expect(w.actor.system.attributes.hp.value).toBe(17);
  });
});

// #3234: Feed on Sickness ends the wisp's Go Dark (the live shape: the toggleable roll option on actor.rollOptions).
describe('Feed on Sickness (#3234)', () => {
  const sick = (o = {}) => ({ id: 'f1', square: 3, actor: actorOf('f1', { hp: 40, max: 40, conditions: [cond('sickened')] }), ...o });
  const setup = ({ goDark = 'on', withItem = true } = {}) => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => PROSE_TABLE }));
    const item = realItem('Feed on Sickness');
    const w = world(item, { others: [sick()] });
    const flags = [];
    const gd = withItem ? { ...structuredClone(GO_DARK), id: 'gd1', type: 'action' } : null;
    if (gd) { w.actor.items.push(gd); w.actor.itemTypes.action.push(gd); }
    w.actor.rollOptions = { all: { 'go-dark': goDark === 'on' } };
    w.actor.toggleRollOption = vi.fn(async (domain, option, itemId, value) => { w.actor.rollOptions[domain][option] = value; });
    w.actor.getFlag = vi.fn(() => (goDark === 'on' && gd ? [{ stateKey: 'go-dark|sicklight-wisp', itemId: 'gd1', regionIds: [] }] : undefined));
    w.actor.setFlag = vi.fn(async (...a) => { flags.push(['set', ...a]); });
    w.actor.unsetFlag = vi.fn(async (...a) => { flags.push(['unset', ...a]); });
    return { item, w, flags };
  };
  it('heals 2d10, deals 4d10 void on the foe, then turns Go Dark off (roll option off, condition not removed by hand)', async () => {
    const { item, w, flags } = setup();
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 9 });
    expect(result.text).toMatch(/glow reactivates/);
    expect(rolled).toEqual(['(4d10)[void]']);
    expect(w.foe('f1').actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(w.actor.toggleRollOption).toHaveBeenCalledWith('all', 'go-dark', 'gd1', false);
    expect(w.actor.rollOptions.all['go-dark']).toBe(false);
    expect(flags).toEqual([['unset', 'pf2e-dungeon-crawl', 'activeToggles']]);
    expect(item.system.frequency.value).toBe(0);
  });
  it('Go Dark already off: the toggle step does nothing and the action still resolves', async () => {
    const { item, w } = setup({ goDark: 'off' });
    const { result } = await run(w, item);
    expect(result.performed).toBe(true);
    expect(result.text).not.toMatch(/glow/);
    expect(w.actor.toggleRollOption).not.toHaveBeenCalled();
  });
  it('a wisp with no Go Dark item: no toggle step, no error', async () => {
    const { item, w } = setup({ withItem: false });
    const { result } = await run(w, item);
    expect(result.performed).toBe(true);
    expect(w.actor.toggleRollOption).not.toHaveBeenCalled();
  });
  it('a save that cannot be rolled spends nothing and leaves Go Dark on', async () => {
    const { item, w } = setup();
    const live = await nearbyCandidate(w.combat, w.npc, item);
    w.foe('f1').actor.saves.fortitude.roll = vi.fn(async () => null);
    const out = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'nearbyCreature', itemId: item.id, targetId: live.hit.id });
    expect(out).toEqual({ performed: false });
    expect(w.actor.toggleRollOption).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
  });
});

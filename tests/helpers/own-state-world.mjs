// #1686 Task 3: a small world for the own-state offer/execute tests, built from the real pf2e 8.7.2 items in
// tests/fixtures/npc-own-state-slice.json and the reviewed table.
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { validateOwnStateTable } from '../../scripts/npc-own-state.mjs';

const load = (rel) => JSON.parse(readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8'));
export const SLICE = load('tests/fixtures/npc-own-state-slice.json').entries;
export const TABLE = validateOwnStateTable(load('data/npc-own-state-abilities.json')).entries;
export const MODULE_ID = 'pf2e-dungeon-crawl';

let nextId = 0;
/** The real action item for `name` whose text is by `actor` (the slice's actors list). */
export function realItem(name, byActor = null) {
  const f = SLICE.find((e) => e.name === name && (!byActor || e.actors.includes(byActor)));
  if (!f) throw new Error(`slice has no ${name} by ${byActor}`);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return {
    ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null,
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) {
      if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value'];
    }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

/** A weapon item. `carry`/`hands` are the real `system.equipped`; `range` makes it ranged. */
export function weapon(name, { carry = 'held', hands = 1, traits = [], range = null } = {}) {
  return { id: `w-${name}`, type: 'weapon', name, system: { range, traits: { value: traits }, equipped: { carryType: carry, handsHeld: hands } } };
}
/** The NPC `melee` Strike item every real sheet carries next to its weapon. */
export const meleeStrike = (name) => ({ id: `m-${name}`, type: 'melee', name, system: { equipped: undefined, traits: { value: [] } } });
export const shield = () => ({ id: 'shield', type: 'shield', name: 'Steel Shield', system: { equipped: { carryType: 'held', handsHeld: 1 }, traits: { value: [] } } });
/** A held/worn non-weapon item (the flagon). */
export const gear = (name, carry = 'worn', hands = 0) => ({ id: `g-${name}`, type: 'equipment', name, system: { equipped: { carryType: carry, handsHeld: hands }, traits: { value: [] } } });

export function actorOf({ items = [], hp = 20, max = 20, temp = 0, effects = [], conds = {}, flags = {} } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, mkCond(slug, value)]));
  function mkCond(slug, value) {
    const c = { slug, value, flags: {}, delete: vi.fn(async () => { store.delete(slug); }) };
    c.setFlag = vi.fn(async (m, k, v) => { c.flags[m] = { ...(c.flags[m] ?? {}), [k]: v }; });
    return c;
  }
  const actor = {
    id: 'a1', uuid: 'Actor.c1', type: 'npc', flags, items, level: 3,
    itemTypes: { action: items.filter((i) => i.type === 'action'), effect: effects, melee: items.filter((i) => i.type === 'melee'), condition: [] },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [] } },
    created: [],
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
      const c = store.get(slug) ?? mkCond(slug, 0);
      c.value += value;
      store.set(slug, c);
      return c;
    }),
    applyDamage: vi.fn(async ({ damage }) => {
      const h = actor.system.attributes.hp;
      h.value = Math.max(0, Math.min(h.max, h.value - damage));
    }),
    update: vi.fn(async (changes) => {
      if ('system.attributes.hp.temp' in changes) actor.system.attributes.hp.temp = changes['system.attributes.hp.temp'];
    }),
    createEmbeddedDocuments: vi.fn(async (_t, sources) => {
      const made = sources.map((s, i) => ({ ...s, id: `fx${actor.created.length + i}`, uuid: `Actor.c1.Item.fx${actor.created.length + i}` }));
      actor.created.push(...made);
      effects.push(...made.map((m) => ({ ...m, slug: m.slug ?? m.name })));
      return made;
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) {
        const i = effects.findIndex((e) => e.id === id);
        if (i >= 0) effects.splice(i, 1);
      }
    }),
    getRollData: () => ({}),
  };
  actor.condStore = store;
  return actor;
}

/** Combat with the npc at square 0 and foes at `foes[i].square`. `turnState` is the stored agent turn state. */
export function world({ items = [], foes = [], turnState = null, round = 2, ...actorOpts } = {}) {
  const actor = actorOf({ items, ...actorOpts });
  const npc = { id: 'c1', name: 'c1', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1, uuid: 'Scene.s.Token.c1' } };
  const foeList = foes.map((f) => ({
    id: f.id, name: f.id, isDefeated: false, actor: { type: 'character', conditions: [], itemTypes: { effect: [] }, flags: {}, system: { traits: { value: [] } } },
    token: { x: f.square * 100, y: 0, width: 1, height: 1, disposition: 1, uuid: `Scene.s.Token.${f.id}` },
  }));
  const flags = {};
  if (turnState) flags.agentTurnState = { combatantId: 'c1', round, turn: 0, actionsRemaining: 3, mapIncrement: 0, ...turnState };
  const combat = {
    round, turn: 0, scene: { grid: { size: 100, distance: 5 } },
    combatants: [npc, ...foeList], turns: [npc, ...foeList],
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => { flags[key] = value; }),
  };
  return { combat, npc, actor, flags };
}

/** fromUuid stub: an effect doc named by the slice's effect data, so the source carries real rules. */
export function installEffectDocs() {
  const fx = load('tests/fixtures/npc-own-state-slice.json').effects;
  globalThis.fromUuid = vi.fn(async (uuid) => {
    const id = uuid.split('.').at(-1);
    const e = fx[id];
    if (!e) return null;
    return {
      id, slug: `effect-${id}`, name: e.name, system: { rules: e.rules, duration: e.duration },
      toObject() { return { _id: id, name: e.name, type: 'effect', system: { rules: structuredClone(e.rules), duration: structuredClone(e.duration), traits: { value: [] } }, flags: {} }; },
    };
  });
}

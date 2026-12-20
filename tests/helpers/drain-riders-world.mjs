import { readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { foundrySetFlag } from "./foundry-flag-store.mjs";

// #2746: a small world for the Drainberry Bush / Strangleroot rider tests. The items are the REAL pf2e 8.7.2 pack items (read through
// tools/lib/pf2e-data-dir.mjs); the actors are live-shaped: hp { value, max, temp }, attributes.immunities / resistances / weaknesses
// arrays, `traits` a Set beside system.traits.value an Array, a Foundry-faithful flag store (dotted keys expand, `-=key: null` deletes),
// embedded effects that carry `flags`, `update`, `setFlag` and `delete`, and a condition store with increase/decreaseCondition.
export const MODULE = "pf2e-dungeon-crawl";
export const pack = checkPf2eDataDir();
const FILES = { "Drainberry Bush": "pathfinder-monster-core-2/drainberry-bush.json", Strangleroot: "vaultlines-bestiary/adventure-toolbox/strangleroot.json" };

/** The real pack item `name` of `creature` (compendium shape). */
export function packItem(creature, name) {
  const actor = JSON.parse(readFileSync(join(pack.packsDir, FILES[creature]), "utf8"));
  const raw = actor.items.find((i) => i.name === name);
  if (!raw) throw new Error(`${creature} has no ${name}`);
  return { type: raw.type, name: raw.name, system: structuredClone(raw.system) };
}

let nextId = 0;
/** The item in the shape a live actor's action item has. */
export function liveItem(raw) {
  const id = `it${nextId++}`;
  return { ...structuredClone(raw), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

export const LOSS_PER_DRAINED = 6;
/** A stateful live-shaped actor. `effects` are embedded effect items. */
export function actorOf(id, { type = "npc", name = id, hp = 60, max = 60, temp = 0, conds = {}, immunities = [], items = [], effects = [], resist = false } = {}) {
  const flags = {};
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const itemList = [...items];
  let n = 0;
  const wrapEffect = (src) => {
    const e = { ...structuredClone(src), id: src.id ?? `fx-${id}-${n++}`, type: "effect" };
    e.flags = structuredClone(src.flags ?? {});
    e.delete = vi.fn(async () => { const i = itemList.indexOf(e); if (i >= 0) itemList.splice(i, 1); });
    e.update = vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) { const path = k.split("."); let o = e; for (const p of path.slice(0, -1)) o = o[p] ??= {}; o[path.at(-1)] = v; } });
    e.setFlag = vi.fn(async (m, k, v) => { e.flags[m] ??= {}; foundrySetFlag(e.flags[m], k, v); });
    return e;
  };
  for (const f of effects) itemList.push(wrapEffect(f));
  const actor = {
    id, uuid: `Actor.${id}`, type, name, flags,
    items: itemList,
    get itemTypes() { return { action: itemList.filter((i) => i.type === "action"), effect: itemList.filter((i) => i.type === "effect"), melee: [], condition: [] }; },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [] } },
    traits: new Set(),
    attributes: { hp: { value: hp, max, temp }, resistances: [], weaknesses: [], immunities: immunities.map((t) => ({ type: t, exceptions: [] })) },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) foundrySetFlag(flags, k, v); }),
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
      const c = store.get(slug) ?? { slug, value: 0, system: {} };
      c.value += value; store.set(slug, c);
      if (slug === "drained") actor.system.attributes.hp.value = Math.max(0, actor.system.attributes.hp.value - LOSS_PER_DRAINED * value);
      return c;
    }),
    decreaseCondition: vi.fn(async (slug, { forceRemove = false } = {}) => {
      const c = store.get(slug);
      if (!c) return;
      c.value -= 1;
      if (forceRemove || c.value <= 0) store.delete(slug);
    }),
    applyDamage: vi.fn(async ({ damage }) => {
      const h = actor.system.attributes.hp;
      let amount = resist ? 0 : typeof damage === "object" ? damage.total : damage;
      if (amount > 0) { const t = Math.min(h.temp, amount); h.temp -= t; amount -= t; }
      h.value = Math.max(0, Math.min(h.max, h.value - amount));
    }),
    update: vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) { if (k === "system.attributes.hp.value") actor.system.attributes.hp.value = v; if (k === "system.attributes.hp.temp") actor.system.attributes.hp.temp = v; } }),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s) => { const e = wrapEffect(s); e.system.start = { value: globalThis.game?.time?.worldTime ?? 0, initiative: null }; itemList.push(e); return e; })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const eid of ids) { const i = itemList.findIndex((x) => x.id === eid); if (i >= 0) itemList.splice(i, 1); } }),
    saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => ({ total: 18, dice: [] })) }, reflex: { dc: { value: 20 }, roll: vi.fn(async () => ({ total: 18, dice: [] })) } },
  };
  actor.addEffect = (src) => { const e = wrapEffect(src); itemList.push(e); return e; };
  return actor;
}

/** A combat: the user ("c1", a Strangleroot or a bush) at square 0 and `victims` ({ id, square, actor }) in a row. */
export function worldOf(userActor, { victims = [], grabbed = victims.map((v) => v.id), actionsRemaining = 3, userName = userActor.name } = {}) {
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { id: `t-${c.id}`, x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: userName, tokenId: "tokM", actorId: userActor.id, isDefeated: false, actor: userActor, token: { id: "tokM", x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining, lastAction: null }, grabs: { c1: { targets: grabbed.map((id) => ({ targetId: id, round: 1 })) } }, abilityRecharge: {} };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } }, combatants: [npc, ...victims.map(tok)], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor: userActor, flags, who: (id) => combat.combatants.find((c) => c.id === id) };
}

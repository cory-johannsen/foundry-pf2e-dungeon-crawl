import { vi } from "vitest";
import { footprint } from "../../scripts/placement.mjs";
import { chebyshevSquares } from "../../scripts/combat-leaves.mjs";
import { pleromaDoc } from "./pleroma-pack.mjs";

// #2981: a small board for the pleroma spheres' unit tests. LIVE SHAPES (not the compendium's): scene.regions is a Collection-like object (`contents`,
// iterable, `get`) whose documents carry `shapes`, `flags` and an `update`; a creature's `attributes.immunities` is an array of objects with a `test()`
// (pf2e's Immunity), its `attributes.hp` and `system.attributes.hp` are the same {value,max,temp} object, its saves are `actor.saves.fortitude`,
// its level is `actor.level`, its conditions a Collection; the token's `x`/`y` are top-left pixels and `move()` is the v14 displace.
// STUBS (disclosed): dice (a DamageRoll totals what the test scripts), saves (a scripted degree per creature id), the HP arithmetic, the Foundry
// documents themselves. Everything else a test passes through `makeDeps` overrides.
export const MODULE = "pf2e-dungeon-crawl";
export const GRID = 100;

export class Coll {
  constructor(list = []) { this.contents = list; }
  [Symbol.iterator]() { return this.contents[Symbol.iterator](); }
  find(fn) { return this.contents.find(fn); }
  get(id) { return this.contents.find((i) => i.id === id); }
  filter(fn) { return this.contents.filter(fn); }
  some(fn) { return this.contents.some(fn); }
  get size() { return this.contents.length; }
}

/** A live-shaped creature. `immune` is a list of trait/type strings, each turned into an Immunity-like object whose test() reads the roll options. */
export function creature(id, { hp = 100, max = hp, type = "npc", level = 5, immune = [], conds = {}, name = id } = {}) {
  const pool = { value: hp, max, temp: 0 };
  const held = Object.entries(conds).map(([slug, value]) => ({ slug, value, id: `c-${id}-${slug}`, active: true, flags: {}, setFlag: vi.fn(async function (m, k, v) { this.flags[m] = { ...(this.flags[m] ?? {}), [k]: v }; }) }));
  const immunities = immune.map((t) => ({ type: t, test: (opts) => opts.has(`item:trait:${t}`) || opts.has(`damage:type:${t}`) }));
  const actor = {
    id: `actor-${id}`, name, type, level, flags: {}, statuses: new Set(),
    system: { attributes: { hp: pool }, details: { level: { value: level } } },
    attributes: { hp: pool, immunities, resistances: [], weaknesses: [] },
    conditions: new Coll(held),
    getCondition: (slug) => held.find((c) => c.slug === slug) ?? null,
    increaseCondition: vi.fn(async (slug) => { const n = { slug, value: 1, id: `c-${id}-${slug}`, active: true, flags: {}, setFlag: vi.fn(async function (m, k, v) { this.flags[m] = { ...(this.flags[m] ?? {}), [k]: v }; }) }; held.push(n); return n; }),
    saves: { fortitude: { roll: vi.fn() } },
    toggleStatusEffect: vi.fn(async (slug, { active }) => { if (active) actor.statuses.add(slug); }),
    update: vi.fn(async (c) => { if ("system.attributes.hp.value" in c) pool.value = c["system.attributes.hp.value"]; }),
    items: new Coll([]),
  };
  return actor;
}

/** The scene: a 40x40 board of 100 px squares, a Region collection with create/delete, no walls. */
export function makeScene() {
  const scene = {
    id: "scene1", width: 4000, height: 4000, grid: { size: GRID, distance: 5 }, walls: { contents: [] },
    regions: new Coll([]), tokens: new Coll([]),
  };
  let n = 0;
  scene.createEmbeddedDocuments = vi.fn(async (type, data) => data.map((d) => {
    const doc = { ...structuredClone(d), id: `region-${++n}`, parent: scene };
    doc.update = vi.fn(async (u) => { Object.assign(doc, structuredClone(u)); });
    scene.regions.contents.push(doc);
    return doc;
  }));
  scene.deleteEmbeddedDocuments = vi.fn(async (type, ids) => { scene.regions.contents = scene.regions.contents.filter((r) => !ids.includes(r.id)); return ids; });
  return scene;
}

/**
 * The world: the Pleroma (the REAL pf2e item data, live-shaped around it) at (gx, gy) 2x2 (Large), plus creatures
 * `{ id, gx, gy, ally?, defeated?, size?, ...creature opts }`. `time` is the world time the hooks read.
 */
export function makeWorld({ creatures = [], pleroma = { gx: 10, gy: 10 }, time = 1000, round = 2, pleromaLevel = 20 } = {}) {
  const doc = pleromaDoc();
  const scene = makeScene();
  const items = doc.items.filter((i) => i.type === "action").map((src, n) => ({ ...structuredClone(src), id: `it${n}`, slug: null, toMessage: vi.fn(async () => {}) }));
  const actor = creature("pleroma", { hp: doc.system.attributes.hp.value, max: doc.system.attributes.hp.max, level: pleromaLevel, name: "Pleroma" });
  actor.items = new Coll(items);
  actor.itemTypes = { action: items };
  const tokenOf = (id, gx, gy, size, disposition) => {
    const t = { id: `t-${id}`, x: gx * GRID, y: gy * GRID, width: size, height: size, disposition, elevation: 0, parent: scene, getFlag: () => undefined };
    t.move = vi.fn(async ({ x, y }) => { t.x = x; t.y = y; });
    t.update = vi.fn(async (u) => { if ("x" in u) t.x = u.x; if ("y" in u) t.y = u.y; });
    scene.tokens.contents.push(t);
    return t;
  };
  const pl = { id: "pleroma", name: "Pleroma", isDefeated: false, actor, token: tokenOf("pleroma", pleroma.gx, pleroma.gy, 2, -1) };
  const others = creatures.map((c) => ({ id: c.id, name: c.id, isDefeated: c.defeated ?? false, actor: creature(c.id, c), token: tokenOf(c.id, c.gx, c.gy, c.size ?? 1, c.ally ? -1 : 1) }));
  const combatants = [pl, ...others];
  const combat = { id: "combat1", round, turn: 0, scene, combatants, started: true, getFlag: () => undefined };
  for (const c of combatants) c.combat = combat;
  return { combat, scene, pleroma: pl, actor, items, time, who: (id) => combatants.find((c) => c.id === id), item: (n) => items.find((i) => i.name === n) };
}

/**
 * The injected helpers sphere code takes (scripts/pleroma-spheres.mjs `deps`). `saves` maps a creature id to its scripted degree (default failure);
 * a DamageRoll totals `damageTotal`; `applyBasicSaveDamage` lowers HP by the total (doubled on a critical failure) and records the call.
 */
export function makeDeps(world, { saves = {}, damageTotal = 70, time = null } = {}) {
  const calls = { saves: [], damage: [], conditions: [], kills: [], chat: [], whispers: [] };
  const alive = (c) => !c.isDefeated && c.token;
  const deps = {
    calls,
    isActiveGM: () => true,
    worldTime: () => time ?? world.time,
    opponents: (combat, c) => combat.combatants.filter((x) => x.id !== c.id && alive(x) && x.token.disposition !== c.token.disposition),
    allies: (combat, c) => combat.combatants.filter((x) => x.id !== c.id && alive(x) && x.token.disposition === c.token.disposition),
    footprints: (combat, c) => combat.combatants.filter((x) => x.id !== c?.id && alive(x)).map((x) => footprint(x.token, GRID)),
    lineOfSight: () => true,
    creaturesInShapeAt: (combat, center, { feet }) => combat.combatants.filter((x) => alive(x) && chebyshevSquares(center, x.token, GRID) <= Math.floor(feet / 5)),
    rollSave: vi.fn(async (combatant, target, item, descriptor) => { calls.saves.push({ by: combatant.id, target: target.id, item: item?.name, descriptor }); return saves[target.id] ?? "failure"; }),
    wrapperInstalled: () => true, // #3329: the applyDamage wrapper is present (the immunity-only bypass); a test overrides it for the fallback
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target, attacker, opts) => {
      const total = outcome === "criticalFailure" ? roll.total * 2 : roll.total;
      calls.damage.push({ target: target.id, outcome, total, formula: roll.formula, opts });
      const pool = target.actor.system.attributes.hp;
      pool.value = Math.max(0, pool.value - total);
    }),
    applyCondition: vi.fn(async (combat, target, condition, opts) => { calls.conditions.push({ target: target.id, condition, opts }); await target.actor.increaseCondition(condition.slug); return true; }),
    kill: vi.fn(async (target) => { calls.kills.push(target.id); target.actor.system.attributes.hp.value = 0; target.isDefeated = true; }),
    combatsOf: () => [world.combat],
    scenesOf: () => [world.scene],
    actionItems: (actor) => Array.from(actor.items ?? []),
    whisperGm: vi.fn(async (html) => { calls.whispers.push(html); }),
    postChat: vi.fn(async (html) => { calls.chat.push(html); }),
  };
  return deps;
}

/** A DamageRoll whose total is scripted (the pf2e roll is not present): `new DamageRoll("(20d6)[void]")` totals `total`; alter() scales. */
export function installDamageRoll(total = 70) {
  globalThis.CONFIG = { ...(globalThis.CONFIG ?? {}), Dice: { rolls: [class DamageRoll {
    constructor(formula, t = null) { this.formula = formula; this.total = t; }
    async evaluate() { this.total = total; return this; }
    async toMessage() {}
    async alter(mult) { return new DamageRoll(this.formula, Math.floor(this.total * mult)); }
  }] } };
}

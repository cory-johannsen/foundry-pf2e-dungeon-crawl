// #2277: shared fixtures for Ostentatious Reload and the dropped-weapon loot token. Real pf2e 8.7.2 data
// (tests/fixtures/ostentatious-reload-real.json, copied verbatim from packs/pf2e: feats/class/gunslinger/level-4/ostentatious-reload,
// equipment/flintlock-pistol, equipment/rounds-flintlock-pistol), on top of the firearm fixture's live-shaped weapons.
//
// Two shapes where the code branches: a plain compendium item (`system.equipped` absent or `{ carryType, handsHeld }`, the items
// as an Array) and the live prepared item (`handsHeld` getter, `subitems`, `isAmmoFor`, `attach`, `consumeAmmo`).
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { makeCombatant } from "./feat-execution-fixture.mjs";
import { ammoItem, gunslingerSetup, liveWeapon, turnState } from "./firearm-fixture.mjs";

export const REAL = JSON.parse(readFileSync(new URL("../fixtures/ostentatious-reload-real.json", import.meta.url), "utf8"));
export { ammoItem, liveWeapon, turnState };
export const MODULE_ID = "pf2e-dungeon-crawl";

/** The Ostentatious Reload feat item with its real compendium text. */
export function featItem() {
  return { id: "feat-ostentatious-reload", slug: "ostentatious-reload", name: REAL.feat.name, type: REAL.feat.type, system: structuredClone(REAL.feat.system) };
}

let seq = 0;
/** A live-shaped flintlock pistol carrying the real compendium image, loaded with `rounds` rounds. */
export function pistol({ rounds = 0, carryType = "held", handsHeld = 1, name = null, sys = null } = {}) {
  const w = liveWeapon("flintlock-pistol", { carryType, handsHeld, rounds, sys });
  w.id = `pistol${++seq}`;
  w.img = REAL.pistol.img;
  if (name) w.name = name;
  return w;
}

/** The degree numbers `rollSkillAgainstDc` maps (0 critical failure .. 3 critical success). */
export const DEGREE_NUMBER = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };

/** A Performance statistic whose roll returns the scripted degrees in turn (the last repeats); `calls` records the arguments. */
export function performanceStat(degrees = ["success"], total = 20) {
  const calls = [];
  return {
    calls,
    roll: vi.fn(async (args) => {
      calls.push(args);
      const degree = degrees[Math.min(calls.length - 1, degrees.length - 1)];
      return { degreeOfSuccess: DEGREE_NUMBER[degree], total };
    }),
  };
}

/**
 * A Gunslinger (level `level`) holding `weapons` (default two flintlock pistols, one loaded one empty) with `stack` ammo in the
 * pack, the real Ostentatious Reload feat and a Performance statistic that rolls `degrees`.
 */
export function osSetup({
  weapons = [pistol({ rounds: 1 }), pistol({ rounds: 0 })], stack = [ammoItem("rounds-flintlock-pistol", 5)], actions = 3, withFeat = true,
  feat = featItem(), degrees = ["success"], performance = true, level = 10, picks = [], foeGx = 5,
} = {}) {
  const foe = makeCombatant({ id: "orc", gx: foeGx, gy: 0, disposition: 1 });
  foe.initiative = 5;
  const { gunslinger, combat, actor } = gunslingerSetup({ weapons, stack, foes: [foe], picks, actionsRemaining: actions, feats: withFeat ? [feat] : [] });
  actor.name = "Gunslinger";
  actor.level = level;
  actor.system.details = { level: { value: level } };
  const perf = performanceStat(degrees);
  if (performance) actor.skills = { performance: perf };
  gunslinger.initiative = 17;
  gunslinger.token.x = 300; // not the origin, so a token created 'in the Gunslinger's space' is told apart from a default 0,0
  gunslinger.token.y = 200;
  gunslinger.token.elevation = 0;
  combat.started = true;
  return { gunslinger, combat, actor, weapons, stack, feat, perf, foe };
}

// ---- the in-memory world: item stores, a loot-actor factory and a scene with token documents ----

let docSeq = 0;
const nid = (prefix) => `${prefix}${++docSeq}`;

/** Applies Foundry-style dotted update keys to a fake document ("system.quantity" also sets the live `quantity`). */
function applyChanges(doc, changes) {
  for (const [key, value] of Object.entries(changes)) {
    const path = key.split(".");
    let node = doc;
    for (const part of path.slice(0, -1)) node = node[part] ??= {};
    node[path.at(-1)] = value;
    if (key === "system.quantity") doc.quantity = value;
  }
}

/** Gives an ammo item the document surface the drop and pick-up code uses: toObject, update. */
export function decorateAmmo(a, { name = "Flintlock Pistol Rounds", img = REAL.rounds.img } = {}) {
  a.name ??= name;
  a.img ??= img;
  a.system.quantity = a.quantity;
  a.toObject = () => ({ _id: a.id, name: a.name, type: "ammo", img: a.img, system: { ...structuredClone(a.system), quantity: a.quantity, containerId: null } });
  a.update = vi.fn(async (changes) => applyChanges(a, changes));
  return a;
}

/** The live ammo stack: a real rounds item with `quantity` rounds. */
export function stackOf(quantity, { stowed = false } = {}) {
  const a = ammoItem("rounds-flintlock-pistol", quantity, { stowed });
  return decorateAmmo(a);
}

/** A plain document from a source (what `createEmbeddedDocuments("Item", [source])` returns): a weapon or an ammo item. */
function itemDoc(source) {
  const id = source._id ?? nid("it");
  if (source.type === "ammo") {
    const a = ammoItem(source.system.baseItem, source.system.quantity ?? 1);
    a.id = id;
    return decorateAmmo(a, { name: source.name, img: source.img });
  }
  const equipped = source.system?.equipped ?? {};
  const subitems = (source.system?.subitems ?? []).map((sub) => itemDoc({ ...sub, type: "ammo" }));
  const weapon = liveWeapon(source.system.slug, { carryType: equipped.carryType ?? "worn", handsHeld: equipped.handsHeld ?? 0, subitems, sys: source.system.usage ? { usage: structuredClone(source.system.usage) } : null });
  weapon.id = id;
  weapon.name = source.name;
  weapon.img = source.img;
  weapon.system.containerId = source.system.containerId ?? null;
  return decorateWeapon(weapon);
}

/** Gives a live-shaped weapon the document surface the drop and pick-up code uses: toObject (with its loaded rounds as subitems) and a dotted `update`. */
export function decorateWeapon(w) {
  w.subitems = w.subitems.map((sub) => (sub.toObject ? sub : decorateAmmo(sub)));
  w.toObject = () => ({
    _id: w.id, name: w.name, type: "weapon", img: w.img,
    system: { ...structuredClone(w.system), slug: w.slug, subitems: w.subitems.map((sub) => ({ ...sub.toObject(), _id: sub.id })) },
  });
  w.update = vi.fn(async (changes) => applyChanges(w, changes));
  return w;
}

/** A pistol that carries the document surface (what the drop and pick-up tests use). */
export function docPistol(opts = {}) {
  return decorateWeapon(pistol(opts));
}

/**
 * Wires the Gunslinger with an in-memory item store (`items`, `itemTypes.weapon`, `itemTypes.ammo`) behind Foundry's
 * createEmbeddedDocuments / deleteEmbeddedDocuments, and installs the world: `Actor.createDocuments` / `deleteDocuments` for the
 * loot actors, `game.actors`, and the scene's token documents. `fail` names the step to break: `lootActor`, `token`, `lootItems`,
 * `updateRound`, `deleteRound`, `deleteWeapon`. Returns the world with the live logs.
 */
export function installWorld(s, { fail = {} } = {}) {
  const { actor, combat } = s;
  const scene = combat.scene;
  const world = { actors: new Map(), created: { actors: [], tokens: [] }, deleted: { actors: [], tokens: [] }, fail, scene };
  const store = (owner) => {
    owner.items = Array.from(owner.items ?? []);
    owner.itemTypes = { ...(owner.itemTypes ?? {}), weapon: [...(owner.itemTypes?.weapon ?? [])], ammo: [...(owner.itemTypes?.ammo ?? [])] }; // copies: the test's own `weapons` array keeps its two pistols
    const drop = (id) => {
      owner.items = owner.items.filter((i) => i.id !== id);
      for (const list of [owner.itemTypes.weapon, owner.itemTypes.ammo]) { const at = list.findIndex((i) => i.id === id); if (at >= 0) list.splice(at, 1); }
    };
    owner.createEmbeddedDocuments = vi.fn(async (type, sources, opts = {}) => {
      if (owner.type === "loot" && fail.lootItems) throw new Error("injected: creating the loot items failed");
      const docs = sources.map((src) => itemDoc(opts.keepId ? src : { ...src, _id: undefined }));
      for (const d of docs) {
        owner.items.push(d);
        (d.type === "weapon" ? owner.itemTypes.weapon : owner.itemTypes.ammo).push(d);
      }
      return docs;
    });
    owner.deleteEmbeddedDocuments = vi.fn(async (type, ids) => {
      for (const id of ids) {
        const doc = owner.items.find((i) => i.id === id);
        if (owner.type !== "loot" && doc?.type === "weapon" && fail.deleteWeapon) throw new Error("injected: deleting the weapon failed");
        if (owner.type !== "loot" && doc?.type === "ammo" && fail.deleteRound) throw new Error("injected: deleting the round failed");
      }
      for (const id of ids) drop(id);
      return ids;
    });
  };
  // the Gunslinger's own items become documents (weapons and the ammo stack), each with a toObject and an update
  for (const w of actor.itemTypes.weapon) decorateWeapon(w);
  for (const a of actor.itemTypes.ammo) {
    decorateAmmo(a);
    const update = a.update;
    a.update = vi.fn(async (changes) => { if (fail.updateRound) throw new Error("injected: updating the round stack failed"); return update(changes); });
  }
  store(actor);
  actor.type = "character";

  const game = globalThis.game;
  game.folders = [{ id: "FOLD", type: "Actor", name: "Dungeon Crawl", flags: { [MODULE_ID]: { actorFolder: true } } }]; // #4194: module-spawned actors are filed here, and only those are swept
  game.actors = { get: (id) => world.actors.get(id) ?? (id === actor.id ? actor : undefined), party: { members: [{ id: actor.id }] }, contents: [] };
  globalThis.Actor = {
    createDocuments: vi.fn(async ([data]) => {
      if (fail.lootActor) throw new Error("injected: creating the loot actor failed");
      const loot = { id: nid("loot"), type: data.type, name: data.name, img: data.img, flags: data.flags, ownership: data.ownership, prototypeToken: data.prototypeToken, folder: data.folder, items: [], itemTypes: { weapon: [], ammo: [] }, data };
      store(loot);
      loot.delete = async () => globalThis.Actor.deleteDocuments([loot.id]);
      world.actors.set(loot.id, loot);
      world.created.actors.push(loot);
      return [loot];
    }),
    deleteDocuments: vi.fn(async (ids) => {
      for (const id of ids) { if (world.actors.delete(id)) world.deleted.actors.push(id); }
      return ids;
    }),
  };
  scene.tokens = Object.assign([], { get(id) { return this.find((t) => t.id === id); } });
  const tokenDoc = (src) => {
    const t = { ...structuredClone(src), id: nid("tok"), parent: scene };
    Object.defineProperty(t, "actor", { get: () => world.actors.get(t.actorId) ?? game.actors.get(t.actorId) ?? null });
    t.getFlag = (module, key) => t.flags?.[module]?.[key];
    t.delete = async () => scene.deleteEmbeddedDocuments("Token", [t.id]);
    return t;
  };
  scene.createEmbeddedDocuments = vi.fn(async (type, sources) => {
    if (fail.token) throw new Error("injected: creating the token failed");
    const docs = sources.map(tokenDoc);
    scene.tokens.push(...docs);
    world.created.tokens.push(...docs);
    return docs;
  });
  scene.deleteEmbeddedDocuments = vi.fn(async (type, ids) => {
    for (const id of ids) {
      const at = scene.tokens.findIndex((t) => t.id === id);
      if (at >= 0) { scene.tokens.splice(at, 1); world.deleted.tokens.push(id); }
    }
    return ids;
  });
  world.addToken = (src) => scene.createEmbeddedDocuments("Token", [src]).then((d) => d[0]);
  /** A dropped-weapon loot actor and token placed by hand (plain data, not through the module's own builders). */
  world.spawnDropped = async ({ weapon = docPistol({ rounds: 1 }), x = 300, y = 200, rounds = 1, flagged = true, keepWeapon = true } = {}) => {
    const [loot] = await globalThis.Actor.createDocuments([{
      name: `${weapon.name} (dropped)`, type: "loot", img: weapon.img, ownership: { default: 3 }, folder: "FOLD", // #4194: production files it through withActorFolder
      prototypeToken: { name: weapon.name, texture: { src: weapon.img }, disposition: 0, width: 1, height: 1, actorLink: true },
      flags: { [MODULE_ID]: { droppedWeapon: { ownerActorId: "gs", weaponId: weapon.id, weaponSlug: "flintlock-pistol" } } },
    }]);
    const source = weapon.toObject();
    delete source._id;
    source.system.equipped = { carryType: "worn", handsHeld: 0 };
    const round = { name: "Flintlock Pistol Rounds", type: "ammo", img: REAL.rounds.img, system: { baseItem: "rounds-flintlock-pistol", quantity: rounds, uses: { value: 1, max: 1 } } };
    await loot.createEmbeddedDocuments("Item", [...(keepWeapon ? [source] : []), ...(rounds ? [round] : [])]);
    const token = await world.addToken({
      name: loot.name, actorId: loot.id, actorLink: true, x, y, elevation: 0, width: 1, height: 1, disposition: 0, texture: { src: weapon.img },
      flags: flagged ? { [MODULE_ID]: { droppedWeapon: true } } : {},
    });
    return { loot, token };
  };
  return world;
}

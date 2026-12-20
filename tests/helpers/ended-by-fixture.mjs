// #2382: shared fixtures for the ended-by abilities (conditions held until an Escape, Interact actions or a timer end them). Every item
// comes from the REAL pf2e 8.7.2 creature files, read through tools/lib/pf2e-data-dir.mjs (a missing or wrong-version checkout fails loudly).
// Targets, combats and effects are hand-built stand-ins, in BOTH shapes (`live`):
//   - an action item's `slug` is null in the pack and set on a prepared item; `item.traits` is a Set live, `system.traits.value` an Array.
//   - `actor.itemTypes.effect` / `.condition` are Arrays; an effect's module flags are an object at `flags["pf2e-dungeon-crawl"]`, its
//     `system.duration` is `{ value, unit, expiry }` and its `system.rules` an Array; a condition's badge is `system.value.value`.
//   - `combat.combatants` is a Foundry Collection live, an Array in older fixtures; `actor.itemTypes.effect` stays an Array either way.
//   - `game.time.worldTime` is a number of seconds; a token's `elevation` is feet (0 on the ground).
// Not queried from a live world (no live Foundry in this session): the shapes above are the ones the module's own readers and the other
// fixtures (tests/helpers/ongoing-fixture.mjs) already rely on, which were read live for #2381.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { Collection, conditionItem } from "./ongoing-fixture.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./feat-execution-fixture.mjs";

export { Collection, conditionItem };
export const MODULE_ID = "pf2e-dungeon-crawl";
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);

/** [creature file under the packs dir, ability name, descriptionHash] for every shipped text, keyed by a short id. */
export const SOURCES = {
  hair: ["pathfinder-bestiary-2/korred.json", "Hair Snare", "0d85d236ce2b18"],
  ravenous: ["pathfinder-monster-core-2/urglid.json", "Ravenous Earthunholy", "12f00fb515b5b0"],
  amber: ["pathfinder-monster-core-2/sorvuth-ka.json", "Amber Strikes", "086e2fa9e71d15"],
  chalk: ["pathfinder-bestiary-3/living-graffiti-chalk.json", "Cone of Chalk", "10b04090539dea"],
  choke: ["pathfinder-monster-core-2/fuath.json", "Viscous Choke", "1b614f95f9d30f"],
  cookware: ["season-of-ghosts-bestiary/book-1-the-summer-that-never-was/animated-cookware-swarm.json", "Stick a Fork in It", "00ebf7f7b430bd"],
  silverware: ["pathfinder-monster-core-2/animated-silverware-swarm.json", "Stick a Fork in It", "13f427f5d032d4"],
  web: ["pathfinder-monster-core-2/ether-spider.json", "Web Burst", "131500300b4285"],
  hydraulic: ["pathfinder-monster-core/merfolk-wavecaller.json", "Hydraulic Asphyxiation", "088b98579fdd5d"],
  rootbound: ["feybound-bestiary/gathlain-wanderer.json", "Rootbound", "0df7b031b02693"],
  smother: ["pathfinder-monster-core/omox.json", "Smother", "0c03ca5c770500"],
  extract: ["pathfinder-monster-core-2/nymolus.json", "Extract Memory", "0d752c5c79d0b9"],
};

const files = new Map();
const fileOf = (rel) => {
  if (!files.has(rel)) files.set(rel, JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8")));
  return files.get(rel);
};
/** The real item (pack source shape). */
export const packItem = (id) => structuredClone(fileOf(SOURCES[id][0]).items.find((i) => i.name === SOURCES[id][1] && i.type === "action"));
/** A pack effect (bestiary-effects) by its file name. */
export const packEffect = (file) => JSON.parse(readFileSync(`${check.packsDir}/bestiary-effects/${file}`, "utf8"));

/** The item as the module reads it: the pack shape with an id, or the live shape (slug set, traits a Set). */
export function endedItem(id, { live = false, itemId = `eb-${id}` } = {}) {
  const item = { ...packItem(id), id: itemId, uuid: `Actor.src.Item.${itemId}`, slug: null };
  if (live) {
    item.slug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    item.traits = new Set(item.system.traits.value);
  }
  return item;
}

/** A live-shaped module effect carrying an endedBy record. */
export function endedEffect(record, { id = "eff1", name = "Hair Snare" } = {}) {
  const effect = { id, type: "effect", name, flags: { [MODULE_ID]: { endedBy: structuredClone(record) } }, system: { duration: { value: -1, unit: "unlimited", expiry: null, sustained: false }, rules: [] } };
  effect.setFlag = vi.fn(async (scope, key, value) => { effect.flags[scope] = { ...(effect.flags[scope] ?? {}), [key]: value }; return effect; });
  effect.update = vi.fn(async () => effect);
  effect.delete = vi.fn(async () => {});
  return effect;
}

/** A record with the plan's fields. */
export const baseRecord = (over = {}) => ({
  key: "ended-by|hair-snare|korred-0d85", sourceAbility: "Hair Snare", source: { combatantId: "src", actorId: "src", itemName: "Hair Snare" },
  escape: { dc: 21 }, interact: null, replaces: "ended-by|hair-snare|korred-0d85", grantedItemIds: [], airEffectId: null, outcome: "failure", ...over,
});

const DEGREE_INDEX = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };

function makeTarget({ id, gx, gy = 1, type = "character", live = false, disposition = 1, name = id, elevation = 0, player = false, traits = [], conditions: startWith = [] }) {
  const c = makeCombatant({ id, gx, gy, disposition, type });
  c.name = name;
  c.initiative = 5;
  c.token.elevation = elevation;
  if (player) c.getFlag = () => false;
  const actor = c.actor;
  actor.name = name;
  const conditions = new Map();
  const mk = (slug, value) => (live ? conditionItem(slug, value, `cond-${id}-${slug}`) : { id: `cond-${id}-${slug}`, slug, value, type: "condition" });
  actor.getCondition = (slug) => conditions.get(slug) ?? null;
  actor.increaseCondition = vi.fn(async (slug, { value = 1 } = {}) => {
    const cur = conditions.get(slug);
    const made = mk(slug, (cur?.value ?? 0) + value);
    conditions.set(slug, made);
    actor.itemTypes.condition = [...conditions.values()];
    return made;
  });
  actor.decreaseCondition = vi.fn(async (slug, { forceRemove = false } = {}) => {
    const cur = conditions.get(slug);
    if (!cur) return;
    if (forceRemove || (cur.value ?? 1) <= 1) conditions.delete(slug);
    else conditions.set(slug, mk(slug, cur.value - 1));
    actor.itemTypes.condition = [...conditions.values()];
  });
  actor.itemTypes.condition = [];
  actor.itemTypes.effect = [];
  actor.system.traits = { ...actor.system.traits, value: [...traits] };
  actor.abilities = { con: { mod: 1 } };
  if (live) actor.traits = new Set(traits);
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => !ids.includes(e.id));
    for (const [slug, cond] of [...conditions]) if (ids.includes(cond.id)) conditions.delete(slug);
    actor.itemTypes.condition = [...conditions.values()];
    return ids;
  });
  // #1350: `actor.conditions` as the module's live reader (actorHasCondition) iterates it: a Collection of condition items live, an Array of { slug } otherwise.
  let assigned = null; // a test may still assign `actor.conditions` itself (the escape tests do)
  Object.defineProperty(actor, "conditions", { configurable: true, get: () => assigned ?? (live ? new Collection([...conditions.values()]) : [...conditions.values()]), set: (v) => { assigned = v; } });
  for (const slug of startWith) { conditions.set(slug, mk(slug, null)); actor.itemTypes.condition = [...conditions.values()]; }
  c.setCondition = (slug, value = null) => { conditions.set(slug, mk(slug, value)); actor.itemTypes.condition = [...conditions.values()]; };
  return c;
}

function effectDoc({ name, flags, rules, id, system }) {
  const effect = { id, type: "effect", name, flags: structuredClone(flags ?? {}), system: { ...(system ?? {}), rules: rules ?? [], duration: system?.duration ?? { value: -1, unit: "unlimited", expiry: null, sustained: false } } };
  effect.setFlag = vi.fn(async (scope, key, value) => { effect.flags[scope] = { ...(effect.flags[scope] ?? {}), [key]: value }; return effect; });
  effect.delete = vi.fn(async () => {});
  effect.update = vi.fn(async (changes) => {
    for (const [path, value] of Object.entries(changes)) {
      const keys = path.split(".");
      const last = keys.pop();
      let at = effect;
      for (const k of keys) at = at[k] ??= {};
      at[last] = value;
    }
    return effect;
  });
  return effect;
}

/**
 * ability: a SOURCES key; foes: [{ id, gx, gy, elevation, player }]; degrees: { [foeId]: degree name } the scripted save result (any save).
 * `live` switches to the live shapes. `saved` records every save rolled ({ target, stat, dc }), `created` every effect created.
 */
export function endedBoard({ ability, live = false, foes = [{ id: "foe", gx: 1 }], degrees = {}, actions = 3, now = 1000, picks = [], itemOver = null, srcElevation = 0 } = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.userId = "u1";
  // the system's own Effect: Remaining Air, as createRemainingAir reads it (an index entry, then the document's toObject)
  globalThis.game.packs = { get: (id) => (id === "pf2e.other-effects" ? { index: [{ name: "Effect: Remaining Air", _id: "air1" }], getDocument: async () => ({ toObject: () => ({ _id: "air1", name: "Effect: Remaining Air", type: "effect", system: { badge: { type: "counter", value: 0 }, rules: [], duration: { value: -1, unit: "unlimited" } }, flags: {} }) }) } : undefined) };
  globalThis.game.time.worldTime = now;
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = /^\d+$/.test(this.f) ? Number(this.f) : 3; return this; } async toMessage() {} };
  const item = endedItem(ability, { live });
  item.update = vi.fn(async (changes) => { if ("system.frequency.value" in changes) item.system.frequency.value = changes["system.frequency.value"]; });
  item.toMessage = vi.fn(async () => {});
  if (itemOver) itemOver(item);
  const src = makeCombatant({ id: "src", gx: 0, gy: 1, disposition: -1, action: [item] });
  src.name = "Source";
  src.initiative = 20;
  src.token.elevation = srcElevation;
  src.actor.name = "Source";
  src.actor.items = [item];
  src.actor.system.details = { level: { value: 9 } };
  src.actor.level = 9;
  src.actor.itemTypes.effect = [];
  const outcomes = { ...degrees };
  const created = [];
  const saved = [];
  const targets = foes.map((f) => {
    const c = makeTarget({ ...f, live });
    const actor = c.actor;
    const stat = (name) => ({ dc: { value: 20 }, roll: vi.fn(async (args) => {
      const d = outcomes[c.id] ?? "failure";
      saved.push({ target: c.id, stat: name, dc: args?.dc?.value ?? null });
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: d } } } });
      return { total: 20, dice: [{ total: 10 }], degreeOfSuccess: DEGREE_INDEX[d] };
    }) });
    actor.saves = { reflex: stat("reflex"), fortitude: stat("fortitude"), will: stat("will") };
    actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => {
      const doc = effectDoc({ name: s.name, flags: s.flags, rules: s.system?.rules, id: `new-${c.id}-${created.length}`, system: s.system });
      doc.parent = actor;
      doc.actor = actor;
      created.push({ target: c.id, source: s, doc });
      actor.itemTypes.effect = [...actor.itemTypes.effect, doc];
      return doc;
    }));
    actor.update = vi.fn(async () => {});
    actor.getRollData = () => ({});
    return c;
  });
  const combat = makeCombat(src, targets, { picks, actionsRemaining: actions, width: 40 });
  const everyone = [src, ...targets];
  combat.turns = everyone;
  combat.combatants = live ? new Collection(everyone) : everyone;
  installTemplates(combat);
  return { combat, src, actor: src.actor, item, targets, created, saved, setDegree: (id, d) => { outcomes[id] = d; }, byId: (id) => targets.find((t) => t.id === id), effectOn: (id) => targets.find((t) => t.id === id)?.actor.itemTypes.effect ?? [] };
}

/** A scene whose created cone templates are real shapes (90 degrees, `distance` feet), as the area-save wiring tests use. */
function installTemplates(combat) {
  const CELL = 100;
  const templates = new Map();
  combat.scene.createEmbeddedDocuments = vi.fn(async (_type, data) => data.map((d, i) => {
    const id = `t${templates.size + i}`;
    templates.set(id, d);
    return { id };
  }));
  combat.scene.deleteEmbeddedDocuments = vi.fn(async () => {});
  globalThis.game.scenes = { viewed: { id: combat.scene.id } };
  globalThis.canvas = {
    templates: {
      get: (id) => {
        const d = templates.get(id);
        if (!d) return undefined;
        const reach = (d.distance / 5) * CELL;
        return { shape: { contains: (dx, dy) => {
          const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
          const delta = Math.abs(((angle - d.direction + 540) % 360) - 180);
          return Math.hypot(dx, dy) <= reach && delta <= d.angle / 2;
        } } };
      },
    },
  };
}

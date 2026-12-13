// #2266: shared fixtures for the Warden of Oceans and Rivers (All Are One). The actor's items and the effect are the REAL pf2e 8.7.2 pack
// documents, read through tools/lib/pf2e-data-dir.mjs (a missing or wrong-version checkout fails loudly).
//
// Live shapes (checked against pf2e 8.7.2 /srv/foundry/data/Data/systems/pf2e/pf2e.mjs, the pack and a READ-ONLY live query of the world, 2026-12-13):
//   - the Warden is NOT on the live world, so its prepared Tentacle traits and `actor.flags.system.bioluminescentMaelstrom.radius` are UNVERIFIED-LIVE;
//     the shapes below were read from another NPC on the same world: a melee item's `system.traits.value` is an Array (`item.traits` a Set),
//     `item.slug` is null while the roll option `item:slug:<sluggified name>` exists, and an action's `system.frequency` is `{ value: Number, max, per }`.
//   - the pack effect has no `_stats` and no flags, so an effect the module makes from `toObject()` carries NO compendium source: only the module's own
//     `gatedSelfEffect` flag identifies it. A GM-dropped effect has `_stats.compendiumSource` / `sourceId` / `flags.core.sourceId`.
//   - the prepared reach: ItemAlteration `traits` mode add calls addOrUpgradeTrait (pf2e.mjs 3210..3246), which keeps the larger of two `reach-N`.
//   - roll options: RollOptionRuleElement `count: true` (pf2e.mjs 45969 schema, `#o` ~46075) sets `<option>:1` for the first instance and, for each
//     further instance, deletes `<option>:<n>` and sets `<option>:<n+1>`; the bare option is NEVER set.
//   - Predicate (pf2e.mjs 3822..3880): a string is `set.has`; `{ gte: [a, b] }` reads a numeric operand either as a number or as the values of
//     the set's `a:<n>` entries; `{ not: x }` negates.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./feat-execution-fixture.mjs";

export { turnState, MODULE_ID };

const { packsDir } = requirePf2eDataDir();
const read = (rel) => JSON.parse(readFileSync(`${packsDir}/${rel}`, "utf8"));
export const WARDEN = read("howl-of-the-wild-bestiary/warden-of-oceans-and-rivers.json");
export const AAO_EFFECT = read("bestiary-effects/effect-all-are-one.json");
export const AAO_EFFECT_UUID = `Compendium.pf2e.bestiary-effects.Item.${AAO_EFFECT._id}`;

const packItem = (name) => WARDEN.items.find((i) => i.name === name);
const sluggify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

// ---- the system's own rules, ported to evaluate the pack Tentacle's ItemAlteration predicates ----

/** pf2e Predicate (pf2e.mjs 3833..3865) over a Set of roll options. */
export function predicateHolds(predicate, options) {
  const set = options instanceof Set ? options : new Set(options);
  const one = (s) => {
    if (typeof s === "string") return set.has(s);
    const [op, operands] = Object.entries(s)[0];
    if (op === "not") return !one(operands);
    const values = (v) => {
      if (!Number.isNaN(Number(v))) return [Number(v)];
      const re = new RegExp(String.raw`^${v}:([^:]+)$`);
      const found = [...set].map((o) => Number(re.exec(o)?.[1] || NaN)).filter((n) => !Number.isNaN(n));
      return found.length > 0 ? found : [NaN];
    };
    const [a, b] = [values(operands[0]), values(operands[1])];
    if (op === "gte") return a.some((x) => b.every((y) => x >= y));
    throw new Error(`unported predicate operator ${op}`);
  };
  return predicate.every(one);
}

/** RollOption `count: true` (pf2e.mjs `#o`): the actor's roll options after each live instance of `effects` ran, in order. */
export function countedRollOptions(effects) {
  const options = new Set();
  for (const effect of effects) {
    for (const rule of effect.system?.rules ?? []) {
      if (rule.key !== "RollOption" || rule.count !== true) continue;
      const hit = [...options].map((key) => ({ key, count: Number(new RegExp(`^${rule.option}:(\\d+)$`).exec(key)?.[1]) || 0 })).find((x) => !!x.count);
      if (hit) { options.delete(hit.key); options.add(`${rule.option}:${hit.count + 1}`); } else options.add(`${rule.option}:1`);
    }
  }
  return options;
}

/** addOrUpgradeTrait for a `reach-N` trait (pf2e.mjs 3238..3246): replaces a lesser reach, keeps a greater one. */
function addReach(traits, trait) {
  const existing = traits.find((t) => /^reach-\d+$/.test(t));
  if (!existing) { traits.push(trait); return; }
  if (Number(trait.slice(6)) > Number(existing.slice(6))) traits.splice(traits.indexOf(existing), 1, trait);
}

/** The Tentacle's prepared `system.traits.value`: its source traits plus every ItemAlteration (in rule order) whose predicate holds for the
 * actor's counted roll options and the item's own `item:slug:<name>`. */
export function preparedTentacleTraits(source, effects) {
  const options = new Set([...countedRollOptions(effects), `item:slug:${sluggify(source.name)}`]);
  const traits = [...source.system.traits.value];
  for (const rule of source.system.rules) {
    if (rule.key === "ItemAlteration" && rule.property === "traits" && rule.mode === "add" && predicateHolds(rule.predicate ?? [], options)) addReach(traits, rule.value);
  }
  return traits;
}

/** The pack effect as the `fromUuid` document the module reads: `toObject()` gives the pack source. */
export function effectDoc() {
  return { slug: "effect-all-are-one", name: AAO_EFFECT.name, toObject: () => structuredClone(AAO_EFFECT) };
}

const itemFor = (name, id, { live = false } = {}) => {
  const base = structuredClone(packItem(name));
  // live: a prepared item has `frequency.value` (the use counter, = max); the compendium source has only max/per.
  if (live && base.system.frequency) base.system.frequency.value = base.system.frequency.max;
  return {
    ...base, id, uuid: `Actor.warden.Item.${id}`, slug: live ? sluggify(name) : null,
    update: vi.fn(async function (changes) { if ("system.frequency.value" in changes) this.system.frequency.value = changes["system.frequency.value"]; }),
    toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
  };
};

/**
 * The Warden at (0,1) with her real All Are One, Tentacle, Horned Crown and Bioluminescent Maelstrom, one foe at `foes[].gx`. Every effect created or
 * deleted on her re-prepares the Tentacle's traits (`preparedTentacleTraits`), the way the system re-runs its ItemAlterations. `effects`: effects
 * already on her, each `{ ...effect fields }` (for the stack count: use `aaoEffect()`).
 */
export function wardenSetup({ actions = 3, picks = [], live = false, effects = [], foes = [{ id: "foe", gx: 1 }], aao = null, round = 1 } = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.userId = "u1";
  const docs = { [AAO_EFFECT_UUID]: effectDoc() };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 1; return this; } };

  const aaoItem = aao ?? itemFor("All Are One", "aao1", { live });
  const maelstrom = itemFor("Bioluminescent Maelstrom", "bm1", { live });
  const tentacleSource = structuredClone(packItem("Tentacle"));
  const crownSource = structuredClone(packItem("Horned Crown"));
  const meleeDoc = (source) => ({ ...structuredClone(source), id: source._id, uuid: `Actor.warden.Item.${source._id}`, slug: null, isMelee: true, isRanged: false });
  const tentacle = meleeDoc(tentacleSource);
  const crown = meleeDoc(crownSource);
  if (live) for (const m of [tentacle, crown]) m.traits = new Set(m.system.traits.value);

  const warden = makeCombatant({ id: "warden", gx: 0, gy: 1, disposition: -1, action: [aaoItem, maelstrom], actions: [], effect: effects });
  warden.name = "Warden of Oceans and Rivers";
  warden.initiative = 15;
  const actor = warden.actor;
  actor.name = warden.name;
  actor.system.details = { level: { value: 22 } };
  actor.items = [tentacle, crown, aaoItem, maelstrom];
  actor.itemTypes.melee = [tentacle, crown];
  actor.flags = {};
  const prepare = () => {
    tentacle.system.traits.value = preparedTentacleTraits(tentacleSource, actor.itemTypes.effect);
    if (live) tentacle.traits = new Set(tentacle.system.traits.value);
  };
  prepare();
  let next = 0;
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => {
    const doc = { ...structuredClone(s), id: `fx${next++}`, slug: s.system?.slug ?? null };
    actor.itemTypes.effect.push(doc);
    prepare();
    return doc;
  }));
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    for (const id of ids) {
      const at = actor.itemTypes.effect.findIndex((e) => e.id === id);
      if (at >= 0) actor.itemTypes.effect.splice(at, 1);
    }
    prepare();
  });

  const foeCombatants = foes.map((f) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: f.gy ?? 1, disposition: 1, type: f.type ?? "character" });
    c.initiative = 5;
    c.name = f.id;
    c.actor.name = f.id;
    c.actor.system.attributes.hp = { value: 100, max: 100, temp: 0 };
    c.actor.attributes = { hp: { value: 100, temp: 0 }, resistances: [], immunities: [] };
    return c;
  });
  const combat = makeCombat(warden, foeCombatants, { picks, actionsRemaining: actions, mapIncrement: 0, width: 12 });
  combat.turns = [warden, ...foeCombatants];
  combat.round = round;
  return { combat, warden, actor, foes: foeCombatants, items: { aao: aaoItem, maelstrom, tentacle, crown }, tentacleSource, prepare };
}

/** An All Are One effect already on the warden, in one of the shapes an effect has live: made by the module (`flag`: only its own flag, no source),
 * dropped by a GM (`sourceId`, `compendiumSource`, `coreSourceId`), or a same-named effect from somewhere else (`foreign`). */
export function aaoEffect(id, shape = "flag") {
  const base = { id, name: AAO_EFFECT.name, slug: "effect-all-are-one", type: "effect", system: structuredClone(AAO_EFFECT.system), flags: {}, delete: vi.fn(async () => {}) };
  if (shape === "flag") base.flags = { [MODULE_ID]: { gatedSelfEffect: "all-are-one" } };
  else if (shape === "sourceId") base.sourceId = AAO_EFFECT_UUID;
  else if (shape === "compendiumSource") base._stats = { compendiumSource: AAO_EFFECT_UUID };
  else if (shape === "coreSourceId") base.flags = { core: { sourceId: AAO_EFFECT_UUID } };
  else if (shape === "foreign") { base.sourceId = "Compendium.pf2e.equipment-effects.Item.OtherOtherOther1"; }
  else throw new Error(`unknown effect shape ${shape}`);
  return base;
}

/** Persists `pick` as the turn's pick and returns the pending turn (the way the model's choice reaches the real builder). */
export async function pending(api, s, pick) {
  if (pick) turnState(s.combat).maneuverPicks = [pick];
  return api.getPendingAgentTurn(s.combat);
}

export { G } from "./feat-execution-fixture.mjs";

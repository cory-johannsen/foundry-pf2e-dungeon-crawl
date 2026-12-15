// #2360: a stand-in for pf2e's AC and save statistics that REALLY computes `value` / `mod` from `modifiers`, built from the
// pf2e 8.7.2 source (pf2e.mjs): `applyStackingRules` (~41105: an untyped modifier always counts and is added; a typed bonus
// counts only when it is the highest of its type, a typed penalty only when it is the lowest; an `ability` modifier is kept
// once), the `StatisticModifier` constructor (modifiers sharing a slug keep the larger absolute value, ~41113),
// `StatisticDifficultyClass.value` (10 + total, ~15150) and `StatisticCheck.mod` (the total of the check modifiers).
// A fixed-number double would hide the circumstance/untyped difference this ticket turns on.
//
// The actor reads its statistics from its `itemTypes.effect` items on every access (pf2e re-prepares them when an item
// changes), turning each `FlatModifier` rule whose `selector` names the statistic into a `Modifier` whose `slug` is
// `rule.slug ?? sluggify(item.name)` (FlatModifierRuleElement.beforePrepareData, ~45290).

export const MODULE_ID = "pf2e-dungeon-crawl";

/** A foundry Collection: a Map whose iterator yields the VALUES, plus `contents`. */
export class Collection extends Map {
  [Symbol.iterator]() { return this.values(); }
  get contents() { return Array.from(this.values()); }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
  map(fn) { return this.contents.map(fn); }
  some(fn) { return this.contents.some(fn); }
}

export const sluggify = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** pf2e's Modifier fields the module reads: slug, label, modifier, type, enabled, ignored (+ force, kind). */
export function modifier({ slug, label, modifier: value, type = "untyped", force = false, ignored = false }) {
  return { slug, label: label ?? slug, modifier: value, type, enabled: true, ignored, force, kind: value >= 0 && !["ability", "untyped"].includes(type) ? "bonus" : value < 0 && type !== "ability" ? "penalty" : "modifier" };
}

const HIGHER_BONUS = (a, b) => a.modifier >= b.modifier;
const LOWER_PENALTY = (a, b) => a.modifier <= b.modifier;
function applyStacking(slots, mod, better) {
  const held = slots[mod.type];
  if (held === undefined) { mod.enabled = true; slots[mod.type] = mod; return mod.modifier; }
  if (better(mod, held)) { held.enabled = false; mod.enabled = true; slots[mod.type] = mod; return mod.modifier - held.modifier; }
  mod.enabled = false;
  return 0;
}

/** pf2e's `applyStackingRules`: mutates `enabled` / `ignored` on the (cloned) modifiers and returns the total. */
export function applyStackingRules(mods) {
  let total = 0;
  const bonuses = {};
  const penalties = {};
  const abilities = mods.filter((m) => m.type === "ability" && !m.ignored);
  const best = abilities.reduce((acc, m) => (acc === null || m.force ? m : acc.force ? acc : m.modifier > acc.modifier ? m : acc), null);
  for (const m of abilities) m.ignored = m !== best;
  for (const m of mods) {
    if (m.ignored) m.enabled = false;
    else if (m.type === "untyped") { m.enabled = true; total += m.modifier; }
    else if (m.modifier < 0) total += applyStacking(penalties, m, LOWER_PENALTY);
    else total += applyStacking(bonuses, m, HIGHER_BONUS);
  }
  return total;
}

/** `new StatisticModifier(slug, mods).modifiers / .totalModifier`: slug de-duplication, then stacking, on clones. */
export function computeModifiers(mods) {
  const bySlug = {};
  for (const m of mods.map((x) => ({ ...x }))) {
    if (!bySlug[m.slug]?.enabled || Math.abs(m.modifier) > Math.abs(bySlug[m.slug].modifier)) bySlug[m.slug] = m;
  }
  const list = Object.values(bySlug);
  const total = applyStackingRules(list);
  return { modifiers: list, total };
}

/** The statistic of an AC (a StatisticDifficultyClass: `value`, `modifiers`) from its modifier list. */
export function acStatistic(mods) {
  const { modifiers, total } = computeModifiers(mods);
  return { value: 10 + total, modifiers };
}
/** The statistic of a save (a Statistic: `mod`, `check.modifiers`, `dc.value`). */
export function saveStatistic(mods) {
  const { modifiers, total } = computeModifiers(mods);
  return { mod: total, check: { mod: total, modifiers }, dc: { value: 10 + total, modifiers } };
}

const SAVES = ["fortitude", "reflex", "will"];
const domainsOf = (key) => (key === "ac" ? ["ac", "all"] : [key, "saving-throw", "all"]);

/** An effect/equipment item with the live shape: id, name, type, slug getter, flags, system.rules/slug, parent, update/delete. */
export function makeItem(actor, source) {
  const item = {
    id: source._id ?? source.id ?? `item-${actor.items.size + 1}`,
    name: source.name, type: source.type ?? "effect", img: source.img,
    flags: structuredClone(source.flags ?? {}), system: structuredClone(source.system ?? {}), parent: actor,
    get slug() { return item.system.slug ?? sluggify(item.name); },
  };
  item.update = async (changes) => { applyChanges(item, changes); };
  item.delete = async () => { actor.items.delete(item.id); };
  return item;
}
function applyChanges(target, changes) {
  for (const [path, value] of Object.entries(changes)) {
    if (path === "_id") continue;
    const keys = path.split(".");
    let node = target;
    for (const k of keys.slice(0, -1)) node = node[k] ??= {};
    node[keys.at(-1)] = structuredClone(value);
  }
}

/**
 * A prepared creature actor of the live shape. `ac` is the base AC, `saves` the base save modifiers; `mods` are extra
 * modifiers per statistic (`{ ac: [modifier({...})] }`). Effects (items of type effect) feed `FlatModifier` rules in.
 * `items` is a Collection and `itemTypes.effect` an Array (live shape); `statuses` a Set; `flags` behind getFlag/setFlag.
 */
export function makeStatActor({ id, name = id, ac = 20, saves = { fortitude: 10, reflex: 10, will: 10 }, mods = {}, hp = 50, flags = {}, statuses = [], type = "npc" } = {}) {
  const actor = {
    id, name, type, uuid: `Actor.${id}`, flags, statuses: new Set(statuses), items: new Collection(),
    system: { attributes: { hp: { value: hp, max: Math.max(hp, 1) } } },
    getFlag: (m, k) => (m === MODULE_ID ? actor.flags[k] : undefined),
    setFlag: async (m, k, v) => { if (m === MODULE_ID) actor.flags[k] = structuredClone(v); },
    unsetFlag: async (m, k) => { if (m === MODULE_ID) delete actor.flags[k]; },
    get itemTypes() { return { effect: actor.items.contents.filter((i) => i.type === "effect") }; },
    createEmbeddedDocuments: async (_t, docs) => docs.map((d) => { const item = makeItem(actor, { ...d, _id: d._id ?? `fx${++made}` }); actor.items.set(item.id, item); return item; }),
    updateEmbeddedDocuments: async (_t, updates) => updates.map((u) => { const item = actor.items.get(u._id); applyChanges(item, u); return item; }),
    deleteEmbeddedDocuments: async (_t, ids) => { for (const i of ids) actor.items.delete(i); return ids; },
  };
  const rulesModifiers = (key) => actor.itemTypes.effect.flatMap((fx) => (fx.system.rules ?? [])
    .filter((r) => r.key === "FlatModifier" && [].concat(r.selector).some((s) => domainsOf(key).includes(s)))
    .map((r) => modifier({ slug: r.slug ?? sluggify(fx.name), label: fx.name, modifier: Number(r.value) || 0, type: r.type ?? "untyped" })));
  Object.defineProperty(actor, "armorClass", { enumerable: true, get: () => acStatistic([modifier({ slug: "base", modifier: ac - 10 }), ...(mods.ac ?? []), ...rulesModifiers("ac")]) });
  actor.saves = {};
  for (const s of SAVES) Object.defineProperty(actor.saves, s, { enumerable: true, get: () => saveStatistic([modifier({ slug: "base", modifier: saves[s] }), ...(mods[s] ?? []), ...rulesModifiers(s)]) });
  actor.mods = mods;
  return actor;
}
let made = 0;

/** The compendium/source shape: no prepared statistics, only `system.attributes.ac.value` and `system.saves.<s>.value`. */
export function makePlainActor({ id, name = id, ac = 20, saves = { fortitude: 10, reflex: 10, will: 10 }, hp = 50, flags = {} } = {}) {
  return {
    id, name, flags, statuses: new Set(), items: [], itemTypes: { effect: [] },
    system: { attributes: { ac: { value: ac }, hp: { value: hp, max: hp } }, saves: Object.fromEntries(SAVES.map((s) => [s, { value: saves[s] }])) },
    getFlag: (m, k) => (m === MODULE_ID ? flags[k] : undefined),
  };
}

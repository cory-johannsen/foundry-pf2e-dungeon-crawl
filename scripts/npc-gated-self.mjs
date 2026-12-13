/**
 * #1744: the NPC self abilities gated by an item, coins or the scene (Swig, Silver Sustenance, Rebuild, Wallow,
 * Jury-Rig). The reviewed table (data/npc-gated-self-abilities.json) pins each item to its text by
 * `descriptionHash`; a changed text disables its entry. Each entry names the gate (an inventory item by slug and
 * type, a coin amount, a terrain Region kind within some squares, or none), whether the gate is consumed on use,
 * and what the ability does: a linked effect (`effectUuid`), a heal (`heal`), or Wallow's terrain-dependent
 * temporary Hit Points (`amounts`). This file is the pure half: table validation and matching, gate evaluation
 * against injected facts, and Wallow's amounts. The Foundry half (reading the facts, the candidates, creating
 * the effects, consuming the gate) is dungeon-combat.mjs's.
 *
 * Pure: no Foundry globals except `fetch` in the loader.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { linkedEffectSourceOf } from "./linked-effect.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Flag the family writes on every effect it creates (under flags.pf2e-dungeon-crawl). It is NOT `agentSelfEffect`:
 * the combat-end sweep must not remove a 1 minute bonus early (#1249). The value is the entry's `abilitySlug`. */
export const GATED_SELF_FLAG = "gatedSelfEffect";

/** The gate kinds the executor can run: item and coins (Swig, Silver Sustenance, Task 2), terrain (Rebuild) and none
 * (Wallow, Jury-Rig, Task 3). An entry is offered only when its gate kind is wired AND its gate holds. */
export const WIRED_GATE_KINDS = Object.freeze(["item", "coins", "terrain", "none"]);

/** True when the executor can run `entry` (its gate kind is in WIRED_GATE_KINDS). */
export function entryWired(entry) {
  return WIRED_GATE_KINDS.includes(entry?.gate?.kind);
}

/** Items deliberately without an entry, with the reason. Counts are the real pf2e 8.7.2 texts (distinct
 * descriptions) and rows (npc actors carrying one) in tests/fixtures/npc-gated-self-slice.json. */
export const LEFT_OUT = Object.freeze([
  { name: "Water Healing", texts: 5, rows: 7, reason: "out-of-combat recovery (a naiad soaking in her body of water heals every 10 minutes); a round is 6 seconds, so a combat never reaches the first tick, and the text carries no use that matters in a fight" },
  { name: "Unbelievable Connection", texts: 1, rows: 1, reason: "an enemy skill check against a Will DC with a stupefied/off-guard rider, owned by #1761 (NPC enemy skill checks and debuffs), not a gated self ability" },
  { name: "Drain Light", texts: 1, rows: 1, reason: "a spell attack to counteract a light source within 30 feet whose success heals the shimmerthief: an enemy counteract, owned by #1761" },
  { name: "Wallow (Magnegor)", texts: 1, rows: 1, reason: "a different ability sharing the name: a 3-action move that rolls over foes for 4d10 damage; nothing in common with the war pig's Wallow, and no entry matches its hash" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const DICE_RE = /^[1-9][0-9]*d[1-9][0-9]*$/;
const EFFECT_UUID_RE = /^Compendium\.pf2e\.(?:bestiary|feat|equipment|other)-effects\.Item\.[A-Za-z0-9]{16}$/;
const GATE_KINDS = ["item", "coins", "terrain", "none"];
const COINS = ["pp", "gp", "sp", "cp"];
const PERSISTENT_TYPES = ["acid", "fire", "mental", "bleed", "poison", "cold", "electricity"];

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};
const slugList = (v) => Array.isArray(v) && v.length > 0 && v.every((s) => SLUG_RE.test(String(s)));

function gateProblems(g) {
  const p = [];
  if (!isObj(g)) return ["gate must be an object"];
  if (!GATE_KINDS.includes(g.kind)) return [`gate: kind must be one of ${GATE_KINDS.join("/")}`];
  if (g.kind === "item") {
    noExtra(g, ["kind", "itemSlug", "itemType"], "gate", p);
    if (!SLUG_RE.test(String(g.itemSlug))) p.push("gate: itemSlug must be a slug");
    if (!SLUG_RE.test(String(g.itemType))) p.push("gate: itemType must be an item type");
  } else if (g.kind === "coins") {
    noExtra(g, ["kind", "coin", "amount"], "gate", p);
    if (!COINS.includes(g.coin)) p.push(`gate: coin must be one of ${COINS.join("/")}`);
    if (!posInt(g.amount)) p.push("gate: amount must be a positive integer");
  } else if (g.kind === "terrain") {
    noExtra(g, ["kind", "regionKinds", "withinSquares"], "gate", p);
    if (!slugList(g.regionKinds)) p.push("gate: regionKinds must be a non-empty list of Region kinds");
    if (!(Number.isInteger(g.withinSquares) && g.withinSquares >= 0)) p.push("gate: withinSquares must be a non-negative integer");
  } else noExtra(g, ["kind"], "gate", p);
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "abilitySlug", "descriptionHash", "cost", "gate", "consumes", "effectUuid", "heal", "amounts", "enhancedWhen", "enhancedDcReduction", "persistentRecovery", "immunityMinutes", "stance", "stacks", "heldBy", "reviewer", "fixture"], "entry", p);
  if (!/^gated-self\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be gated-self|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!SLUG_RE.test(String(e.abilitySlug))) p.push("abilitySlug must be a slug");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  p.push(...gateProblems(e.gate));
  if (e.consumes !== undefined) {
    if (e.consumes !== true) p.push("consumes, when present, must be true");
    else if (!["item", "coins"].includes(e.gate?.kind)) p.push("consumes needs an item or coins gate");
  }
  if (e.effectUuid !== undefined && !EFFECT_UUID_RE.test(String(e.effectUuid))) p.push("effectUuid must be a Compendium.pf2e.<bestiary|feat|equipment|other>-effects item link by id");
  if (e.heal !== undefined && !DICE_RE.test(String(e.heal))) p.push("heal must be a dice formula like 1d6");
  if (e.amounts !== undefined) {
    if (!isObj(e.amounts) || !DICE_RE.test(String(e.amounts.base)) || !DICE_RE.test(String(e.amounts.enhanced))) p.push("amounts must be { base, enhanced } dice formulas");
    else noExtra(e.amounts, ["base", "enhanced"], "amounts", p);
    const w = e.enhancedWhen;
    if (!isObj(w) || !slugList(w.terrain) || !slugList(w.roomTags)) p.push("amounts needs enhancedWhen { terrain, roomTags } (non-empty slug lists)");
    else noExtra(w, ["terrain", "roomTags"], "enhancedWhen", p);
  } else if (e.enhancedWhen !== undefined || e.enhancedDcReduction !== undefined) p.push("enhancedWhen and enhancedDcReduction need amounts");
  if (e.enhancedDcReduction !== undefined && !posInt(e.enhancedDcReduction)) p.push("enhancedDcReduction must be a positive integer");
  if (e.persistentRecovery !== undefined) {
    const r = e.persistentRecovery;
    if (!isObj(r) || !Array.isArray(r.types) || !r.types.length || !r.types.every((t) => PERSISTENT_TYPES.includes(t)) || !posInt(r.count)) p.push("persistentRecovery must be { types, count }");
  }
  if (e.immunityMinutes !== undefined && !posInt(e.immunityMinutes)) p.push("immunityMinutes must be a positive integer");
  // #2272: a stance (Asp Stance): entering ends any other stance, and it is not offered while its own effect lives.
  if (e.stance !== undefined && e.stance !== true) p.push("stance, when present, must be true");
  if (e.stance === true && e.effectUuid === undefined) p.push("stance needs an effectUuid");
  // #2266: a stacking effect (All Are One): each use adds one more effect, up to `max` live ones.
  if (e.stacks !== undefined) {
    const k = e.stacks;
    if (!isObj(k) || !posInt(k.max) || !posInt(k.feetPerStack) || !isStr(k.widens) || (k.note !== undefined && !isStr(k.note))) p.push("stacks must be { max, feetPerStack, widens, note? } (positive integers, text)");
    else noExtra(k, ["max", "feetPerStack", "widens", "note"], "stacks", p);
    if (e.effectUuid === undefined) p.push("stacks needs an effectUuid");
    if (e.stance === true) p.push("stacks cannot be combined with stance");
  }
  if (e.effectUuid === undefined && e.heal === undefined && e.amounts === undefined) p.push("an entry needs an effectUuid, a heal or amounts");
  if (e.heldBy !== undefined && !(Array.isArray(e.heldBy) && e.heldBy.length && e.heldBy.every(isStr))) p.push("heldBy must be a non-empty list of actor names");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the
 * rest still load. Mirrors data/schema/npc-gated-self-abilities.schema.json. With `options.effectRules(uuid) ->
 * rules | null` (tests and the audit, which can read the packs; the runtime loader cannot) each linked effect
 * must resolve to a rules array. */
export function validateGatedTable(raw, options = {}) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (typeof options.effectRules === "function" && !bad.length && e.effectUuid && !Array.isArray(options.effectRules(e.effectUuid))) bad.push("effectUuid does not resolve to an effect with rules");
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    keys.add(e.key);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no table ability is
 * offered); failures are not cached. */
export async function loadGatedTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-gated-self-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateGatedTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1744: skipping gated-self table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1744: gated-self table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadGatedTable` has resolved. */
export function getGatedTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setGatedTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function gatedEntryFor(item, table = getGatedTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

const FAIL = (reason) => ({ ok: false, reason });

/**
 * Whether `entry`'s gate holds against injected facts: `{ items: [{ name, slug, type, quantity }], coinsSp,
 * terrainKinds: Set | null, roomTags: string[] }`. Facts the caller could not read are `null` (or missing) and
 * FAIL the gate that needs them; a `none` gate needs no facts. Result `{ ok: true }` or `{ ok: false, reason }`.
 */
export function evaluateGate(entry, facts) {
  const g = entry?.gate;
  if (!g) return FAIL("no gate");
  // An entry with an immunity window (Jury-Rig) is unavailable while the actor is inside one.
  if (entry.immunityMinutes && facts?.immune === true) return FAIL("inside its immunity window");
  // #2272: a stance entry is not offered while the actor is already in that very stance (its own effect is live).
  if (entry.stance === true && facts?.stanceLive === true) return FAIL("already in this stance");
  // #2266: a stacking entry is not offered at its cap; a count that could not be read fails closed.
  if (entry.stacks) {
    const live = facts?.stacks;
    if (typeof live !== "number" || !Number.isFinite(live)) return FAIL("unreadable stack count");
    if (live >= entry.stacks.max) return FAIL(`already at ${entry.stacks.max} stacks`);
  }
  switch (g.kind) {
    case "none": return { ok: true };
    case "item": {
      const items = facts?.items;
      if (!Array.isArray(items)) return FAIL(`unreadable inventory (needs a ${g.itemSlug})`);
      const held = items.some((i) => i && (i.slug ?? null) === g.itemSlug && i.type === g.itemType && Number(i.quantity) > 0);
      return held ? { ok: true } : FAIL(`no ${g.itemSlug} among the actor's items`);
    }
    case "coins": {
      const have = facts?.coinsSp;
      if (typeof have !== "number" || !Number.isFinite(have)) return FAIL(`unreadable coins (needs ${g.amount} ${g.coin})`);
      return have >= g.amount ? { ok: true } : FAIL(`needs ${g.amount} ${g.coin}, has ${have}`);
    }
    case "terrain": {
      const kinds = facts?.terrainKinds;
      if (!(kinds instanceof Set)) return FAIL("unreadable terrain");
      return g.regionKinds.some((k) => kinds.has(k)) ? { ok: true } : FAIL(`no ${g.regionKinds.join(" or ")} Region within ${g.withinSquares} square${g.withinSquares === 1 ? "" : "s"}`);
    }
    default: return FAIL("unknown gate kind");
  }
}

/**
 * Wallow's amounts for the creature's surroundings: `{ formula, dcReduction }`. The enhanced tier (2d8 and the
 * flat-check DC reduced) applies when the creature's own Region kinds include one of `enhancedWhen.terrain` or its
 * room carries one of `enhancedWhen.roomTags`; an unreadable terrain result counts as no terrain (the base tier
 * is the safe reading; the room tags are read separately). Null for an entry without `amounts`.
 */
export function wallowAmounts(entry, facts) {
  if (!entry?.amounts || !entry.enhancedWhen) return null;
  const kinds = facts?.terrainKinds instanceof Set ? facts.terrainKinds : new Set();
  const tags = Array.isArray(facts?.roomTags) ? facts.roomTags : [];
  const enhanced = entry.enhancedWhen.terrain.some((k) => kinds.has(k)) || entry.enhancedWhen.roomTags.some((t) => tags.includes(t));
  return enhanced
    ? { formula: entry.amounts.enhanced, dcReduction: entry.enhancedDcReduction ?? 0 }
    : { formula: entry.amounts.base, dcReduction: 0 };
}

/** The room tags a token's `flags.pf2e-dungeon-crawl.terrain` carries (#1393 writes the string "mud" for a swamp
 * room; a list is accepted too): lower-case strings, [] for anything else. */
export function roomTagsFromFlag(value) {
  const list = Array.isArray(value) ? value : [value];
  return list.filter((v) => typeof v === "string" && v.length > 0).map((v) => v.toLowerCase());
}

/** #2272: whether `entry`'s own effect is live among `effects` (the actor's effect items): one the module made from this entry
 * (its `gatedSelfEffect` flag is the entry's `abilitySlug`) or one whose compendium source is the entry's `effectUuid`. */
export function ownEffectLive(effects, entry) {
  return Array.from(effects ?? []).some((e) => e?.flags?.[MODULE_ID]?.[GATED_SELF_FLAG] === entry?.abilitySlug || (!!entry?.effectUuid && linkedEffectSourceOf(e) === entry.effectUuid));
}

/** #2266: how many live effects of `entry` the actor has (`effects`: its effect items, an Array or any iterable), or null when the list
 * is unreadable. Each use of a `stacks` entry makes one effect, counted by `ownEffectLive`'s own two markers: the module's flag, or the
 * entry's `effectUuid` as the effect's compendium source (a same-named effect from another source is not one). The effect the module
 * makes from `toObject()` carries no compendium source, so its flag is the marker that counts it. */
export function liveStacks(effects, entry) {
  if (effects === null || effects === undefined || typeof effects === "string" || typeof effects[Symbol.iterator] !== "function") return null;
  return Array.from(effects).filter((e) => ownEffectLive([e], entry)).length;
}

/** #2266: the item frequencies whose use counter the module never restores, so its own recharge flag (one round) is the limit instead:
 * once per round (Wallow) and once per turn (All Are One). Every other `per` value is limited by the use counter as before. */
export const FLAG_RECHARGE_PERS = Object.freeze(["round", "turn"]);

/** True when `frequency` (an item's `system.frequency`) is limited by the module's recharge flag rather than its use counter. */
export function usesFlagRecharge(frequency) {
  return FLAG_RECHARGE_PERS.includes(frequency?.per);
}

/** The temp HP the effect source itself grants (its first numeric TempHP rule), or null. */
export function tempHpOfEffect(source) {
  const rule = (source?.system?.rules ?? []).find((r) => r?.key === "TempHP" && typeof r.value === "number");
  return rule ? rule.value : null;
}

// ---- Facts and consumption from the actor's own items (the item and coin gates, #1744 Task 2) ----

const slugOf = (i) => i?.slug ?? i?.system?.slug ?? null;
const qtyOf = (i) => (Number.isFinite(Number(i?.system?.quantity)) ? Number(i.system.quantity) : 0);
/** NPC actors hold coins as `treasure` items of stackGroup `coins` (a stack named "Silver Pieces", slug
 * `silver-pieces`), the same items `actor.inventory.coins` sums; only silver counts for a silver gate. */
const isCoinStack = (i, coin) => i?.type === "treasure" && i?.system?.stackGroup === "coins" && (slugOf(i) === COIN_SLUGS[coin] || i?.name === COIN_NAMES[coin]);
const COIN_SLUGS = Object.freeze({ pp: "platinum-pieces", gp: "gold-pieces", sp: "silver-pieces", cp: "copper-pieces" });
const COIN_NAMES = Object.freeze({ pp: "Platinum Pieces", gp: "Gold Pieces", sp: "Silver Pieces", cp: "Copper Pieces" });

/**
 * The item and coin facts of an actor's items (Foundry documents or plain objects): `{ items: [{ name, slug,
 * type, quantity }], coinsSp }`, where `coinsSp` is the total quantity of silver piece stacks. A list that is
 * not an array is unreadable: both are null (the gates that need them fail).
 */
export function gateFactsFromItems(items) {
  if (!Array.isArray(items)) return { items: null, coinsSp: null };
  return {
    items: items.filter(Boolean).map((i) => ({ name: i.name ?? null, slug: slugOf(i), type: i.type ?? null, quantity: qtyOf(i) })),
    coinsSp: items.filter((i) => isCoinStack(i, "sp")).reduce((n, i) => n + qtyOf(i), 0),
  };
}

/**
 * What using `entry` consumes from `items`: a list of `{ id, quantity }` (set the stack to this quantity) and
 * `{ id, delete: true }` operations, or null when the entry consumes nothing or the items no longer cover it. An
 * item gate takes one of the first matching stack; a coin gate takes exactly `amount` from silver stacks in order
 * (a larger stack keeps the rest).
 */
export function consumptionPlan(entry, items) {
  const g = entry?.gate;
  if (entry?.consumes !== true || !Array.isArray(items)) return null;
  if (g?.kind === "item") {
    const hit = items.find((i) => slugOf(i) === g.itemSlug && i.type === g.itemType && qtyOf(i) > 0);
    if (!hit) return null;
    return qtyOf(hit) > 1 ? [{ id: hit.id, quantity: qtyOf(hit) - 1 }] : [{ id: hit.id, delete: true }];
  }
  if (g?.kind === "coins") {
    let need = g.amount;
    const plan = [];
    for (const stack of items.filter((i) => isCoinStack(i, g.coin) && qtyOf(i) > 0)) {
      if (need <= 0) break;
      const take = Math.min(need, qtyOf(stack));
      plan.push(take === qtyOf(stack) ? { id: stack.id, delete: true } : { id: stack.id, quantity: qtyOf(stack) - take });
      need -= take;
    }
    return need === 0 ? plan : null;
  }
  return null;
}

/** One line telling the model what `entry` consumes and what it needs (the vocabulary summary tail). */
export function describeGate(entry) {
  const g = entry?.gate;
  if (g?.kind === "item") return `uses up one ${g.itemSlug}`;
  if (g?.kind === "coins") return `spends ${g.amount} ${g.coin}`;
  if (g?.kind === "terrain") return `needs a ${g.regionKinds.join(" or ")} Region within ${g.withinSquares} square${g.withinSquares === 1 ? "" : "s"}`;
  return null;
}

/**
 * #1684: the NPC drain family (Drink Blood, Drink Essence, Slurp Blood and the
 * Drain Blood of the Blood Hag). The pure part: the reviewed table
 * (data/npc-drain-abilities.json) pinned per item by `descriptionHash`, shaped
 * like npc-nearby-creature.mjs, and the drain state machine, the heal split and
 * the check rule. No Foundry imports; the executor lives in dungeon-combat.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const ABILITIES = Object.freeze(["drinkBlood", "drinkEssence", "slurpBlood"]);
export const TARGET_RULES = Object.freeze(["helpless", "bleeding", "lastFangsStrike"]);
export const CHECK_RULES = Object.freeze(["grabbedOnly", "always", "unlessGrabbed"]);
export const KINDS = Object.freeze(["condition", "damage"]);
export const DRAIN_CONDITIONS = Object.freeze(["drained", "stupefied"]);

/**
 * Items deliberately never offered, with why (the completeness rule). `name` is
 * the item's name; `actors` (when present) limits the row to those creatures'
 * items, otherwise it covers every item of that name that has no table entry. (#2023: Suck Innards left this list; the
 * grabbed-creature save table, npc-grab-save.mjs, models it.)
 */
export const LEFT_OUT = Object.freeze([
  { name: "Drink Blood", actors: ["Zinogyvaz"], reason: "the user may also inject the victim with drider venom, an extra effect the module does not model" },
  { name: "Drink Blood", actors: ["Lenore Toriasti", "Lenore Toriasti (7-8)"], reason: "the heal has no excess-as-temporary-HP clause and the Athletics check is not an enriched check, so it matches none of the reviewed shapes" },
  { name: "Drink Blood", actors: ["Blood-Awakened Tree"], reason: "a roots Strike rider that adds piercing damage and heals half of it, not a drain of Drained" },
  { name: "Drain Qi", reason: "the victim may spend a Focus Point if it casts qi (ki) spells, and no spell in the pf2e data carries a qi or ki trait to identify them" },
  { name: "Drain Thoughts", reason: "the user also views and may alter a memory, and drains Stupefied rather than Drained, which the module cannot model" },
  { name: "Blood Drain", reason: "a save-and-damage ability, not the drink shape; classified by the save-and-damage follow-up" },
  { name: "Drain Blood", actors: ["Blood Drain"], reason: "a save-and-damage or save-and-condition ability (or one with no Athletics check and a dice or damage-dependent heal), not the drink shape; classified by the save-and-damage follow-up. (#2369: the Anophilex, Drainberry Bush, Fulthrethu, Sabosan and Strangleroot Drain Blood are modeled in the grab-save table, npc-grab-save.mjs.)" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

const GRANTS_EFFECT_RE = /^Compendium\.[a-z0-9-]+\.[a-z0-9-]+\.Item\.[A-Za-z0-9]{16}$/;
const DAMAGE_RE = /^\d+d\d+(?:\+\d+)?$/;

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "ability", "name", "descriptionHash", "targetRule", "checkRule", "kind", "conditions", "damage", "heal", "killAt", "maxDrained", "grantsEffect", "reviewer", "fixture"], "entry", p);
  if (!/^drain\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be drain|<slug>");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!TARGET_RULES.includes(e.targetRule)) p.push(`targetRule must be one of ${TARGET_RULES.join("/")}`);
  if (!CHECK_RULES.includes(e.checkRule)) p.push(`checkRule must be one of ${CHECK_RULES.join("/")}`);
  if (!KINDS.includes(e.kind)) p.push(`kind must be one of ${KINDS.join("/")}`);
  const conds = e.conditions;
  if (!Array.isArray(conds)) p.push("conditions must be a list");
  else if (e.kind === "condition") {
    if (!conds.length) p.push("a condition entry needs conditions");
    const seen = new Set();
    conds.forEach((c, i) => {
      if (!isObj(c)) return p.push(`conditions[${i}] must be an object`);
      noExtra(c, ["slug", "start"], `conditions[${i}]`, p);
      if (!DRAIN_CONDITIONS.includes(c.slug)) p.push(`conditions[${i}]: slug must be one of ${DRAIN_CONDITIONS.join("/")}`);
      if (!posInt(c.start)) p.push(`conditions[${i}]: start must be a positive integer`);
      if (seen.has(c.slug)) p.push(`conditions[${i}]: duplicate slug`);
      seen.add(c.slug);
    });
  } else if (e.kind === "damage" && conds.length) p.push("a damage entry takes no conditions");
  if (e.kind === "damage") {
    const d = e.damage;
    if (!isObj(d) || !DAMAGE_RE.test(String(d.formula)) || !isStr(d.type)) p.push("a damage entry needs damage { formula, type }");
    else noExtra(d, ["formula", "type"], "damage", p);
  } else if (e.damage !== null && e.damage !== undefined) p.push("a condition entry takes damage null");
  const h = e.heal;
  if (isObj(h) && h.shape === "fixed") {
    noExtra(h, ["shape", "amount"], "heal", p);
    if (!posInt(h.amount)) p.push("heal.amount must be a positive integer");
  } else if (isObj(h) && h.shape === "percentMax") {
    noExtra(h, ["shape", "percent"], "heal", p);
    if (!(posInt(h.percent) && h.percent <= 100)) p.push("heal.percent must be an integer 1-100");
  } else p.push("heal must be { shape: fixed, amount } or { shape: percentMax, percent }");
  if (e.killAt !== null && !(posInt(e.killAt))) p.push("killAt must be a positive integer or null");
  if (e.maxDrained !== null && !(posInt(e.maxDrained))) p.push("maxDrained must be a positive integer or null");
  // #2847: an optional pack effect the user gains when the drain succeeds (Vikandian's panache)
  if (e.grantsEffect !== undefined && !(typeof e.grantsEffect === "string" && GRANTS_EFFECT_RE.test(e.grantsEffect))) p.push("grantsEffect must be a pack effect UUID (Compendium.<system>.<pack>.Item.<16-character id>)");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate
 * entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateDrainTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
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

/** The validated shipped table. Never rejects: a failure logs and yields no
 * entries (no drain ability is offered); failures are not cached. */
export async function loadDrainTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-drain-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateDrainTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1684: skipping drain table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1684: drain table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadDrainTable` has resolved. */
export function getDrainTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setDrainTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function drainEntryFor(item, table = getDrainTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/**
 * One drain against a victim holding `values` ({ drained, stupefied }, a
 * missing value is 0). `first`: the victim holds none of the entry's
 * conditions, so it gets each at its starting value and the user heals.
 * `repeat`: one value rises by 1 (the lowest of the entry's conditions, the
 * earlier-listed one on a tie, so Drained on a tie) and nothing heals; a
 * `maxDrained` text stops there. `kill`: the entry's `killAt` is reached
 * (`set` holds the value that got there). A damage entry has no conditions: it
 * is always `first` (damage, then heal).
 */
export function drainStep(entry, values = {}) {
  const slugs = (entry?.conditions ?? []).map((c) => c.slug);
  if (!slugs.length) return { kind: "first", set: {}, heals: true };
  const held = (slug) => num(values?.[slug]);
  const killAt = entry.killAt ?? null;
  const reaches = (v) => killAt !== null && v >= killAt;
  if (slugs.every((s) => held(s) === 0)) {
    const set = Object.fromEntries(entry.conditions.map((c) => [c.slug, c.start]));
    return entry.conditions.some((c) => reaches(c.start)) ? { kind: "kill", set, heals: false } : { kind: "first", set, heals: true };
  }
  let pick = slugs[0];
  for (const s of slugs) if (held(s) < held(pick)) pick = s;
  let next = held(pick) + 1;
  if (entry.maxDrained != null && pick === "drained") next = Math.min(next, entry.maxDrained);
  return { kind: reaches(next) ? "kill" : "repeat", set: { [pick]: next }, heals: false };
}

/** The HP the user regains: the fixed amount, or `percent` of max HP floored (null when max HP is unreadable). */
export function drainHealAmount(entry, actor) {
  const h = entry?.heal;
  if (h?.shape === "fixed") return h.amount;
  if (h?.shape === "percentMax") {
    const max = actor?.system?.attributes?.hp?.max;
    if (!(typeof max === "number" && Number.isFinite(max) && max > 0)) return null;
    return Math.floor((max * h.percent) / 100);
  }
  return null;
}

/** Splits `amount` of healing: `heal` goes through the heal path (capped at max HP); the excess becomes temp HP, never lowering `existingTemp`. */
export function splitHeal(current, max, amount, existingTemp = 0) {
  const room = Math.max(0, max - current);
  const heal = Math.max(0, Math.min(amount, room));
  const excess = Math.max(0, amount - heal);
  return { heal, temp: Math.max(existingTemp, excess) };
}

/** Whether the drain needs an Athletics check against the victim's Fortitude DC. */
export function drainCheckNeeded(entry, victimGrabbed) {
  switch (entry?.checkRule) {
    case "always": return true;
    case "unlessGrabbed": return !victimGrabbed;
    case "grabbedOnly": return !!victimGrabbed;
    default: return true;
  }
}

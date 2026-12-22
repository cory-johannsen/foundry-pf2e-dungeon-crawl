/**
 * #2874: a poltergeist's Natural Invisibility. "A poltergeist is naturally Invisible. It becomes visible only when it uses Frighten." And
 * Frighten's own text: "The poltergeist becomes visible ... At the start of its next turn, the poltergeist becomes invisible again."
 * The reviewed table (data/npc-natural-invisibility.json) pins the passive by `descriptionHash` and names the Frighten texts that reveal;
 * the native Invisible condition is the model (the #1394 Go Dark precedent), so every rule and module check that reads Invisible
 * behaves as printed. Actor flags record that the MODULE added (or, #3328, adopted) the condition (`naturalInvisibility`) and that Frighten
 * revealed it (`frightenRevealed`), so an Invisible on an unlisted creature is never removed or re-added. #3328 deviates from #2874's "left
 * alone": an Invisible already on a reviewed creature is adopted, because Frighten's unqualified "becomes visible" removes any Invisible and
 * the next turn restores the module's. A leaf: imports only the hash helper.
 * Every function never throws.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #2874:`;
export const NATURAL_FLAG = "naturalInvisibility";
export const REVEALED_FLAG = "frightenRevealed";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const HASH = /^[0-9a-f]{14}$/;

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!["key", "name", "descriptionHash", "frightenHashes", "heldBy", "reviewer", "fixture"].includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^natural-invisibility\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be natural-invisibility|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!HASH.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!Array.isArray(e.frightenHashes) || !e.frightenHashes.length || !e.frightenHashes.every((h) => HASH.test(String(h)))) p.push("frightenHashes must list 14-hex-digit hashes");
  if (!Array.isArray(e.heldBy) || !e.heldBy.length || !e.heldBy.every(isStr)) p.push("heldBy must list the carrying creatures");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } matching the entry");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateNaturalInvisibilityTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (!bad.length && pins.has(e.descriptionHash)) bad.push("duplicate descriptionHash");
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    pins.add(e.descriptionHash);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadNaturalInvisibilityTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-natural-invisibility.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateNaturalInvisibilityTable(await res.json());
    for (const problem of problems) console.error(`${TAG} skipping natural-invisibility table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${TAG} natural-invisibility table unavailable:`, err?.message ?? err);
    return [];
  }
}

export const getNaturalInvisibilityTable = () => TABLE_CACHE ?? [];
/** Test seam: replaces (or clears, with null) the cached table. */
export const setNaturalInvisibilityTable = (entries) => { TABLE_CACHE = entries; };

const itemsOf = (actor) => {
  const src = actor?.items;
  if (!src) return [];
  if (Array.isArray(src)) return src;
  if (Array.isArray(src.contents)) return src.contents;
  try { return Array.from(src); } catch { return []; }
};

/** The entry whose passive `actor` carries (named "Natural Invisibility", its text hashing to the pin), or null. */
export function naturalInvisibilityEntry(actor, table = getNaturalInvisibilityTable()) {
  if (!actor || !Array.isArray(table) || !table.length) return null;
  for (const item of itemsOf(actor)) {
    if (item?.name !== "Natural Invisibility") continue;
    const hash = descriptionHash(item.system?.description?.value);
    const entry = table.find((e) => e.descriptionHash === hash);
    if (entry) return entry;
  }
  return null;
}

const isInvisible = (actor) => (typeof actor?.hasCondition === "function" ? !!actor.hasCondition("invisible") : !!actor?.getCondition?.("invisible"));
const flagOf = (actor, key) => {
  try { return actor?.getFlag?.(MODULE_ID, key) ?? actor?.flags?.[MODULE_ID]?.[key] ?? null; } catch { return null; }
};

/**
 * A matching creature joins a combat: add the native Invisible and remember the module did. A reviewed creature that is already Invisible
 * (#3328: the pack ships the condition item on Poltergeist, Pathfinder Sentinel and Erissa) has it adopted as its natural one (flag
 * `adopted`), so Frighten reveals it and the next turn restores the module's own. Nothing for a creature with no reviewed passive.
 */
export async function grantNaturalInvisibility(actor, combat, table = getNaturalInvisibilityTable()) {
  try {
    if (!naturalInvisibilityEntry(actor, table)) return { added: false, reason: "notListed" };
    if (isInvisible(actor)) {
      // #3328: the pack ships an Invisible item on these creatures. A reviewed creature's Invisible is adopted as its natural one so
      // Frighten reveals it; a creature mid-reveal, or one the module already flagged, is left as it is.
      if (flagOf(actor, REVEALED_FLAG)) return { added: false, reason: "revealed" };
      if (flagOf(actor, NATURAL_FLAG)?.addedByModule) return { added: false, reason: "alreadyInvisible" };
      await actor.setFlag(MODULE_ID, NATURAL_FLAG, { addedByModule: false, adopted: true, combatId: combat?.id ?? null });
      return { added: false, adopted: true };
    }
    await actor.increaseCondition("invisible");
    await actor.setFlag(MODULE_ID, NATURAL_FLAG, { addedByModule: true, combatId: combat?.id ?? null });
    return { added: true };
  } catch (err) {
    console.error(`${TAG} granting Natural Invisibility failed:`, err?.message ?? err);
    return { added: false, reason: "error" };
  }
}

/** True when `item` is a Frighten text the table names for `actor`'s entry. */
function isFrighten(item, entry) {
  return Boolean(item) && entry.frightenHashes.includes(descriptionHash(item.system?.description?.value));
}

/**
 * The poltergeist used Frighten (`item`): it appears. Removes the Invisible the module added (never one from another source) and records
 * the reveal. Returns the card line, or null when nothing changed.
 */
export async function revealForFrighten(combat, combatant, item, table = null) {
  try {
    const actor = combatant?.actor;
    const entry = naturalInvisibilityEntry(actor, table ?? (await loadNaturalInvisibilityTable()));
    if (!entry || !isFrighten(item, entry)) return null;
    const natural = flagOf(actor, NATURAL_FLAG);
    if (!(natural?.addedByModule || natural?.adopted) || !isInvisible(actor)) return null;
    await actor.decreaseCondition("invisible", { forceRemove: true });
    await actor.setFlag(MODULE_ID, REVEALED_FLAG, { combatantId: combatant.id, round: combat?.round ?? 0 });
    return `${combatant.name ?? combatant.id} appears, a skeletal, ghostlike humanoid`;
  } catch (err) {
    console.error(`${TAG} revealing the poltergeist failed:`, err?.message ?? err);
    return null;
  }
}

/**
 * Makes a revealed poltergeist Invisible again and clears the record. Not for a defeated combatant (its flag is just cleared), and
 * nothing is added when the creature is Invisible from another source by now. Returns the card line, or null.
 */
export async function restoreInvisibility(combatant) {
  try {
    const actor = combatant?.actor;
    if (!actor || !flagOf(actor, REVEALED_FLAG)) return null;
    await clearFlag(actor, MODULE_ID, REVEALED_FLAG);
    if (combatant.isDefeated || isInvisible(actor)) return null;
    await actor.increaseCondition("invisible");
    return `${combatant.name ?? combatant.id} fades from sight`;
  } catch (err) {
    console.error(`${TAG} restoring Natural Invisibility failed:`, err?.message ?? err);
    return null;
  }
}

/** The start of `combat.combatant`'s turn: its reveal (a round or more old) ends. */
export async function restoreAtTurnStart(combat) {
  const combatant = combat?.combatant;
  const revealed = flagOf(combatant?.actor, REVEALED_FLAG);
  if (!revealed || (combat.round ?? 0) <= (revealed.round ?? 0)) return null;
  return restoreInvisibility(combatant);
}

/** The combat ended: every revealed poltergeist is Invisible again. Returns how many were restored. */
export async function clearAtCombatEnd(combat) {
  let n = 0;
  try {
    for (const combatant of Array.from(combat?.combatants ?? [])) if (await restoreInvisibility(combatant)) n += 1;
  } catch (err) {
    console.error(`${TAG} the combat-end restore failed:`, err?.message ?? err);
  }
  return n;
}

const isGm = () => globalThis.game?.users?.activeGM?.isSelf === true;

/** Registers the three hooks (active GM only): `createCombatant`, `updateCombat` (turn change) and `deleteCombat`. module.mjs calls this through safeRegister. */
export function registerNaturalInvisibilityHooks(hooks = globalThis.Hooks, deps = {}) {
  const gm = deps.isGm ?? isGm;
  const guard = (label, fn) => async (...args) => {
    try {
      if (!gm()) return;
      await loadNaturalInvisibilityTable();
      await fn(...args);
    } catch (err) {
      console.error(`${TAG} the ${label} hook failed:`, err?.message ?? err);
    }
  };
  hooks.on("createCombatant", guard("createCombatant", (combatant) => grantNaturalInvisibility(combatant?.actor, combatant?.parent ?? combatant?.combat)));
  hooks.on("updateCombat", guard("updateCombat", async (combat, changes) => {
    if (changes && ("turn" in changes || "round" in changes)) await restoreAtTurnStart(combat);
  }));
  hooks.on("deleteCombat", guard("deleteCombat", (combat) => clearAtCombatEnd(combat)));
}

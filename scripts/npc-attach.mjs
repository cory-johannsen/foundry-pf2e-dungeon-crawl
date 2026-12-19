/**
 * #2738: the reviewed Attach table (data/npc-attach-abilities.json). Attach is a passive text on the creature ("When it hits a target larger
 * than itself, its legs attach it to that creature ..."); the Strike that carries it has the `attach` attack effect. An entry is pinned per
 * item by `descriptionHash` (npc-prose-table.mjs, plain text) and names that Strike by slug. The pure part (validator, loader, matcher and
 * the left-out list); the record is attach-record.mjs and the rider attach-rider.mjs. No Foundry imports. Shaped like npc-drain.mjs.
 *
 * An entry's shape is one of two:
 *  - the blood-drinkers (Bloodseeker family, Glass River Midge, Giant Tick, Hyacinth Lamprey): `offGuard: "attacker"`, no Escape DC of its
 *    own (the attacker's Athletics DC, as for a grab), `bleedOnEnd: true`;
 *  - the Bee Borer: `offGuard: "both"` (it and its host), `escapeDc: 19`, `bleedOnEnd: false` (its text has no bleed rule).
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const OFF_GUARD = Object.freeze(["attacker", "both"]);
export const DRAINS = Object.freeze(["Blood Drain", "Drain Water", "Drain Fat"]);

/** The pack's other `Attach` texts the module deliberately does NOT run (pinned by hash by tests/npc-attach-table.test.mjs). */
export const ATTACH_LEFT_OUT = Object.freeze([
  { hash: "1c602f9fcd0650", carriers: ["Pickled Punk"], reason: "Not Off-Guard, a +2 circumstance AC bonus while not Grabbed, and its jaws Strike damage is dealt every turn while attached: a different ability." },
  { hash: "15c12d2c9223e6", carriers: ["Gluttonous Geode", "Gluttonous Geode (Quest 22)"], reason: "A 2-action Leap-and-Strike with its own Escape DC 17, whose bleed needs no earlier drain (any kill or push): a different ability." },
  { hash: "09fa601c940a40", carriers: ["Weak Gluttonous Geode"], reason: "The Gluttonous Geode's Leap-and-Strike with Escape DC 15, bleed on any kill or push: a different ability." },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "strike", "offGuard", "escapeDc", "bleedOnEnd", "drain", "reviewer", "fixture"], "entry", p);
  if (!/^attach\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be attach|<slug>");
  if (e.name !== "Attach") p.push("name must be Attach");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!/^[a-z0-9-]+$/.test(String(e.strike ?? ""))) p.push("strike must be the Strike's slug");
  if (!OFF_GUARD.includes(e.offGuard)) p.push(`offGuard must be one of ${OFF_GUARD.join("/")}`);
  if (e.escapeDc !== null && !(Number.isInteger(e.escapeDc) && e.escapeDc > 0)) p.push("escapeDc must be a positive integer or null");
  if (typeof e.bleedOnEnd !== "boolean") p.push("bleedOnEnd must be true or false");
  if (!DRAINS.includes(e.drain)) p.push(`drain must be one of ${DRAINS.join("/")}`);
  // The Bee Borer shape: Off-Guard for both, its own Escape DC, no bleed rule; the three go together.
  const bee = e.offGuard === "both";
  if (bee !== (e.escapeDc !== null)) p.push("escapeDc is required by, and only by, an offGuard both entry");
  if (bee && e.bleedOnEnd !== false) p.push("an offGuard both entry has no bleed rule (bleedOnEnd false)");
  if (!bee && e.bleedOnEnd !== true) p.push("an attacker-only entry bleeds the host (bleedOnEnd true)");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateAttachTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (nothing attaches); failures are not cached. */
export async function loadAttachTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-attach-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateAttachTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2738: skipping attach table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2738: attach table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadAttachTable` has resolved. */
export function getAttachTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setAttachTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null (a changed text drops it). */
export function attachEntryFor(item, table = getAttachTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The Strike's slug: `strike.slug`, else the item's. */
export const strikeSlugOf = (strike) => strike?.slug ?? strike?.item?.slug ?? null;

/**
 * Whether `item` is a reviewed Attach the module automates, optionally only for `strike` (the Strike named by the entry). The GM's
 * rider-reminder is not posted for it: the rider whispers its own result.
 */
export function attachRiderHandled(item, table = getAttachTable(), strike = null) {
  const entry = attachEntryFor(item, table);
  return !!entry && (strike === null || strikeSlugOf(strike) === entry.strike);
}

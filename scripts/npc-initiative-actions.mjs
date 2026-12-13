/**
 * #2051: the initiative-timing free actions that never reach resolveReactions
 * (no round exists before initiative is rolled): Read the Cards (the harrowkin
 * family, "about to roll initiative") and Warning Hoot (Stone-Breasted Owl,
 * Aspect of Ruun, "about to roll a Perception ... check to determine
 * initiative"). The reviewed table data/npc-initiative-actions.json pins each
 * text by `descriptionHash`, so a changed text disables only its entry.
 * The Read the Cards step runs before the initiative roll
 * (applyPreInitiativeActions, npc-ambush.mjs) and Warning Hoot after the totals
 * are set (applyInitiativeReactions). A leaf apart from the table load.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const ABILITIES = Object.freeze(["readTheCards", "warningHoot"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const ENTRY_KEYS = ["key", "ability", "name", "descriptionHash", "reviewer", "fixture"];

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!ENTRY_KEYS.includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^initiative-action\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be initiative-action|<slug>");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash || Object.keys(f).length !== 2) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateInitiativeActionsTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no initiative action is used). */
export async function loadInitiativeActionsTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-initiative-actions.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateInitiativeActionsTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2051: skipping initiative-actions table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2051: initiative-actions table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadInitiativeActionsTable` has resolved. */
export function getInitiativeActionsTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setInitiativeActionsTable(entries) {
  TABLE_CACHE = entries;
}

/** The row whose name and description hash both match `item`, or null (a changed text disables its row). */
export function initiativeActionFor(item, table = getInitiativeActionsTable()) {
  if (!isObj(item) || !isStr(item.name) || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** `{ item, row }` for the first of `actor`'s items (a Collection or an array) the table matches, or null; `ability` narrows to one. */
export function initiativeActionItemFor(actor, table = getInitiativeActionsTable(), ability = null) {
  for (const item of Array.from(actor?.items ?? [])) {
    const row = initiativeActionFor(item, table);
    if (row && (!ability || row.ability === ability)) return { item, row };
  }
  return null;
}

/**
 * Read the Cards' six-suit table, in d6 order, from the item's own text
 * ("Hammers +2 status bonus to damage rolls, Keys +1 ... AC, Shields fast
 * healing 5, Books +1 ... skill checks, Stars +1 ... saving throws, Crown can
 * reroll 1 check within the next minute and take the higher result"). `suit`
 * is the harrow-suit roll option value of the harrowkin's own Harrowkin Suit
 * item ("crowns" there, "Crown" in the text). `doubled` is the value when the
 * rolled suit is the harrowkin's own; Crown has no number, so it stays at one reroll.
 */
export const SUITS = Object.freeze(
  [
    { roll: 1, suit: "hammers", kind: "damage", value: 2, doubled: 4 },
    { roll: 2, suit: "keys", kind: "ac", value: 1, doubled: 2 },
    { roll: 3, suit: "shields", kind: "fastHealing", value: 5, doubled: 10 },
    { roll: 4, suit: "books", kind: "skillCheck", value: 1, doubled: 2 },
    { roll: 5, suit: "stars", kind: "savingThrow", value: 1, doubled: 2 },
    { roll: 6, suit: "crowns", kind: "reroll", value: null, doubled: null },
  ].map((s) => Object.freeze(s)),
);

const SUIT_OPTION = /^harrow-suit:([a-z]+)$/;

/**
 * The harrowkin's own suit from its roll options (`actor.getRollOptions()`,
 * an Array live; a Set also works): exactly one `harrow-suit:<suit>` option
 * naming one of the six suits, else null. `harrow-doll:harrow-suit:*` and
 * other prefixed options are not the creature's own suit.
 */
export function readHarrowSuit(rollOptions) {
  const suits = new Set();
  for (const o of Array.from(rollOptions ?? [])) {
    const m = typeof o === "string" ? SUIT_OPTION.exec(o) : null;
    if (!m) continue;
    if (!SUITS.some((s) => s.suit === m[1])) return null;
    suits.add(m[1]);
  }
  return suits.size === 1 ? [...suits][0] : null;
}

/**
 * #3356: the reviewed table of "the next <roll>" effects (data/effect-next-roll-patches.json). Some pack effects carry a bonus whose item text says
 * "the next saving throw" but whose rules have no `removeAfterRoll`, so it would apply to every roll for the whole duration (Obvious Flattery).
 * pf2e's `FlatModifier` and `DamageDice` rules accept `removeAfterRoll` (the system deletes the effect after the first roll that used the modifier),
 * so the fix is data: an entry pins the effect by slug and `descriptionHash` and names the rule indices that get `removeAfterRoll: true`.
 * Whole-or-nothing like the other reviewed tables: an invalid entry is dropped with a problem; a changed pack text disables its entry. Pure apart
 * from the table load; `patchEffectSource` never mutates its input.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const PATCHABLE_KEYS = ["FlatModifier", "DamageDice"];

/** Pack effects whose text says "next <roll>" (or ends on a roll the bearer does not make) that this table deliberately does NOT patch, with why (#3356 audit). */
export const NOT_COVERED = Object.freeze([
  { effect: "Effect: Evoke Fault", reason: "bound to one target: the +1 and the extra 1d6 apply to the next Strike against that target only, which `removeAfterRoll` (the bearer's next roll of any target) cannot express; the effect has no TokenMark" },
  { effect: "Effect: Create Opening", reason: "ends on the next incoming Strike, a roll the bearer never makes, so `removeAfterRoll` cannot express it; the incoming-Strike lifecycle is its own ticket" },
  { effect: "Effect: Curse of the Baneful Venom", reason: "its source ability (the Grippli Jinxer's Curse of Baneful Venom) is not offered by the module (it forces other creatures' saves against a poison), so there is no creation site to patch; the effect is a -2 status to saving throws against poison with no end rule" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;

const slugify = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!["effectSlug", "descriptionHash", "addRemoveAfterRoll", "reviewer"].includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^effect-[a-z0-9-]+$/.test(String(e.effectSlug))) p.push("effectSlug must be effect-<slug>");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!Array.isArray(e.addRemoveAfterRoll) || !e.addRemoveAfterRoll.length || !e.addRemoveAfterRoll.every((i) => Number.isInteger(i) && i >= 0) || new Set(e.addRemoveAfterRoll).size !== e.addRemoveAfterRoll.length) {
    p.push("addRemoveAfterRoll must be a non-empty list of distinct non-negative rule indices");
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateNextRollPatchTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.effectSlug ? ` (${e.effectSlug})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.effectSlug}|${e.descriptionHash}`;
    if (pins.has(pin)) return problems.push(`${where}: duplicate effectSlug and descriptionHash`);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadNextRollPatchTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/effect-next-roll-patches.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateNextRollPatchTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #3356: skipping next-roll patch table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #3356: next-roll patch table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadNextRollPatchTable` has resolved. */
export function getNextRollPatchTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setNextRollPatchTable(entries) {
  TABLE_CACHE = entries;
}

/**
 * `source` (an effect's creation data, `item.toObject()`) with `removeAfterRoll: true` on the rules a matching entry lists; `source` itself when
 * no entry matches. An entry matches when the effect's slug (`system.slug`, else the name's slug) equals `effectSlug` and the hash of its
 * description equals `descriptionHash`. A listed index that is out of range, or a rule that is not a FlatModifier or DamageDice, leaves the whole
 * source unchanged (whole-or-nothing: a half-patched effect would be neither the text nor the pack).
 */
export function patchEffectSource(source, table = getNextRollPatchTable()) {
  try {
    if (!isObj(source) || !Array.isArray(table) || !table.length) return source;
    const slug = source.system?.slug ?? slugify(source.name);
    const hash = descriptionHash(source.system?.description?.value);
    const entry = table.find((e) => e.effectSlug === slug && e.descriptionHash === hash);
    const rules = source.system?.rules;
    if (!entry || !Array.isArray(rules)) return source;
    if (!entry.addRemoveAfterRoll.every((i) => i < rules.length && isObj(rules[i]) && PATCHABLE_KEYS.includes(rules[i].key))) return source;
    const patched = rules.map((r, i) => (entry.addRemoveAfterRoll.includes(i) ? { ...r, removeAfterRoll: true } : r));
    return { ...source, system: { ...source.system, rules: patched } };
  } catch {
    return source;
  }
}

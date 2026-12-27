/**
 * #2311: the reviewed table of hazard REACTIONS that fire from an event the module can see (a failed skill check, a
 * failed detection check, a trip wire, an attack that does not destroy the hazard, a creature entering the room, a
 * disable attempt) -- data/hazard-reactions.json, schema in data/schema/. One entry per real hazard reaction text,
 * matched to the hazard by actor name plus the reaction item's name and `descriptionHash` (#1888), so a changed
 * compendium text disables exactly that entry and tells the GM once (never silently misfires). Pure apart from the
 * shipped-table fetch; the Foundry half is scripts/hazard-reaction-runtime.mjs. Mirrors npc-skill-reactions.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { parseDamageTerms } from "./trap-mechanics.mjs";
import { countedLink } from "./pack-links.mjs";
import { immuneByProblems } from "./hazard-immunity.mjs"; // #3682
import { validateSaveStep } from "./hazard-routine-save.mjs"; // #2749: an areaSave row carries a routine-style save step

const MODULE_ID = "pf2e-dungeon-crawl";

export const HAZARD_TRIGGER_KINDS = Object.freeze(["skillCheckFailed", "detectionFailed", "tripWire", "attackNotDestroyed", "entersRoom", "disableAttempt", "actionFinished", "approachesWithin", "takesDamage"]);
export const HAZARD_RESOLVE_KINDS = Object.freeze(["basicSave", "crashSave", "choiceSave", "strikeNote", "strike", "degreeSave", "forcedActions", "lockdown", "energyImmunity", "areaSave"]);
const DEGREE_KEYS = Object.freeze(["criticalSuccess", "success", "failure", "criticalFailure"]);
/** The most dancing actions a creature can owe in a round: a creature has three actions (#3450). */
const MAX_FORCED_ACTIONS = 3;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** #3450: the `approachesWithin` trigger names its distance (a positive whole number of 5-foot squares) and the `forcedActions` resolve its reviewed count table; no other kind carries either. */
function forcedActionsProblems(e) {
  const p = [];
  const trigger = isObj(e.trigger) ? e.trigger : {};
  const resolve = isObj(e.resolve) ? e.resolve : {};
  if (trigger.kind === "approachesWithin") {
    if (!(Number.isInteger(trigger.feet) && trigger.feet > 0 && trigger.feet % 5 === 0 && trigger.feet <= 120)) p.push("trigger.feet must be a positive multiple of 5 up to 120");
    for (const k of Object.keys(trigger)) if (k !== "kind" && k !== "feet") p.push(`trigger.${k} is not a field of approachesWithin`);
  } else if (trigger.feet !== undefined) p.push("trigger.feet belongs to the approachesWithin kind only");
  if (resolve.kind === "forcedActions") {
    if (!isObj(resolve.degrees) || DEGREE_KEYS.some((k) => !Number.isInteger(resolve.degrees[k]) || resolve.degrees[k] < 0 || resolve.degrees[k] > MAX_FORCED_ACTIONS) || Object.keys(resolve.degrees).some((k) => !DEGREE_KEYS.includes(k))) {
      p.push(`resolve.degrees must give each of ${DEGREE_KEYS.join("/")} a whole number of actions from 0 to ${MAX_FORCED_ACTIONS}`);
    }
    for (const k of ["offGuard", "noReactions"]) if (typeof resolve[k] !== "boolean") p.push(`resolve.${k} must be true or false`);
    for (const k of Object.keys(resolve)) if (!["kind", "degrees", "offGuard", "noReactions"].includes(k)) p.push(`resolve.${k} is not a field of forcedActions`);
    if (trigger.kind !== "approachesWithin") p.push("a forcedActions resolve needs the approachesWithin trigger");
  } else if (resolve.kind === "areaSave") { // #2749: Blood Drain: every living creature in the room saves; the step is the routine save step's shape
    for (const k of Object.keys(resolve)) if (k !== "kind" && k !== "save") p.push(`resolve.${k} is not a field of areaSave`);
    if (trigger.kind !== "entersRoom") p.push("an areaSave resolve needs the entersRoom trigger");
    p.push(...validateSaveStep(resolve.save, ["hazardArea"]).map((m) => `resolve.save: ${m}`));
  } else {
    for (const k of Object.keys(resolve)) if (k !== "kind") p.push(k === "save" ? "resolve.save belongs to the areaSave kind only" : `resolve.${k} belongs to the forcedActions kind only`);
  }
  return p;
}

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(e.key))) p.push("key must be a lowercase slug");
  if (typeof e.hazard !== "string" || !e.hazard) p.push("hazard name required");
  if (typeof e.reaction !== "string" || !e.reaction) p.push("reaction item name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!isObj(e.trigger) || !HAZARD_TRIGGER_KINDS.includes(e.trigger.kind)) p.push(`trigger.kind must be one of ${HAZARD_TRIGGER_KINDS.join("/")}`);
  if (!isObj(e.resolve) || !HAZARD_RESOLVE_KINDS.includes(e.resolve.kind)) p.push(`resolve.kind must be one of ${HAZARD_RESOLVE_KINDS.join("/")}`);
  p.push(...forcedActionsProblems(e)); // #3450
  if (e.immuneBy !== undefined) { // #3682: the immunity types that remove a creature from the hazard; only the approachesWithin Prelude reads it
    p.push(...immuneByProblems(e.immuneBy));
    if (e.trigger?.kind !== "approachesWithin") p.push("immuneBy belongs to the approachesWithin trigger only");
  }
  if (!Array.isArray(e.notes) || !e.notes.every((n) => typeof n === "string" && n.startsWith("PF2EDC."))) p.push("notes must be a list of PF2EDC lang keys");
  if (e.status === "on") {
    if (e.reason !== null) p.push("an on entry must have reason null");
  } else if (e.status === "off") {
    if (typeof e.reason !== "string" || !e.reason) p.push("an off entry needs a reason");
  } else p.push("status must be on or off");
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateHazardReactionTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seenKeys = new Set();
  const seenPins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.hazard}|${e.reaction}|${e.descriptionHash}`;
    if (seenKeys.has(e.key) || seenPins.has(pin)) return problems.push(`${where}: duplicate key or pin`);
    seenKeys.add(e.key);
    seenPins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (nothing fires); failures are not cached. */
export async function loadHazardReactionTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/hazard-reactions.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateHazardReactionTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2311: skipping hazard reaction ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2311: hazard reaction table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadHazardReactionTable` has resolved. */
export function getHazardReactionTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setHazardReactionTable(entries) {
  TABLE_CACHE = entries;
}

const warnedDrift = new Set();
/** Test seam: forget which drifted texts have already been reported. */
export function resetHazardDriftWarnings() {
  warnedDrift.clear();
}

/**
 * The `on` entries that match `hazardActor`: its name is the entry's hazard and it owns a reaction action item
 * (`system.actionType.value` "reaction") with the entry's name and `descriptionHash`. `hazardActor.items` is a
 * Collection live (iterates its values) and an array in the pack; both are walked with Array.from. A reaction item
 * whose name matches but whose text drifted matches nothing and is reported once through `onDrift({ hazard,
 * reaction, hash })`.
 */
export function hazardReactionsFor(hazardActor, table = getHazardReactionTable(), { onDrift } = {}) {
  if (!hazardActor || !Array.isArray(table) || !table.length) return [];
  const items = Array.from(hazardActor.items ?? []);
  if (!items.length) return [];
  const matched = [];
  for (const entry of table) {
    if (hazardActor.name !== entry.hazard) continue;
    // #3446: Continuous Barrage is a FREE action (it does not spend the reaction budget); every other kind is a reaction item.
    const wanted = entry.trigger.kind === "actionFinished" ? "free" : "reaction";
    const item = items.find((i) => i?.type === "action" && i.name === entry.reaction && i.system?.actionType?.value === wanted);
    if (!item) continue;
    const hash = descriptionHash(item.system?.description?.value);
    if (hash !== entry.descriptionHash) {
      const memo = `${entry.hazard}|${entry.reaction}|${hash}`;
      if (!warnedDrift.has(memo)) {
        warnedDrift.add(memo);
        onDrift?.({ hazard: entry.hazard, reaction: entry.reaction, hash });
      }
      continue;
    }
    if (entry.status === "on") matched.push(entry);
  }
  return matched;
}

/** The trigger kinds of the entries matching `hazardActor`, or null when none match (an ordinary hazard). */
export function hazardTriggerKinds(hazardActor, table = getHazardReactionTable(), opts = {}) {
  const entries = hazardReactionsFor(hazardActor, table, opts);
  return entries.length ? entries.map((e) => e.trigger.kind) : null;
}

const SAVE_NAMES = "reflex|fortitude|will";
/** A counted condition link (`{Clumsy 1}`) in either pf2e link form (#2819): groups are the label's name, then its value. */
const CONDITION_COUNTED_RE = new RegExp(countedLink("conditionitems", "[A-Za-z-]+", "\\d+", true));

/**
 * "their choice of a Reflex or Fortitude save, DC 19 ... Clumsy 1": the two saves the creature chooses between, the
 * DC and the condition (slug and value) a failure leaves, read from the item's own text; null for any other shape.
 */
export function parseChoiceSaveAction(html) {
  if (typeof html !== "string") return null;
  const save = new RegExp(`\\b(${SAVE_NAMES})\\s+or\\s+(${SAVE_NAMES})\\s+save,?\\s*DC\\s*(\\d+)`, "i").exec(html);
  const cond = CONDITION_COUNTED_RE.exec(html);
  if (!save || !cond) return null;
  return { saves: [save[1].toLowerCase(), save[2].toLowerCase()], dc: Number(save[3]), condition: { slug: cond[1].toLowerCase(), value: Number(cond[2]) } };
}

const DEGREE_HEADINGS = { "critical success": "criticalSuccess", success: "success", failure: "failure", "critical failure": "criticalFailure" };

/** One degree paragraph -> `{ multiplier, prone, persistent }`, or null when it says something this reader does not know. */
function parseDegree(text) {
  const plain = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  let multiplier;
  if (/\bunaffected\b/i.test(plain)) multiplier = 0;
  else if (/\bhalf damage\b/i.test(plain)) multiplier = 0.5;
  else if (/\bdouble damage\b/i.test(plain)) multiplier = 2;
  else if (/\bfull damage\b/i.test(plain)) multiplier = 1;
  else return null;
  const persistentMatch = /@Damage\[([^[\]]+)\[persistent,([a-z-]+)\]\]/i.exec(text);
  return { multiplier, prone: /\bprone\b/i.test(plain), persistent: persistentMatch ? { formula: persistentMatch[1], type: persistentMatch[2].toLowerCase() } : null };
}

/**
 * A degree-of-success save (Toss): `@Check[<save>|dc:N]` (no "basic") with one `@Damage[...]` and the four
 * `<strong>Critical Success|Success|Failure|Critical Failure</strong>` paragraphs, read from the item's own text.
 * Returns `{ save, dc, damage, degrees }` (degrees keyed by outcome) or null for any other shape.
 */
export function parseDegreeSaveAction(html) {
  if (typeof html !== "string") return null;
  const first = /<strong>\s*(?:Critical Success|Success|Failure|Critical Failure)\s*<\/strong>/i.exec(html);
  if (!first) return null;
  const head = html.slice(0, first.index);
  const check = new RegExp(`@Check\\[(${SAVE_NAMES})((?:\\|[^\\]]*)?)\\]`, "i").exec(head);
  if (!check) return null;
  const segments = check[2].split("|").filter(Boolean);
  if (segments.includes("basic")) return null;
  const dcSegment = segments.find((s) => s.startsWith("dc:"));
  const dc = dcSegment ? Number(dcSegment.slice(3)) : NaN;
  const damageMatch = /@Damage\[((?:[^[\]]|\[[^\]]*\])+)\]/i.exec(head);
  const damage = damageMatch ? parseDamageTerms(damageMatch[1]) : null;
  if (!Number.isFinite(dc) || !damage) return null;
  const degrees = {};
  const parts = html.slice(first.index).split(/(?=<strong>\s*(?:Critical Success|Success|Failure|Critical Failure)\s*<\/strong>)/i);
  for (const part of parts) {
    const m = /^<strong>\s*([A-Za-z ]+?)\s*<\/strong>/.exec(part);
    const outcome = m && DEGREE_HEADINGS[m[1].toLowerCase()];
    if (!outcome || degrees[outcome]) return null;
    const degree = parseDegree(part.slice(m[0].length));
    if (!degree) return null;
    degrees[outcome] = degree;
  }
  if (Object.keys(degrees).length !== 4) return null;
  return { save: check[1].toLowerCase(), dc, damage, degrees };
}

/** What a degree of `spec` (parseDegreeSaveAction) does: `{ multiplier, prone, persistent }`; an unknown outcome affects nothing. */
export function resolveDegreeSave(outcome, spec) {
  const degree = spec?.degrees?.[outcome];
  return degree ? { ...degree } : { multiplier: 0, prone: false, persistent: null };
}

/** The save ("reflex" or "fortitude") with the higher modifier (`actor.saves.<x>.mod`, Statistic#mod); a tie is Reflex; null with neither. */
export function chooseBetterSave(actor, saves = ["reflex", "fortitude"]) {
  const mods = saves.map((s) => [s, Number(actor?.saves?.[s]?.mod)]).filter(([, m]) => Number.isFinite(m));
  if (!mods.length) return null;
  return mods.reduce((best, cur) => (cur[1] > best[1] ? cur : best))[0];
}

/**
 * The square block (`squares` on a side, 2 for a 10 ft area) a toppling hazard crashes onto, in grid cells: it falls
 * away from the triggering creature along the axis where the two footprints' centers differ most (a trigger on the
 * hazard's own square falls south), starting at the hazard's far edge; the block sits on the hazard's own line and
 * extends to the side the trigger is on. The text names only "the direction opposite its triggering creature", so
 * the lateral placement is this module's reading (an owner-review point).
 */
export function crashRect(hazardFp, fromFp, squares = 2) {
  const hx = hazardFp.gx + hazardFp.gw / 2;
  const hy = hazardFp.gy + hazardFp.gh / 2;
  const dx = hx - (fromFp.gx + fromFp.gw / 2);
  const dy = hy - (fromFp.gy + fromFp.gh / 2);
  const vertical = dx === 0 && dy === 0 ? true : Math.abs(dy) > Math.abs(dx);
  const sign = vertical ? (dy === 0 ? 1 : Math.sign(dy)) : Math.sign(dx);
  if (vertical) {
    const gy = sign > 0 ? hazardFp.gy + hazardFp.gh : hazardFp.gy - squares;
    const gx = dx > 0 ? hazardFp.gx + hazardFp.gw - squares : hazardFp.gx;
    return { gx, gy, gw: squares, gh: squares };
  }
  const gx = sign > 0 ? hazardFp.gx + hazardFp.gw : hazardFp.gx - squares;
  const gy = dy > 0 ? hazardFp.gy + hazardFp.gh - squares : hazardFp.gy;
  return { gx, gy, gw: squares, gh: squares };
}

const overlaps = (a, b) => a.gx < b.gx + b.gw && a.gx + a.gw > b.gx && a.gy < b.gy + b.gh && a.gy + a.gh > b.gy;

/** The `{ id, fp }` shelves whose footprint overlaps the crash `rect`, each once, never one already in `visited`. */
export function shelfChain({ rect, shelves, visited = new Set() }) {
  const out = [];
  const seen = new Set(visited);
  for (const shelf of shelves ?? []) {
    if (seen.has(shelf.id) || !overlaps(rect, shelf.fp)) continue;
    seen.add(shelf.id);
    out.push(shelf);
  }
  return out;
}

/**
 * #3450: a forced-actions save (the Dance of Death's Prelude): `@Check[<save>|dc:N]` before the first degree heading and the four
 * `<strong>Critical Success|Success|Failure|Critical Failure</strong>` paragraphs, all read from the item's own text. The count each degree
 * sets is the reviewed table (the Prelude names it in words, and its text has no @Damage for `parseDegreeSaveAction`). Returns `{ save, dc }`
 * or null for any other shape.
 */
export function parseForcedActionsAction(html) {
  if (typeof html !== "string") return null;
  const first = /<strong>\s*(?:Critical Success|Success|Failure|Critical Failure)\s*<\/strong>/i.exec(html);
  if (!first) return null;
  const check = new RegExp(`@Check\\[(${SAVE_NAMES})((?:\\|[^\\]]*)?)\\]`, "i").exec(html.slice(0, first.index));
  if (!check) return null;
  const segments = check[2].split("|").filter(Boolean);
  if (segments.includes("basic")) return null;
  const dcSegment = segments.find((s) => s.startsWith("dc:"));
  const dc = dcSegment ? Number(dcSegment.slice(3)) : NaN;
  if (!Number.isFinite(dc)) return null;
  const headings = [...html.matchAll(/<strong>\s*(Critical Success|Success|Failure|Critical Failure)\s*<\/strong>/gi)].map((m) => DEGREE_HEADINGS[m[1].toLowerCase()]);
  if (headings.length !== 4 || new Set(headings).size !== 4) return null;
  return { save: check[1].toLowerCase(), dc };
}

/** #3450: the whole feet between two tokens by PF2e's 5-10-5 diagonal count, from the per-axis square gaps (`footprintGapSquares`: 1 is adjacent). */
export function feetBetween({ dx, dy }, gridFeet = 5) {
  const diagonal = Math.min(dx, dy);
  const straight = Math.max(dx, dy) - diagonal;
  return (straight + diagonal + Math.floor(diagonal / 2)) * gridFeet;
}

/**
 * #984: the reviewed table of prose-only NPC abilities
 * (data/npc-prose-abilities.json, schema in data/schema/). Loads and
 * validates it (a hand-rolled validator that mirrors the JSON schema, since
 * Ajv is not available in the browser; tests run both over the shipped
 * data), and matches an NPC action item to its entry by name plus a hash of
 * the item's normalized description text -- so a compendium text change
 * disables exactly that entry for that item and nothing else.
 */
import { renderPlain } from "./npc-self-parse.mjs";
import { hashText } from "./text-hash.mjs";

export { hashText };

const MODULE_ID = "pf2e-dungeon-crawl";

export const PROSE_OPS = Object.freeze(["applyCondition", "removeCondition", "applyEffect", "createZone", "note", "assumeForm", "leaveForm", "grantLinkedEffect", "extinguishFires", "deployAuraSource", "recallAuraSource", "selfEffect"]);
/** #1077: BaseSpeed/CreatureSize/ActorTraits/Weakness let a form effect change
 * speed, size, traits and weaknesses; the set stays closed (BattleForm, which
 * replaces the whole stat block, is never allowed). */
export const PROSE_EFFECT_RULE_KEYS = Object.freeze(["FlatModifier", "DamageDice", "Resistance", "Sense", "BaseSpeed", "CreatureSize", "ActorTraits", "Weakness", "Immunity"]);
/** #1554: the immunity types an `Immunity` rule may grant (closed; a new type needs review). */
export const PROSE_IMMUNITY_TYPES = Object.freeze(["precision"]);
/** #1077: the packs a form's base effect may be cloned from. */
export const FORM_BASE_PACKS = Object.freeze(["pf2e.spell-effects", "pf2e.bestiary-effects"]);
export const FORM_RESTRICTS = Object.freeze(["melee-attack", "ranged-attack", "cast-spell", "activate-item", "manipulate-action"]);
/** #1556: what a form may suspend on the creature while it lasts (closed; the rule elements are set ignored). */
export const FORM_SUSPENDS = Object.freeze(["fast-healing"]);
export const LINKED_EFFECT_UUID_RE = /^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9][A-Za-z0-9 :._'-]*$/;
export const PROSE_DURATION_KEYWORDS = Object.freeze(["untilStartOfNextTurn", "untilEndOfNextTurn", "untilToggledOff"]);
/** #1762: who a zone's creature effect reaches (mirrors ZONE_EFFECT_WHO in prose-zones.mjs; a test keeps them equal). */
export const PROSE_ZONE_EFFECT_WHO = Object.freeze(["any", "notSource", "foes", "allies"]);
const ZONE_MODES = ["land", "fly", "swim", "burrow", "climb"];
const ZONE_EXEMPT_SPEEDS = ["fly", "swim", "climb", "burrow"];
const TERRAIN_KINDS = ["water", "lava", "chasm", "rubble", "stone", "climbable", "ceiling", "uneven"];
const REQUIREMENT_RE = new RegExp(`^(?:(?:not)?HasCondition:[a-z][a-z-]*|inForm(?::[a-z][a-z0-9-]*)?|notInForm|onTerrain:(?:${TERRAIN_KINDS.join("|")})|grabbedCountAtMost:\\d+)$`);
/** #1774: a recharge is a dice formula like "2d6" (rolled in rounds). */
const RECHARGE_RE = /^[1-9]\d?d[1-9]\d?$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

/** The fixture hash of an action item's description: the hash of its
 * rendered plain text (links/enrichers collapsed, tags and whitespace
 * stripped), so markup-only edits don't force a re-review. */
export function descriptionHash(html) {
  return hashText(renderPlain(String(html ?? "")).toLowerCase());
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

function validateDuration(duration, where, problems, { allowKeywords = true } = {}) {
  if (isNum(duration) && duration > 0) return;
  if (allowKeywords && PROSE_DURATION_KEYWORDS.includes(duration)) return;
  problems.push(`${where}: duration must be seconds${allowKeywords ? " or one of " + PROSE_DURATION_KEYWORDS.join("/") : ""}`);
}

/** A rule element's problem, or null: its key is in the closed set and an `Immunity` lists only allowed types. */
function ruleProblem(rule) {
  if (!PROSE_EFFECT_RULE_KEYS.includes(rule?.key)) return `rule element ${JSON.stringify(rule?.key)} is not allowed`;
  if (rule.key !== "Immunity") return null;
  const types = rule.type;
  if (!Array.isArray(types) || !types.length) return `rule element "Immunity" needs a non-empty type list (${PROSE_IMMUNITY_TYPES.join("/")})`;
  const bad = types.filter((t) => !PROSE_IMMUNITY_TYPES.includes(t));
  return bad.length ? `rule element "Immunity" type ${bad.map((t) => JSON.stringify(t)).join(", ")} is not allowed (${PROSE_IMMUNITY_TYPES.join("/")})` : null;
}

/** #1762: a zone creature effect `{ uuid, who? }` (createZone's, and #1593's deployAuraSource's). */
function zoneEffectProblems(ef, where, problems) {
  if (!isObj(ef) || Object.keys(ef).some((k) => !["uuid", "who"].includes(k)) || !LINKED_EFFECT_UUID_RE.test(String(ef.uuid ?? ""))) problems.push(`${where}: effect must be { uuid: Compendium.pf2e.bestiary-effects.Item.<id>, who? }`);
  else if (ef.who !== undefined && !PROSE_ZONE_EFFECT_WHO.includes(ef.who)) problems.push(`${where}: effect.who must be one of ${PROSE_ZONE_EFFECT_WHO.join("/")}`);
}

function validateStep(step, where, problems) {
  if (!isObj(step)) return problems.push(`${where}: step must be an object`);
  if (!PROSE_OPS.includes(step.op)) return problems.push(`${where}: unknown op ${JSON.stringify(step.op)}`);
  switch (step.op) {
    case "applyCondition":
      if (step.target !== "self") problems.push(`${where}: target must be "self"`);
      if (!isStr(step.slug)) problems.push(`${where}: slug required`);
      if (step.value !== undefined && !(Number.isInteger(step.value) && step.value > 0)) problems.push(`${where}: value must be a positive integer`);
      validateDuration(step.duration, where, problems);
      break;
    case "removeCondition":
      if (step.target !== "self") problems.push(`${where}: target must be "self"`);
      if (!isStr(step.slug)) problems.push(`${where}: slug required`);
      break;
    case "applyEffect":
      if (step.target !== "self") problems.push(`${where}: target must be "self"`);
      if (!Array.isArray(step.rules) || !step.rules.length) problems.push(`${where}: rules required`);
      else for (const rule of step.rules) { const p = ruleProblem(rule); if (p) problems.push(`${where}: ${p}`); }
      validateDuration(step.duration, where, problems, { allowKeywords: false });
      break;
    case "createZone": {
      if (!["emanation", "burst", "cone"].includes(step.shape)) problems.push(`${where}: shape must be emanation, burst or cone`);
      if (step.shape === "cone" && step.center !== "self") problems.push(`${where}: a cone is centered on self`); // #1702
      if (!(isNum(step.distanceFeet) && step.distanceFeet > 0)) problems.push(`${where}: distanceFeet required`);
      if (!["self", "chosenPoint"].includes(step.center)) problems.push(`${where}: center must be self or chosenPoint`);
      if (typeof step.followsSource !== "boolean") problems.push(`${where}: followsSource required`);
      // #1702: "untilEndOfNextTurn" ends the zone at the end of the creature's next turn.
      if (step.duration !== "untilToggledOff" && step.duration !== "untilEndOfNextTurn") validateDuration(step.duration, where, problems, { allowKeywords: false });
      if (step.replaceExisting !== undefined && typeof step.replaceExisting !== "boolean") problems.push(`${where}: replaceExisting must be boolean`);
      const t = step.terrain;
      // #1774: a zone is either terrain or an obscuring cloud, never both.
      if ((step.terrain === undefined) === (step.obscure === undefined)) problems.push(`${where}: exactly one of terrain and obscure is required`);
      if (step.obscure !== undefined) {
        if (!isObj(step.obscure) || typeof step.obscure.blocksSight !== "boolean") problems.push(`${where}: obscure.blocksSight must be boolean`);
      }
      // #1762: a creature effect synced to the zone's occupants; only a terrain zone carries one.
      if (step.effect !== undefined) {
        if (step.terrain === undefined) problems.push(`${where}: effect only applies to a terrain zone`);
        zoneEffectProblems(step.effect, where, problems);
      }
      if (step.terrain === undefined) break;
      if (!isObj(t)) problems.push(`${where}: terrain required`);
      else {
        if (!TERRAIN_KINDS.includes(t.kind)) problems.push(`${where}: terrain.kind must be one of ${TERRAIN_KINDS.join("/")}`);
        if (t.kind === "uneven" && !(isNum(t.balanceDC) && t.balanceDC > 0)) problems.push(`${where}: uneven terrain needs balanceDC`);
        if (t.balanceDC !== undefined && t.kind !== "uneven") problems.push(`${where}: balanceDC only applies to uneven terrain`);
        if (t.appliesToModes !== undefined && !(Array.isArray(t.appliesToModes) && t.appliesToModes.length && t.appliesToModes.every((m) => ["land", "fly", "swim", "burrow", "climb"].includes(m)))) problems.push(`${where}: terrain.appliesToModes invalid`);
        if (t.excludeSource !== undefined && typeof t.excludeSource !== "boolean") problems.push(`${where}: terrain.excludeSource must be boolean`);
        if (t.enemyOnly !== undefined && typeof t.enemyOnly !== "boolean") problems.push(`${where}: terrain.enemyOnly must be boolean`); // #1702
        // #1762: a difficulty level (1 difficult, 2 greater) per movement mode, and a Speed that exempts its owner.
        if (t.levels !== undefined && !(isObj(t.levels) && Object.keys(t.levels).length && Object.entries(t.levels).every(([m, v]) => ZONE_MODES.includes(m) && Number.isInteger(v) && v >= 0 && v <= 2))) problems.push(`${where}: terrain.levels must map land/fly/swim/burrow/climb to 0, 1 or 2`);
        if (t.exemptIfSpeed !== undefined && !ZONE_EXEMPT_SPEEDS.includes(t.exemptIfSpeed)) problems.push(`${where}: terrain.exemptIfSpeed must be one of ${ZONE_EXEMPT_SPEEDS.join("/")}`);
      }
      break;
    }
    case "note":
      if (!isStr(step.text)) problems.push(`${where}: text required`);
      break;
    case "assumeForm": {
      if (!SLUG_RE.test(String(step.slug ?? ""))) problems.push(`${where}: slug must be kebab-case`);
      if (!isStr(step.name)) problems.push(`${where}: name required`);
      const hasBase = step.base !== undefined;
      const hasRules = step.rules !== undefined;
      if (hasBase === hasRules) problems.push(`${where}: exactly one of base and rules is required`);
      if (hasBase) {
        if (!isObj(step.base) || !FORM_BASE_PACKS.includes(step.base.pack) || !isStr(step.base.name)) problems.push(`${where}: base must be { pack: ${FORM_BASE_PACKS.join("|")}, name }`);
      }
      const checkRules = (rules, what) => {
        if (!Array.isArray(rules) || !rules.length) return problems.push(`${where}: ${what} must be a non-empty list`);
        for (const rule of rules) { const p = ruleProblem(rule); if (p) problems.push(`${where}: ${p}`); }
      };
      if (hasRules) checkRules(step.rules, "rules");
      if (step.removeRules !== undefined) {
        if (!hasBase) problems.push(`${where}: removeRules only applies to a base effect`);
        if (!Array.isArray(step.removeRules) || !step.removeRules.length || step.removeRules.some((r) => !isObj(r) || !isStr(r.key) || !isStr(r.selector) || (r.slug !== undefined && !isStr(r.slug)))) problems.push(`${where}: removeRules must be a list of { key, selector, slug? }`);
      }
      if (step.selections !== undefined) {
        if (!hasBase) problems.push(`${where}: selections only applies to a base effect`);
        if (!isObj(step.selections) || Object.values(step.selections).some((v) => !(isStr(v) || (isObj(v) && Object.values(v).every((x) => isStr(x) || isNum(x)))))) problems.push(`${where}: selections must map choice flags to a string or a flat { key: string|number } value`);
      }
      if (step.durationSeconds !== undefined && !(isNum(step.durationSeconds) && step.durationSeconds > 0)) problems.push(`${where}: durationSeconds must be a positive number`);
      if (step.dismissCost !== undefined && step.dismissCost !== 0 && step.dismissCost !== 1) problems.push(`${where}: dismissCost must be 0 or 1`);
      if (step.restricts !== undefined && !(Array.isArray(step.restricts) && step.restricts.length && step.restricts.every((r) => FORM_RESTRICTS.includes(r)))) problems.push(`${where}: restricts must be a list of ${FORM_RESTRICTS.join("/")}`);
      if (step.suspends !== undefined && !(Array.isArray(step.suspends) && step.suspends.length && step.suspends.every((r) => FORM_SUSPENDS.includes(r)))) problems.push(`${where}: suspends must be a list of ${FORM_SUSPENDS.join("/")}`);
      if (step.scraps !== undefined && typeof step.scraps !== "boolean") problems.push(`${where}: scraps must be boolean`);
      break;
    }
    case "leaveForm":
      break;
    case "grantLinkedEffect":
      if (!LINKED_EFFECT_UUID_RE.test(String(step.uuid ?? ""))) problems.push(`${where}: uuid must be a Compendium.pf2e.bestiary-effects.Item.<name> link`);
      break;
    case "selfEffect": // #1702: a bestiary effect on the creature itself (the system's own, rules and duration)
      if (!LINKED_EFFECT_UUID_RE.test(String(step.uuid ?? ""))) problems.push(`${where}: uuid must be a Compendium.pf2e.bestiary-effects.Item.<name> link`);
      if (step.replaceExisting !== undefined && typeof step.replaceExisting !== "boolean") problems.push(`${where}: replaceExisting must be boolean`);
      break;
    case "extinguishFires":
      if (step.squareFeet !== undefined) { // #1592: one 5-foot square, exclusive with an emanation radius
        if (step.radiusFeet !== undefined) problems.push(`${where}: squareFeet and radiusFeet are mutually exclusive`);
        else if (step.squareFeet !== 5) problems.push(`${where}: squareFeet must be 5`);
      } else if (step.radiusFeet === undefined) problems.push(`${where}: extinguishFires needs radiusFeet or squareFeet`);
      else if (!(isNum(step.radiusFeet) && step.radiusFeet > 0)) problems.push(`${where}: radiusFeet must be a positive number`);
      break;
    case "deployAuraSource":
      if (!(isNum(step.rangeFeet) && step.rangeFeet > 0)) problems.push(`${where}: rangeFeet must be a positive number`);
      if (step.auraName !== undefined && !isStr(step.auraName)) problems.push(`${where}: auraName must be a non-empty string`);
      if (step.effect !== undefined) zoneEffectProblems(step.effect, where, problems); // #1593: the halo's zone effect
      break;
    case "recallAuraSource":
      break;
    default:
  }
}

/** The problems with one table entry (empty array when it is valid). */
export function validateProseEntry(entry) {
  const problems = [];
  const where = `entry ${isStr(entry?.key) ? entry.key : "?"}`;
  if (!isObj(entry)) return [`${where}: must be an object`];
  for (const field of ["key", "name", "source", "summary", "reviewer"]) if (!isStr(entry[field])) problems.push(`${where}: ${field} required`);
  if (!(Number.isInteger(entry.cost) && entry.cost >= 0 && entry.cost <= 3)) problems.push(`${where}: cost must be 0-3`);
  if (!Array.isArray(entry.requirements) || entry.requirements.some((r) => !REQUIREMENT_RE.test(String(r)))) problems.push(`${where}: requirements must be hasCondition:<slug> / notHasCondition:<slug> / inForm[:<slug>] / notInForm / onTerrain:<kind> / grabbedCountAtMost:<n>`);
  if (entry.recharge !== undefined && !RECHARGE_RE.test(String(entry.recharge))) problems.push(`${where}: recharge must be a dice formula like 2d6`);
  if (!Array.isArray(entry.limitations) || entry.limitations.some((l) => !isStr(l))) problems.push(`${where}: limitations must be a list of strings`);
  if (!Array.isArray(entry.steps)) problems.push(`${where}: steps must be a list`);
  else entry.steps.forEach((step, i) => validateStep(step, `${where} step ${i}`, problems));
  // #1078: steps run when a toggle entry is turned off (Direct Halo's recall).
  if (entry.offSteps !== undefined) {
    if (!Array.isArray(entry.offSteps)) problems.push(`${where}: offSteps must be a list`);
    else {
      if (entry.toggleVia === undefined) problems.push(`${where}: offSteps needs toggleVia`);
      entry.offSteps.forEach((step, i) => validateStep(step, `${where} offStep ${i}`, problems));
    }
  }
  const via = entry.toggleVia;
  if (via !== undefined) {
    if (!isObj(via) || !["rollOption", "manual"].includes(via.kind)) problems.push(`${where}: toggleVia.kind must be rollOption or manual`);
    else if (via.kind === "rollOption" && !(isStr(via.domain) && isStr(via.option))) problems.push(`${where}: rollOption toggle needs domain and option`);
    if (!isStr(entry.offSummary)) problems.push(`${where}: a toggle entry needs offSummary`);
  } else if (entry.steps?.some((s) => s?.duration === "untilToggledOff")) {
    problems.push(`${where}: untilToggledOff needs toggleVia`);
  }
  const f = entry.fixture;
  if (!isObj(f) || !isStr(f.name) || !Number.isInteger(f.cost) || !/^[0-9a-f]{14}$/.test(String(f.descriptionHash))) problems.push(`${where}: fixture {name, cost, descriptionHash} required`);
  return problems;
}

/**
 * Validates a whole table: the valid entries and every problem found. A bad
 * entry (or a duplicate key) is dropped, never offered; the rest still load.
 */
export function validateProseTable(table) {
  const problems = [];
  const entries = [];
  if (!Array.isArray(table)) return { entries, problems: ["table must be a list of entries"] };
  const seen = new Set();
  for (const entry of table) {
    const own = validateProseEntry(entry);
    if (!own.length && seen.has(entry.key)) own.push(`entry ${entry.key}: duplicate key`);
    if (own.length) problems.push(...own);
    else {
      seen.add(entry.key);
      entries.push(entry);
    }
  }
  return { entries, problems };
}

/**
 * The entry for an action item: same name, and a description whose hash
 * matches that entry's fixture. A name match with a different hash returns
 * `{ entry: null, stale: <entry> }` so the audit can flag exactly that item
 * for re-review; other entries are unaffected.
 */
export function matchProseEntry(entries, item) {
  const hash = descriptionHash(item?.system?.description?.value);
  let stale = null;
  for (const entry of entries) {
    if (entry.name !== item?.name) continue;
    if (entry.fixture.descriptionHash === hash) return { entry, stale: null };
    stale ??= entry;
  }
  return { entry: null, stale };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no
 * entries (no prose ability is offered); failures are not cached. */
export async function loadProseAbilityTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-prose-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateProseTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #984: skipping prose-table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #984: prose ability table unavailable:`, err?.message ?? err);
    return [];
  }
}

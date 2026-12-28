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

export const PROSE_OPS = Object.freeze(["applyCondition", "removeCondition", "applyEffect", "createZone", "note", "assumeForm", "leaveForm", "grantLinkedEffect", "extinguishFires", "deployAuraSource", "recallAuraSource", "selfEffect", "heal", "endEffect", "counteractLight", "drainLight", "consumeMagic", "counteractFire", "buffHazards", "applyEffectToAllies", "claimWealth", "lightOfAvarice", "chooseControlTarget"]);
/** #1077: BaseSpeed/CreatureSize/ActorTraits/Weakness let a form effect change
 * speed, size, traits and weaknesses; the set stays closed (BattleForm, which
 * replaces the whole stat block, is never allowed). */
export const PROSE_EFFECT_RULE_KEYS = Object.freeze(["FlatModifier", "DamageDice", "Resistance", "Sense", "BaseSpeed", "CreatureSize", "ActorTraits", "Weakness", "Immunity"]);
/** #1931: rule keys allowed only inside an `assumeForm` step (never in `applyEffect`): a form's own Strikes and notes. */
export const PROSE_FORM_RULE_KEYS = Object.freeze(["Strike", "Note"]);
const STRIKE_DICE = ["d4", "d6", "d8", "d10", "d12"];
const STRIKE_KEYS = ["key", "slug", "label", "attackModifier", "damage", "traits", "category", "range"];
const STRIKE_CATEGORIES = ["unarmed", "simple", "martial", "advanced"];
const NOTE_KEYS = ["key", "selector", "title", "text", "visibility"];
const FORM_SPEED_TYPES = ["land", "fly", "swim", "climb", "burrow"];
/** #1554: the immunity types an `Immunity` rule may grant (closed; a new type needs review). */
export const PROSE_IMMUNITY_TYPES = Object.freeze(["precision"]);
/** #1077: the packs a form's base effect may be cloned from. */
export const FORM_BASE_PACKS = Object.freeze(["pf2e.spell-effects", "pf2e.bestiary-effects"]);
export const FORM_RESTRICTS = Object.freeze(["melee-attack", "ranged-attack", "cast-spell", "activate-item", "manipulate-action"]);
/** #1556: what a form may suspend on the creature while it lasts (closed; the rule elements are set ignored). */
export const FORM_SUSPENDS = Object.freeze(["fast-healing"]);
export const LINKED_EFFECT_UUID_RE = /^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/;
export const PROSE_DURATION_KEYWORDS = Object.freeze(["untilStartOfNextTurn", "untilEndOfNextTurn", "untilToggledOff"]);
/** #1762: who a zone's creature effect reaches (mirrors ZONE_EFFECT_WHO in prose-zones.mjs; a test keeps them equal). */
export const PROSE_ZONE_EFFECT_WHO = Object.freeze(["any", "notSource", "foes", "allies", "benefitsFromBlood"]);
const ZONE_MODES = ["land", "fly", "swim", "burrow", "climb"];
const ZONE_EXEMPT_SPEEDS = ["fly", "swim", "climb", "burrow"];
const TERRAIN_KINDS = ["water", "lava", "chasm", "rubble", "stone", "climbable", "ceiling", "uneven"];
const REQUIREMENT_RE = new RegExp(`^(?:(?:not)?HasCondition:[a-z][a-z-]*|inForm(?::[a-z][a-z0-9-]*)?|notInForm|onTerrain:(?:${TERRAIN_KINDS.join("|")})|grabbedCountAtMost:\\d+|hasEffect:[a-z0-9][a-z0-9-]*)$`);
/** #1774: a recharge is a dice formula like "2d6" (rolled in rounds). */
const RECHARGE_RE = /^[1-9]\d?d[1-9]\d?$/;
/** #1956: a healing formula, dice with an optional flat bonus: "2d8" or "2d8+10". */
const HEAL_FORMULA_RE = /^[1-9]\d?d[1-9]\d?(?:\+[1-9]\d?)?$/;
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

/** #1931: a form `Strike` rule element's problem, or null: the closed shape the system's own NPC effects use. */
function strikeRuleProblem(rule) {
  const bad = [];
  const extra = Object.keys(rule).filter((k) => !STRIKE_KEYS.includes(k));
  if (extra.length) bad.push(`unknown field ${extra.join(", ")}`);
  if (!SLUG_RE.test(String(rule.slug ?? ""))) bad.push("slug must be kebab-case");
  if (!isStr(rule.label)) bad.push("label required");
  if (!Number.isInteger(rule.attackModifier)) bad.push("attackModifier must be an integer");
  const base = rule.damage?.base;
  if (!isObj(rule.damage) || Object.keys(rule.damage).some((k) => k !== "base") || !isObj(base) || Object.keys(base).some((k) => !["damageType", "dice", "die", "modifier"].includes(k))) bad.push("damage must be { base: { damageType, dice, die, modifier } }");
  else {
    if (!isStr(base.damageType)) bad.push("damage.base.damageType required");
    if (!(Number.isInteger(base.dice) && base.dice >= 0)) bad.push("damage.base.dice must be a non-negative integer");
    if (!STRIKE_DICE.includes(base.die)) bad.push(`damage.base.die must be one of ${STRIKE_DICE.join("/")}`);
    if (!Number.isInteger(base.modifier)) bad.push("damage.base.modifier must be an integer");
  }
  if (rule.traits !== undefined && !(Array.isArray(rule.traits) && rule.traits.length && rule.traits.every(isStr))) bad.push("traits must be a non-empty list of strings");
  if (rule.category !== undefined && !STRIKE_CATEGORIES.includes(rule.category)) bad.push(`category must be one of ${STRIKE_CATEGORIES.join("/")}`);
  if (rule.range !== undefined && !(Number.isInteger(rule.range) && rule.range > 0)) bad.push("range must be a positive integer");
  return bad.length ? `rule element "Strike": ${bad.join("; ")}` : null;
}

/** #1931: a form `Note` rule element's problem, or null. */
function noteRuleProblem(rule) {
  const extra = Object.keys(rule).filter((k) => !NOTE_KEYS.includes(k));
  if (extra.length) return `rule element "Note": unknown field ${extra.join(", ")}`;
  if (!isStr(rule.selector) || !isStr(rule.text) || (rule.title !== undefined && !isStr(rule.title)) || (rule.visibility !== undefined && !isStr(rule.visibility))) return 'rule element "Note" needs selector and text (title and visibility optional strings)';
  return null;
}

/** A rule element's problem, or null: its key is in the closed set and an `Immunity` lists only allowed types. `form` also admits the form-only keys (#1931). */
function ruleProblem(rule, { form = false } = {}) {
  if (form && rule?.key === "Strike") return strikeRuleProblem(rule);
  if (form && rule?.key === "Note") return noteRuleProblem(rule);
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

/**
 * #1931: the body fields an `assumeForm` step (or one entry of its `forms`) carries:
 * base/rules/removeRules/selections/speeds and the Strike-replacement options.
 * A plain step needs exactly one of base and rules; a form entry at most one, and
 * at least one of base, rules and speeds.
 */
function formBodyProblems(body, where, problems, { isForm }) {
  const hasBase = body.base !== undefined;
  const hasRules = body.rules !== undefined;
  if (isForm) {
    if (hasBase && hasRules) problems.push(`${where}: base and rules are mutually exclusive`);
    if (!hasBase && !hasRules && body.speeds === undefined) problems.push(`${where}: a form needs base, rules or speeds`);
  } else if (hasBase === hasRules) problems.push(`${where}: exactly one of base and rules is required`);
  if (hasBase) {
    if (!isObj(body.base) || !FORM_BASE_PACKS.includes(body.base.pack) || !isStr(body.base.name)) problems.push(`${where}: base must be { pack: ${FORM_BASE_PACKS.join("|")}, name }`);
  }
  if (hasRules) {
    if (!Array.isArray(body.rules) || !body.rules.length) problems.push(`${where}: rules must be a non-empty list`);
    else for (const rule of body.rules) { const p = ruleProblem(rule, { form: true }); if (p) problems.push(`${where}: ${p}`); }
  }
  if (body.removeRules !== undefined) {
    if (!hasBase) problems.push(`${where}: removeRules only applies to a base effect`);
    if (!Array.isArray(body.removeRules) || !body.removeRules.length || body.removeRules.some((r) => !isObj(r) || !isStr(r.key) || !isStr(r.selector) || (r.slug !== undefined && !isStr(r.slug)))) problems.push(`${where}: removeRules must be a list of { key, selector, slug? }`);
  }
  if (body.selections !== undefined) {
    if (!hasBase) problems.push(`${where}: selections only applies to a base effect`);
    if (!isObj(body.selections) || Object.values(body.selections).some((v) => !(isStr(v) || (isObj(v) && Object.values(v).every((x) => isStr(x) || isNum(x)))))) problems.push(`${where}: selections must map choice flags to a string or a flat { key: string|number } value`);
  }
  if (body.speeds !== undefined && !(isObj(body.speeds) && Object.keys(body.speeds).length && Object.entries(body.speeds).every(([type, v]) => FORM_SPEED_TYPES.includes(type) && isNum(v) && v > 0))) problems.push(`${where}: speeds must map ${FORM_SPEED_TYPES.join("/")} to positive numbers`);
  strikeOptionProblems(body, where, problems);
}

/** #1931: `replacesStrikes` (which of the creature's own Strikes the form hides while it lasts) and `endsOnUnconscious`. */
function strikeOptionProblems(body, where, problems) {
  const r = body.replacesStrikes;
  if (r !== undefined && r !== "all" && !(Array.isArray(r) && r.length && r.every((s) => SLUG_RE.test(String(s))))) problems.push(`${where}: replacesStrikes must be "all" or a non-empty list of Strike slugs`);
  if (body.endsOnUnconscious !== undefined && typeof body.endsOnUnconscious !== "boolean") problems.push(`${where}: endsOnUnconscious must be boolean`);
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
      // #1774: a zone is either terrain or an obscuring cloud, never both. #1965: or a flag-only zone
      // (concealsWithin / bleedLock, which must be `true`), which carries neither.
      for (const flag of ["concealsWithin", "bleedLock"]) {
        if (step[flag] !== undefined && step[flag] !== true) problems.push(`${where}: ${flag} must be true when present`);
      }
      const hasFlags = step.concealsWithin !== undefined || step.bleedLock !== undefined;
      if (hasFlags && (step.terrain !== undefined || step.obscure !== undefined)) problems.push(`${where}: concealsWithin and bleedLock only apply to a zone with no terrain or obscure (exactly one kind of zone)`);
      else if (!hasFlags && (step.terrain === undefined) === (step.obscure === undefined)) problems.push(`${where}: exactly one of terrain and obscure is required (or concealsWithin/bleedLock for a zone of flags only)`);
      if (step.obscure !== undefined) {
        if (!isObj(step.obscure) || typeof step.obscure.blocksSight !== "boolean") problems.push(`${where}: obscure.blocksSight must be boolean`);
      }
      // #1762: a creature effect synced to the zone's occupants; a terrain or flag-only zone carries one.
      if (step.effect !== undefined) {
        if (step.obscure !== undefined) problems.push(`${where}: effect does not apply to an obscuring cloud`);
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
      const hasForms = step.forms !== undefined;
      if (!hasForms) {
        if (!SLUG_RE.test(String(step.slug ?? ""))) problems.push(`${where}: slug must be kebab-case`);
        if (!isStr(step.name)) problems.push(`${where}: name required`);
        formBodyProblems(step, where, problems, { isForm: false });
      } else {
        // #1931: one candidate per form; the step's own body fields live on each form.
        for (const own of ["base", "rules", "removeRules", "selections", "speeds"]) if (step[own] !== undefined) problems.push(`${where}: ${own} belongs on each form when forms is given`);
        strikeOptionProblems(step, where, problems);
        if (!Array.isArray(step.forms) || !step.forms.length) problems.push(`${where}: forms must be a non-empty list`);
        else {
          const seen = new Set();
          step.forms.forEach((form, i) => {
            const at = `${where} form ${i}`;
            if (!isObj(form)) return problems.push(`${at}: must be an object`);
            if (!SLUG_RE.test(String(form.slug ?? ""))) problems.push(`${at}: slug must be kebab-case`);
            else if (seen.has(form.slug)) problems.push(`${at}: duplicate slug ${form.slug}`);
            else seen.add(form.slug);
            if (!isStr(form.name)) problems.push(`${at}: name required`);
            const unknown = Object.keys(form).filter((k) => !["slug", "name", "when", "base", "rules", "removeRules", "selections", "speeds", "replacesStrikes", "endsOnUnconscious"].includes(k));
            if (unknown.length) problems.push(`${at}: unknown field ${unknown.join(", ")}`);
            if (form.when !== undefined && (!isObj(form.when) || !isStr(form.when.flag) || !isStr(form.when.equals) || Object.keys(form.when).some((k) => !["flag", "equals"].includes(k)))) problems.push(`${at}: when must be { flag, equals }`);
            formBodyProblems(form, at, problems, { isForm: true });
          });
        }
      }
      if (step.durationSeconds !== undefined && !(isNum(step.durationSeconds) && step.durationSeconds > 0)) problems.push(`${where}: durationSeconds must be a positive number`);
      if (step.dismissCost !== undefined && step.dismissCost !== 0 && step.dismissCost !== 1) problems.push(`${where}: dismissCost must be 0 or 1`);
      if (step.restricts !== undefined && !(Array.isArray(step.restricts) && step.restricts.length && step.restricts.every((r) => FORM_RESTRICTS.includes(r)))) problems.push(`${where}: restricts must be a list of ${FORM_RESTRICTS.join("/")}`);
      if (step.suspends !== undefined && !(Array.isArray(step.suspends) && step.suspends.length && step.suspends.every((r) => FORM_SUSPENDS.includes(r)))) problems.push(`${where}: suspends must be a list of ${FORM_SUSPENDS.join("/")}`);
      if (step.scraps !== undefined && typeof step.scraps !== "boolean") problems.push(`${where}: scraps must be boolean`);
      // #1972: Cloud of Giggles -- a form that only flies, shares other creatures' squares and giggles them at turn end.
      for (const flag of ["onlyFly", "shareSpaces"]) if (step[flag] !== undefined && step[flag] !== true) problems.push(`${where}: ${flag} must be true when present`);
      if (step.giggles !== undefined) {
        const g = step.giggles;
        if (!isObj(g) || Object.keys(g).some((k) => k !== "dc") || !(Number.isInteger(g.dc) && g.dc > 0)) problems.push(`${where}: giggles must be { dc: positive integer }`);
        if (!isNum(step.durationSeconds)) problems.push(`${where}: giggles needs a durationSeconds`);
      }
      break;
    }
    case "heal": // #1931: heals the creature itself
      if (step.target !== "self") problems.push(`${where}: target must be "self"`);
      if (!RECHARGE_RE.test(String(step.formula ?? ""))) problems.push(`${where}: formula must be a dice formula like 2d6`);
      break;
    case "endEffect": // #1931: removes the creature's own effect (by item slug)
      if (step.target !== "self") problems.push(`${where}: target must be "self"`);
      if (!SLUG_RE.test(String(step.slug ?? ""))) problems.push(`${where}: slug must be the effect's kebab-case slug`);
      break;
    case "leaveForm":
      break;
    case "grantLinkedEffect":
      if (!LINKED_EFFECT_UUID_RE.test(String(step.uuid ?? ""))) problems.push(`${where}: uuid must be a Compendium.pf2e.bestiary-effects.Item.<id> link`);
      break;
    case "selfEffect": // #1702: a bestiary effect on the creature itself (the system's own, rules and duration)
      if (!LINKED_EFFECT_UUID_RE.test(String(step.uuid ?? ""))) problems.push(`${where}: uuid must be a Compendium.pf2e.bestiary-effects.Item.<id> link`);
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
    case "counteractLight": // #1956: Inhale Light -- a light source in reach (or farCost actions within farFeet)
      if (!Number.isInteger(step.modifier)) problems.push(`${where}: modifier must be an integer`);
      if (!(Number.isInteger(step.rank) && step.rank >= 0 && step.rank <= 10)) problems.push(`${where}: rank must be an integer 0-10`);
      if (!(isNum(step.farFeet) && step.farFeet > 0)) problems.push(`${where}: farFeet must be a positive number`);
      if (!(Number.isInteger(step.farCost) && step.farCost >= 1 && step.farCost <= 3)) problems.push(`${where}: farCost must be 1-3`);
      if (!LINKED_EFFECT_UUID_RE.test(String(step.riderEffect ?? ""))) problems.push(`${where}: riderEffect must be a Compendium.pf2e.bestiary-effects.Item.<id> link`);
      break;
    case "drainLight": // #1956: Shimmerthief -- a spell attack counteracts a light source; the heal follows the degree
      if (!(isNum(step.rangeFeet) && step.rangeFeet > 0)) problems.push(`${where}: rangeFeet must be a positive number`);
      if (!HEAL_FORMULA_RE.test(String(step.heal ?? ""))) problems.push(`${where}: heal must be a dice formula like 2d8+10`);
      if (!HEAL_FORMULA_RE.test(String(step.critHeal ?? ""))) problems.push(`${where}: critHeal must be a dice formula like 4d8+20`);
      break;
    case "consumeMagic": // #1956: Arcane Consumption -- counteract an adjacent recorded magical effect, heal on a success
      if (!Number.isInteger(step.modifier)) problems.push(`${where}: modifier must be an integer`);
      if (!HEAL_FORMULA_RE.test(String(step.heal ?? ""))) problems.push(`${where}: heal must be a dice formula like 2d8`);
      break;
    case "counteractFire": // #1978: Manipulate Flames -- the counteract rank and modifier are read from the item's own text
      if (!(isNum(step.radiusFeet) && step.radiusFeet > 0)) problems.push(`${where}: radiusFeet must be a positive number`);
      break;
    case "chooseControlTarget": // #2340: Technology Control -- which target, which creature and the -2 are the module's own
      if (!(isNum(step.rangeFeet) && step.rangeFeet > 0)) problems.push(`${where}: rangeFeet must be a positive number`);
      break;
    case "claimWealth": // #1979: Claim Wealth -- no parameters: the glow flag, the reach and the record are the module's own
      if (Object.keys(step).some((k) => k !== "op")) problems.push(`${where}: claimWealth takes no fields`);
      break;
    case "lightOfAvarice": // #2353: Light of Avarice -- every number is read from the reviewed text; the table step carries them
      if (Object.keys(step).some((k) => !["op", "rangeFeet", "maxItems", "glowSeconds", "saveDc"].includes(k))) problems.push(`${where}: lightOfAvarice takes only rangeFeet, maxItems, glowSeconds and saveDc`);
      if (!(isNum(step.rangeFeet) && step.rangeFeet > 0)) problems.push(`${where}: rangeFeet must be a positive number`);
      if (!(Number.isInteger(step.maxItems) && step.maxItems > 0)) problems.push(`${where}: maxItems must be a positive integer`);
      if (!(Number.isInteger(step.glowSeconds) && step.glowSeconds > 0)) problems.push(`${where}: glowSeconds must be a positive integer`);
      if (!(Number.isInteger(step.saveDc) && step.saveDc > 0)) problems.push(`${where}: saveDc must be a positive integer`);
      break;
    case "buffHazards": // #1966: Catchy Slogan -- the pack's effect on every buffable hazard in an emanation, on a world-time clock
      if (!(isNum(step.radiusFeet) && step.radiusFeet > 0)) problems.push(`${where}: radiusFeet must be a positive number`);
      if (!LINKED_EFFECT_UUID_RE.test(String(step.effect ?? ""))) problems.push(`${where}: effect must be a Compendium.pf2e.bestiary-effects.Item.<id> link`);
      if (!(Number.isInteger(step.seconds) && step.seconds > 0)) problems.push(`${where}: seconds must be a positive integer`);
      break;
    case "applyEffectToAllies": // #3094: Cleansing Earth -- the pack's effect once to each ally in an emanation at that moment
      if (step.shape !== "emanation") problems.push(`${where}: shape must be "emanation"`);
      if (!(isNum(step.distanceFeet) && step.distanceFeet > 0)) problems.push(`${where}: distanceFeet must be a positive number`);
      if (!LINKED_EFFECT_UUID_RE.test(String(step.effectUuid ?? ""))) problems.push(`${where}: effectUuid must be a Compendium.pf2e.bestiary-effects.Item.<id> link`);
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
  if (!Array.isArray(entry.requirements) || entry.requirements.some((r) => !REQUIREMENT_RE.test(String(r)))) problems.push(`${where}: requirements must be hasCondition:<slug> / notHasCondition:<slug> / inForm[:<slug>] / notInForm / onTerrain:<kind> / grabbedCountAtMost:<n> / hasEffect:<effect slug>`);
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

/**
 * #1761: the NPC abilities that roll a skill check against foes' defences (Call to Halt, Goblin Song, Remember,
 * You're Under Oath, ...), apply a debuff with no roll (Fiery Rhetoric), or ride on a Demoralize (Pyre's Mercy).
 * The reviewed table (data/npc-check-abilities.json) pins each item to its text by `descriptionHash`; a changed
 * text disables its entry. An entry names its check (`{ kind: "skill", skill, dc }`, `{ kind: "demoralize" }` or
 * `null` for a debuff with no roll), its target set (one foe, the best two, or every foe in a range), the foe
 * conditions it needs (hearing, a shared language), the outcome of each degree in the #987 outcome vocabulary
 * (a condition, or a granted compendium effect) and the temporary-immunity window it records.
 *
 * This is the pure half: validation, matching, which foes an entry may affect, the per-target degree of one roll,
 * the outcomes and immunity of a degree. The Foundry half (the roll, the conditions, the effects) is
 * dungeon-combat.mjs's.
 *
 * Pure: no Foundry globals except `fetch` in the loader.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { degreeOfSuccess } from "./npc-reactions.mjs";
import { STEP_FEET } from "./npc-step.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Items deliberately without an entry, with the part of their text that neither the linked effect, the item's
 * own rules nor the entry's own fields can express (the completeness rule). Counts are the real pf2e 8.7.2 texts
 * and rows in tests/fixtures/npc-check-abilities-slice.json. */
export const LEFT_OUT = Object.freeze([
  { name: "Hunted Fear", reason: "rolls ONCE and applies the result to every living creature that hears but cannot see the minotaur, but the module's Demoralize runs the system's action once per target; the +4 circumstance bonus 'in a maze or similarly difficult-to-navigate structure' has no readable condition (the module has no maze model), so an entry would roll below the text" },
  { name: "Cite Precedent", reason: "the -2 circumstance penalty lands on 'the next Diplomacy check an opponent attempts in a legal argument' and later attempts 'fail until a new topic with different precedents is being argued'; the module has no legal-argument or topic model" },
  { name: "Fickle Prophecy", reason: "the target is 'someone' (no ally or foe is named) and the 1d8+4 temporary HP last 'until the false priest removes them by rebuking the target', a rebuke the module has no action for; Effect: Fickle Prophecy's badge value is a number the table cannot supply" },
  { name: "Kharnas's Blessing", reason: "the sigil's -2 status penalty applies only to saves against 'any creature that previously served Kharnas' (Effect: Kharna's Blessing predicates on a `serves-kharnas` roll option the module never sets) and the hazard-bypass benefit has no hazard hook; applying the effect would be inert" },
  { name: "Hypnotic Stare", reason: "the -2 Will penalty lasts 'until the end of the jackal's next turn' but Effect: Hypnotic Stare expires at the start of that turn (a turn short); the stare can also be held on one opponent at a time and be dismissed as a free action, neither of which the table expresses" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const EFFECT_UUID_RE = /^Compendium\.pf2e\.(?:bestiary|feat|equipment|other)-effects\.Item\.[A-Za-z0-9]{16}$/;

export const DEGREES = Object.freeze(["criticalSuccess", "success", "failure", "criticalFailure"]);
const DC_STATS = ["will", "fortitude", "reflex"];
const MODES = ["one", "two", "area", "self"]; // #3215: "self" rolls for the creature itself (a stance), no foe
const LEVEL_STANDARD = "levelStandard"; // #3215: the DC is the standard-difficulty DC of the creature's own level
const TRIGGERS = ["always", "critFailure"];
/** The #987 outcome vocabulary this table may use: a timed condition, a granted compendium effect and (the check-first
 * marks) a #1760 mark of the foe on the caster. */
const OUTCOME_KINDS = ["condition", "grantEffect", "mark", "step", "moduleEffect"]; // #3267: a Step the caster can take; #3627: an effect the module builds itself
/** #3627: the module-built effects a `moduleEffect` outcome may name (module-off-guard-effect.mjs holds their builders; a test pins that the two lists agree). */
export const MODULE_EFFECT_IDS = Object.freeze(["off-guard-until-source-turn"]);
const INCOMING_ATTACKERS = ["any", "notSource"];
const CONDITION_SLUGS = ["frightened", "paralyzed", "stupefied"];
const IMMUNITY_TRAITS = Object.freeze({ mental: "mental", emotion: "emotion", fear: "fear-effects", auditory: "auditory", visual: "visual" });

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function outcomeProblems(o, where) {
  const p = [];
  if (!isObj(o)) return [`${where}: must be an object`];
  if (!OUTCOME_KINDS.includes(o.kind)) return [`${where}: kind must be one of ${OUTCOME_KINDS.join("/")} (the #987 vocabulary this table uses)`];
  if (o.kind === "condition") {
    noExtra(o, ["kind", "slug", "value", "durationSeconds"], where, p);
    if (!CONDITION_SLUGS.includes(o.slug)) p.push(`${where}: slug must be one of ${CONDITION_SLUGS.join("/")}`);
    if (o.value !== undefined && !(Number.isInteger(o.value) && o.value >= 1 && o.value <= 4)) p.push(`${where}: value must be an integer 1-4`);
    if (o.durationSeconds !== undefined && !posInt(o.durationSeconds)) p.push(`${where}: durationSeconds must be a positive integer`);
  } else if (o.kind === "step") {
    // #3267: "can Step": one 5-foot Step (pf2e Step moves 5 feet), run after the degree's other outcomes.
    noExtra(o, ["kind", "feet"], where, p);
    if (o.feet !== STEP_FEET) p.push(`${where}: feet must be ${STEP_FEET} (a Step moves 5 feet)`);
  } else if (o.kind === "moduleEffect") {
    // #3627: Threatening Dance: an Off-Guard effect the module builds; `endsOnIncomingAttack` asks #3599's stamp (the next attack ends it).
    noExtra(o, ["kind", "id", "endsOnIncomingAttack"], where, p);
    if (!MODULE_EFFECT_IDS.includes(o.id)) p.push(`${where}: id must be one of ${MODULE_EFFECT_IDS.join("/")}`);
    if (o.endsOnIncomingAttack !== undefined) {
      if (!isObj(o.endsOnIncomingAttack)) p.push(`${where}: endsOnIncomingAttack must be { attacker }`);
      else {
        noExtra(o.endsOnIncomingAttack, ["attacker"], `${where}.endsOnIncomingAttack`, p);
        if (!INCOMING_ATTACKERS.includes(o.endsOnIncomingAttack.attacker)) p.push(`${where}: endsOnIncomingAttack.attacker must be one of ${INCOMING_ATTACKERS.join("/")}`);
      }
    }
  } else if (o.kind === "mark") {
    noExtra(o, ["kind", "uuid", "markSlug", "abilitySlug", "replaces", "endsOnCritHit", "selection"], where, p);
    if (!EFFECT_UUID_RE.test(String(o.uuid))) p.push(`${where}: uuid must be a Compendium.pf2e.<bestiary|feat|equipment|other>-effects item link by id`);
    if (!SLUG_RE.test(String(o.markSlug))) p.push(`${where}: markSlug must be the slug of the linked effect's TokenMark rule`);
    if (!SLUG_RE.test(String(o.abilitySlug))) p.push(`${where}: abilitySlug must be a slug (the family's markedBy flag)`);
    if (o.endsOnCritHit !== undefined && typeof o.endsOnCritHit !== "boolean") p.push(`${where}: endsOnCritHit must be a boolean (#3268: the caster critically hitting the marked creature ends the mark)`);
    if (o.selection !== undefined) {
      // #3268: the effect's ChoiceSet pick the module bakes in (Medical Malpractice's 1d6 or 2d6), `{ flag, value }`.
      if (!isObj(o.selection)) p.push(`${where}: selection must be { flag, value }`);
      else {
        noExtra(o.selection, ["flag", "value"], `${where}.selection`, p);
        if (!isStr(o.selection.flag) || typeof o.selection.value !== "number") p.push(`${where}: selection needs a flag (the ChoiceSet flag) and a numeric value`);
      }
    }
    if (o.replaces !== undefined && typeof o.replaces !== "boolean") p.push(`${where}: replaces must be a boolean (#3266: the new mark ends the caster's earlier marks of this ability)`);
  } else {
    noExtra(o, ["kind", "uuid", "name", "preset"], where, p);
    if (!EFFECT_UUID_RE.test(String(o.uuid))) p.push(`${where}: uuid must be a Compendium.pf2e.<bestiary|feat|equipment|other>-effects item link by id`);
    if (!isStr(o.name)) p.push(`${where}: name required`);
    if (o.preset !== undefined) {
      if (!isObj(o.preset)) p.push(`${where}: preset must be an object`);
      else {
        noExtra(o.preset, ["flag", "value"], `${where}.preset`, p);
        if (!isStr(o.preset.flag)) p.push(`${where}.preset: flag (the effect's ChoiceSet flag) required`);
        if (typeof o.preset.value !== "number") p.push(`${where}.preset: value must be a number`);
      }
    }
  }
  return p;
}

function listProblems(list, where) {
  if (!Array.isArray(list) || !list.length) return [`${where}: must be a non-empty list of outcomes`];
  return list.flatMap((o, i) => outcomeProblems(o, `${where}[${i}]`));
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "check", "targets", "effectOnTarget", "side", "extraTraits", "outcomes", "onUse", "immunity", "oncePerCreaturePerDay", "reviewer", "fixture"], "entry", p);
  if (!/^check-vs-dc\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be check-vs-dc|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  const c = e.check;
  if (c === undefined) p.push("check required (null for a debuff with no roll)");
  else if (c !== null) {
    if (!isObj(c)) p.push("check must be an object or null");
    else if (c.kind === "skill" && c.dc === LEVEL_STANDARD) {
      // #3215: a self check, the better of a list of skills against the level-standard DC.
      noExtra(c, ["kind", "skills", "dc"], "check", p);
      if (!(Array.isArray(c.skills) && c.skills.length > 0)) p.push("check: levelStandard needs a non-empty skills list");
      else if (!c.skills.every((k) => SLUG_RE.test(String(k)))) p.push("check: every entry of skills must be a skill slug");
      if (e.targets?.mode !== "self") p.push("check: the levelStandard DC needs targets.mode self");
    } else if (c.kind === "skill") {
      noExtra(c, ["kind", "skill", "dc"], "check", p);
      if (!SLUG_RE.test(String(c.skill))) p.push("check: skill must be a skill slug");
      if (!DC_STATS.includes(c.dc)) p.push(`check: dc must be one of ${DC_STATS.join("/")} (the target's defence)`);
    } else if (c.kind === "demoralize") noExtra(c, ["kind"], "check", p);
    else if (c.kind === "recallKnowledge") {
      // #3266: a Recall Knowledge check (Sage's Analysis): the best of the listed skills against the target's Recall Knowledge DC, which the system fills.
      noExtra(c, ["kind", "skills"], "check", p);
      if (!(Array.isArray(c.skills) && c.skills.length > 0)) p.push("check: recallKnowledge needs a non-empty skills list");
      else if (!c.skills.every((k) => SLUG_RE.test(String(k)))) p.push("check: every entry of skills must be a skill slug");
      else if (new Set(c.skills).size !== c.skills.length) p.push("check: skills must be distinct");
      if (e.targets?.mode === "self") p.push("check: a recallKnowledge check needs a foe target, not a self entry");
    } else p.push('check: kind must be "skill", "demoralize" or "recallKnowledge"');
  }
  const t = e.targets;
  if (!isObj(t)) p.push("targets must be an object");
  else {
    noExtra(t, t.mode === "self" ? ["mode"] : ["mode", "rangeFeet", "hear", "understand", "living", "sees"], "targets", p);
    if (!MODES.includes(t.mode)) p.push(`targets: mode must be one of ${MODES.join("/")}`);
    if (t.mode === "self") {
      // #3215: a self entry rolls for the creature itself against the level-standard DC; it never reaches a foe.
      if (c === null || c?.kind !== "skill" || c?.dc !== LEVEL_STANDARD) p.push("targets: a self entry needs a skill check against the levelStandard DC");
      if (e.immunity !== undefined && !(isObj(e.immunity) && e.immunity.trigger === "critFailure")) p.push("a self entry's immunity must be the critFailure lockout");
    } else {
      if (!posInt(t.rangeFeet)) p.push("targets: rangeFeet must be a positive integer");
      for (const k of ["hear", "understand", "living", "sees"]) if (t[k] !== undefined && typeof t[k] !== "boolean") p.push(`targets: ${k} must be a boolean`);
      if (t.understand === true && t.hear !== true) p.push("targets: understand needs hear");
    }
  }
  // #4549: `side` says whose creatures a one/two entry draws its targets from: the caster's foes (the default) or its allies (never the caster).
  if (e.side !== undefined) {
    if (e.side !== "foe" && e.side !== "ally") p.push('side must be "foe" or "ally"');
    else if (!(e.targets?.mode === "one" || e.targets?.mode === "two")) p.push("side needs targets.mode one or two");
  }
  if (e.extraTraits !== undefined && !(Array.isArray(e.extraTraits) && e.extraTraits.every((x) => Object.keys(IMMUNITY_TRAITS).includes(x)))) p.push(`extraTraits must list traits among ${Object.keys(IMMUNITY_TRAITS).join("/")}`);
  if (c === null) {
    if (e.outcomes !== undefined) p.push("a debuff with no roll takes onUse, not outcomes");
    if (e.onUse === undefined) p.push("a debuff with no roll needs onUse");
    else p.push(...listProblems(e.onUse, "onUse"));
    if (e.immunity !== undefined) p.push("a debuff with no roll has no immunity window");
  } else if (c !== undefined) {
    if (e.onUse !== undefined) p.push("a check takes outcomes, not onUse");
    if (!isObj(e.outcomes)) p.push("a check needs outcomes");
    else {
      noExtra(e.outcomes, DEGREES, "outcomes", p);
      if (!Object.keys(e.outcomes).length) p.push("outcomes must list at least one degree");
      for (const d of Object.keys(e.outcomes)) if (DEGREES.includes(d)) p.push(...listProblems(e.outcomes[d], `outcomes.${d}`));
    }
    if (e.immunity !== undefined) {
      if (c.kind === "demoralize") p.push("a Demoralize entry keeps Demoralize's own immunity (no immunity window)");
      if (!isObj(e.immunity)) p.push("immunity must be an object");
      else {
        noExtra(e.immunity, ["trigger", "seconds"], "immunity", p);
        if (!TRIGGERS.includes(e.immunity.trigger)) p.push(`immunity: trigger must be one of ${TRIGGERS.join("/")}`);
        if (!posInt(e.immunity.seconds)) p.push("immunity: seconds must be a positive integer");
      }
    }
  }
  // #3491: whether the effect lands ON the target (Demoralize, a condition, a penalty), read from the pack text; the troop filter's input. Absent: offered.
  if (e.effectOnTarget !== undefined && typeof e.effectOnTarget !== "boolean") p.push("effectOnTarget must be a boolean (#3491: the effect lands on the target)");
  if (e.oncePerCreaturePerDay !== undefined && typeof e.oncePerCreaturePerDay !== "boolean") p.push("oncePerCreaturePerDay must be a boolean (#3268: \"no more than once per day\" per creature)");
  if (e.oncePerCreaturePerDay === true && (c === null || t?.mode === "self")) p.push("oncePerCreaturePerDay needs a check against a foe");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the
 * rest still load. Mirrors data/schema/npc-check-abilities.schema.json. With `options.effectRules(uuid) -> rules |
 * null` (tests and the audit, which can read the packs; the runtime loader cannot) each granted effect must
 * resolve to a readable effect. */
export function validateCheckTable(raw, options = {}) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (typeof options.effectRules === "function" && !bad.length) {
      for (const o of allOutcomes(e)) {
        if (o.kind === "grantEffect" && !Array.isArray(options.effectRules(o.uuid))) bad.push(`${o.name}: effect rules unreadable`);
        if (o.kind === "mark") {
          const rules = options.effectRules(o.uuid);
          const marks = Array.isArray(rules) ? rules.filter((r) => r?.key === "TokenMark") : [];
          if (marks.length !== 1 || marks[0].slug !== o.markSlug) bad.push(`${o.markSlug}: the linked effect must carry exactly one TokenMark rule with that slug`);
        }
      }
    }
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}|${e.side ?? "foe"}`; // #4549: one item may carry an ally row and a foe row
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    keys.add(e.key);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

/** Every outcome of an entry, over all its degrees (or its onUse). */
export function allOutcomes(entry) {
  if (!entry) return [];
  return [...(entry.onUse ?? []), ...Object.values(entry.outcomes ?? {}).flat()];
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadCheckTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-check-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateCheckTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1761: skipping check-ability table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1761: check-ability table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadCheckTable` has resolved. */
export function getCheckTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setCheckTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. With two rows (#4549) it is the first of `checkEntriesFor`. */
export function checkEntryFor(item, table = getCheckTable()) {
  return checkEntriesFor(item, table)[0] ?? null;
}

/** #4549: every entry whose name and description hash match `item`, the ally row before the foe row (an item may carry one of each). */
export function checkEntriesFor(item, table = getCheckTable()) {
  if (!item || !Array.isArray(table) || !table.length) return [];
  const hash = descriptionHash(item?.system?.description?.value);
  return table.filter((e) => e.name === item.name && e.descriptionHash === hash).sort((a, b) => (b.side === "ally") - (a.side === "ally"));
}

const finite = (n) => typeof n === "number" && Number.isFinite(n);

/** Whether a foe's immunities (`[{ type }]` or strings) block an effect that carries `traits`. */
export function immuneToTraits(traits, immunities) {
  const types = new Set((immunities ?? []).map((i) => (typeof i === "string" ? i : i?.type)));
  return (traits ?? []).some((t) => IMMUNITY_TRAITS[t] && types.has(IMMUNITY_TRAITS[t]));
}

/**
 * The foes `entry` affects now, from injected facts. A foe is `{ id, defeated?, distanceFeet, hasLineOfSight,
 * canHear, understands, dc, immune, immuneToTraits }` (the caller computes them from the live board; unknown facts
 * fail). `dc` is the foe's defence the check is against (null for an entry with no roll or a Demoralize); `immune`
 * is an active temporary-immunity window against this ability. The result keeps the input order (the caller ranks
 * foes like Strike candidates): `one` yields each legal foe (one vocabulary entry per foe), `two` the best two,
 * `area` every one.
 */
export function legalCheckTargets(entry, foes) {
  if (!entry || !Array.isArray(foes)) return [];
  const t = entry.targets ?? {};
  const needsDc = entry.check?.kind === "skill" || entry.check?.kind === "recallKnowledge"; // #3266: a recall check's DC is the target's Recall Knowledge DC (no readable DC: not a target)
  return foes.filter((f) => {
    if (!f || f.defeated || f.immune === true || f.immuneToTraits === true) return false;
    if (!(finite(f.distanceFeet) && f.distanceFeet <= t.rangeFeet)) return false;
    if (f.hasLineOfSight !== true) return false;
    if (t.hear === true && f.canHear !== true) return false;
    if (t.understand === true && f.understands !== true) return false;
    if (t.living === true && f.living !== true) return false; // #3268: "one living creature"
    if (t.sees === true && f.casterSees !== true) return false; // #3268: "they can see"; a Blinded caster sees nothing
    if (needsDc && !finite(f.dc)) return false;
    return true;
  });
}

/** How many foes one use of the entry covers: `one` 1, `two` 2, `area` every legal foe. */
export function targetCap(entry) {
  return entry?.targets?.mode === "one" ? 1 : entry?.targets?.mode === "two" ? 2 : Infinity;
}

/** The targets that are not immune to this ability (`immunityOf(target)` true means immune); the caller rolls
 * nothing when none are left. */
export function skipImmune(entry, targets, immunityOf) {
  return (targets ?? []).filter((t) => !immunityOf(t));
}

/** One roll against several foes' DCs: `[{ targetId, degree }]`, the natural 1 / 20 step applied per target. */
export function degreesForTargets(total, natural, targets) {
  return (targets ?? []).map((t) => ({ targetId: t.id, degree: degreeOfSuccess(total, t.dc, natural) }));
}

/** The outcomes of one degree (`onUse` for an entry with no roll, whatever `degree` is). A degree the entry does
 * not list has none. A Demoralize entry's rider outcomes apply on success and critical success only (as listed). */
export function outcomesFor(entry, degree) {
  if (!entry) return [];
  if (entry.check === null) return entry.onUse ?? [];
  return entry.outcomes?.[degree] ?? [];
}

/** The immunity window to record for a target after `degree`, or null: `always` on any degree, `critFailure` only
 * on a critical failure. */
export function immunityToWrite(entry, degree) {
  const im = entry?.immunity;
  if (!im) return null;
  if (im.trigger === "always" || (im.trigger === "critFailure" && degree === "criticalFailure")) return { seconds: im.seconds };
  return null;
}

/** The #1760 marks among `outcomes`: `[{ uuid, markSlug, abilitySlug }]`, which the executor creates itself. */
export function marksOf(outcomes) {
  return (outcomes ?? []).filter((o) => o.kind === "mark").map(({ uuid, markSlug, abilitySlug, replaces, endsOnCritHit, selection }) => ({
    uuid, markSlug, abilitySlug, ...(replaces === true ? { replaces: true } : {}), ...(endsOnCritHit === true ? { endsOnCritHit: true } : {}), ...(selection ? { selection: { ...selection } } : {}),
  }));
}

/** #3267: the Step outcomes among `outcomes`: `[{ feet }]`, which the executor runs itself after the marks. */
export function stepsOf(outcomes) {
  return (outcomes ?? []).filter((o) => o.kind === "step").map(({ feet }) => ({ feet }));
}

/** #3627: the `moduleEffect` outcomes among `outcomes`: `[{ id, endsOnIncomingAttack? }]`, which the executor builds itself after the marks. */
export function moduleEffectsOf(outcomes) {
  return (outcomes ?? []).filter((o) => o.kind === "moduleEffect").map(({ id, endsOnIncomingAttack }) => ({ id, ...(endsOnIncomingAttack ? { endsOnIncomingAttack: { ...endsOnIncomingAttack } } : {}) }));
}

/** The `applyNpcAbilityDegree` shape for a list of outcomes (marks are not part of it, see `marksOf`): `{ conditions, penalties: [], effects }`. */
export function toDegree(outcomes) {
  const conditions = [];
  const effects = [];
  for (const o of outcomes ?? []) {
    if (o.kind === "condition") conditions.push({ slug: o.slug, ...(o.value !== undefined ? { value: o.value } : {}), ...(o.durationSeconds !== undefined ? { durationSeconds: o.durationSeconds } : {}) });
    else if (o.kind === "grantEffect") effects.push({ kind: "grantEffect", uuid: o.uuid, name: o.name, ...(o.preset ? { preset: { ...o.preset } } : {}) });
  }
  return { conditions, penalties: [], effects };
}

const secondsLabel = (s) => (s >= 86400 ? `${Math.round(s / 86400)} day` : s >= 3600 ? `${Math.round(s / 3600)} hour` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);
const outcomeLabel = (o) => (o.kind === "step" ? `Steps ${o.feet} feet` : o.kind === "moduleEffect" ? `Off-Guard${o.endsOnIncomingAttack ? " to the next attack" : " to all attacks until the dancer's next turn"}` : o.kind === "mark" ? "marks the creature" : o.kind === "condition" ? `${o.slug}${o.value ? ` ${o.value}` : ""}${o.durationSeconds ? ` for ${secondsLabel(o.durationSeconds)}` : ""}` : String(o.name).replace(/^Effect:\s*/, ""));
const DEGREE_WORDS = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };

/** The vocabulary wording of one use: who it targets, the check and each degree's outcomes (or the debuff),
 * and its immunity window. `names` are the foes it would affect now. */
export function describeCheckEntry(entry, names = []) {
  const who = names.length ? names.join(", ") : "foes";
  if (entry.check === null) return `${entry.name}: debuffs ${who} (${(entry.onUse ?? []).map(outcomeLabel).join(", ")}; no roll)`;
  const roll = entry.check.kind === "demoralize" ? `attempts to Demoralize ${who}` : entry.check.kind === "recallKnowledge" ? `rolls ${entry.check.skills.slice(0, -1).join(", ")}${entry.check.skills.length > 1 ? " or " : ""}${entry.check.skills.at(-1)} against ${who}'s Recall Knowledge DC` : entry.targets?.mode === "self" ? `rolls ${entry.check.skills.join(" or ")} against the level-standard DC` : `rolls ${entry.check.skill} against ${who}'s ${entry.check.dc} DC`; // #3215: a self entry names its skills
  const by = DEGREES.filter((d) => entry.outcomes?.[d]?.length).map((d) => `${DEGREE_WORDS[d]}: ${entry.outcomes[d].map(outcomeLabel).join(" and ")}`);
  const im = entry.immunity ? `; ${entry.immunity.trigger === "always" ? "each target" : "a target on a critical failure"} is immune for ${secondsLabel(entry.immunity.seconds)}` : "";
  return `${entry.name}: ${roll} (${by.join("; ")})${im}`;
}

/**
 * #1118: the `sequence` shape of #947's feat-action override table -- an
 * ordered list of steps drawn from a CLOSED set of existing executors
 * (stride, skill check, strike, save, apply effect), with an optional DC,
 * last-action requirements and Mythic Point spend. Overrides are data, not
 * code: dungeon-combat.mjs binds each step kind to the executor that already
 * exists for it (movement #932, skill-check actions #909, Strike-plus #933,
 * save outcomes #915/#935, timed conditions) and this module owns the pure
 * parts: schema validation at load, the DC resolver, requirement predicates,
 * the deterministic vocabulary summary and the runner's abort/refund rules.
 * No Foundry API surface; every effect goes through the injected `deps`.
 *
 * Condition entries reuse the executors' own shape verbatim:
 * `{ slug, value?, durationSeconds? }` (durationSeconds: seconds, null, or one
 * of "actorNextTurnStart" / "actorNextTurnEnd" / "untilNextTurn"), and a save
 * degree is the #935 degree block `{ none?, conditions, penalties?,
 * immuneSeconds? }` plus an optional `approximate` list.
 */

import { KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";
import { lastActionSatisfies } from "./npc-strike-shapes.mjs";

// #3318: selfEffect / endEffect / applyConditionUntilRest are the closed bookkeeping steps Furious Finish needs (furious-finish-steps.mjs).
// #3338: selfSkillCheck / applyEffectItem are Sacred Defense's steps (sacred-defense.mjs): a check on the actor itself whose degree the next step maps onto its own effect's choices.
export const STEP_KINDS = Object.freeze(["stride", "skillCheck", "strike", "save", "applyEffect", "selfEffect", "endEffect", "applyConditionUntilRest", "selfSkillCheck", "applyEffectItem"]);

const SKILLS = new Set([
  "acrobatics", "arcana", "athletics", "crafting", "deception", "diplomacy", "intimidation", "medicine",
  "nature", "occultism", "performance", "religion", "society", "stealth", "survival", "thievery",
]);
const SAVES = new Set(["fortitude", "reflex", "will"]);
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];
/** The system's own skill-action macros a skillCheck step may run
 * (`game.pf2e.actions.<slug>`), so the action's roll options and notes apply.
 * Feint only: its DC is the Perception DC the step's `against` names; an action
 * whose own DC differs (Demoralize: Will DC) needs a DC kind this set lacks. */
const SKILL_ACTIONS = new Set(["feint"]);
const DC_NAMES = new Set(["class", "spell", "higherOfClassSpell"]);
const NAMED_DURATIONS = new Set(["actorNextTurnStart", "actorNextTurnEnd", "untilNextTurn"]);
const CONDITION_SET = new Set(KNOWN_CONDITION_SLUGS);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isPosInt = (v) => Number.isInteger(v) && v >= 1;
const isPosNum = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;

/** Throws a message string on the first problem; validateSequence turns it
 * into `{ ok: false, error }` with the slug. */
class SequenceError extends Error {}
const fail = (msg) => {
  throw new SequenceError(msg);
};

function checkDuration(d, where) {
  if (d == null || isPosNum(d) || NAMED_DURATIONS.has(d)) return;
  fail(`${where}: bad durationSeconds ${JSON.stringify(d)}`);
}

function checkConditions(list, where) {
  if (!Array.isArray(list)) fail(`${where}: conditions must be an array`);
  for (const c of list) {
    if (!isObj(c) || typeof c.slug !== "string" || !CONDITION_SET.has(c.slug)) fail(`${where}: unknown condition ${JSON.stringify(c?.slug)}`);
    if (c.value != null && !isPosInt(c.value)) fail(`${where}: bad condition value for ${c.slug}`);
    checkDuration(c.durationSeconds, `${where} ${c.slug}`);
  }
}

/** `approximate` is an object or a list of objects, at most one per kind. */
function approximateList(approximate) {
  return Array.isArray(approximate) ? approximate : [approximate];
}

function checkApproximate(approximate, where, { gmNoteOnly = false } = {}) {
  const seen = new Set();
  for (const a of approximateList(approximate)) {
    if (!isObj(a)) fail(`${where}: approximate must be an object`);
    if (seen.has(a.kind)) fail(`${where}: duplicate approximate ${a.kind}`);
    seen.add(a.kind);
    if (a.kind === "removeFromPlay") {
      if (gmNoteOnly) fail(`${where}: removeFromPlay is not allowed here`);
      if (!isPosNum(a.durationSeconds)) fail(`${where}: removeFromPlay needs a positive durationSeconds`);
      // #1855: the marker also stores the use's DC so the creature's turns can roll the repeat save.
      if (a.save !== undefined && !(isObj(a.save) && a.save.dc === "stored" && a.save.turnSave === "will")) {
        fail(`${where}: removeFromPlay save must be { dc: "stored", turnSave: "will" }`);
      }
    } else if (a.kind === "gmNote") {
      if (typeof a.text !== "string" || !a.text.trim()) fail(`${where}: gmNote needs text`);
    } else {
      fail(`${where}: unknown approximate kind ${JSON.stringify(a.kind)}`);
    }
  }
}

const DEGREE_BLOCK_KEYS = new Set(["none", "conditions", "approximate", "penalties", "immuneSeconds"]);

function checkDegreeBlock(block, where) {
  if (!isObj(block)) fail(`${where}: a degree must be an object`);
  for (const key of Object.keys(block)) if (!DEGREE_BLOCK_KEYS.has(key)) fail(`${where}: unknown field ${key}`);
  checkConditions(block.conditions ?? [], where);
  if (block.approximate !== undefined) checkApproximate(block.approximate, where);
  if (block.none !== undefined && typeof block.none !== "boolean") fail(`${where}: none must be a boolean`);
  if (block.immuneSeconds != null && !isPosNum(block.immuneSeconds)) fail(`${where}: bad immuneSeconds`);
}

function allowedKeys(step, allowed, where) {
  for (const key of Object.keys(step)) if (!allowed.has(key)) fail(`${where}: unknown field ${key} (approximate is only allowed inside a save degree, applyEffect or a skillCheck's critical failure)`);
}

function checkWeaponRequirement(req, where) {
  if (!isObj(req)) fail(`${where}: weaponRequirement must be an object`);
  if (req.melee !== undefined && typeof req.melee !== "boolean") fail(`${where}: bad weaponRequirement.melee`);
  if (req.damageType !== undefined && !["bludgeoning", "piercing", "slashing"].includes(req.damageType)) fail(`${where}: bad weaponRequirement.damageType`);
  // #3163: a combination weapon (melee or ranged mode), a ranged mode, and a one-handed weapon (Finish the Job).
  for (const key of ["ranged", "combination", "oneHanded"]) if (req[key] !== undefined && typeof req[key] !== "boolean") fail(`${where}: bad weaponRequirement.${key}`);
  if (req.melee === true && req.ranged === true) fail(`${where}: weaponRequirement cannot be both melee and ranged`);
}

function checkRange(step, where) {
  if (step.rangeFeet !== undefined && !isPosNum(step.rangeFeet)) fail(`${where}: bad rangeFeet`);
}

const OFF_GUARD_DEGREES = ["criticalSuccess", "success", "criticalFailure"];
const OFF_GUARD_UNTIL = new Set(["actorNextTurnEnd", "nextMeleeOrTurnEnd", "nextAttackOrTurnEnd"]);
const OFF_GUARD_ATTACKS = new Set(["melee", "any"]); // #1877: "any" = melee and ranged (Pistol Twirl)

/** #1860: a skillCheck's `offGuardAgainst` -- per degree, who becomes
 * off-guard against whose melee attacks, and until when. */
function checkOffGuardAgainst(block, where) {
  const w = `${where} offGuardAgainst`;
  if (!isObj(block)) fail(`${w}: must be an object`);
  for (const key of Object.keys(block)) if (!OFF_GUARD_DEGREES.includes(key)) fail(`${w}: unknown degree ${key}`);
  for (const degree of OFF_GUARD_DEGREES) {
    const spec = block[degree];
    if (spec === undefined) continue;
    if (!isObj(spec) || Object.keys(spec).some((k) => k !== "on" && k !== "until" && k !== "attacks")) fail(`${w} ${degree}: needs only on, until and attacks`);
    if (spec.attacks !== undefined && !OFF_GUARD_ATTACKS.has(spec.attacks)) fail(`${w} ${degree}: attacks must be "melee" or "any"`);
    if (spec.on !== "target" && spec.on !== "actor") fail(`${w} ${degree}: on must be "target" or "actor"`);
    if (!OFF_GUARD_UNTIL.has(spec.until)) fail(`${w} ${degree}: bad until ${JSON.stringify(spec.until)}`);
    if (spec.until === "nextMeleeOrTurnEnd" && (degree !== "success" || spec.on !== "target")) fail(`${w} ${degree}: nextMeleeOrTurnEnd is only valid for success on the target`);
    if (spec.until === "nextAttackOrTurnEnd" && (degree !== "success" || spec.on !== "target")) fail(`${w} ${degree}: nextAttackOrTurnEnd is only valid for success on the target`);
  }
}

/** #3163: the optional `strike` step fields the Strike-sequence feats use (semantics: scripts/sequence-strike-fields.mjs). */
const STRIKE_FIELD_KEYS = ["hand", "onlyIfPreviousHit", "attackBonus", "mapDeferred", "mapFromLast", "bothHitNote"];

function checkStrikeFields(step, index, where) {
  if (step.hand !== undefined && step.hand !== "main" && step.hand !== "off") fail(`${where}: hand must be "main" or "off"`);
  for (const key of ["onlyIfPreviousHit", "mapDeferred", "mapFromLast"]) if (step[key] !== undefined && typeof step[key] !== "boolean") fail(`${where}: bad ${key}`);
  if (step.attackBonus !== undefined && !isPosInt(step.attackBonus)) fail(`${where}: bad attackBonus`);
  if (step.bothHitNote !== undefined && !(typeof step.bothHitNote === "string" && step.bothHitNote.trim())) fail(`${where}: bad bothHitNote`);
  if (index === 0 && (step.onlyIfPreviousHit !== undefined || step.attackBonus !== undefined || step.bothHitNote !== undefined)) fail(`${where}: the first step has no previous Strike`);
  if (step.mapDeferred === true && step.mapFromLast === true) fail(`${where}: mapDeferred and mapFromLast cannot both be set`);
}

function checkStep(step, index, params) {
  const where = `step ${index + 1}`;
  if (!isObj(step)) fail(`${where}: must be an object`);
  if (!STEP_KINDS.includes(step.kind)) fail(`${where}: unknown step kind ${JSON.stringify(step.kind)}`);
  const hasDc = params.dc !== undefined;
  switch (step.kind) {
    case "stride":
      allowedKeys(step, new Set(["kind", "toward", "maxFeet", "endAdjacent"]), where);
      if (step.toward !== "target") fail(`${where}: stride needs toward: "target"`);
      if (step.maxFeet !== undefined && !isPosNum(step.maxFeet)) fail(`${where}: bad maxFeet`);
      if (step.endAdjacent !== undefined && typeof step.endAdjacent !== "boolean") fail(`${where}: bad endAdjacent`);
      break;
    case "skillCheck":
      allowedKeys(step, new Set(["kind", "action", "skill", "alternateSkill", "against", "rangeFeet", "onSuccess", "onCriticalSuccess", "onCriticalFailure", "offGuardAgainst"]), where);
      if (step.action !== undefined && !SKILL_ACTIONS.has(step.action)) fail(`${where}: unknown action ${JSON.stringify(step.action)}`);
      checkRange(step, where);
      if (!SKILLS.has(step.skill)) fail(`${where}: unknown skill ${JSON.stringify(step.skill)}`);
      if (step.alternateSkill !== undefined && !SKILLS.has(step.alternateSkill)) fail(`${where}: unknown alternateSkill`);
      if (step.against !== "perceptionDC" && step.against !== "dc") fail(`${where}: against must be "perceptionDC" or "dc"`);
      if (step.against === "dc" && !hasDc) fail(`${where}: against "dc" needs the sequence's dc`);
      if (step.offGuardAgainst !== undefined) checkOffGuardAgainst(step.offGuardAgainst, where);
      if (step.onSuccess !== undefined || step.offGuardAgainst === undefined) checkConditions(step.onSuccess, `${where} onSuccess`);
      if (step.onCriticalSuccess !== undefined) checkConditions(step.onCriticalSuccess, `${where} onCriticalSuccess`);
      if (step.onCriticalFailure !== undefined) {
        if (step.offGuardAgainst?.criticalFailure !== undefined) fail(`${where}: onCriticalFailure and offGuardAgainst.criticalFailure would both handle the critical failure`);
        // The only approximated skill-check outcome: a gmNote for a backfire
        // the module does not model (Feint's "you are off-guard against its
        // melee attacks").
        if (!isObj(step.onCriticalFailure) || Object.keys(step.onCriticalFailure).some((k) => k !== "approximate")) fail(`${where}: onCriticalFailure may only carry approximate`);
        checkApproximate(step.onCriticalFailure.approximate, `${where} onCriticalFailure`, { gmNoteOnly: true });
      }
      break;
    case "strike":
      allowedKeys(step, new Set(["kind", "weaponRequirement", "mapIncrement", "extraDice", "onHit", ...STRIKE_FIELD_KEYS]), where);
      if (step.weaponRequirement !== undefined) checkWeaponRequirement(step.weaponRequirement, where);
      checkStrikeFields(step, index, where);
      if (step.mapIncrement !== undefined && !(Number.isInteger(step.mapIncrement) && step.mapIncrement >= 0)) fail(`${where}: bad mapIncrement`);
      if (step.extraDice !== undefined && !isPosInt(step.extraDice)) fail(`${where}: bad extraDice`);
      checkConditions(step.onHit, `${where} onHit`);
      break;
    case "save": {
      allowedKeys(step, new Set(["kind", "save", "dc", "rangeFeet", "degrees", "immuneSeconds"]), where);
      checkRange(step, where);
      if (!SAVES.has(step.save)) fail(`${where}: unknown save ${JSON.stringify(step.save)}`);
      if (step.dc === undefined ? !hasDc : !(DC_NAMES.has(step.dc) || isPosNum(step.dc))) fail(`${where}: save needs a valid dc`);
      if (!isObj(step.degrees)) fail(`${where}: degrees must be an object`);
      for (const key of Object.keys(step.degrees)) if (!DEGREES.includes(key)) fail(`${where}: unknown degree ${key}`);
      for (const degree of DEGREES) if (step.degrees[degree] !== undefined) checkDegreeBlock(step.degrees[degree], `${where} ${degree}`);
      if (step.immuneSeconds != null && !isPosNum(step.immuneSeconds)) fail(`${where}: bad immuneSeconds`);
      break;
    }
    case "applyEffect":
      allowedKeys(step, new Set(["kind", "conditions", "durationSeconds", "rangeFeet", "approximate"]), where);
      checkRange(step, where);
      checkConditions(step.conditions, `${where} conditions`);
      if (!step.conditions.length && step.approximate === undefined) fail(`${where}: applyEffect needs conditions`);
      if (!isPosNum(step.durationSeconds) && !NAMED_DURATIONS.has(step.durationSeconds)) fail(`${where}: applyEffect needs a durationSeconds`);
      if (step.approximate !== undefined) checkApproximate(step.approximate, where);
      break;
    case "selfEffect":
      allowedKeys(step, new Set(["kind", "valueFrom"]), where);
      if (step.valueFrom !== "rageRounds") fail(`${where}: selfEffect needs valueFrom: "rageRounds"`);
      break;
    case "endEffect":
      allowedKeys(step, new Set(["kind", "slug", "applied", "always"]), where);
      if ((step.slug === undefined) === (step.applied === undefined)) fail(`${where}: endEffect needs exactly one of slug or applied`);
      if (step.slug !== undefined && !(typeof step.slug === "string" && /^[a-z0-9-]+$/.test(step.slug))) fail(`${where}: bad endEffect slug`);
      if (step.applied !== undefined && step.applied !== true) fail(`${where}: endEffect applied must be true`);
      if (step.always !== undefined && typeof step.always !== "boolean") fail(`${where}: endEffect always must be a boolean`);
      break;
    case "applyConditionUntilRest":
      allowedKeys(step, new Set(["kind", "slug"]), where);
      if (step.slug !== "fatigued") fail(`${where}: applyConditionUntilRest supports only fatigued`);
      break;
    case "selfSkillCheck":
      allowedKeys(step, new Set(["kind", "skill", "dcFrom"]), where);
      if (!SKILLS.has(step.skill)) fail(`${where}: unknown skill ${JSON.stringify(step.skill)}`);
      if (step.dcFrom !== "sacredDefense") fail(`${where}: selfSkillCheck needs dcFrom: "sacredDefense"`);
      break;
    case "applyEffectItem": {
      allowedKeys(step, new Set(["kind", "effect", "dcFlag", "degreeFlag", "fromDegree", "lockOnCriticalFailureSeconds"]), where);
      if (step.effect !== "selfEffect") fail(`${where}: applyEffectItem needs effect: "selfEffect"`);
      for (const key of ["dcFlag", "degreeFlag"]) if (!(typeof step[key] === "string" && /^[A-Za-z0-9_-]+$/.test(step[key]))) fail(`${where}: bad ${key}`);
      if (!isObj(step.fromDegree) || !Object.keys(step.fromDegree).length) fail(`${where}: fromDegree must be a non-empty object`);
      for (const [degree, pick] of Object.entries(step.fromDegree)) {
        if (degree !== "success" && degree !== "criticalSuccess") fail(`${where}: fromDegree maps only success and criticalSuccess, not ${degree}`);
        if (!isObj(pick) || Object.keys(pick).some((k) => k !== "degree") || !isPosNum(pick.degree)) fail(`${where}: fromDegree ${degree} needs { degree: a positive number }`);
      }
      if (step.lockOnCriticalFailureSeconds !== undefined && !isPosNum(step.lockOnCriticalFailureSeconds)) fail(`${where}: bad lockOnCriticalFailureSeconds`);
      if (!params.steps.slice(0, index).some((st) => st?.kind === "selfSkillCheck")) fail(`${where}: applyEffectItem reads the check before it`);
      break;
    }
    default:
  }
}

function checkRequires(requires) {
  if (!Array.isArray(requires)) fail("requires must be an array");
  for (const p of requires) {
    if (!isObj(p)) fail("requires: each predicate must be an object");
    if (p.type === "lastActionDealtDamage") {
      if (p.target !== undefined && p.target !== "same") fail('requires: lastActionDealtDamage target must be "same"');
    } else if (p.type === "lastActionWasStrike") {
      // no parameters
    } else if (p.type === "weapon") {
      checkWeaponRequirement(p, "requires weapon");
    } else if (p.type === "lastStrikeFailed") {
      // #3163: Finish the Job: the last action was a failed (not critically failed) Strike with a one-handed firearm or crossbow.
      if (p.weapon !== "firearm") fail('requires: lastStrikeFailed needs weapon: "firearm"');
    } else if (p.type === "twoWeapons") {
      // #3163: Two-Weapon Fusillade: two weapons, each in a different hand, at least one a loaded firearm or crossbow.
      if (p.oneLoaded !== true) fail("requires: twoWeapons needs oneLoaded: true");
    } else {
      fail(`requires: unknown predicate ${JSON.stringify(p.type)}`);
    }
  }
}

/**
 * Load-time validation of a `sequence` descriptor's `params`. Returns
 * `{ ok: true }` or `{ ok: false, error }` (the error names `slug`). Pure and
 * never throws: an entry that fails is rejected and never offered.
 */
export function validateSequence(params, { slug = "?" } = {}) {
  try {
    if (!isObj(params)) fail("params must be an object");
    if (!Array.isArray(params.steps) || !params.steps.length) fail("steps must be a non-empty array");
    if (params.dc !== undefined && !(DC_NAMES.has(params.dc) || isPosNum(params.dc))) fail(`bad dc ${JSON.stringify(params.dc)}`);
    if (params.spend !== undefined) {
      if (!isObj(params.spend) || Object.keys(params.spend).some((k) => k !== "mythic") || !isPosInt(params.spend.mythic)) fail("spend must be { mythic: positive integer }");
    }
    if (params.requires !== undefined) checkRequires(params.requires);
    for (const key of Object.keys(params)) if (!["steps", "requires", "spend", "dc"].includes(key)) fail(`unknown field ${key}`);
    params.steps.forEach((step, i) => checkStep(step, i, params));
    return { ok: true };
  } catch (err) {
    const message = err instanceof SequenceError ? err.message : `unreadable sequence (${err?.message})`;
    return { ok: false, error: `${slug}: ${message}` };
  }
}

// --- deterministic vocabulary summary ---------------------------------------

const DEGREE_LABELS = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };

function secondsLabel(seconds) {
  if (typeof seconds === "string") return seconds === "actorNextTurnStart" ? "until your next turn" : seconds === "actorNextTurnEnd" ? "until the end of your next turn" : seconds;
  if (seconds == null) return null;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${Math.ceil(seconds / 6)} rd`;
}

function conditionText(c) {
  const name = c.value != null ? `${c.slug} ${c.value}` : c.slug;
  const d = secondsLabel(c.durationSeconds);
  return d ? `${name} ${d}` : name;
}

function approximateText(approximate) {
  return approximateList(approximate)
    .map((a) => (a.kind === "removeFromPlay" ? `removed from play ${secondsLabel(a.durationSeconds)}` : "GM adjudicates the rest"))
    .join(", ");
}

function degreeText(block) {
  const parts = [];
  if (block?.none && !(block.conditions ?? []).length && block.approximate === undefined) return "unaffected";
  for (const c of block?.conditions ?? []) parts.push(conditionText(c));
  if (block?.approximate !== undefined) parts.push(`approximate: ${approximateText(block.approximate)}`);
  return parts.join(", ") || "no effect";
}

/**
 * The deterministic summary of a sequence against `targetName` (the
 * reasoning model never reads feat prose): "Stride, Feint Goblin, Strike
 * Goblin". `opts.dc` is the resolved DC, named in a save step ("Will DC 41
 * Ogre"). Never throws.
 */
/** #3163: the vocabulary text of one `strike` step, naming what its new fields do. */
function strikeText(step, targetName) {
  const wr = step.weaponRequirement ?? {};
  let text = `${wr.ranged === true ? "ranged " : wr.melee === true && wr.combination === true ? "melee " : ""}Strike ${targetName}`;
  if (step.hand) text += ` with the ${step.hand}-hand weapon`;
  if (step.onlyIfPreviousHit) text += " (only if the previous Strike hit)";
  if (step.attackBonus) text += ` at +${step.attackBonus} if the previous Strike hit`;
  if (step.mapFromLast) text += " at the last Strike's multiple attack penalty";
  if (step.mapDeferred) text += " (no multiple attack penalty until the group is done)";
  return text;
}

export function summarizeSequence(params, targetName, { dc = null } = {}) {
  try {
    const parts = [];
    for (const step of params.steps) {
      switch (step.kind) {
        case "stride":
          parts.push("Stride");
          break;
        case "skillCheck":
          parts.push(`${step.action === "feint" ? "Feint" : `${step.skill} check on`} ${targetName}`);
          break;
        case "strike":
          parts.push(strikeText(step, targetName));
          break;
        case "save": {
          const label = `${step.save[0].toUpperCase()}${step.save.slice(1)}`;
          const head = Number.isFinite(dc) ? `${label} DC ${dc} ${targetName}` : `${label} save ${targetName}`;
          const degrees = DEGREES.filter((d) => step.degrees?.[d] !== undefined).map((d) => `${DEGREE_LABELS[d]}: ${degreeText(step.degrees[d])}`);
          parts.push(degrees.length ? `${head}; ${degrees.join("; ")}` : head);
          break;
        }
        case "applyEffect":
          parts.push(`${step.conditions.map(conditionText).join(", ") || "effect"} on ${targetName}${step.approximate !== undefined ? ` (approximate: ${approximateText(step.approximate)})` : ""}`);
          break;
        case "selfEffect":
          parts.push("gain a damage bonus equal to the rounds left in Rage");
          break;
        case "endEffect":
          if (step.slug === "effect-rage") parts.push("Rage ends");
          break;
        case "applyConditionUntilRest":
          parts.push(`${step.slug} until rest`);
          break;
        case "selfSkillCheck":
          parts.push(`${step.skill[0].toUpperCase()}${step.skill.slice(1)} check on yourself (DC 30, or 40 at legendary)`);
          break;
        case "applyEffectItem":
          parts.push("temporary Hit Points by the degree (critical failure: locked for a day)");
          break;
        default:
      }
    }
    const spend = params.spend?.mythic ? `${params.spend.mythic} Mythic Point${params.spend.mythic === 1 ? "" : "s"}: ` : "";
    return `${spend}${parts.join(", ")}`;
  } catch {
    return targetName;
  }
}

// --- DC resolver and requirement predicates ---------------------------------

const finiteDc = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const maxOf = (values) => {
  const nums = values.map(finiteDc).filter((v) => v !== null);
  return nums.length ? Math.max(...nums) : null;
};
const listOf = (collection) => {
  if (!collection) return [];
  if (Array.isArray(collection.contents)) return collection.contents;
  if (Array.isArray(collection)) return collection;
  return Object.values(collection);
};

/** The actor's highest class DC. pf2e 8.5.0: `actor.classDC` is the primary
 * class Statistic, `actor.classDCs` every one (the system's own "class-spell"
 * DC takes the best of them); `system.attributes.classDC.dc` is the trace. */
export function classDcOf(actor) {
  return maxOf([actor?.classDC?.dc?.value, ...listOf(actor?.classDCs).map((s) => s?.dc?.value), actor?.system?.attributes?.classDC?.dc]);
}

/** The highest spell DC across the actor's spellcasting entries. */
function spellDcOf(actor) {
  return maxOf(listOf(actor?.spellcasting).map((entry) => entry?.statistic?.dc?.value));
}

/**
 * Resolves a sequence's `dc` spec against `actor`: "class", "spell",
 * "higherOfClassSpell" (the higher of the two, whichever exists when only one
 * does -- the system's own `class-spell` rule) or a fixed number. `null` when
 * no source is available: the feat is then NOT offered rather than rolling
 * against NaN.
 */
export function resolveFeatDC(actor, dcSpec) {
  try {
    if (dcSpec === "class") return classDcOf(actor);
    if (dcSpec === "spell") return spellDcOf(actor);
    if (dcSpec === "higherOfClassSpell") return maxOf([classDcOf(actor), spellDcOf(actor)]);
    return isPosNum(dcSpec) ? dcSpec : null;
  } catch {
    return null;
  }
}

const LAST_ACTION_TYPES = new Set(["lastActionWasStrike"]);

/** Whether an event-log event dealt damage: to `targetId` when given (null
 * means a required target is missing, so false), else to anyone. */
function lastEventDamaged(event, targetId) {
  const ids = event?.damagedIds;
  if (!Array.isArray(ids) || !ids.length || !ids.every((id) => typeof id === "string" && id)) return false;
  if (targetId === undefined) return true;
  return typeof targetId === "string" && ids.includes(targetId);
}

/**
 * Whether a sequence's `requires` hold. Last-action predicates read #978's
 * `lastAction` record through lastActionSatisfies (so a missing or stale
 * record is never assumed valid); `target: "same"` compares to `target.id`. A
 * `weapon` predicate needs the caller's `weaponMatches(predicate)`; any
 * predicate outside the closed set fails (unknown requirement text keeps the
 * feat not offered).
 */
export function sequenceRequirementsHold({ requires, lastAction, lastEvent, target, weaponMatches = null } = {}) {
  try {
    for (const predicate of requires ?? []) {
      if (predicate?.type === "lastActionDealtDamage") {
        // #1855: any action counts (Strike, spell, ability): the event log's last
        // event must list the chosen target among the creatures it damaged. A
        // missing or unreadable event fails closed.
        if (!lastEventDamaged(lastEvent, predicate.target === "same" ? (target?.id ?? null) : undefined)) return false;
      } else if (LAST_ACTION_TYPES.has(predicate?.type)) {
        if (!lastActionSatisfies(lastAction, [predicate], { targetId: target?.id ?? null })) return false;
      } else if (predicate?.type === "weapon" || predicate?.type === "twoWeapons") {
        if (typeof weaponMatches !== "function" || !weaponMatches(predicate)) return false;
      } else if (predicate?.type === "lastStrikeFailed") {
        // #3163: a failed (not critically failed) Strike; the weapon facts come from the caller's matcher.
        if (!lastActionSatisfies(lastAction, [{ type: "lastActionWasStrike" }], { targetId: target?.id ?? null })) return false;
        if (lastAction.strike.degree !== "failure") return false;
        if (typeof weaponMatches !== "function" || !weaponMatches({ ...predicate, limb: lastAction.strike.limb ?? null })) return false;
      } else {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

// --- the runner ---------------------------------------------------------------

const errText = (err) => String(err?.message ?? err ?? "error");
const STEP_DEP = { stride: "stride", skillCheck: "skillCheck", strike: "strike", save: "save", applyEffect: "applyEffect", selfEffect: "selfEffect", endEffect: "endEffect", applyConditionUntilRest: "applyConditionUntilRest", selfSkillCheck: "selfSkillCheck", applyEffectItem: "applyEffectItem" };

/**
 * Runs a validated `sequence` descriptor against `target`, step by step,
 * through injected executors (`deps.stride/skillCheck/strike/save/applyEffect`,
 * each `(step, ctx) => Promise<{ started, ... }>`; dungeon-combat.mjs binds the
 * real ones). Rules (#1118 spec):
 *  - the DC (`deps.resolveDC`) must resolve and, when `params.spend.mythic` is
 *    set, `deps.canSpendMythic` must hold -- otherwise nothing runs;
 *  - the Mythic spend happens ONCE, before the first step; a failed spend runs
 *    nothing;
 *  - a step with `started: false` (no legal target, a requirement failing
 *    mid-sequence, a throw) ABORTS: later steps are skipped, steps already
 *    resolved keep their effects, and when NOTHING resolved the spend is
 *    refunded once (`deps.gainMythic`) and the result is `performed: false`
 *    so the action is not spent;
 *  - a step reporting `stop: true` resolved but ends the sequence;
 *  - a save/applyEffect degree's `approximate` goes to `deps.applyApproximate`
 *    (failures only add a GM note);
 *  - never throws: every failure is reported in the result.
 * Returns `{ performed, attacks, strikeOutcomes, strikeDamaged, steps, refunded,
 * text, tone, gmNote?, mythic? }`. `strikeDamaged` runs parallel to
 * `strikeOutcomes` (#1859): whether each Strike took hit points off its target,
 * as the strike step reported it; `null` where a step reported an outcome
 * without saying (never read as damage).
 */
export async function runSequence({ descriptor, combat, combatant, target, deps = {} } = {}) {
  const none = (text) => ({ performed: false, attacks: 0, strikeOutcomes: [], strikeDamaged: [], steps: [], refunded: false, text, tone: "neutral" });
  try {
    const params = descriptor?.params;
    const valid = validateSequence(params, { slug: descriptor?.slug ?? "sequence" });
    if (!valid.ok) return none(valid.error);
    if (typeof deps.requirementsHold === "function" && !deps.requirementsHold()) return none("requirement no longer holds");
    const dc = params.dc !== undefined ? (deps.resolveDC?.(params.dc) ?? null) : null;
    if (params.dc !== undefined && !Number.isFinite(dc)) return none("no DC available");

    const spendN = params.spend?.mythic ?? 0;
    const gmLines = [];
    let mythic = null;
    if (spendN) {
      if (typeof deps.canSpendMythic !== "function" || !deps.canSpendMythic(spendN)) return none("cannot spend the Mythic Point");
      try {
        const spent = await deps.spendMythic(spendN);
        if (!spent) return none("the Mythic Point was not spent");
        mythic = { spent: spendN, before: spent.before, after: spent.after };
      } catch (err) {
        return none(`the Mythic Point write failed (${errText(err)})`);
      }
    }

    const steps = [];
    const texts = [];
    const strikeOutcomes = [];
    const strikeDamaged = [];
    let attacks = 0;
    let resolved = 0;
    let tone = "neutral";
    const state = {};
    let abortedAt = -1;
    for (const [index, step] of params.steps.entries()) {
      const record = { kind: step.kind, started: false };
      steps.push(record);
      let result;
      try {
        const run = deps[STEP_DEP[step.kind]];
        if (typeof run !== "function") throw new Error(`no ${step.kind} executor`);
        result = await run(step, { combat, combatant, target, dc, state, index, steps: params.steps });
      } catch (err) {
        record.error = errText(err);
        texts.push(`${step.kind} failed: ${record.error}`);
        abortedAt = index;
        break;
      }
      record.started = result?.started === true;
      record.text = result?.text ?? null;
      if (result?.outcome !== undefined) record.outcome = result.outcome;
      if (result?.text) texts.push(result.text);
      if (result?.gmNote) gmLines.push(result.gmNote);
      if (!record.started) {
        abortedAt = index;
        break;
      }
      // #3318: bookkeeping (a bonus effect, the end of Rage) is not the action happening: it neither counts as resolved nor spends the feat.
      if (result.silent === true) continue;
      resolved++;
      if (resolved === 1) {
        try {
          await deps.onFirstResolved?.();
        } catch (err) {
          gmLines.push(`could not post the feat card (${errText(err)})`);
        }
      }
      attacks += result.attacks ?? 0;
      strikeOutcomes.push(...(result.strikeOutcomes ?? []));
      // #1859: carry each Strike's "took HP" flag next to its outcome, so the two arrays stay parallel.
      for (let i = 0; i < (result.strikeOutcomes ?? []).length; i += 1) {
        strikeDamaged.push(Array.isArray(result.strikeDamaged) && typeof result.strikeDamaged[i] === "boolean" ? result.strikeDamaged[i] : null);
      }
      if (result.tone) tone = result.tone;
      // The degree's approximate result (save / applyEffect), reviewed per entry.
      const approximate = step.kind === "save" ? step.degrees?.[result.outcome]?.approximate : step.kind === "applyEffect" ? step.approximate : undefined;
      if (approximate !== undefined) {
        try {
          const applied = await deps.applyApproximate({ approximate, target, source: combatant, step, combat, dc });
          if (applied?.note) gmLines.push(applied.note);
          if (applied?.text) texts.push(applied.text);
        } catch (err) {
          gmLines.push(`approximate result could not be applied (${errText(err)}) -- adjudicate by hand`);
        }
      }
      if (result.stop) break;
    }

    // #3318: a step flagged `always` (taking a bonus effect back out) still runs when an earlier step aborted the sequence.
    if (abortedAt >= 0) {
      for (const step of params.steps.slice(abortedAt + 1)) {
        if (step.kind !== "endEffect" || step.always !== true) continue;
        try {
          await deps[STEP_DEP[step.kind]]?.(step, { combat, combatant, target, dc, state, index: abortedAt });
        } catch (err) {
          gmLines.push(`cleanup after an aborted sequence failed (${errText(err)})`);
        }
      }
    }

    let refunded = false;
    if (!resolved && mythic) {
      try {
        const back = await deps.gainMythic(spendN);
        refunded = !!back;
        mythic = null;
      } catch (err) {
        gmLines.push(`the Mythic Point could not be refunded (${errText(err)}) -- restore it by hand`);
      }
    }
    return {
      performed: resolved > 0,
      attacks,
      strikeOutcomes,
      strikeDamaged,
      steps,
      refunded,
      text: texts.join("; ") || "nothing happened",
      tone: resolved ? tone : "neutral",
      ...(gmLines.length ? { gmNote: gmLines.join("\n") } : {}),
      ...(mythic ? { mythic } : {}),
    };
  } catch (err) {
    return none(`sequence failed (${errText(err)})`);
  }
}

// --- approximate results ------------------------------------------------------

/** The flag (under the module's namespace) a removeFromPlay marker effect
 * carries: `{ restoreHidden, tokenUuid }`. */
export const REMOVED_FROM_PLAY_FLAG = "removedFromPlay";

/**
 * Applies a reviewed entry's `approximate` list to `target`:
 *  - `removeFromPlay { durationSeconds }`: creates the timed marker effect
 *    FIRST (`deps.createMarker({ target, source, durationSeconds,
 *    restoreHidden, label })`, which records whether the token was already
 *    hidden), then hides the token; a failed marker leaves the token alone, a
 *    failed hide takes the marker back out (`deps.deleteMarker`). The token is
 *    shown again by restoreFromPlay on expiry, manual removal or combat end.
 *  - `gmNote { text }`: `deps.whisper(text)`; the text is returned in `note`
 *    only when the whisper itself failed.
 * Returns `{ applied, note, text }` (`applied`: every piece took effect; `note`:
 * GM-facing problems and fallbacks; `text`: the public one-liner). Never throws.
 */
export async function applyApproximate({ approximate, target, source, deps, dc = null }) {
  const notes = [];
  const texts = [];
  let applied = true;
  for (const a of approximateList(approximate)) {
    try {
      if (a?.kind === "removeFromPlay") {
        const token = target?.token;
        if (!token) {
          applied = false;
          notes.push(`${target?.name ?? "The target"} has no token: remove it from play by hand for ${secondsLabel(a.durationSeconds)}`);
          continue;
        }
        const restoreHidden = token.hidden === true;
        let marker;
        try {
          // #1855: an entry that asks for a stored save also records the use's DC, the imprisoner and the token's space.
          const extras = a.save
            ? {
                dc: Number.isFinite(dc) ? dc : null,
                imprisonerId: source?.id ?? null,
                space: Number.isFinite(token.x) && Number.isFinite(token.y) ? { x: token.x, y: token.y } : null,
              }
            : undefined;
          marker = await deps.createMarker({ target, source, durationSeconds: a.durationSeconds, restoreHidden, label: deps.label ?? null, ...(extras ? { extras } : {}) });
        } catch (err) {
          applied = false;
          notes.push(`could not mark ${target.name} as removed from play (${errText(err)}): remove it from play by hand for ${secondsLabel(a.durationSeconds)}`);
          continue;
        }
        try {
          if (!restoreHidden) await token.update({ hidden: true });
        } catch (err) {
          applied = false;
          try {
            await deps.deleteMarker?.(marker);
          } catch {
            // best effort: the marker's own expiry still restores a visible token
          }
          notes.push(`could not hide ${target.name}'s token (${errText(err)}): remove it from play by hand for ${secondsLabel(a.durationSeconds)}`);
          continue;
        }
        texts.push(`removed from play ${secondsLabel(a.durationSeconds)}`);
      } else if (a?.kind === "gmNote") {
        try {
          await deps.whisper(a.text);
        } catch (err) {
          notes.push(`${a.text} (the GM whisper failed: ${errText(err)})`);
        }
      }
    } catch (err) {
      applied = false;
      notes.push(`approximate result failed (${errText(err)}) -- adjudicate by hand`);
    }
  }
  return { applied, note: notes.join("\n"), text: texts.join(", ") };
}

/** #1855: before the token is shown, put it on the space it occupied when it
 * was removed (`flag.space`), or the nearest free one (`deps.placeFree`, which
 * reports `{ moved, note? }`). A marker without a recorded space returns the
 * token in place and whispers a GM note. Never throws: the token is shown
 * whatever happens here. */
async function returnToSpace(token, flag, deps) {
  let note = null;
  try {
    if (flag?.space && Number.isFinite(flag.space.x) && Number.isFinite(flag.space.y) && typeof deps.placeFree === "function") {
      note = (await deps.placeFree(token, flag.space))?.note ?? null;
    } else if (!flag?.space) {
      note = `${token?.name ?? "A creature"} returns in place: the space it occupied was not recorded.`;
    }
  } catch (err) {
    console.error(`#1855: placing a returning creature failed: ${errText(err)}`);
  }
  if (note && typeof deps.whisper === "function") {
    try {
      await deps.whisper(note);
    } catch {
      // a lost whisper never blocks the return
    }
  }
}

/**
 * Shows a removed creature's token again. `opts.markers` is the list of
 * marker flags (`{ restoreHidden, tokenUuid }`) to restore from -- the
 * deleteItem hook passes the deleted marker's own flag; without it
 * `deps.markers(subject)` lists `{ id, flag }` and `deps.deleteMarkers(subject,
 * ids)` removes them afterwards. A token that was already hidden before the
 * removal (`restoreHidden`) stays hidden. Idempotent (a visible token is not
 * written again; #1855: it is first put back on its recorded space, or the
 * nearest free one) and never throws: a failure is logged and reported as
 * `false`. Resolves true when a token was shown.
 */
export async function restoreFromPlay(subject, deps, { markers = null } = {}) {
  try {
    const entries = markers ? markers.map((flag) => ({ flag })) : ((await deps.markers?.(subject)) ?? []);
    let restored = false;
    for (const { flag } of entries) {
      const token = await deps.tokenOf(subject, flag);
      if (token && flag?.restoreHidden !== true && token.hidden === true) {
        await returnToSpace(token, flag, deps);
        await token.update({ hidden: false });
        restored = true;
      }
    }
    if (!markers && entries.length) await deps.deleteMarkers?.(subject, entries.map((e) => e.id));
    return restored;
  } catch (err) {
    console.error(`#1118: restoring a creature removed from play failed: ${errText(err)}`);
    return false;
  }
}

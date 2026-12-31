import { CONDITION_IDS } from "./condition-uuid.mjs";
import { adjustForcedActions, actionsAvailable, overloadDamage, noteDancingImmune } from "./forced-actions.mjs"; // #3450; #3763
import { actorIsDeafened, segmentLabel } from "./troop-segments.mjs"; // #3450; #4393 segmentLabel: hearing is the Deafened read, troop-aware
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385, #3452: the option comes from the ability's own pack text
import { immuneToAny, immuneByProblems } from "./hazard-immunity.mjs"; // #3682
import { pinnedAbilityItem } from "./hazard-reset.mjs"; // #3452: the ability's text pin
import { isLivingActor } from "./npc-reactions-death.mjs"; // #2749: the module's one "living creature" test (not undead, construct or spirit)

// #3251 capability B: a hazard routine step with its own save and a reviewed per-degree table (`degrees`), e.g. Confounding Betrayal and
// Gravehall Trap. Never imports dungeon-combat.mjs (#2388): the save roller, the degree applier, the damage applier and the immunity reader
// arrive in `deps` (hazard-turn-runtime.mjs setHazardSaveCore, wired from module.mjs).
const MODULE_ID = "pf2e-dungeon-crawl";
const DEGREE_KEYS = Object.freeze(["criticalSuccess", "success", "failure", "criticalFailure"]);
const DEGREE_FIELDS = new Set(["damageMultiplier", "conditions", "penalties", "immuneSeconds", "persistent", "increaseConditions", "count"]); // #3447: persistent damage and a condition raised by 1 (Flensing Blades' bleed and Wounded)
const SAVE_TYPES = new Set(["fortitude", "reflex", "will"]);
const PENALTY_TYPES = new Set(["status", "circumstance", "item", "untyped"]);
// The FlatModifier selectors of npc-ability-parse.mjs PENALTY_SELECTORS (its values; that file is not imported, it pulls in the whole NPC parser).
const PENALTY_SELECTORS = new Set(["all", "attack-roll", "saving-throw", "skill-check", "fortitude", "reflex", "will", "perception", "ac", "all-speeds"]);
const CONDITION_SLUGS = new Set(Object.keys(CONDITION_IDS));
const PERSISTENT_TYPES = new Set(["bleed", "fire", "acid", "cold", "electricity", "poison", "mental", "force", "sonic", "spirit", "vitality", "void", "piercing", "slashing", "bludgeoning"]);
const MAX_COUNT_STEP = 3; // #3450: a creature has three actions, so no degree moves a dancing count by more than that
const HASH_RE = /^[0-9a-f]{14}$/;
const TYPE_ROLL_FIELDS = new Set(["formula", "map"]);
const DAMAGE_TYPES = new Set(["acid", "cold", "electricity", "fire", "sonic", "force", "mental", "poison", "spirit", "vitality", "void", "bludgeoning", "piercing", "slashing", "bleed"]);
const SECONDS_PER_ROUND = 6;
const SECONDS_PER_MINUTE = 60;

/** The scale applyBasicSaveDamage applies for each save outcome (x0.5 success, x1 failure, x2 critical failure); a x0 degree takes nothing. */
export const SAVE_OUTCOME_FOR_MULTIPLIER = Object.freeze({ 0.5: "success", 1: "failure", 2: "criticalFailure" });

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const nonEmpty = (s) => typeof s === "string" && s.trim().length > 0;
const posNum = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;

function durationProblems(o, where) {
  const has = ["rounds", "minutes"].filter((k) => o[k] !== undefined);
  if (has.length > 1) return [`${where}: give rounds or minutes, not both`];
  if (has.length === 1 && !posNum(o[has[0]])) return [`${where}: ${has[0]} must be a positive number`];
  return [];
}

export function degreeProblems(d, where, { durationRequired = false } = {}) {
  if (!isObj(d)) return [`${where} must be an object`];
  const p = [];
  const keys = Object.keys(d);
  if (keys.length === 0) p.push(`${where} must not be empty`);
  for (const k of keys) if (!DEGREE_FIELDS.has(k)) p.push(`${where}.${k} is not a degree field`);
  if (d.damageMultiplier !== undefined && ![0, 0.5, 1, 2].includes(d.damageMultiplier)) p.push(`${where}.damageMultiplier must be 0, 0.5, 1 or 2`);
  if (d.count !== undefined && !(Number.isInteger(d.count) && Math.abs(d.count) <= MAX_COUNT_STEP)) p.push(`${where}.count must be a whole number of actions from -${MAX_COUNT_STEP} to ${MAX_COUNT_STEP}`); // #3450
  if (d.immuneSeconds !== undefined && !posNum(d.immuneSeconds)) p.push(`${where}.immuneSeconds must be a positive number`);
  if (d.persistent !== undefined && !(isObj(d.persistent) && /^[\dd+\-() ]+$/.test(String(d.persistent.formula ?? "")) && /\d/.test(String(d.persistent.formula ?? "")) && PERSISTENT_TYPES.has(d.persistent.type))) p.push(`${where}.persistent must be { formula, type } with a damage type`);
  if (d.increaseConditions !== undefined && !(Array.isArray(d.increaseConditions) && d.increaseConditions.length > 0 && d.increaseConditions.every((c) => CONDITION_SLUGS.has(c)))) p.push(`${where}.increaseConditions must be a non-empty list of known condition slugs`);
  if (d.conditions !== undefined) {
    if (!Array.isArray(d.conditions)) p.push(`${where}.conditions must be an array`);
    else d.conditions.forEach((c, i) => {
      const w = `${where}.conditions[${i}]`;
      if (!isObj(c)) return p.push(`${w} must be an object`);
      if (!CONDITION_SLUGS.has(c.slug)) p.push(`${w}.slug is not a known condition`);
      if (c.value !== undefined && !(Number.isInteger(c.value) && c.value > 0)) p.push(`${w}.value must be a positive integer`);
      p.push(...durationProblems(c, w));
      if (durationRequired && c.rounds === undefined && c.minutes === undefined) p.push(`${w}: rounds or minutes required`);
    });
  }
  if (d.penalties !== undefined) {
    if (!Array.isArray(d.penalties)) p.push(`${where}.penalties must be an array`);
    else d.penalties.forEach((pen, i) => {
      const w = `${where}.penalties[${i}]`;
      if (!isObj(pen)) return p.push(`${w} must be an object`);
      if (!PENALTY_TYPES.has(pen.type)) p.push(`${w}.type must be status, circumstance, item or untyped`);
      if (!(typeof pen.value === "number" && Number.isFinite(pen.value) && pen.value !== 0)) p.push(`${w}.value must be a non-zero number`);
      if (!Array.isArray(pen.selectors) || pen.selectors.length === 0 || !pen.selectors.every((s) => PENALTY_SELECTORS.has(s))) p.push(`${w}.selectors must be a non-empty list of known selectors`);
      p.push(...durationProblems(pen, w));
      if (pen.rounds === undefined && pen.minutes === undefined) p.push(`${w}: rounds or minutes required`);
    });
  }
  return p;
}

/** The problems with a `degrees` table (empty when valid): all four degrees present, each a known, non-empty shape. */
export function validateDegrees(degrees) {
  if (!isObj(degrees)) return ["degrees must be an object"];
  const p = [];
  for (const k of DEGREE_KEYS) p.push(...(Object.hasOwn(degrees, k) ? degreeProblems(degrees[k], `degrees.${k}`) : [`degrees.${k} is required`]));
  for (const k of Object.keys(degrees)) if (!DEGREE_KEYS.includes(k)) p.push(`degrees.${k} is not a degree`);
  return p;
}

/**
 * #3452: the Chromatic Eruption's fields. `feet` is the emanation's radius (hazardEmanation only), `typeRoll` is `{ formula, map }` (a single die and one
 * distinct damage type per face; the step's damage type is then the pack's own `untyped` placeholder) and `ability` pins the hazard's own action item
 * the step reads its `area-damage` option from, `{ name, descriptionHash }`.
 */
function areaAndTypeProblems(step) {
  const p = [];
  if (step.targets === "hazardEmanation") {
    if (!(Number.isInteger(step.feet) && step.feet > 0 && step.feet % 5 === 0)) p.push("feet must be a positive multiple of 5 for a hazardEmanation");
  } else if (step.feet !== undefined) p.push("feet belongs to the hazardEmanation target only");
  if (step.typeRoll !== undefined) {
    const t = step.typeRoll;
    const sides = isObj(t) ? /^1d([1-9]\d*)$/.exec(String(t.formula ?? ""))?.[1] : undefined;
    if (!isObj(t) || sides === undefined) p.push("typeRoll.formula must be a single die such as 1d4");
    else {
      if (!Array.isArray(t.map) || t.map.length !== Number(sides) || new Set(t.map).size !== t.map.length || !t.map.every((x) => DAMAGE_TYPES.has(x))) p.push(`typeRoll.map must list ${sides} distinct damage types, one per face`);
      for (const k of Object.keys(t)) if (!TYPE_ROLL_FIELDS.has(k)) p.push(`typeRoll.${k} is not a field of typeRoll`);
      if (step.damage?.type !== "untyped") p.push("a typeRoll step's damage type must be the pack's own untyped placeholder");
    }
  }
  if (step.ability !== undefined && !(isObj(step.ability) && nonEmpty(step.ability.name) && HASH_RE.test(String(step.ability.descriptionHash)) && Object.keys(step.ability).length === 2)) p.push("ability must be { name, descriptionHash } with a 14 hex digit hash");
  return p;
}

/** The problems with a `{ action: "save", targets, save, damage?, traits?, degrees }` step; `allowedTargets` is hazard-turn's ROUTINE_TARGETS. */
export function validateSaveStep(step, allowedTargets = null) {
  if (!isObj(step)) return ["step must be an object"];
  const p = [];
  if (allowedTargets ? !allowedTargets.includes(step.targets) : !nonEmpty(step.targets)) p.push("targets must be a known target");
  if (!isObj(step.save) || !SAVE_TYPES.has(step.save.type) || !(Number.isInteger(step.save.dc) && step.save.dc > 0)) p.push("save must be { type: fortitude | reflex | will, dc: a positive integer }");
  if (step.damage !== undefined && !(isObj(step.damage) && /^[\dd+\-() ]+$/.test(String(step.damage.formula ?? "")) && /\d/.test(String(step.damage.formula ?? "")) && nonEmpty(step.damage.type))) p.push("damage must be { formula, type }");
  if (step.traits !== undefined && !(Array.isArray(step.traits) && step.traits.every(nonEmpty))) p.push("traits must be an array of strings");
  if (step.hearing !== undefined && typeof step.hearing !== "boolean") p.push("hearing must be true or false"); // #3450
  if (step.immuneBy !== undefined) p.push(...immuneByProblems(step.immuneBy)); // #3682
  if (step.living !== undefined && typeof step.living !== "boolean") p.push("living must be true or false"); // #2749
  if (step.overload !== undefined && !(isObj(step.overload) && /^[\dd+\-() ]+$/.test(String(step.overload.formula ?? "")) && /\d/.test(String(step.overload.formula ?? "")) && Object.keys(step.overload).length === 1)) p.push("overload must be { formula }");
  p.push(...areaAndTypeProblems(step)); // #3452
  const d = validateDegrees(step.degrees);
  p.push(...d);
  if (step.overload !== undefined && d.length === 0) for (const k of DEGREE_KEYS) if (step.degrees[k].count === undefined) p.push(`degrees.${k}.count is required when the step has an overload`); // #3450
  if (step.damage !== undefined && d.length === 0) for (const k of DEGREE_KEYS) if (step.degrees[k].damageMultiplier === undefined) p.push(`degrees.${k}.damageMultiplier is required when the step has damage`);
  return p;
}

const secondsOf = (o) => (o.rounds !== undefined ? o.rounds * SECONDS_PER_ROUND : o.minutes * SECONDS_PER_MINUTE);

/** One table degree in the shape applyNpcAbilityDegree reads (durations in seconds; a 1 round duration is 6 s). */
export function degreeFor(d) {
  return {
    none: false,
    conditions: (d.conditions ?? []).map((c) => ({ slug: c.slug, ...(c.value !== undefined ? { value: c.value } : {}), durationSeconds: secondsOf(c) })),
    penalties: (d.penalties ?? []).map((pen) => ({ type: pen.type, value: pen.value, selectors: [...pen.selectors], durationSeconds: secondsOf(pen) })),
    effects: [],
    immuneSeconds: d.immuneSeconds ?? null,
  };
}

/** The persistent-damage condition pf2e itself builds when a persistent formula is dropped on an actor (formula, type, DC 15); the same shape hazard-reaction-runtime.mjs addPersistent writes. */
export async function addPersistentDamage(actor, { formula, type }) {
  const base = globalThis.game?.pf2e?.ConditionManager?.getCondition?.("persistent-damage")?.toObject?.();
  if (!base) throw new Error("no persistent-damage condition");
  await actor.createEmbeddedDocuments("Item", [{ ...base, system: { ...base.system, persistent: { ...base.system?.persistent, formula, damageType: type, dc: 15 } } }]);
}

/** The riders of a degree row beyond its damage and conditions: persistent damage and conditions raised by 1 (a hazard's "or increases its wounded value by 1"). Returns the card text of what was applied. */
async function applyRiders(target, row, deps, itemName) {
  const out = [];
  if (row.persistent) {
    try {
      await (deps.addPersistent ?? addPersistentDamage)(target.actor, row.persistent);
      out.push(`${row.persistent.formula} persistent ${row.persistent.type}`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3447: ${itemName}'s persistent damage to ${target.name} failed:`, err?.message ?? err);
      out.push(`${row.persistent.formula} persistent ${row.persistent.type} FAILED -- apply by hand`);
    }
  }
  for (const slug of row.increaseConditions ?? []) {
    try {
      await target.actor.increaseCondition(slug);
      out.push(`${slug} +1`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3447: ${itemName}'s ${slug} on ${target.name} failed:`, err?.message ?? err);
      out.push(`${slug} +1 FAILED -- apply by hand`);
    }
  }
  return out;
}

/**
 * #3450: a degree row's `count` moves the creature's dancing count (Dance of Death's routine), and when the step has an `overload` and the new
 * count is more than the actions the creature can use, it takes that damage (doubled on a critical failure of this save). `shared.roll` holds
 * the one damage roll of the step (a hazard rolls its damage once). Returns the card lines; a failure is logged and never stops the step.
 */
async function applyDancingCount(target, row, outcome, step, combatant, deps, shared, itemName) {
  if (row.count === undefined) return [];
  const source = combatant?.tokenId ?? combatant?.token?.id ?? combatant?.token?.document?.id ?? null;
  const count = await (deps.adjustForcedActions ?? adjustForcedActions)(target.actor, row.count, source);
  const out = [`dancing ${count}`];
  const hit = step.overload ? overloadDamage(count, (deps.actionsAvailable ?? actionsAvailable)(target.actor), outcome, step.overload.formula) : null;
  if (!hit) return out;
  try {
    shared.roll ??= await (deps.rollDamage ?? rollHazardDamage)(hit.formula, "untyped", { combatant, flavor: `${itemName} (${hit.formula})` });
    await deps.applyBasicSaveDamage(shared.roll, SAVE_OUTCOME_FOR_MULTIPLIER[hit.multiplier], target, combatant, { reactions: false }); // not-area: Dance of Death's @Damage[10d6] ("from moving faster than its body can manage") carries no options:area-damage in the pack and names no area; it is a creature's own overload, not a burst // dmg-reaction: hazard a hazard routine's damage
    out.push(`${hit.formula} damage${hit.multiplier === 2 ? " (doubled)" : ""}`);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3450: ${itemName}'s overload damage to ${target.name} failed:`, err?.message ?? err);
    out.push(`${hit.formula} damage FAILED -- apply by hand`);
  }
  return out;
}

/** #2749: "living creature": the module's trait test (not undead, construct or spirit) and pf2e's own `modeOfBeing` (live: "living" | "undead" | "construct" | ...; absent in a compendium shape = living). */
const isLivingTarget = (actor) => isLivingActor(actor) && (actor?.modeOfBeing ?? "living") === "living";

const slugOf = (s) => String(s ?? "hazard").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The stand-in ability item a hazard routine hands the degree applier: a hazard has no ability item, so the id keys the temporary immunity by the hazard's name. */
export function routineItemFor(combatant, step) {
  const name = combatant?.name ?? combatant?.actor?.name ?? "Hazard";
  return { id: `hazard-routine:${slugOf(name)}`, name, img: combatant?.actor?.img ?? "icons/svg/trap.svg", system: { traits: { value: [...(step?.traits ?? [])] } } };
}

/** #3452: the default roller of a `typeRoll`: the die posted to chat, resolved to its total. */
export async function rollTypeRoll(formula, flavor = "") {
  const roll = new globalThis.Roll(formula);
  await roll.evaluate();
  try {
    await roll.toMessage({ flavor });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: posting the type roll failed:`, err?.message ?? err);
  }
  return roll.total;
}

/** Rolls `formula` as a pf2e DamageRoll of `type` (one roll, posted once). Throws when the system's DamageRoll is unavailable. */
export async function rollHazardDamage(formula, type, { combatant = null, flavor = "" } = {}) {
  const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
  if (!DamageRollClass) throw new Error("no DamageRoll class");
  const roll = new DamageRollClass(`(${formula})[${type}]`);
  await roll.evaluate();
  try {
    await roll.toMessage?.({ flavor, speaker: globalThis.ChatMessage?.getSpeaker?.({ actor: combatant?.actor, token: combatant?.token }) });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3251: posting the hazard's damage roll failed:`, err?.message ?? err);
  }
  return roll;
}

/**
 * Runs a save step: damage (when the step has any) is rolled once, each target in `deps.targets` rolls its own save, and its degree row is
 * applied (damage scaled by `damageMultiplier` through applyBasicSaveDamage, then the conditions, penalties and immunity through
 * applyDegree). A target inside its temporary-immunity window is skipped. One target's failure never stops the next; never throws.
 * `deps = { targets, rollSave, applyDegree, applyBasicSaveDamage, getImmunityUntil, worldTime, rollDamage?, post? }`; resolves to the number
 * of targets whose degree was applied.
 */
export async function runSaveStep(combat, combatant, step, deps = {}) {
  let handled = 0;
  try {
    const item = routineItemFor(combatant, step);
    const abilityItem = step.ability ? pinnedAbilityItem(combatant?.actor, step.ability) : undefined; // #3452
    if (step.ability && !abilityItem) { // the ability's text changed (or the item is gone): the module no longer knows what it says, so it does not run it
      console.warn(`${MODULE_ID} | #3452: ${step.ability.name} on ${item.name} changed since it was reviewed; the step did not run`);
      await deps.whisper?.(`<p>${esc(step.ability.name)} on ${esc(item.name)} has changed since it was reviewed, so the module did not run it. Resolve it by hand.</p>`);
      return 0;
    }
    const now = deps.worldTime?.() ?? globalThis.game?.time?.worldTime ?? 0;
    const immuneLines = [];
    if (deps.whisper && (step.hearing || step.immuneBy)) { // #3763: a dancer that has gained the dance's immunity (or been Deafened) keeps dancing; the GM is told once
      for (const t of [...new Map((deps.targets ?? []).map((x) => [(x.realCombatant ?? x).id, x])).values()]) { // #4393: once per creature, not once per troop segment
        try {
          const type = (step.immuneBy ? immuneToAny(t.actor, step.immuneBy, { traits: step.traits ?? [] }) : null) ?? (step.hearing && actorIsDeafened(t.actor) ? "auditory (Deafened)" : null);
          if (type) await noteDancingImmune(t, type, (html) => deps.whisper(html));
        } catch (err) {
          console.warn(`${MODULE_ID} | #3763: the dancing-immunity check for ${t?.name ?? "a creature"} failed:`, err?.message ?? err);
        }
      }
    }
    const targets = (deps.targets ?? [])
      .filter((t) => !step.living || isLivingTarget(t.actor)) // #2749: "all living creatures in the room" (Blood Drain): a construct, an undead or a spirit makes no save
      .filter((t) => !(step.hearing && actorIsDeafened(t.actor))) // #3450: only a creature that can hear makes the save (Deafened, a troop's segments too)
      .filter((t) => { // #3682: a creature immune to one of the step's reviewed types is unaffected (the troop actor's immunities, not a segment's)
        if (!step.immuneBy) return true;
        const type = immuneToAny(t.actor, step.immuneBy, { traits: step.traits ?? [], onUnreadable: () => immuneLines.push(`<p>${esc(t.name)}: its immunities could not be read, so it is treated as not immune. Check by hand.</p>`) });
        if (type) immuneLines.push(`<p>${esc(t.name)} is immune to ${esc(type)} and is unaffected</p>`);
        return !type;
      })
      .filter((t) => !(now < (deps.getImmunityUntil?.(combat, item.id, t.id) ?? 0)));
    if (!targets.length) {
      if (immuneLines.length) await deps.post?.(immuneLines.join(""));
      return 0;
    }
    let damageRoll = null;
    let damageType = step.damage?.type;
    if (step.typeRoll) { // #3452: "of a randomly determined type: 1d4, 1 acid, 2 cold, 3 electricity, 4 fire"
      const label = step.ability?.name ?? item.name;
      const total = Number(await (deps.rollType ?? rollTypeRoll)(step.typeRoll.formula, `${label}: damage type (${step.typeRoll.formula})`));
      damageType = Number.isInteger(total) ? step.typeRoll.map[total - 1] : undefined;
      if (!damageType) { // a roll off the table is never guessed at
        console.warn(`${MODULE_ID} | #3452: ${label}'s type roll ${total} is off its table; the step did not run`);
        return 0;
      }
      await deps.post?.(`<p>${esc(label)}: ${esc(step.typeRoll.formula)} = ${total}, ${esc(damageType)} damage.</p>`);
    }
    if (step.damage) {
      try {
        damageRoll = await (deps.rollDamage ?? rollHazardDamage)(step.damage.formula, damageType, { combatant, flavor: `${item.name} (${step.damage.formula} ${damageType})` });
      } catch (err) {
        console.warn(`${MODULE_ID} | #3251: rolling ${item.name}'s damage failed:`, err?.message ?? err);
      }
    }
    const lines = [];
    const sharedOverload = { roll: null }; // #3450
    for (const target of targets) {
      try {
        const outcome = await deps.rollSave(combatant, target, null, { save: step.save.type, dc: step.save.dc, traits: [...(step.traits ?? [])], rollOptions: [] });
        const row = step.degrees[outcome];
        if (!row) {
          console.warn(`${MODULE_ID} | #3251: ${item.name}: no save result for ${target.name}`);
          continue;
        }
        const scale = SAVE_OUTCOME_FOR_MULTIPLIER[row.damageMultiplier];
        if (damageRoll && scale) {
          try {
            await deps.applyBasicSaveDamage(damageRoll, scale, target, combatant, { reactions: false, ...(abilityItem ? { rollOptions: areaDamageOptionsFor({ item: abilityItem }) } : {}) }); // #3452: a step with an `ability` reads area-damage from that item's own pack text (Chromatic Eruption's @Damage[10d6[untyped]|options:area-damage]); the rest are not-area: Gravehall Trap's @Damage[4d6[bludgeoning]], Flensing Blades' @Damage[(2d10+10)[slashing]] and Lava Flume Tube's @Damage[4d6[fire]] carry no options:area-damage in the pack; Flensing Blades' text says "each creature in its path" (a path, not an area; #3452 handles area wording); Lava Flume Tube's text names a 10-foot radius but its @Damage enricher has no options:area-damage, and per #3385 the option is the pack text's, so none (runSaveStep has no routine text to read; add the option to the row when the pack text gains it) // dmg-reaction: hazard a hazard routine's damage
          } catch (err) {
            console.warn(`${MODULE_ID} | #3251: ${item.name}'s damage to ${target.name} failed:`, err?.message ?? err);
          }
        }
        const applied = await deps.applyDegree(combat, combatant, item, target, degreeFor(row));
        const riders = await applyRiders(target, row, deps, item.name); // #3447
        riders.push(...(await applyDancingCount(target, row, outcome, step, combatant, deps, sharedOverload, item.name))); // #3450
        handled += 1;
        lines.push(`${segmentLabel(target)}${target.name}: ${outcome} (${[applied, ...riders].filter((x) => x && x !== "no effect").join(", ") || "no effect"})`);
      } catch (err) {
        console.warn(`${MODULE_ID} | #3251: ${item.name} against ${target.name} failed:`, err?.message ?? err);
      }
    }
    if (lines.length || immuneLines.length) await deps.post?.(`${lines.length ? `<p>${lines.join("</p><p>")}</p>` : ""}${immuneLines.join("")}`);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3251: the save step failed:`, err?.message ?? err);
  }
  return handled;
}

/**
 * #1699: abilities an NPC uses when their Trigger happens, as free actions
 * that do not spend the reaction: Never Fall, Lifedrinker, Thus Always to
 * Tyrants, Numbing Strike, Warded Casting, Pallid Curse. This module holds the
 * pure helpers (Warded Casting's type choice, Never Fall's once-a-day flag, the
 * in-memory note of who last damaged a creature) and the reviewed table
 * data/npc-trigger-abilities.json, pinned to each item's own text by
 * `descriptionHash`; a changed text disables only that entry. Shaped like
 * npc-event-history.mjs. Pure apart from the table load and the actor flag.
 */
import { psycheProblems } from "./unleash-psyche.mjs"; // #2845
import { descriptionHash, LINKED_EFFECT_UUID_RE } from "./npc-prose-table.mjs";
import { selectChoice } from "./feat-effect-choices.mjs";
import { applyControlOutcome } from "./controlled-creature.mjs"; // #3290: Censorious Lash's control outcome (a leaf: no combat import)

const MODULE_ID = "pf2e-dungeon-crawl";

/** The triggers a table entry may name (the first two exist in npc-reactions.mjs, the rest are #1699's emitters; `nearbyPersistentBleed` is #2088's: another creature within reach took persistent bleed damage). */
export const TRIGGERS = Object.freeze(["reducedToZero", "died", "ownStrikeHit", "ownSpellCast", "ownDamageDealt", "nearbyPersistentBleed", "turnStart"]);

/** Items deliberately never offered, with why. Unleash Psyche, Debilitating Strike and Precise Debilitations belong to other tickets (Warning Hoot and Read the Cards are #2051's initiative-actions table). */
export const LEFT_OUT = Object.freeze([
  { name: "Recovery", reason: "the Spiral Seal is a hazard, not a creature combatant, so the reaction framework never reacts for it, and its data has no broken threshold field to test 'above its Broken Threshold' against" },
  { name: "Absorb Sin", reason: "it needs a creature the atrixyl can smell with its true sin scent, and the item leaves which creatures are sinful to the GM; evaluating it would mean inventing a sin test" },
  { name: "Chemical Fertilizer", reason: "its trigger is a creature Activating or being hit by an item with the alchemical trait, and the module holds no alchemical-item activation or alchemical trait on an item hit" },
  { name: "Primal Sink", reason: "its trigger is a save against a primal effect, and the module holds no primal trait on an effect, so the trigger cannot be evaluated" },
  { name: "Shelyn's Thanks", reason: "it is a haunt's trigger on being disabled and gives the Hope or Despair campaign result to the disabler's allies; neither a haunt being disabled nor that result is modelled, so it cannot be evaluated" },
  { name: "Ancestral Response", reason: "its trigger is a creature on the Material Plane calling out for Sie Goluo and it teleports him there; a call out and the plane-crossing arrival cannot be evaluated" },
]);

export const NEVER_FALL_SECONDS = 86400;
const WARD_TYPES = Object.freeze(["acid", "cold", "electricity", "fire"]);

/**
 * Warded Casting's resistance type: the one of acid/cold/electricity/fire that
 * most of the reactor's opponents can deal with a Strike. `opponentStrikeTypes`
 * is one list of Strike damage types per opponent. Ties go to the earlier type
 * in acid, cold, electricity, fire order; no data falls back to fire. Casters'
 * spell damage is not counted (it is not readable without casting).
 */
export function chooseWardType(opponentStrikeTypes) {
  const counts = new Map(WARD_TYPES.map((t) => [t, 0]));
  for (const types of Array.isArray(opponentStrikeTypes) ? opponentStrikeTypes : []) {
    for (const t of new Set(Array.isArray(types) ? types : [])) if (counts.has(t)) counts.set(t, counts.get(t) + 1);
  }
  let best = "fire";
  let bestN = 0;
  for (const t of WARD_TYPES) {
    const n = counts.get(t);
    if (n > bestN) { best = t; bestN = n; }
  }
  return best;
}

/** Never Fall has no frequency, so a flag holds when it was last used (world seconds). */
export function neverFallAvailable(actor, worldTime) {
  const usedAt = actor?.getFlag?.(MODULE_ID, "neverFall.usedAt");
  if (!Number.isFinite(usedAt)) return true;
  return worldTime - usedAt >= NEVER_FALL_SECONDS;
}

export async function markNeverFall(actor, worldTime) {
  await actor.setFlag(MODULE_ID, "neverFall.usedAt", worldTime);
}

const SOURCES = new Map();

/** Notes who is about to damage `targetActorId`, so the death seam can tell who killed it. */
export function noteDamageSource(targetActorId, { attackerCombatantId, damageTypes, kind, keptRound }) {
  SOURCES.set(targetActorId, { attackerCombatantId, damageTypes, kind, ...(keptRound !== undefined ? { keptRound } : {}) });
}

/** #4512: drops a note kept for a late death read (`keptRound` set) once the target is healed; a plain in-flight note is left alone. */
export function dropKeptDamageSource(targetActorId) {
  if (SOURCES.get(targetActorId)?.keptRound !== undefined) SOURCES.delete(targetActorId);
}

/** The last noted source of damage to `targetActorId`, cleared on read; null with none. */
export function takeDamageSource(targetActorId) {
  const note = SOURCES.get(targetActorId) ?? null;
  SOURCES.delete(targetActorId);
  return note;
}

/** #4512: the actor ids that hold a killer note right now (diagnostics only; reads nothing out). */
export function damageSourceKeys() {
  return [...SOURCES.keys()];
}

export function clearDamageSources() {
  SOURCES.clear();
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const HEAL_RE = /^(?:\d+|\d+d\d+(?:\+\d+)?)$/;
const SAVES = ["fortitude", "reflex", "will"];
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];
const TARGETS = ["target", "alliesInEmanation", "enemiesInEmanation", "self", "ally"];
const RELATIONS = ["any", "ally", "enemy"];

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function subjectProblems(s) {
  const p = [];
  if (!isObj(s)) return ["subject must be an object"];
  noExtra(s, ["relation", "killedByReactor", "wasLiving", "levelAtLeast", "levelAtLeastReactor"], "subject", p);
  if (s.relation !== undefined && !RELATIONS.includes(s.relation)) p.push(`subject.relation must be one of ${RELATIONS.join("/")}`);
  for (const k of ["killedByReactor", "wasLiving", "levelAtLeastReactor"]) if (s[k] !== undefined && s[k] !== true) p.push(`subject.${k} must be true`);
  if (s.levelAtLeast !== undefined && !(Number.isInteger(s.levelAtLeast) && s.levelAtLeast >= 0)) p.push("subject.levelAtLeast must be a non-negative integer");
  return p;
}

function effectProblems(e, i) {
  const p = [];
  const w = `effects[${i}]`;
  if (!isObj(e)) return [`${w}: must be an object`];
  noExtra(e, ["uuid", "to", "on", "choose"], w, p);
  if (!(typeof e.uuid === "string" && LINKED_EFFECT_UUID_RE.test(e.uuid))) p.push(`${w}: uuid must be a bestiary-effects item`);
  if (!TARGETS.includes(e.to)) p.push(`${w}: to must be one of ${TARGETS.join("/")}`);
  if (e.on !== undefined && !(Array.isArray(e.on) && e.on.length && e.on.every((d) => DEGREES.includes(d)))) p.push(`${w}: on must be a non-empty list of degrees`);
  if (e.choose !== undefined && !(isObj(e.choose) && Object.keys(e.choose).length && Object.values(e.choose).every((v) => Number.isFinite(v) || isStr(v)))) p.push(`${w}: choose must map rule-selection flags to values`);
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "trigger", "when", "subject", "healFormula", "standHp", "mistEscape", "bodyguard", "tempHp", "effects", "save", "resistance", "frequencyKind", "notes", "notesOn", "stances", "psyche", "cloak", "reviewer", "fixture"], "entry", p);
  if (!/^[a-z0-9-]+\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be <ability-slug>|<creature-slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!TRIGGERS.includes(e.trigger)) p.push(`trigger must be one of ${TRIGGERS.join("/")}`);
  if (e.when !== undefined) {
    if (!isObj(e.when)) p.push("when must be an object");
    else {
      noExtra(e.when, ["offGuardTarget", "damageType", "withinFeet"], "when", p);
      if (e.when.offGuardTarget !== undefined && e.when.offGuardTarget !== true) p.push("when.offGuardTarget must be true");
      if (e.when.damageType !== undefined && !isStr(e.when.damageType)) p.push("when.damageType must be a string");
      if (e.when.withinFeet !== undefined && !posInt(e.when.withinFeet)) p.push("when.withinFeet must be a positive integer");
    }
  }
  if (e.subject !== undefined) p.push(...subjectProblems(e.subject));
  if (e.healFormula !== undefined && !HEAL_RE.test(String(e.healFormula))) p.push("healFormula must be a number or dice formula");
  if (e.standHp !== undefined && !posInt(e.standHp)) p.push("standHp must be a positive integer");
  if (e.bodyguard !== undefined) {
    const b = e.bodyguard;
    if (!isObj(b)) p.push("bodyguard must be an object");
    else {
      noExtra(b, ["withinFeet", "flag", "trait", "resistance"], "bodyguard", p);
      if (!posInt(b.withinFeet)) p.push("bodyguard.withinFeet must be a positive integer");
      if (!isStr(b.flag)) p.push("bodyguard.flag must be a string");
      if (!isStr(b.trait)) p.push("bodyguard.trait must be a string");
      if (!isObj(b.resistance) || !isStr(b.resistance.type) || !posInt(b.resistance.value)) p.push("bodyguard.resistance must be { type, value } with a positive integer value");
    }
  }
  if (e.mistEscape !== undefined && e.mistEscape !== true) p.push("mistEscape must be true");
  if (e.tempHp !== undefined && !posInt(e.tempHp)) p.push("tempHp must be a positive integer");
  if (e.effects !== undefined) {
    if (!Array.isArray(e.effects) || !e.effects.length) p.push("effects must be a non-empty list");
    else e.effects.forEach((x, i) => p.push(...effectProblems(x, i)));
  }
  if (e.save !== undefined) {
    if (!isObj(e.save)) p.push("save must be an object");
    else {
      noExtra(e.save, ["stat", "dc", "enemiesOnly"], "save", p);
      if (!SAVES.includes(e.save.stat)) p.push(`save.stat must be one of ${SAVES.join("/")}`);
      if (!posInt(e.save.dc)) p.push("save.dc must be a positive integer");
      if (e.save.enemiesOnly !== undefined && e.save.enemiesOnly !== true) p.push("save.enemiesOnly must be true");
    }
  }
  if (e.resistance !== undefined) {
    const r = e.resistance;
    if (!isObj(r)) p.push("resistance must be an object");
    else {
      noExtra(r, ["amount", "types", "until", "flag"], "resistance", p);
      if (!posInt(r.amount)) p.push("resistance.amount must be a positive integer");
      if (!Array.isArray(r.types) || !r.types.length || !r.types.every(isStr)) p.push("resistance.types must be a non-empty list of strings");
      if (r.until !== "nextTurn") p.push("resistance.until must be nextTurn");
      if (r.flag !== undefined && !isStr(r.flag)) p.push("resistance.flag must be a string");
    }
  }
  if (e.frequencyKind !== undefined && !["flag-day", "item"].includes(e.frequencyKind)) p.push("frequencyKind must be flag-day or item");
  if (e.notes !== undefined && !(Array.isArray(e.notes) && e.notes.length && e.notes.every(isStr))) p.push("notes must be a non-empty list of strings");
  if (e.notesOn !== undefined && !(Array.isArray(e.notesOn) && e.notesOn.length && e.notesOn.every((d) => DEGREES.includes(d)))) p.push("notesOn must be a non-empty list of degrees");
  // #2166: a turnStart stance entry (Imperious Aura) lists the reviewed stance feat slugs it may run.
  if (e.stances !== undefined && !(Array.isArray(e.stances) && e.stances.length && e.stances.every((x) => typeof x === "string" && /^[a-z0-9-]+$/.test(x)))) p.push("stances must be a non-empty list of feat slugs");
  // #2845: Tisbah's Unleash Psyche rows carry a `psyche` block and run only from the turnStart trigger.
  if (e.psyche !== undefined) {
    p.push(...psycheProblems(e.psyche));
    if (e.trigger !== "turnStart") p.push("psyche entries must use the turnStart trigger");
  }
  // #3729: the Tide Giant's Cloak of High Tide row flips the pf2e roll-option toggle at the start of the giant's turn.
  if (e.cloak !== undefined) {
    if (e.cloak !== true) p.push("cloak must be true");
    if (e.trigger !== "turnStart") p.push("cloak entries must use the turnStart trigger");
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== 0 || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost: 0, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateTriggerTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no trigger ability is offered); failures are not cached. */
export async function loadTriggerTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-trigger-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateTriggerTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1699: skipping trigger-ability table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1699: trigger-ability table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadTriggerTable` has resolved. */
export function getTriggerTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setTriggerTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function matchTriggerEntry(entries, item) {
  if (!item || !Array.isArray(entries) || !entries.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return entries.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

// --- #1699 Task 3: Never Fall at the free death step -----------------------

const NEVER_FALL_NAME = /^Never Fall\b/i;

/**
 * The Never Fall `actor` could use now, or null: an NPC with a Never Fall free
 * action whose reviewed entry (name + description hash) resolves with a
 * positive `standHp`, and no use in the last day. Pure: no writes.
 */
export function neverFallOffer(actor, worldTime, table = getTriggerTable()) {
  if (!actor || actor.type !== "npc" || !neverFallAvailable(actor, worldTime)) return null;
  for (const item of Array.from(actor.items ?? [])) {
    if (item?.type !== "action" || !NEVER_FALL_NAME.test(item.name ?? "")) continue;
    const entry = matchTriggerEntry(table, item);
    if (entry?.trigger === "reducedToZero" && Number.isFinite(entry.standHp) && entry.standHp > 0) {
      const max = Number(actor.system?.attributes?.hp?.max);
      return { neverFall: true, item, entry, standHp: Number.isFinite(max) && max > 0 ? Math.min(max, entry.standHp) : entry.standHp };
    }
  }
  return null;
}

/**
 * Uses Never Fall: the creature remains standing at the entry's `standHp`,
 * the once-a-day flag is set and one chat line is posted. Resolves
 * `{ cancelled: true }`, or `{ cancelled: false }` when not offered or on any
 * failure (the creature then falls normally). Never throws. Spends no reaction.
 */
export async function useNeverFall(actor, name, worldTime) {
  try {
    const offer = neverFallOffer(actor, worldTime);
    if (!offer) return { cancelled: false };
    await actor.update({ "system.attributes.hp.value": offer.standHp });
    await markNeverFall(actor, worldTime);
    const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
    await ChatMessage.create({ content: game.i18n.format("PF2EDC.Dungeon.Combat.NeverFallChat", { name: esc(name ?? actor.name), hp: offer.standHp }) });
    return { cancelled: true };
  } catch (err) {
    console.error(`${MODULE_ID} | #1699: Never Fall failed:`, err?.message ?? err);
    return { cancelled: false };
  }
}

/** Splits reaction options into the free ones (each runs on its own, never
 * spending or needing the reactor's reaction) and the rest. */
export function splitFreeOptions(options) {
  const list = Array.isArray(options) ? options : [];
  return { free: list.filter((o) => o?.def?.free), rest: list.filter((o) => !o?.def?.free) };
}

// --- #1699 Task 5: executing the abilities ---------------------------------
//
// Every executor takes `(args, deps)` like executeSoulFeast (npc-reactions-other-death.mjs) and returns
// `{ performed, text, tone, gmNote? }`. `args`: { combat, reactor, item, entry, subject?, target? }. `deps` (all
// injected by dungeon-combat.mjs, so this file stays free of the combat engine):
//   applyNpcSelfHeal(reactor, item, { params: { formula } }) -> { performed, healed, text, tone }
//   rollSave(reactor, target, item, { save, dc, traits, rollOptions }) -> degree | null
//   loadEffect(uuid) -> effect document (toObject()); effectSource(reactor, item, effect, recipient) -> item source
//   createEffectItem(actor, source) -> created; grantTempHp(actor, amount) (never lowers a larger value)
//   postUsage(item) (the usage card plus one frequency use); emanation(combat, reactor, feet) -> { allies, enemies }
//   distanceFeet(combat, a, b); opponentStrikeTypes(combat, reactor) -> string[][]
// A free ability spends no reaction. Each one re-checks its trigger facts first; a stale one returns
// `{ performed: false }` having spent nothing (no roll, no effect, no frequency use, no usage card).

const MOD = MODULE_ID;
const NOT_PERFORMED = Object.freeze({ performed: false });
const live = (c) => Boolean(c?.actor) && !c.isDefeated;
const hpOf = (c) => c?.actor?.system?.attributes?.hp?.value ?? 0;
const nameOf = (c) => c?.name ?? c?.actor?.name ?? "a creature";

/** An item frequency that table-kind `item` says is used up (value 0). Items without a numeric value never block. */
export function frequencySpent(item, entry) {
  const f = item?.system?.frequency;
  return entry?.frequencyKind === "item" && Boolean(f) && typeof f.value === "number" && f.value <= 0;
}

/** The radius of the first `@Template[type:emanation|distance:N]` (or the newer `@Template[emanation|distance:N]`, #4512) in the item's own text, or null. */
export function emanationFeet(item) {
  const m = /@Template\[(?:type:)?emanation\|(?:[^\]]*\|)?distance:(\d+)/i.exec(item?.system?.description?.value ?? "");
  return m ? Number(m[1]) : null;
}

/**
 * A copy of the effect `source` with each `choose` entry (ChoiceSet flag -> value) preselected, so the system
 * never prompts (selectChoice also mirrors it into flags.pf2e.rulesSelections). Null when a flag has no
 * ChoiceSet or the value is not one of its choices. Never mutates `source`. No `choose` returns it unchanged.
 */
export function presetChoices(source, choose) {
  if (!choose || !Object.keys(choose).length) return source;
  let out = source;
  for (const [flag, value] of Object.entries(choose)) {
    const index = (out?.system?.rules ?? []).findIndex((r) => r?.key === "ChoiceSet" && r.flag === flag);
    if (index < 0) return null;
    const legal = Array.isArray(out.system.rules[index].choices) && out.system.rules[index].choices.some((c) => c?.value === value);
    if (!legal) return null;
    out = selectChoice(out, index, value);
    if (!out) return null;
  }
  return out;
}

/** Creates one linked effect on `recipient` with the entry's choice preset. True when it was created. Never throws. */
async function giveEffect(args, deps, spec, recipient, choose = spec.choose) {
  try {
    const effect = await deps.loadEffect(spec.uuid);
    if (typeof effect?.toObject !== "function") return false;
    let source = presetChoices(deps.effectSource(args.reactor, args.item, effect, recipient), choose);
    if (!source) return false;
    // An unlimited effect (Pallid Curse's failure) really lasts until removed; do not drop it at combat end.
    if (source.system?.duration?.unit === "unlimited" && source.flags?.[MOD]?.agentSelfEffect) {
      const { agentSelfEffect, ...rest } = source.flags[MOD];
      source = { ...source, flags: { ...source.flags, [MOD]: rest } };
    }
    await deps.createEffectItem(recipient.actor, source);
    return true;
  } catch (err) {
    console.error(`${MOD} | #1699: applying ${args.item?.name}'s effect failed:`, err?.message ?? err);
    return false;
  }
}

/** The usage card (and, for an item frequency, one use) once the ability really fired. */
async function finish(args, deps, result) {
  await deps.postUsage(args.item);
  return { performed: true, tone: "success", ...result };
}

/** Lifedrinker: the reactor regains the entry's own formula for the kill. */
export async function executeHealOnKill(args, deps) {
  const { reactor, subject, item, entry } = args;
  if (!live(reactor) || !entry?.healFormula || hpOf(subject) > 0 && !subject?.isDefeated) return NOT_PERFORMED;
  const healed = await deps.applyNpcSelfHeal(reactor, item, { params: { formula: entry.healFormula } });
  if (!healed?.performed) return NOT_PERFORMED;
  return finish(args, deps, { healed: healed.healed, text: healed.text ?? `regains ${healed.healed} HP`, tone: healed.tone ?? "success" });
}

/** Thus Always to Tyrants: allies in the emanation get the effect (+1 choice); enemies there save and a failure takes the -1 choice. */
export async function executeKillAura(args, deps) {
  const { combat, reactor, subject, item, entry } = args;
  if (!live(reactor)) return NOT_PERFORMED;
  if (frequencySpent(item, entry)) {
    try { await deps.whisperGm?.(`<p>${item.name}: already used (once per hour); the aura did not run.</p>`); } catch { /* the note never blocks */ } // #4512
    return NOT_PERFORMED;
  }
  if (hpOf(subject) > 0 && !subject?.isDefeated) return NOT_PERFORMED;
  const feet = emanationFeet(item);
  if (!feet) {
    // #4512: never a silent nothing: the GM is told why the aura did not run
    try { await deps.whisperGm?.(`<p>${item.name}: its emanation size could not be read from the item text (no @Template emanation); the aura did not run.</p>`); } catch { /* the note never blocks */ }
    return NOT_PERFORMED;
  }
  const { allies, enemies } = deps.emanation(combat, reactor, feet);
  const allySpec = entry.effects.find((e) => e.to === "alliesInEmanation");
  const enemySpec = entry.effects.find((e) => e.to === "enemiesInEmanation");
  const notes = [];
  let buffed = 0;
  let debuffed = 0;
  const buffedIds = new Set(); // #4431: the emanation lists a troop once per segment; the effect goes to the troop once
  for (const ally of allies) if (!buffedIds.has(ally.id) && buffedIds.add(ally.id) && await giveEffect(args, deps, allySpec, ally)) buffed += 1;
  const descriptor = { save: entry.save.stat, dc: entry.save.dc, traits: item.system?.traits?.value ?? [], rollOptions: [] };
  for (const enemy of enemies) {
    const degree = await deps.rollSave(reactor, enemy, item, descriptor);
    if (!degree) {
      notes.push(`${nameOf(enemy)}'s ${entry.save.stat} save could not be rolled; apply ${item.name}'s penalty by hand if it fails.`);
      continue;
    }
    if (!(enemySpec.on ?? ["failure", "criticalFailure"]).includes(degree)) continue;
    if (await giveEffect(args, deps, enemySpec, enemy)) debuffed += 1;
  }
  return finish(args, deps, {
    text: `${buffed} ${buffed === 1 ? "ally gains" : "allies gain"} +1 to attack rolls, ${debuffed} ${debuffed === 1 ? "enemy takes" : "enemies take"} -1 (Will DC ${entry.save.dc})`,
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  });
}

/** Numbing Strike: the Strike's target gets the linked effect, anchored (origin = the reactor) to the reactor's own turn. */
export async function executeOwnStrikeEffect(args, deps) {
  const { reactor, target, item, entry } = args;
  if (!live(reactor) || !live(target) || frequencySpent(item, entry)) return NOT_PERFORMED;
  if (!(await giveEffect(args, deps, entry.effects[0], target))) return NOT_PERFORMED;
  return finish(args, deps, { text: `${nameOf(target)} becomes clumsy 1 and slowed by 10 feet until the end of ${nameOf(reactor)}'s next turn`, target });
}

/** Warded Casting: the item's own effect with the resistance preset to the type most opponents' Strikes deal, plus 20 temp HP that never lower a larger value. */
export async function executeWardedCasting(args, deps) {
  const { combat, reactor, item, entry } = args;
  if (!live(reactor) || frequencySpent(item, entry)) return NOT_PERFORMED;
  const type = chooseWardType(deps.opponentStrikeTypes(combat, reactor));
  const before = reactor.actor.system?.attributes?.hp?.temp ?? 0;
  if (!(await giveEffect(args, deps, entry.effects[0], reactor, { [entry.resistance.flag]: type }))) return NOT_PERFORMED;
  // The effect's own TempHP rule may overwrite a larger existing value: restore the larger of the two.
  await deps.grantTempHp(reactor.actor, Math.max(before, entry.tempHp));
  return finish(args, deps, { text: `gains ${entry.tempHp} temporary HP and resistance ${entry.resistance.amount} to ${type}` });
}

/** Pallid Curse: the target's Fortitude save picks the effect; the undead-rise sentence goes to the GM on failure and critical failure. */
export async function executeCurseOnDamage(args, deps) {
  const { combat, reactor, target, item, entry } = args;
  if (!live(reactor) || !live(target) || frequencySpent(item, entry)) return NOT_PERFORMED;
  const within = entry.when?.withinFeet;
  if (within !== undefined && !(deps.distanceFeet(combat, reactor, target) <= within)) return NOT_PERFORMED;
  const degree = await deps.rollSave(reactor, target, item, { save: entry.save.stat, dc: entry.save.dc, traits: item.system?.traits?.value ?? [], rollOptions: [] });
  if (!degree) return NOT_PERFORMED;
  const notes = [];
  for (const spec of entry.effects.filter((e) => (e.on ?? []).includes(degree))) {
    if (!(await giveEffect(args, deps, spec, target))) notes.push(`${item.name}: could not apply its effect to ${nameOf(target)}; add it by hand.`);
  }
  if ((entry.notesOn ?? []).includes(degree)) notes.push(...(entry.notes ?? []));
  const label = { criticalSuccess: "critically succeeds", success: "succeeds", failure: "fails", criticalFailure: "critically fails" }[degree];
  return finish(args, deps, {
    text: `${nameOf(target)} ${label} the Fortitude save (DC ${entry.save.dc})`,
    target,
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  });
}

/**
 * #2088: persistent bleed damage in a chat message, or null. The pf2e system posts a persistent-damage tick at the end
 * of the afflicted creature's turn as `DamageRoll#toMessage` of a roll built with `evaluatePersistent: true` and the
 * flavor `[persistent,<type>]` (ConditionPF2e#onEndTurn), so the roll's `options.evaluatePersistent` marks a tick (a
 * direct `[bleed]` damage roll never carries it) and an instance's `persistent` and `type` give the damage type. The
 * speaker is the afflicted creature. Pure.
 */
export function persistentBleedFrom(message) {
  try {
    const roll = message?.rolls?.[0];
    if (roll?.options?.evaluatePersistent !== true) return null;
    const bleed = (roll.instances ?? []).filter((i) => i?.persistent === true && i.type === "bleed");
    const amount = bleed.reduce((sum, i) => sum + (Number(i.total) || 0), 0);
    const speaker = message.speaker ?? {};
    if (!bleed.length || !(amount > 0) || (!speaker.actor && !speaker.token)) return null;
    return { targetActorId: speaker.actor ?? null, targetTokenId: speaker.token ?? null, sceneId: speaker.scene ?? null, amount };
  } catch {
    return null;
  }
}

/** Bloodletting (Father Skinsaw): a creature within 5 feet took persistent bleed damage, so the reactor gains the entry's linked effect (40 temporary HP, 1 minute), once per round by the item's own frequency. The temporary HP never lower a larger existing amount. */
export async function executeNearbyBleedEffect(args, deps) {
  const { combat, reactor, target, item, entry } = args;
  if (!live(reactor) || !target || target.id === reactor.id || frequencySpent(item, entry)) return NOT_PERFORMED;
  const within = entry.when?.withinFeet;
  if (within !== undefined && !(deps.distanceFeet(combat, reactor, target) <= within)) return NOT_PERFORMED;
  const before = reactor.actor.system?.attributes?.hp?.temp ?? 0;
  if (!(await giveEffect(args, deps, entry.effects[0], reactor))) return NOT_PERFORMED;
  // The system's TempHP rule only raises temporary HP; restore the larger of the two if anything lowered it.
  try {
    await deps.grantTempHp(reactor.actor, Math.max(before, entry.tempHp));
  } catch (err) { // the effect is already on: spend the use rather than leave a free repeat
    console.error(`${MOD} | #2088: ${item.name}'s temporary HP check failed:`, err?.message ?? err);
  }
  return finish(args, deps, { text: `gains ${entry.tempHp} temporary HP for 1 minute as ${nameOf(target)} bleeds` });
}

/**
 * #2379: Frightful Strike and Exquisite Pain: the struck creature rolls the entry's save and takes the degree's conditions. The
 * 24-hour immunity is the entry's per degree (Frightful Strike every degree, Exquisite Pain a critical success only) and is recorded by
 * `applyDegree` (applyNpcAbilityDegree reads `immuneSeconds`); a creature
 * inside its window, or one the system says is immune, makes no save and the use is not spent. Deps beyond the usual: `applyDegree`,
 * `getImmunityUntil`, `worldTime`.
 */
export async function executeStrikeSaveRider(args, deps) {
  const { combat, reactor, target, item, entry } = args;
  if (!live(reactor) || !live(target) || !entry?.save || !entry.degrees) return NOT_PERFORMED;
  if (target.actor?.isImmuneTo?.(item) === true || deps.worldTime < deps.getImmunityUntil(combat, item.id, target.id)) return NOT_PERFORMED;
  const degree = await deps.rollSave(reactor, target, item, { save: entry.save.type, dc: entry.save.dc, traits: [...new Set([...(entry.save.traits ?? []), ...(item.system?.traits?.value ?? [])])], rollOptions: [] });
  if (!degree) return NOT_PERFORMED;
  const spec = entry.degrees[degree];
  const notes = [];
  let applied = "no effect";
  try {
    applied = (await deps.applyDegree(combat, reactor, item, target, spec)) || "no effect";
  } catch (err) {
    console.error(`${MOD} | #2379: applying ${item.name}'s ${degree} failed:`, err?.message ?? err);
    notes.push(`${item.name}: could not apply its ${degree} result to ${nameOf(target)}; apply it by hand.`);
  }
  if (spec?.control) {
    // #3290: a control outcome (Censorious Lash): the thrall record is written by controlled-creature.mjs; the save's own traits ride on a re-save.
    try {
      const traits = [...new Set([...(entry.save.traits ?? []), ...(item.system?.traits?.value ?? [])])];
      const controlSpec = { kind: spec.control.kind, resave: spec.control.resave ? { ...spec.control.resave, traits } : null };
      const done = await (deps.control ?? applyControlOutcome)(combat, reactor, target, item, controlSpec);
      if (done) applied = applied === "no effect" ? done : `${applied}; ${done}`;
      else notes.push(`${item.name}: ${nameOf(target)} is controlled by ${nameOf(reactor)} but the control could not be recorded; rule it by hand.`);
    } catch (err) {
      console.error(`${MOD} | #3290: recording ${item.name}'s control failed:`, err?.message ?? err);
      notes.push(`${item.name}: could not record ${nameOf(target)}'s control; rule it by hand.`);
    }
  }
  const label = { criticalSuccess: "critically succeeds", success: "succeeds", failure: "fails", criticalFailure: "critically fails" }[degree];
  return finish(args, deps, {
    text: `${nameOf(target)} ${label} the ${entry.save.type} save (DC ${entry.save.dc})${applied !== "no effect" ? `: ${applied}` : ""}`,
    target,
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  });
}

const EXECUTORS = {
  strikeSaveRider: executeStrikeSaveRider,
  nearbyBleedEffect: executeNearbyBleedEffect,
  healOnKill: executeHealOnKill,
  killAura: executeKillAura,
  ownStrikeEffect: executeOwnStrikeEffect,
  wardedCasting: executeWardedCasting,
  curseOnDamage: executeCurseOnDamage,
};

/**
 * Runs the free trigger ability a collector offered: `chosen` is `{ combat?, reactor, def, ctx }` (ctx carries
 * item, entry, subject for a death, target for an own event). `{}` for a kind that is not one of these. Never
 * throws: a failure is logged and nothing is reported as performed.
 */
export async function executeTriggerAbility(chosen, deps) {
  const run = EXECUTORS[chosen?.def?.kind];
  if (!run) return {};
  const { ctx = {}, ...rest } = chosen;
  const args = { item: ctx.item, entry: ctx.entry, subject: ctx.subject, target: ctx.target, ...rest };
  try {
    return await run(args, deps);
  } catch (err) {
    console.error(`${MOD} | #1699: ${chosen.def.label} failed:`, err?.message ?? err);
    return NOT_PERFORMED;
  }
}

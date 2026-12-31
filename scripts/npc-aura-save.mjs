/**
 * #2145: auras whose own save runs when a creature ends its turn inside them (Solar Flare, Death-Stealing Gaze,
 * Paralyzing Gaze). The reviewed rows live in data/npc-aura-save-table.json; a row matches an action item by name and the
 * `descriptionHash` of its text, so a changed or different-DC variant is never matched by name alone. This file holds the
 * validator, the loader and the pure rules (creature filter, toggle, radius, once-per-turn stamps); the executor that
 * rolls and applies is added below it and takes every Foundry-bound step through a deps bag.
 */
import { segmentViews, segmentLabel } from "./troop-segments.mjs"; // #4383
import { segmentStamp } from "./troop-area-fanout.mjs"; // #4431
import { descriptionHash } from "./npc-prose-table.mjs";
import { KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385

const MODULE_ID = "pf2e-dungeon-crawl";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v.length > 0;
const HASH_RE = /^[0-9a-f]{14}$/;
const UNTIL = ["endOfNextTurn"];

function conditionProblems(list, where) {
  if (!Array.isArray(list)) return [`${where} must be an array`];
  const p = [];
  list.forEach((c, i) => {
    if (!isObj(c) || !KNOWN_CONDITION_SLUGS.includes(c.slug)) return p.push(`${where}[${i}]: unknown condition slug`);
    if (!(c.value === null || (Number.isInteger(c.value) && c.value > 0))) p.push(`${where}[${i}]: value must be null or a positive integer`);
    if (!nonEmpty(c.sourceFamily)) p.push(`${where}[${i}]: sourceFamily required (every condition the module applies is attributed)`);
    if (c.until !== undefined && !UNTIL.includes(c.until)) p.push(`${where}[${i}]: until must be one of ${UNTIL.join("/")}`);
    if (c.durationSeconds !== undefined && c.durationSeconds !== null && !(Number.isInteger(c.durationSeconds) && c.durationSeconds > 0)) p.push(`${where}[${i}]: durationSeconds must be null or a positive integer`);
  });
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (!nonEmpty(e.key)) p.push("key required");
  if (!nonEmpty(e.name)) p.push("name required");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.timing !== "endTurn") p.push('timing must be "endTurn"');
  if (!(Number.isInteger(e.radiusFeet) && e.radiusFeet > 0)) p.push("radiusFeet must be a positive integer");
  const s = e.save;
  if (!isObj(s) || !["fortitude", "reflex", "will"].includes(s.stat) || !(Number.isInteger(s.dc) && s.dc > 0) || typeof s.basic !== "boolean") p.push("save must be { stat: fortitude|reflex|will, dc, basic }");
  if (e.toggle !== null && !(isObj(e.toggle) && nonEmpty(e.toggle.domain) && nonEmpty(e.toggle.option))) p.push("toggle must be null or { domain, option }");
  if (e.creatureFilter !== null && !(isObj(e.creatureFilter) && nonEmpty(e.creatureFilter.excludeTrait))) p.push("creatureFilter must be null or { excludeTrait }");
  if (e.damage !== null && !(isObj(e.damage) && /^\d+d\d+([+-]\d+)?$/.test(String(e.damage.formula)) && nonEmpty(e.damage.type))) p.push("damage must be null or { formula, type }");
  if (isObj(e.save) && e.save.basic && e.damage === null) p.push("a basic save needs damage");
  if (!isObj(e.degrees)) p.push("degrees must be an object");
  else {
    for (const k of Object.keys(e.degrees)) if (!["failure", "criticalFailure"].includes(k)) p.push(`unknown degree ${k}`);
    for (const k of ["failure", "criticalFailure"]) p.push(...conditionProblems(e.degrees[k], `degrees.${k}`));
  }
  if (!nonEmpty(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem and the rest load. */
export function validateAuraSaveTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (seen.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = [];
let LOADED = false;

/** The validated shipped table. Never rejects: a failure logs and leaves the table empty; a failed load is retried on the next call. */
export async function loadAuraSaveTable() {
  if (LOADED) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-aura-save-table.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateAuraSaveTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2145: skipping aura-save ${problem}`);
    TABLE_CACHE = entries;
    LOADED = true;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2145: aura save table unavailable:`, err?.message ?? err);
    return TABLE_CACHE;
  }
}

/** The loaded table, or [] before `loadAuraSaveTable` has resolved. */
export function getAuraSaveTable() {
  return TABLE_CACHE;
}

/** Test seam: replaces the table (null clears it). */
export function setAuraSaveTable(entries) {
  TABLE_CACHE = Array.isArray(entries) ? entries : [];
  LOADED = Array.isArray(entries) && entries.length > 0;
}

/** The row for an action `item`: its name and the hash of its description text must both match; else null. */
export function matchAuraSaveEntry(entries, item) {
  if (!item?.name || !Array.isArray(entries)) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return entries.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** Whether `actor` may be affected: the exclude-trait filter reads the live Set (`actor.traits`) and the source Array (`system.traits.value`). */
export function creatureAllowed(entry, actor) {
  if (!entry || !actor) return false;
  const trait = entry.creatureFilter?.excludeTrait;
  if (!trait) return true;
  if (typeof actor.traits?.has === "function" && actor.traits.has(trait)) return false;
  const list = actor.system?.traits?.value;
  return !(Array.isArray(list) && list.includes(trait));
}

/** Whether the bearer's aura is on: a row without a toggle is always on; else the live roll option, then the rule's own value; unreadable is off. */
export function auraOn(entry, bearerActor) {
  if (!entry?.toggle) return true;
  const { domain, option } = entry.toggle;
  const live = bearerActor?.rollOptions?.[domain]?.[option];
  if (typeof live === "boolean") return live;
  const rule = Array.from(bearerActor?.rules ?? []).find((r) => r?.key === "RollOption" && r.option === option);
  return rule?.value === true;
}

/** Whether a creature `distanceFeet` from the aura's center is inside it (inclusive; no line of sight needed). */
export function inAura(distanceFeet, entry) {
  return Number.isFinite(distanceFeet) && distanceFeet <= entry.radiusFeet + 1e-6;
}

const stampOf = ({ round, turn, creatureId, bearerId }) => `${round}:${turn}:${creatureId}:${bearerId}`;

/** Once per bearer, creature and turn end: false when this stamp was already recorded. */
export function shouldRun({ stamps, ...key }) {
  return !(Array.isArray(stamps) ? stamps : []).includes(stampOf(key));
}

/** The stamps with `key` added, older rounds dropped. */
export function recordStamp(stamps, key) {
  const prefix = `${key.round}:`;
  const kept = (Array.isArray(stamps) ? stamps : []).filter((s) => String(s).startsWith(prefix));
  const stamp = stampOf(key);
  return kept.includes(stamp) ? kept : [...kept, stamp];
}

// ---- the executor ----------------------------------------------------------------------------------------------------

const STAMP_FLAG = "auraOwnSaveLast";
const actionItemsOf = (actor) => Array.from(actor?.itemTypes?.action ?? Array.from(actor?.items ?? []).filter((i) => i?.type === "action"));

/**
 * The aura's conditions for `degree` (failure or critical failure; a success applies none), each applied through
 * `deps.applyCondition` (which flags `sourceFamily` and `sourceActorId`, #1784) and then timed: `until: endOfNextTurn`
 * through `deps.scheduleRemoval`, a `durationSeconds` of one round as an `npcAbilityExpiry` entry. A condition a reaction
 * negated, or that the creature already had at least as high, is neither reported as applied nor timed.
 */
async function applyDegreeConditions(combat, bearer, creature, item, entry, degree, deps) {
  const applied = [];
  for (const cond of entry.degrees[degree] ?? []) {
    const result = await deps.applyCondition(combat, creature, { slug: cond.slug, value: cond.value, sourceFamily: cond.sourceFamily }, { source: bearer });
    if (result === "negated") {
      applied.push(`${cond.slug} (negated)`);
      continue;
    }
    if (!result) continue;
    applied.push(cond.value ? `${cond.slug} ${cond.value}` : cond.slug);
    if (cond.until) await deps.scheduleRemoval(combat, creature, cond.slug, { until: cond.until, source: item.name });
    else if (Number.isFinite(cond.durationSeconds)) {
      await deps.recordExpiry(combat, {
        targetId: creature.id,
        ...segmentStamp(creature), // #4431: the expiry lifts the condition from THIS segment's actor
        conditionSlug: cond.slug,
        expiry: { untilRoundTurn: { round: (combat.round ?? 0) + Math.ceil(cond.durationSeconds / 6), turn: combat.turn ?? 0 } },
        expiresAtWorldTime: null,
        source: item.name,
      });
    }
  }
  return applied;
}

/**
 * #2145: `creature` just ended its turn. For every living, tokened bearer other than the creature that carries a reviewed
 * aura (matched by name and text hash) which is on, whose creature filter allows the creature and whose radius (measured from
 * the aura's center: the bearer's token, or its #1078 displaced halo point) contains the creature's token, the aura's save
 * is rolled once per bearer, creature and turn end, the damage of a basic save applied, and the degree's conditions applied
 * and timed. GM client and module combats only. Never throws: one bearer's failure is logged and the rest still run.
 *
 * `deps`: { table?, isActiveGm(), isModuleCombat(combat), auraCenterOf(combatant), distanceFeet(center, token),
 * rollNpcAbilitySave(bearer, creature, item, descriptor), rollDamage(formula), applyBasicSaveDamage(roll, outcome, creature, bearer),
 * applyCondition(combat, creature, condition, { source }), scheduleRemoval(combat, creature, slug, { until, source }),
 * recordExpiry(combat, entry), chatLine(data), whisperGm(html) }.
 */
export async function runAuraEndTurnSaves(combat, creature, deps) {
  try {
    if (!combat || !creature?.token || creature.isDefeated) return;
    if (!deps.isActiveGm() || !deps.isModuleCombat(combat)) return;
    const table = deps.table ?? getAuraSaveTable();
    if (!table.length) return;
    let stamps = combat.getFlag?.(MODULE_ID, STAMP_FLAG) ?? [];
    for (const bearer of Array.from(combat.combatants ?? [])) {
      if (bearer.id === creature.id || bearer.isDefeated || !bearer.token) continue;
      for (const item of actionItemsOf(bearer.actor)) {
        const entry = matchAuraSaveEntry(table, item);
        if (!entry) continue;
        try {
          if (!auraOn(entry, bearer.actor) || !creatureAllowed(entry, creature.actor)) continue;
          // #4383: a troop's segments are each in or out of the aura on their own ("make any checks or saves separately for each segment"): each segment in the aura saves once and is stamped by itself.
          for (const target of segmentViews(creature)) {
            if (!target.token) continue;
            const distance = deps.distanceFeet(deps.auraCenterOf(bearer), target.token);
            if (!inAura(distance, entry)) continue;
            const key = { round: combat.round ?? 0, turn: combat.turn ?? 0, creatureId: target.segmentTokenId != null ? `${creature.id}:${target.segmentTokenId}` : creature.id, bearerId: bearer.id };
            if (!shouldRun({ stamps, ...key })) continue;
            // Recorded before the roll, so a failure part-way never rolls the same turn end twice.
            stamps = recordStamp(stamps, key);
            await combat.setFlag?.(MODULE_ID, STAMP_FLAG, stamps);
            await runOne(combat, bearer, target, item, entry, deps);
          }
        } catch (err) {
          console.error(`${MODULE_ID} | #2145: ${item.name} of ${bearer.name} against ${creature.name} failed:`, err?.message ?? err);
        }
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2145: aura end-of-turn saves failed:`, err?.message ?? err);
  }
}

async function runOne(combat, bearer, creature, item, entry, deps) {
  const outcome = await deps.rollNpcAbilitySave(bearer, creature, item, {
    save: entry.save.stat,
    dc: entry.save.dc,
    traits: [...(item.system?.traits?.value ?? [])],
    rollOptions: [],
  });
  if (!outcome) {
    await deps.whisperGm(`<p>${creature.name}: ${item.name} ${entry.save.stat} DC ${entry.save.dc}: no save result -- apply the aura's effect by hand.</p>`);
    return;
  }
  if (entry.save.basic && entry.damage) {
    const roll = await deps.rollDamage(`${entry.damage.formula}[${entry.damage.type}]`);
    await deps.applyBasicSaveDamage(roll, outcome, creature, bearer, { rollOptions: areaDamageOptionsFor({ item }) }); // #3385: area iff the aura text says options:area-damage
  }
  const applied = outcome === "failure" || outcome === "criticalFailure" ? await applyDegreeConditions(combat, bearer, creature, item, entry, outcome, deps) : [];
  await deps.chatLine({ bearer: bearer.name, aura: item.name, creature: `${segmentLabel(creature)}${creature.name}`, outcome, save: entry.save.stat, dc: entry.save.dc, applied: applied.join(", ") });
}

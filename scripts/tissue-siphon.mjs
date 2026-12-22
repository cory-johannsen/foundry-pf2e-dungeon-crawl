/**
 * #3377: the Fleshforged Conformer's Tissue Siphon (pf2e 8.7.2, 1 action, manipulate and occult): "Requirements The conformer is within reach of an
 * Unconscious or willing creature, or a creature taking persistent bleed damage. Effect The conformer touches and absorbs some of the creature's
 * flesh. The target must attempt a Fortitude DC 26 save; on a failure, they become Drained 1 and take damage from their persistent bleed damage, even
 * though it isn't the end of their turn."
 *
 * One reviewed entry of #2023's grab-save table (data/npc-grab-save-abilities.json, ability `tissueSiphon`), pinned by `descriptionHash`. The PURE
 * part npc-grab-save.mjs delegates to (validator, matcher, offer rule, summary) and the executor `applyTissueSiphon` npc-grab-save-apply.mjs
 * delegates to. Shaped like bore-into-brain.mjs. No Foundry and no dungeon-combat imports; every Foundry step is injected (`deps`).
 *
 * Modelled: reach (footprint aware, injected), the Unconscious / willing (`isWilling`, #3244) / taking-persistent-bleed target rule, the Fortitude
 * save, and Drained 1 on a failure or critical failure (set to 1, never lowered: a creature already Drained 1 or more keeps its value, as for every
 * "becomes Drained N" ability of the module).
 * "Take damage from their persistent bleed damage, even though it isn't the end of their turn" (#3600): `deps.applyPersistentNow(target, { types })` (persistent-now.mjs,
 * the system's own `ConditionPF2e#onEndTurn` tick, applied; the condition stays). Without that dep, or when it fails, the card carries a GM note instead.
 */
import { isWilling } from "./willing-signal.mjs"; // #3244
import { troopConditions, troopHasCondition } from "./troop-segments.mjs"; // #3480

export const TISSUE_SIPHON_ABILITY = "tissueSiphon";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const FIELDS = ["key", "ability", "name", "descriptionHash", "save", "dc", "siphon", "variant", "limitations", "reviewer", "fixture"];
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const safe = (fn, ...args) => {
  try {
    return typeof fn === "function" ? fn(...args) : undefined;
  } catch {
    return undefined;
  }
};

/**
 * True when `actor` is taking persistent `damageType` damage: a `persistent-damage` condition item with that `system.persistent.damageType` (live and
 * compendium shape alike). The same reading as drain-blood-rider.mjs `hasPersistentDamage`, kept here because that module imports the grab-save table
 * (a cycle). Unreadable: false.
 */
export function takingPersistent(actor, damageType) {
  for (const c of troopConditions(actor)) if (c?.slug === "persistent-damage" && c.system?.persistent?.damageType === damageType) return true;
  return false;
}

/** The problems of one tissueSiphon entry (empty when valid). */
export function tissueSiphonProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!FIELDS.includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (e.ability !== TISSUE_SIPHON_ABILITY) p.push(`ability must be ${TISSUE_SIPHON_ABILITY}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.save !== "fortitude") p.push("save must be fortitude");
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  const s = e.siphon;
  if (!isObj(s) || s.conditionSlug !== "drained" || !posInt(s.value) || s.value > 4 || !isStr(s.persistentType)) p.push("siphon must be { conditionSlug: drained, value: 1-4, persistentType }");
  else for (const k of Object.keys(s)) if (!["conditionSlug", "value", "persistentType"].includes(k)) p.push(`siphon: unknown field ${JSON.stringify(k)}`);
  const v = e.variant;
  if (!isObj(v) || !Number.isInteger(v.cost) || v.cost < 1 || v.cost > 3 || Object.keys(v).some((k) => k !== "cost")) p.push("variant must be { cost: 1-3 }");
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const fx = e.fixture;
  if (!isObj(fx) || fx.name !== e.name || fx.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** True when `item` is the item `entry` pins (name and hash checked by the caller): its one `@Check` is the entry's Fortitude DC (not a basic save), it has no damage, and its cost is the entry's. */
export function tissueSiphonMatches(item, entry) {
  if (!isObj(entry?.siphon)) return false;
  const html = String(item?.system?.description?.value ?? "");
  const checks = [...html.matchAll(/@Check\[([^\]]+)\]/g)].map((m) => m[1].split("|"));
  if (checks.length !== 1 || /@Damage\[/.test(html)) return false;
  if (item?.system?.actions?.value !== entry.variant?.cost) return false; // the action cost is part of what was reviewed
  const [type, ...opts] = checks[0];
  return type === entry.save && opts.includes(`dc:${entry.dc}`) && !opts.includes("basic");
}

/** Whether `actor` is a legal Tissue Siphon target: Unconscious (`hasCondition`), willing, or taking the entry's persistent damage. Unreadable: false. */
function legalState(actor, entry, hasCondition) {
  return safe(hasCondition, actor, "unconscious") === true || isWilling(actor) || takingPersistent(actor, entry.siphon.persistentType);
}

/**
 * The creatures `combatant` can Tissue Siphon right now: within reach and Unconscious, willing (`isWilling`) or taking persistent bleed damage. `pool`
 * is the user's opponents. `deps`: `hasCondition(actor, slug)`, `inReach(combatant, target)`. A missing or throwing reader fails closed.
 */
export function tissueSiphonTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps || !isObj(entry.siphon)) return [];
  return pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (!legalState(target.actor, entry, deps.hasCondition)) return false;
    return safe(deps.inReach, combatant, target) === true;
  });
}

/** The one-line summary the reasoning model sees for an offered Tissue Siphon. */
export function describeTissueSiphonOffer(entry, targetName) {
  return `${targetName} (Unconscious, willing or taking persistent ${entry.siphon.persistentType} damage): Fortitude DC ${entry.dc}, failure Drained ${entry.siphon.value} and it takes its persistent ${entry.siphon.persistentType} damage now`;
}

/**
 * Runs Tissue Siphon against `ctx.target`. `ctx`: { combatant, item, entry, target }. `deps`: rollSave(dc) -> { outcome } | null (nothing rolled, nothing
 * spent), applyCondition(target, slug, value) -> true | false | "negated", applyPersistentNow(target, { types }) -> { ticks, total } (#3600). Returns `{ performed, text?, tone?, target?, gmNote? }`. Never throws: a
 * failing step is a GM note. The target must still qualify (re-read now).
 */
export async function applyTissueSiphon(ctx, deps) {
  const { item, entry, target } = ctx;
  const victim = nameOf(target);
  const base = { target: { id: target?.id, name: victim } };
  if (!target?.actor || target.isDefeated) return { performed: false };
  const s = entry.siphon;
  const stateOk = troopHasCondition(target.actor, "unconscious") || isWilling(target.actor) || takingPersistent(target.actor, s.persistentType);
  if (!stateOk) return { performed: false };
  const saved = await deps.rollSave(entry.dc);
  if (!saved) return { performed: false };
  const outcome = saved.outcome;
  if (outcome !== "failure" && outcome !== "criticalFailure") {
    return { performed: true, tone: "failure", ...base, text: `${victim} resists ${item.name} (${outcome === "criticalSuccess" ? "critical success" : "success"})` };
  }
  const notes = [];
  const parts = [`${victim} ${outcome === "criticalFailure" ? "critically fails" : "fails"} the Fortitude DC ${entry.dc} save`];
  let took = null;
  try {
    took = await deps.applyCondition(target, s.conditionSlug, s.value);
  } catch (err) {
    notes.push(`${victim}: could not apply Drained ${s.value} (${err?.message ?? err}); add it by hand.`);
  }
  if (took === true) parts.push(`${victim} becomes Drained ${s.value}`);
  else if (took === false) parts.push(`${victim} is already Drained ${s.value} or more (not lowered)`);
  else if (took === "negated") parts.push(`${victim} resists the drain`);
  else if (took !== null) notes.push(`${victim}: Drained ${s.value} did not take effect.`);
  if (takingPersistent(target.actor, s.persistentType)) {
    let now = null;
    try {
      now = typeof deps.applyPersistentNow === "function" ? await deps.applyPersistentNow(target, { types: [s.persistentType] }) : null;
    } catch (err) {
      console.error(`pf2e-dungeon-crawl | #3600: ${item.name}'s persistent damage failed:`, err?.message ?? err);
    }
    if (now && now.ticks.length && !now.failed) parts.push(`${victim} takes its persistent ${s.persistentType} damage now (${now.total})`);
    else notes.push(`${victim} takes its persistent ${s.persistentType} damage now, even though it isn't the end of its turn (${item.name}): apply it by hand.`);
  }
  return { performed: true, tone: took === true ? "success" : "failure", ...base, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

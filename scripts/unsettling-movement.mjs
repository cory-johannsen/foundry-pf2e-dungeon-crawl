/**
 * #2016: the vermlek family's Unsettling Movement (pf2e 8.7.2): "Whenever the vermlek Abandons a Body or Inhabits a Body, all creatures within 30
 * feet who can see the vermlek must succeed at a Will save or become Frightened 1. On a critical failure, the creature is frightened 1 and Sickened 1.
 * Regardless of the result, creatures are immune to the same vermlek's unsettling movement for 24 hours."
 *
 * The item is passive, so the generic parser never reads it. A reviewed table (data/npc-unsettling-movement.json) pins each of the four texts by
 * `descriptionHash` and by the Will DC in the item's own @Check; a changed text disables its entry. This module holds the table, the target selection
 * (radius, sight, windows), the resolution, and the trigger that wraps the Inhabit/Abandon result. The 24-hour window rides the #1817 actor flag
 * (`npcAbilityImmunity`, keyed by the vermlek's token UUID) through npc-ability-immunity-record.mjs. Every Foundry lookup is injected by
 * unsettling-movement-hooks.mjs; this file imports nothing from the combat core.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { readActorImmunity } from "./npc-ability-immunity-record.mjs";
import { segmentViews, segmentLabel } from "./troop-segments.mjs"; // #4431
import { inEmanationReach } from "./troop-far-edge.mjs"; // #4431

const MODULE_ID = "pf2e-dungeon-crawl";
export const UNSETTLING_SLUG = "unsettling-movement";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const posInt = (v) => Number.isInteger(v) && v > 0;

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(e.key))) p.push("key must be a slug");
  if (e.name !== "Unsettling Movement") p.push('name must be "Unsettling Movement"');
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  if (!posInt(e.radiusFeet)) p.push("radiusFeet must be a positive integer");
  if (!posInt(e.windowSeconds)) p.push("windowSeconds must be a positive integer");
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateUnsettlingTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    if (seen.has(e.key) || seen.has(e.descriptionHash)) return problems.push(`${where}: duplicate key or descriptionHash`);
    seen.add(e.key);
    seen.add(e.descriptionHash);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (nothing fires); failures are not cached. */
export async function loadUnsettlingTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-unsettling-movement.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateUnsettlingTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2016: skipping unsettling-movement table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2016: unsettling-movement table unavailable:`, err?.message ?? err);
    return [];
  }
}

export function getUnsettlingTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setUnsettlingTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry for an action item: name and description hash match, and the item's own `@Check[will|dc:N` equals the entry's DC. */
export function unsettlingEntryFor(item, table = getUnsettlingTable()) {
  if (!item?.name) return null;
  const text = item.system?.description?.value;
  const hash = descriptionHash(text);
  const dc = Number(/@Check\[will\|dc:(\d+)/.exec(String(text ?? ""))?.[1]);
  return (table ?? []).find((e) => e.name === item.name && e.descriptionHash === hash && e.dc === dc) ?? null;
}

/** The actor's Unsettling Movement item that matches an entry, or null. */
export function unsettlingItemOf(actor, table = getUnsettlingTable()) {
  return (actor?.itemTypes?.action ?? []).find((i) => unsettlingEntryFor(i, table)) ?? null;
}

/** Whether `actor` is inside an unexpired window for the vermlek `sourceKey` (its token UUID). */
export function windowActive(actor, sourceKey, now) {
  return readActorImmunity(actor, sourceKey, UNSETTLING_SLUG) > now;
}

/**
 * The combatants rolled: within the entry's radius (`deps.distanceFeet(vermlekToken, creatureToken)`), seeing the vermlek (`deps.visibility(creatureToken,
 * vermlekToken)` clear or concealed, and not blinded), not the vermlek itself (it is not a creature in range of itself), not defeated and not inside
 * a live window for this vermlek (`deps.sourceKey`, `deps.now()`). The vermlek's allies are rolled like anyone else: the text says "all creatures"
 * (owner decision on #2016).
 */
export function unsettlingTargets(combat, vermlek, entry, deps) {
  const now = deps.now();
  // #4431: a troop is judged SEGMENT by segment, each by its own token and actor ("make any checks or saves separately for each segment", NPC Core p. 231)
  return Array.from(combat?.combatants ?? []).filter((c) => c.id !== vermlek.id && !c.isDefeated && c.actor).flatMap((c) => segmentViews(c)).filter((c) => {
    if (!c.actor) return false;
    if (!inEmanationReach(deps.distanceFeet, vermlek.token, c, entry.radiusFeet, deps.gridSize ?? 100)) return false; // #4431: a troop segment must be fully within
    const sight = deps.visibility(c.token, vermlek.token);
    if (sight !== "clear" && sight !== "concealed") return false;
    if (deps.blinded(c.actor)) return false;
    return !windowActive(c.actor, deps.sourceKey, now);
  });
}

const FRIGHTENED = { slug: "frightened", value: 1, durationSeconds: null };
const SICKENED = { slug: "sickened", value: 1, durationSeconds: null };

/**
 * Rolls the Will save for each target and applies the degree; every rolled creature gets the window whatever the result. Each creature is handled in
 * its own try. `deps`: rollSave(target) -> outcome | null, applyDegree(target, { none, conditions, penalties }) -> text, writeWindow(target, seconds).
 */
export async function resolveUnsettlingMovement(combat, vermlek, item, entry, deps) {
  const rolled = [];
  const lines = [];
  for (const target of unsettlingTargets(combat, vermlek, entry, deps)) {
    const name = `${target.name ?? target.id}${target.segmentTokenId != null ? ` (${segmentLabel(target).replace(/: $/, "")})` : ""}`;
    try {
      const outcome = await deps.rollSave(target);
      if (!outcome) {
        lines.push(`${name}: no save result -- resolve by hand`);
        continue;
      }
      let result = null;
      if (outcome === "failure" || outcome === "criticalFailure") {
        const conditions = outcome === "criticalFailure" ? [FRIGHTENED, SICKENED] : [FRIGHTENED];
        result = await deps.applyDegree(target, { none: false, conditions, penalties: [] });
      }
      rolled.push({ targetId: target.id, ...(target.segmentTokenId != null ? { segmentTokenId: target.segmentTokenId } : {}), outcome, result });
      lines.push(`${name}: ${outcome}${result ? `, ${result}` : ""}`);
      await deps.writeWindow(target, entry.windowSeconds);
    } catch (err) {
      console.error(`${MODULE_ID} | #2016: Unsettling Movement on ${name} failed:`, err?.message ?? err);
      lines.push(`${name}: could not be resolved -- apply by hand`);
    }
  }
  return { rolled, text: `${rolled.length} creature${rolled.length === 1 ? "" : "s"} roll${rolled.length === 1 ? "s" : ""} (${lines.join("; ")})` };
}

/**
 * The trigger: given the result of a vermlek's Inhabit or Abandon, a performed one fires Unsettling Movement and appends its line to `result.text`;
 * anything else returns `result` unchanged. Never throws; `deps.loadTable()` supplies the table.
 */
export async function withUnsettlingMovement(combat, vermlek, result, deps) {
  try {
    if (!result?.performed) return result;
    const table = await deps.loadTable();
    const item = unsettlingItemOf(vermlek.actor, table);
    if (!item) return result;
    const entry = unsettlingEntryFor(item, table);
    const out = await resolveUnsettlingMovement(combat, vermlek, item, entry, {
      ...deps,
      rollSave: (target) => deps.rollSave(target, item, entry),
      applyDegree: (target, degree) => deps.applyDegree(target, degree, item, entry),
      writeWindow: (target, seconds) => deps.writeWindow(target, seconds, item),
    });
    if (!out.rolled.length && !/by hand/.test(out.text)) return result;
    return { ...result, text: `${result.text ? `${result.text}; ` : ""}Unsettling Movement: ${out.text}` };
  } catch (err) {
    console.error(`${MODULE_ID} | #2016: Unsettling Movement failed:`, err?.message ?? err);
    return result;
  }
}

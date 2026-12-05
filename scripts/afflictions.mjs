/**
 * #1103: module-owned afflictions (poison/disease exposure). The pf2e
 * system's native affliction item is unusable here, so the module keeps one
 * marker effect per active affliction on the target
 * (`flags.pf2e-dungeon-crawl.affliction`), and runs the stage logic and every
 * save itself. Definitions come ONLY from the reviewed table
 * data/npc-afflictions.json (hash-checked like #984's prose table).
 *
 * This first half is pure (table loading, resolution, immunity, stage and
 * timing decisions); the Foundry I/O half follows below it.
 */

export const MODULE_ID = "pf2e-dungeon-crawl";

const SAVES = new Set(["fortitude", "reflex", "will"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isPosNum = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;

function validateDefinition(def) {
  if (!isObj(def)) return "entry is not an object";
  if (typeof def.name !== "string" || !def.name) return "name required";
  if (typeof def.slug !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(def.slug)) return "slug required";
  if (!Array.isArray(def.traits)) return "traits required";
  if (!isObj(def.save) || !SAVES.has(def.save.type) || !Number.isInteger(def.save.dc) || def.save.dc < 1) return "save {type, dc} required";
  if (!Array.isArray(def.stages) || def.stages.length < 1) return "at least one stage required";
  for (const [i, stage] of def.stages.entries()) {
    if (!isObj(stage) || !Array.isArray(stage.conditions) || typeof stage.text !== "string" || !stage.text) return `stage ${i + 1} needs conditions and text`;
    if (stage.duration != null && !isPosNum(stage.duration)) return `stage ${i + 1} duration must be positive seconds`;
    for (const d of stage.damage ?? []) if (!isObj(d) || !/^\d+d\d+(?:[+-]\d+)?$/.test(d.formula ?? "") || !d.type) return `stage ${i + 1} damage malformed`;
  }
  for (const key of ["onset", "maxDuration"]) if (def[key] != null && !isPosNum(def[key])) return `${key} must be positive seconds`;
  if (!isObj(def.reviewed) || !def.reviewed.book || !def.reviewed.textHash || !def.reviewed.sourceText) return "reviewed {book, textHash, sourceText} required";
  return null;
}

/**
 * Validates `raw` (the parsed table) and drops entries that are malformed or
 * whose reviewed text hash no longer matches the quoted source text (the
 * #984 rule). `hashOf(html)` is the hash used when the entry was reviewed.
 * Returns `{ entries: Map<slug, def>, disabled: [{ slug, reason }] }`.
 */
export function loadAfflictionTable(raw, { hashOf }) {
  const entries = new Map();
  const disabled = [];
  for (const def of Array.isArray(raw) ? raw : []) {
    const slug = def?.slug ?? def?.name ?? "?";
    const problem = validateDefinition(def);
    if (problem) {
      disabled.push({ slug, reason: problem });
    } else if (hashOf(def.reviewed.sourceText) !== def.reviewed.textHash) {
      disabled.push({ slug, reason: "reviewed text hash is stale; re-review the entry" });
    } else {
      entries.set(def.slug, def);
    }
  }
  return { entries, disabled };
}

/** Whether a live affliction item's description still hashes to the reviewed
 * hash (an entry whose creature text changed must be re-reviewed). */
export function matchesSourceItem(def, itemHtml, { hashOf }) {
  return hashOf(String(itemHtml ?? "")) === def?.reviewed?.textHash;
}

const nameKey = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/ (?:venom|toxin|poison|disease)$/, "");

/** The table definition for an affliction `name` (or slug), tolerating case
 * and a trailing venom/toxin difference; `null` when unknown. */
export function resolveAffliction(name, table) {
  const key = nameKey(name);
  if (!key) return null;
  for (const def of table?.entries?.values?.() ?? []) {
    if (nameKey(def.name) === key || nameKey(def.slug) === key) return def;
  }
  return null;
}

/** Whether `actor` is immune to any of the affliction's `traits` (poison/disease). */
export function isImmuneToAffliction(actor, traits) {
  const immunities = actor?.system?.attributes?.immunities;
  if (!Array.isArray(immunities)) return false;
  const types = new Set(immunities.map((i) => i?.type).filter(Boolean));
  return (traits ?? []).some((t) => types.has(t));
}

/** The stage an affliction starts at from its own initial save's `degree`,
 * or `null` when the target is not afflicted. */
export function startingStage({ degree, definition }) {
  if (degree === "failure") return 1;
  if (degree === "criticalFailure") return definition?.stages?.[1] ? 2 : 1;
  return null;
}

const STAGE_DELTA = { criticalSuccess: -2, success: -1, failure: 1, criticalFailure: 2 };

/** The stage after a recurring save: 0 ends the affliction; clamps at the last stage. */
export function decideNextStage({ stage, degree, stageCount }) {
  const next = stage + (STAGE_DELTA[degree] ?? 0);
  return next < 1 ? 0 : Math.min(next, stageCount);
}

/** Whether `record`'s maxDuration has elapsed (the affliction ends). */
export function hasExpired(record, def, worldTime) {
  if (!def?.maxDuration || record?.afflictedAt == null) return false;
  return worldTime >= record.afflictedAt + def.maxDuration;
}

/** Whether a recurring save is due: never while pending, in onset, or in a
 * stage with no duration. */
export function nextSaveDue(record, def, worldTime) {
  if (!record || record.pending || !(record.stage >= 1)) return false;
  const duration = def?.stages?.[record.stage - 1]?.duration;
  if (!isPosNum(duration)) return false;
  return worldTime >= (record.lastSaveAt ?? 0) + duration;
}

/** The module record of a freshly exposed (pending) target. */
export function buildMarkerRecord({ def, sourceTokenId, round, worldTime }) {
  return {
    slug: def.slug,
    name: def.name,
    sourceTokenId: sourceTokenId ?? null,
    exposedAtRound: round ?? 0,
    pending: true,
    stage: 0,
    stageStartedAt: worldTime,
    lastSaveAt: worldTime,
    afflictedAt: null,
    appliedConditions: [],
    nextSaveBonus: 0,
  };
}

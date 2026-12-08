/**
 * #1719: generate an encounter from a journal entry. The GM-only header
 * control sends the entry text to the agent service, which suggests generator
 * parameters; `mapSuggestion` keeps only what the builder understands, and the
 * Generate Encounter builder opens pre-filled for the GM to confirm.
 */
import { ENVIRONMENTS } from "./environments.mjs";

export const MAX_TEXT_CHARS = 4000;
const DIFFICULTIES = ["trivial", "low", "moderate", "severe", "extreme"];

const ENTITIES = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

export function stripHtml(html) {
  return String(html ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m])
    .replace(/\s+/g, " ")
    .trim();
}

export function truncateText(text, max = MAX_TEXT_CHARS) {
  return String(text ?? "").slice(0, max);
}

function reasonedList(list) {
  return (Array.isArray(list) ? list : []).filter((e) => e && typeof e.value === "string" && e.value.trim());
}

/** Pure: suggestion response -> builder prefill, reasons and dropped values. */
export function mapSuggestion(response, { knownTraits = [], environments = ENVIRONMENTS } = {}) {
  const dropped = [];
  const traitLookup = new Map(knownTraits.map((t) => [String(t).toLowerCase(), t]));
  const envLookup = new Map(environments.map((e) => [String(e).toLowerCase(), e]));

  const collect = (list, lookup) => {
    const seen = new Map();
    for (const { value, reason } of reasonedList(list)) {
      const known = lookup.get(value.trim().toLowerCase());
      if (!known) {
        dropped.push(value.trim());
        continue;
      }
      if (!seen.has(known)) seen.set(known, String(reason ?? ""));
    }
    return seen;
  };

  const traits = collect(response?.traits, traitLookup);
  const excludeTraits = collect(response?.excludeTraits, traitLookup);
  const envs = collect(response?.environments, envLookup);

  for (const t of [...traits.keys()]) {
    if (excludeTraits.has(t)) {
      traits.delete(t);
      excludeTraits.delete(t);
      dropped.push(t);
    }
  }

  const reasons = [];
  const add = (field, map) => map.forEach((reason, value) => reasons.push({ field, value, reason }));
  add("traits", traits);
  add("excludeTraits", excludeTraits);
  add("environments", envs);

  let difficulty = null;
  const d = response?.difficulty;
  if (d && typeof d.value === "string") {
    const v = d.value.trim().toLowerCase();
    if (DIFFICULTIES.includes(v)) {
      difficulty = v;
      reasons.push({ field: "difficulty", value: v, reason: String(d.reason ?? "") });
    } else dropped.push(d.value.trim());
  }

  let boss = null;
  if (response?.boss && typeof response.boss.value === "boolean") {
    boss = response.boss.value;
    reasons.push({ field: "boss", value: String(boss), reason: String(response.boss.reason ?? "") });
  }

  return {
    prefill: { traits: [...traits.keys()], excludeTraits: [...excludeTraits.keys()], environments: [...envs.keys()], boss, difficulty },
    reasons,
    dropped,
  };
}

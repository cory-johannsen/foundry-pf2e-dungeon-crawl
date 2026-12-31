// #4403: the pure exporter: the owner's tags for ONE pack -> the project override file (`data/sound-overrides/<id>.json`) behind a gate.
// The gate refuses (file: null, problems named) on: a tag that is neither a slot key nor a free tag; a mapped file over MAX_POOL_SOUND_SECONDS or
// whose length cannot be read (`auditPools`); a file on both a hit and a miss slot (#4195); a pool over MAX_POOL_SIZE. No fs, no audio is played:
// `durationOf(gamePath)` is injected (tools/audit-sound-durations.mjs `durationReader` reads file headers only).
import { SLOT_DEFAULTS, MAX_POOL_SIZE } from "../../scripts/sound-slots.mjs";
import { MAX_POOL_SOUND_SECONDS } from "../../scripts/sound-duration.mjs";
import { auditPools, overrideCoverage } from "./sound-duration-audit.mjs";
import { FREE_TAGS } from "./sound-index.mjs";

export const UNMAPPED_REASON = "left to the shortlist";
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** `tags` is the pack's `{ rel: [tag] }`. Returns { file, problems, coverage }; `file` is null when `problems` is not empty. */
export function buildOverrideFile({ id, tags, slotKeys = Object.keys(SLOT_DEFAULTS), durationOf }) {
  const problems = [];
  const bySlot = {};
  for (const rel of Object.keys(tags ?? {}).sort(cmp)) {
    for (const tag of Array.isArray(tags[rel]) ? tags[rel] : []) {
      if (typeof tag !== "string") continue;
      if (slotKeys.includes(tag)) (bySlot[tag] ??= new Set()).add(rel);
      else if (!FREE_TAGS.includes(tag)) problems.push(`unknown tag "${tag}" on ${rel} (not a slot key or a free tag)`);
    }
  }
  const slots = {};
  for (const slot of Object.keys(bySlot).sort(cmp)) slots[slot] = [...bySlot[slot]].sort(cmp);
  const gamePaths = Object.fromEntries(Object.entries(slots).map(([slot, list]) => [slot, list.map((rel) => `modules/${id}/${rel}`)]));
  for (const [slot, list] of Object.entries(slots)) if (list.length > MAX_POOL_SIZE) problems.push(`slot ${slot} has ${list.length} files, more than ${MAX_POOL_SIZE}`);
  const audit = auditPools({ slots: gamePaths, durationOf });
  const rel = (p) => p.slice(`modules/${id}/`.length);
  for (const f of audit.long) problems.push(`over ${MAX_POOL_SOUND_SECONDS} s: ${f.slot}: ${rel(f.path)} (${f.seconds.toFixed(2)} s)`);
  for (const f of audit.unknown) problems.push(`unreadable length: ${f.slot}: ${rel(f.path)}`);
  for (const f of audit.overlaps) problems.push(`${rel(f.path)} is on hit slot ${f.hit} and miss slot ${f.miss}`);
  if (problems.length) return { file: null, problems, coverage: null };
  const unmapped = Object.fromEntries(slotKeys.filter((k) => !(k in slots)).sort(cmp).map((k) => [k, UNMAPPED_REASON]));
  const file = { version: 1, slots, unmapped };
  return { file, problems, coverage: overrideCoverage({ id, raw: file, slotKeys }) };
}

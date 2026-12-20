/**
 * #2406/#2407: the journal `Encounter:` block's extra forces and per-creature tags. A line that is exactly `Force: <name>`
 * starts a section (to the next `Force:` line or the end of the block); a section reads Traits, Exclude, Creatures,
 * Hostility and Allied, and lists the encounter-wide keys as ignored. A creature name may end in `(ally)` or `(hostile)`.
 * Pure: the lookups and strings are injected, nothing here touches Foundry.
 */
import { parseEncounterBlock, parseCountedName } from "./journal-encounter-block.mjs";

// null prototype, so a key such as "constructor" is unknown instead of an inherited member
export const SECTION_KEYS = Object.assign(Object.create(null), {
  traits: "traits",
  exclude: "exclude",
  creatures: "creatures",
  hostility: "hostility",
  allied: "allied",
});
// encounter-wide: read only from the top block, listed and ignored inside a section
const ENCOUNTER_WIDE = new Set(["environment", "boss", "difficulty", "loot", "pay npc gear"]);
const FORCE_LINE = /^force\s*:\s*(\S.*)$/i;
const TAG = /\s*\(\s*(ally|hostile)\s*\)\s*$/i;
const normKey = (k) => String(k).toLowerCase().replace(/\s+/g, " ");

/** `{ top, sections: [{ name, lines }] }`: the lines before the first `Force: <name>` line, and one section per such line. */
export function splitForceSections(blockLines) {
  const top = [];
  const sections = [];
  for (const line of Array.isArray(blockLines) ? blockLines : []) {
    const m = FORCE_LINE.exec(String(line).trim());
    if (m) sections.push({ name: m[1].trim(), lines: [] });
    else (sections.length ? sections[sections.length - 1].lines : top).push(line);
  }
  return { top, sections };
}

/** A section's keys: `{ fields, ignoredKeys, unknownKeys }`; the encounter-wide keys are split out of the unknown ones. */
export function parseSectionBlock(lines) {
  const { fields, unknownKeys } = parseEncounterBlock(lines, SECTION_KEYS);
  return {
    fields,
    ignoredKeys: unknownKeys.filter((k) => ENCOUNTER_WIDE.has(normKey(k))),
    unknownKeys: unknownKeys.filter((k) => !ENCOUNTER_WIDE.has(normKey(k))),
  };
}

/** `Ghoul x2, Elf Scout (ally)` -> `[{ name, count, tag }]`; the tag is stripped before the count marker is read. */
export function parseTaggedCreatures(text) {
  const out = [];
  for (const part of String(text ?? "").split(",")) {
    const m = TAG.exec(part);
    const { name, count } = parseCountedName(m ? part.slice(0, m.index) : part);
    if (name) out.push({ name, count, tag: m ? m[1].toLowerCase() : null });
  }
  return out;
}

export async function buildBlockForces() {
  return { first: { pins: [], missing: [], overCap: [] }, forces: [], problems: [], reasons: [] };
}

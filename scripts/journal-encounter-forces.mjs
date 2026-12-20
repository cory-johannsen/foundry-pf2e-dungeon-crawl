/**
 * #2406/#2407: the journal `Encounter:` block's extra forces and per-creature tags. A line that is exactly `Force: <name>`
 * starts a section (to the next `Force:` line or the end of the block); a section reads Traits, Exclude, Creatures,
 * Hostility and Allied, and lists the encounter-wide keys as ignored. A creature name may end in `(ally)` or `(hostile)`.
 * Pure: the lookups and strings are injected, nothing here touches Foundry.
 */
import { parseEncounterBlock, parseCountedName, blockToSuggestion } from "./journal-encounter-block.mjs";
import { MAX_PINS_PER_FORCE } from "./encounter-pins.mjs";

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

const L = "PF2EDC.JournalEncounter.";
const HOSTILITY_VALUES = ["players", "all"];
const YES = /^(yes|true|y)$/i;
const NO = /^(no|false|n)$/i;
const NO_PINS = () => ({ pins: [], missing: [], overCap: [] });

/**
 * The block's forces beyond force 1, resolved and validated. `topCreatures` is the top block's `Creatures` text (force 1, never
 * allied); `sections` is `splitForceSections(...).sections`. `resolveCreatures(list)` -> `{ pins, missing, overCap }` (one call per
 * force, so the pin cap is per force). Returns `{ first: { pins, missing, overCap }, forces, problems, reasons }`: `forces` is
 * `[{ name, hostility, allied, filters: { traits, excludeTraits }, pins }]` (sections in order, then the shared auto "Allies" and
 * "Hostiles" forces); `problems` are strings for the one combined notice, `reasons` the "from the entry" lines. Never throws.
 */
export async function buildBlockForces(topCreatures, sections, { resolveCreatures = async () => NO_PINS(), knownTraits = [], localize = (k) => k, format = (k) => k } = {}) {
  const problems = [];
  const reasons = [];
  const forces = [];
  let first = NO_PINS();
  const reasonText = localize(`${L}BlockFromEntry`);
  const autoName = { ally: localize(`${L}AutoForceAllies`), hostile: localize(`${L}AutoForceHostiles`) };
  const auto = { ally: [], hostile: [] };
  const taken = new Set([autoName.ally.toLowerCase(), autoName.hostile.toLowerCase()]);
  const addReason = (field, value) => reasons.push({ field, value, reason: reasonText });
  // a tag that differs from the force's alignment sends the creature to the shared auto force of its side
  const route = (list, allied) => {
    const stay = [];
    let moved = 0;
    const to = new Set();
    for (const c of list) {
      if (c.tag && (c.tag === "ally") !== allied) {
        auto[c.tag].push({ name: c.name, count: c.count });
        moved++;
        to.add(autoName[c.tag]);
      } else stay.push({ name: c.name, count: c.count });
    }
    return { stay, moved, to: [...to].join(" / ") };
  };
  const reportCreatures = (res, force) => {
    for (const name of res.missing) problems.push(format(`${L}ProblemForceMissing`, { force, name }));
    for (const name of res.overCap) problems.push(format(`${L}ProblemForceOverCap`, { force, name, limit: MAX_PINS_PER_FORCE }));
  };
  try {
    try {
      first = await resolveCreatures(route(parseTaggedCreatures(topCreatures), false).stay);
    } catch {
      first = NO_PINS();
      problems.push(format(`${L}ProblemForceUnreadable`, { name: "#1" }));
    }
    for (const sec of Array.isArray(sections) ? sections : []) {
      const name = String(sec?.name ?? "").trim();
      if (!name) continue;
      if (taken.has(name.toLowerCase())) {
        problems.push(format(`${L}ProblemRepeatedForce`, { name }));
        continue;
      }
      taken.add(name.toLowerCase());
      try {
        const parsed = parseSectionBlock(sec.lines);
        for (const key of parsed.unknownKeys) problems.push(format(`${L}ProblemSectionKey`, { force: name, key }));
        for (const key of parsed.ignoredKeys) problems.push(format(`${L}ProblemSectionIgnored`, { force: name, key }));
        const notUnderstood = (key, value) => problems.push(format(`${L}ProblemSectionValue`, { force: name, key, value }));
        let hostility = "players";
        let hostilitySet = false;
        if (parsed.fields.hostility) {
          const v = parsed.fields.hostility.trim().toLowerCase();
          if (HOSTILITY_VALUES.includes(v)) {
            hostility = v;
            hostilitySet = true;
          } else notUnderstood("Hostility", parsed.fields.hostility);
        }
        let allied = false;
        let alliedSet = false;
        if (parsed.fields.allied) {
          const v = parsed.fields.allied.trim();
          if (YES.test(v)) [allied, alliedSet] = [true, true];
          else if (NO.test(v)) alliedSet = true;
          else notUnderstood("Allied", parsed.fields.allied);
        }
        const suggestion = blockToSuggestion({ traits: parsed.fields.traits, exclude: parsed.fields.exclude }, { knownTraits, reasonText });
        for (const v of suggestion.dropped) problems.push(format(`${L}ProblemSectionTrait`, { force: name, value: v }));
        const traits = suggestion.prefill.traits ?? [];
        const excludeTraits = suggestion.prefill.excludeTraits ?? [];
        const { stay, moved, to } = route(parseTaggedCreatures(parsed.fields.creatures), allied);
        const res = await resolveCreatures(stay);
        reportCreatures(res, name);
        if (!res.pins.length && !traits.length && !excludeTraits.length) {
          // its creatures all went to an auto force: say so; otherwise it was empty
          problems.push(moved ? format(`${L}ProblemForceMoved`, { name, to }) : format(`${L}ProblemEmptyForce`, { name }));
          continue;
        }
        forces.push({ name, hostility, allied, filters: { traits, excludeTraits }, pins: res.pins });
        addReason("forceName", name);
        if (traits.length) addReason("forceTraits", format(`${L}ReasonForceTraits`, { force: name, values: traits.join(", ") }));
        if (excludeTraits.length) addReason("forceExclude", format(`${L}ReasonForceExclude`, { force: name, values: excludeTraits.join(", ") }));
        if (res.pins.length) addReason("forceCreatures", format(`${L}ReasonForceCreatures`, { force: name, values: res.pins.map((p) => p.name).join(", ") }));
        if (hostilitySet) addReason("forceHostility", format(`${L}ReasonForceKey`, { force: name, key: "Hostility", value: hostility }));
        if (alliedSet) addReason("forceAllied", format(`${L}ReasonForceKey`, { force: name, key: "Allied", value: allied ? "yes" : "no" }));
      } catch {
        problems.push(format(`${L}ProblemForceUnreadable`, { name }));
      }
    }
    for (const side of ["ally", "hostile"]) {
      if (!auto[side].length) continue;
      const name = autoName[side];
      try {
        const res = await resolveCreatures(auto[side]);
        reportCreatures(res, name);
        if (!res.pins.length) continue;
        forces.push({ name, hostility: "players", allied: side === "ally", filters: { traits: [], excludeTraits: [] }, pins: res.pins });
        addReason("forceName", name);
        addReason("forceCreatures", format(`${L}ReasonForceCreatures`, { force: name, values: res.pins.map((p) => p.name).join(", ") }));
      } catch {
        problems.push(format(`${L}ProblemForceUnreadable`, { name }));
      }
    }
  } catch {
    problems.push(format(`${L}ProblemForceUnreadable`, { name: "?" }));
  }
  return { first, forces, problems, reasons };
}

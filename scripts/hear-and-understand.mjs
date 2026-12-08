// scripts/hear-and-understand.mjs
// #1772: pure helpers for abilities that act on "allies who hear and
// understand" a command (Bellowing Command, Tactician of Cocytus). No imports
// and no Foundry globals: callers pass plain data.

const lower = (list) => (Array.isArray(list) ? list.map((l) => String(l).trim().toLowerCase()).filter(Boolean) : []);

/**
 * Whether an ally hears and understands the user's command. An unreadable
 * input (null/undefined Deafened state, a missing or empty language list)
 * excludes the ally rather than guessing. Telepathy needs only range.
 */
export function hearsAndUnderstands({ distanceFeet, rangeFeet, telepathic = false, userSilenced = false, userLanguages = null, allyDeafened = null, allyLanguages = null } = {}) {
  if (!(distanceFeet <= rangeFeet)) return false;
  if (telepathic) return true;
  if (userSilenced === true) return false;
  if (allyDeafened !== false) return false;
  const mine = new Set(lower(userLanguages));
  return lower(allyLanguages).some((l) => mine.has(l));
}

/** The range, in feet, of "telepathy N feet" in a creature's language details. */
export function parseTelepathyRangeFeet(details) {
  const m = /telepathy\s+(\d+)\s*(?:feet|ft)/i.exec(String(details ?? ""));
  return m ? Number(m[1]) : null;
}

const traitsOf = (actor) => actor?.system?.traits?.value ?? [];

/** The `ogre` trait, or `giant` together with "ogre" in the name (the compendium ogres carry only `giant`). */
export function isOgre(actor) {
  const traits = traitsOf(actor);
  if (traits.includes("ogre")) return true;
  return traits.includes("giant") && /\bogre\b/i.test(String(actor?.name ?? ""));
}

export function isEvil(actor) {
  return traitsOf(actor).includes("evil");
}

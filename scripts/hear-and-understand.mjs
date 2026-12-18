// scripts/hear-and-understand.mjs
// #1772: pure helpers for abilities that act on "allies who hear and
// understand" a command (Bellowing Command, Tactician of Cocytus). No imports
// and no Foundry globals (only the pure condition-uuid table): callers pass plain data.
import { conditionItemUuid } from "./condition-uuid.mjs";

const lower = (list) => (Array.isArray(list) ? list.map((l) => String(l).trim().toLowerCase()).filter(Boolean) : []);

/**
 * Whether an ally hears and understands the user's command. An unreadable
 * input (null/undefined Deafened state, a missing or empty language list)
 * excludes the ally rather than guessing. Telepathy needs only range.
 * #1758: `understand: false` (an auditory effect that is not linguistic: "who can hear them") needs hearing
 * alone, so the languages are not read.
 */
export function hearsAndUnderstands({ distanceFeet, rangeFeet, telepathic = false, understand = true, userSilenced = false, userLanguages = null, allyDeafened = null, allyLanguages = null } = {}) {
  if (!(distanceFeet <= rangeFeet)) return false;
  if (telepathic) return true;
  if (userSilenced === true) return false;
  if (allyDeafened !== false) return false;
  if (understand === false) return true;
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

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * #1772: the effect source Bellowing Command puts on an ally: Quickened for
 * one round that ends at the end of that ally's turn. The restriction is
 * module-side (`restrictedQuickened`), because the AI turn loop does not read
 * the Quickened condition: `round` is the combat round of the ally's next
 * turn, on which its turn state is seeded with the restricted extra action.
 * Tagged agentSelfEffect so combat-end cleanup removes it. Pure.
 */
export function restrictedQuickenedSource({ name, abilityName, restrictTo, round }) {
  return {
    name: `Quickened (${abilityName})`,
    type: "effect",
    img: "icons/svg/clockwork.svg",
    system: {
      description: {
        value: `<p>${name ?? "A commander"}'s ${abilityName} hastens you: you are Quickened until the end of your next turn, but can use the extra action only to ${restrictTo.map((r) => r[0].toUpperCase() + r.slice(1)).join(" or ")}.</p>`,
      },
      duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false },
      rules: [{ key: "GrantItem", uuid: conditionItemUuid("quickened"), inMemoryOnly: true }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, endsWithCombat: true, restrictedQuickened: { restrictTo: [...restrictTo], round } } },
  };
}

/**
 * #1967: the flag a reviewed ally-area entry with `restrictedExtra` (Chaotic Spawning) stamps on the pack effect it
 * creates: the same `restrictedQuickened` record #1772 reads, in its recurring form (no `round`: every turn while the
 * effect exists seeds one extra action) limited to the named abilities. Pure.
 */
export function restrictedExtraFlag(restrictedExtra) {
  return { restrictTo: [], restrictToActions: [...restrictedExtra.restrictToActions], recurring: true };
}

/** #1967: `source` (an effect's creation data) with the recurring named restriction merged into its module flags;
 * `source` itself when the entry has no `restrictedExtra`. Never mutates. */
export function withRestrictedExtra(source, restrictedExtra) {
  if (!restrictedExtra) return source;
  return { ...source, flags: { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], restrictedQuickened: restrictedExtraFlag(restrictedExtra) } } };
}

const MOVE_MODES = ["land", "fly", "swim", "climb", "burrow"];

/** The movement mode of a creature's fastest Speed (ties prefer land, fly, swim, climb, burrow order), or null when none is above 0. */
export function bestMoveMode(speeds) {
  let best = null;
  let bestValue = 0;
  for (const mode of MOVE_MODES) {
    const value = Number(speeds?.[mode]?.value ?? 0);
    if (value > bestValue) {
      best = mode;
      bestValue = value;
    }
  }
  return best;
}

// #2974: which cast-category sound slot a spell that rolls nothing plays on its cast card. Pure: no Foundry
// globals, no playing. The slots are registered in sound-slots.mjs (empty pool, fallback slot spellHit); the human
// hook is human-combat-sounds.mjs (soundSlotForMessage), which calls castSlotForMessage for a spell cast card.
//
// Live shape (read-only from chat history, pf2e 8.7.2): a spell cast card has flags.pf2e.origin = {actor, uuid,
// type: "spell", rollOptions, castRank, variant} and NO flags.pf2e.context. message.item usually resolves (an item
// with `slug` set, system.traits.value an Array, a Set on item.traits); for some cards it is null, and
// origin.rollOptions still holds `origin:item:slug:<slug>` and `origin:item:trait:<trait>`. The compendium shape
// has no system.slug (the slug is the sluggified name) and the same Array traits.

/** Every cast slot, in the rule order below, then the catch-all. */
export const CAST_SLOTS = Object.freeze([
  "castTeleport",
  "castDetect",
  "castLight",
  "castSummon",
  "castIllusion",
  "castPolymorph",
  "castWind",
  "castEarth",
  "castWater",
  "castBlessing",
  "castWard",
  "castGeneric",
]);

/** Ordered trait rules: the first rule with a trait the spell has wins. Overrides (by slug) beat every rule. */
export const CAST_TRAIT_RULES = Object.freeze([
  ["castTeleport", ["teleportation"]],
  ["castDetect", ["detection", "scrying", "prediction"]],
  ["castLight", ["light"]],
  ["castSummon", ["summon"]],
  ["castIllusion", ["illusion", "visual", "auditory"]],
  ["castPolymorph", ["polymorph", "morph"]],
  ["castWind", ["air"]],
  ["castEarth", ["earth", "metal"]],
  ["castWater", ["water"]],
  ["castBlessing", ["healing", "vitality", "holy", "fortune", "consecration", "aura", "good"]],
]);

/** Reviewed slug overrides; a spell's own traits would put these elsewhere. */
export const CAST_SLOT_OVERRIDES = Object.freeze({
  shield: "castWard",
  bless: "castBlessing",
});

const sluggify = (s) =>
  typeof s === "string"
    ? s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    : "";
const asList = (v) => (Array.isArray(v) ? v : v instanceof Set ? [...v] : []);
const strings = (v) => asList(v).filter((t) => typeof t === "string");

/** The spell's slug: item.slug, system.slug, then the sluggified name (the compendium shape has no slug). */
function slugOf(spell) {
  const direct = [spell?.slug, spell?.system?.slug].find((s) => typeof s === "string" && s);
  return direct ?? sluggify(spell?.name);
}

/** The spell's traits: an Array or Set on the item, system.traits.value, or a plain `traits` list. */
function traitsOf(spell) {
  const own = spell?.traits;
  const fromItem = own && typeof own === "object" && !Array.isArray(own) && !(own instanceof Set) ? own.value : own;
  return new Set([...strings(fromItem), ...strings(spell?.system?.traits?.value)]);
}

/** The cast slot for a spell ({slug, name, traits} or an item); castGeneric when nothing matches or it is unreadable. Never throws. */
export function castSlotForSpell(spell) {
  try {
    const override = CAST_SLOT_OVERRIDES[slugOf(spell)];
    if (override) return override;
    const traits = traitsOf(spell);
    for (const [slot, names] of CAST_TRAIT_RULES) if (names.some((n) => traits.has(n))) return slot;
  } catch {
    /* unreadable: fall through */
  }
  return "castGeneric";
}

/** Whether the spell has damage, a save or the attack trait (so it rolls a message of its own); null when unreadable. */
export function spellRollsNothing(spell) {
  try {
    if (!spell || typeof spell !== "object") return null;
    const damage = spell.system?.damage;
    const hasDamage = Array.isArray(damage) ? damage.length > 0 : !!damage && typeof damage === "object" && Object.keys(damage).length > 0;
    const hasSave = !!spell.system?.defense?.save;
    return !(hasDamage || hasSave || traitsOf(spell).has("attack"));
  } catch {
    return null;
  }
}

const optionValues = (options, prefix) => strings(options).filter((o) => o.startsWith(prefix)).map((o) => o.slice(prefix.length));

/**
 * The cast slot for a spell cast card (origin.type "spell", no context), or null: the message has a context, is not a
 * spell card, the spell rolls something itself (its own attack/save/damage messages carry the sound), or nothing about
 * the spell can be read (message.item null and no slug/trait in origin.rollOptions). Never throws.
 */
export function castSlotForMessage(message) {
  try {
    const pf2e = message?.flags?.pf2e;
    if (!pf2e || pf2e.context) return null;
    if (pf2e.origin?.type !== "spell") return null;
    const item = message.item;
    if (item && typeof item === "object") {
      return spellRollsNothing(item) === true ? castSlotForSpell(item) : null;
    }
    const options = pf2e.origin.rollOptions;
    const slug = optionValues(options, "origin:item:slug:")[0] ?? null;
    const traits = optionValues(options, "origin:item:trait:");
    if (!slug && traits.length === 0) return null;
    if (traits.includes("attack")) return null;
    return castSlotForSpell({ slug, traits });
  } catch {
    return null;
  }
}

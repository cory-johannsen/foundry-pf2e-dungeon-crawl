/**
 * #988: the `randomTable` shape for NPC save abilities -- "Roll [[/r 1dN]] to
 * determine the effect", a save, and an ordered list of N outcomes (Draxie
 * Dust). Pure recognition plus the spell-effect pack index that decides
 * whether an "takes the effects of the <spell> spell" outcome can be
 * applied, plus the one-per-use die roll. Each list entry's outcome is parsed
 * by the caller's own (#935/#987) outcome grammar, injected as `parseEntry`,
 * so there is no fourth grammar.
 */

import { spellSlugOf, isSpellOutcomeResolved, resolveConfigured, setSpellOutcomeResolution } from "./npc-spell-outcome.mjs";
import { spellUuidFor } from "./spell-uuid.mjs"; // #2268

const RANDOM_ROLL_RE = /Roll\s*\[\[\/r\s*1d(\d+)\]\]\s*to determine the effect/gi;
const SPELL_ENTRY_RE =
  /\btakes? the effects of (?:the |an? )?@UUID\[Compendium\.pf2e\.spells-srd\.Item\.([^\]]+)\](?:\{([^}]*)\})?\s*spell\b/i;
const SPELL_EFFECT_PACK = "pf2e.spell-effects";

/** Lower-cased names of the spell-effects pack's items ("spell effect:
 * mage armor"), filled once per session by loadSpellEffectIndex(). Empty
 * until loaded, which makes every spell outcome unresolvable (the safe side). */
let spellEffectNames = new Set();

export function setSpellEffectIndex(names) {
  spellEffectNames = new Set([...names].map((n) => String(n).toLowerCase()));
}

/** Reads the spell-effects pack's index (names only). Never throws. */
export async function loadSpellEffectIndex() {
  try {
    const pack = globalThis.game?.packs?.get?.(SPELL_EFFECT_PACK);
    const index = await pack?.getIndex?.();
    setSpellEffectIndex(Array.from(index ?? []).map((e) => e.name));
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #988: loading the spell-effects index failed:`, err?.message);
  }
}

/** The effect item's name for a spell, per the pack's "Spell Effect: <Name>"
 * convention. */
export function spellEffectItemName(spellName) {
  return `Spell Effect: ${spellName}`;
}

/** Whether the pack has an effect item for `spellName` (checked against the
 * live index on every call, never cached per ability). */
export function hasSpellEffect(spellName) {
  const name = String(spellName).toLowerCase();
  return spellEffectNames.has(spellEffectItemName(name).toLowerCase()) || spellEffectNames.has(name);
}

const ID_LINK_RE = /^[A-Za-z0-9]{16}$/;

/** "takes the effects of the <spell> spell" -> a `spellEffect` degree, or
 * null when the entry is not that form. A link carrying only a compiled id
 * (no readable name) cannot be resolved by name and stays unresolvable. */
export function parseSpellEffectEntry(entryHtml) {
  const m = SPELL_ENTRY_RE.exec(entryHtml);
  if (!m) return null;
  const rawName = (m[2] ?? m[1]).replace(/-/g, " ").trim();
  const readable = !/^[A-Za-z0-9]{16}$/.test(rawName);
  const spellName = rawName.replace(/\b\w/g, (c) => c.toUpperCase());
  const slug = spellSlugOf(spellName);
  // #1105: a spell with an effects-pack item keeps the #988 pack path; every
  // other spell resolves through its compendium failure-degree text.
  const viaPack = readable && hasSpellEffect(spellName);
  return {
    kind: "spellEffect",
    spellName,
    spellUuid: ID_LINK_RE.test(m[1]) ? `Compendium.pf2e.spells-srd.Item.${m[1]}` : (spellUuidFor(m[1]) ?? `Compendium.pf2e.spells-srd.Item.${m[1]}`), // #2268: an id link passes through; a name-style link becomes the id-based uuid once the map is built (until then, or for an unknown name, today's name-style uuid)
    resolve: viaPack ? "pack" : "compendium",
    slug,
    resolvable: readable && (viaPack || isSpellOutcomeResolved(slug)),
  };
}

const spellEffectResolvable = (effect) =>
  hasSpellEffect(effect.spellName) || isSpellOutcomeResolved(effect.slug ?? spellSlugOf(effect.spellName));

/** Re-checks every spell entry's resolvability against the current index. */
export function refreshResolvability(random) {
  for (const entry of random.entries) {
    for (const effect of entry.outcome.effects ?? []) {
      if (effect.kind !== "spellEffect") continue;
      effect.resolve = hasSpellEffect(effect.spellName) ? "pack" : "compendium";
      effect.resolvable = spellEffectResolvable(effect);
    }
  }
}

/**
 * #1105: whether every `spellEffect` entry can be applied -- an effects-pack
 * item, or the spell's failure-degree outcome resolving through the
 * compendium (grammar or reviewed equivalent), WITHOUT applying anything.
 * Records each compendium result for the synchronous gate and refreshes the
 * entries' `resolvable`. One unresolvable entry blocks the offer.
 */
export async function isOfferable(random, deps = {}) {
  let all = true;
  for (const entry of random.entries) {
    for (const effect of entry.outcome.effects ?? []) {
      if (effect.kind !== "spellEffect") continue;
      if (hasSpellEffect(effect.spellName)) {
        effect.resolve = "pack";
        effect.resolvable = true;
        continue;
      }
      const slug = effect.slug ?? spellSlugOf(effect.spellName);
      const resolution = await resolveConfigured({ spellUuid: effect.spellUuid, slug }, deps);
      setSpellOutcomeResolution(slug, resolution.via);
      effect.resolve = "compendium";
      effect.resolvable = resolution.via !== "none";
      if (!effect.resolvable) all = false;
    }
  }
  return all;
}

/** The roll sentence with its die size, when the text has exactly one. */
export function findRandomRoll(html) {
  const found = [...html.matchAll(RANDOM_ROLL_RE)];
  return found.length === 1 ? Number(found[0][1]) : null;
}

/** The text with the roll sentence removed (so the generic inline-roll check
 * does not trip on the one roll this shape owns). */
export function stripRandomRoll(html) {
  return html.replace(RANDOM_ROLL_RE, " ");
}

/**
 * `{ die, entries: [{ index, text, outcome }] }`, or null when the text is
 * not a random table (no single roll sentence, no `<ol>`, a list whose item
 * count differs from the die, or any entry `parseEntry` rejects).
 * `parseEntry(entryHtml)` returns a degree-shaped outcome or null.
 */
export function parseRandomTable(html, parseEntry) {
  const die = findRandomRoll(html);
  if (!die) return null;
  const lists = [...html.matchAll(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi)];
  if (lists.length !== 1) return null;
  const items = [...lists[0][1].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => m[1]);
  if (items.length !== die) return null;
  const entries = [];
  for (let i = 0; i < items.length; i += 1) {
    const outcome = parseEntry(items[i]);
    if (!outcome) return null;
    entries.push({ index: i + 1, text: items[i].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), outcome });
  }
  return { die, entries };
}

/** Whether any entry names a spell the effects pack has no item for. */
export function unresolvableSpells(random) {
  return random.entries.flatMap((e) =>
    (e.outcome.effects ?? []).filter((f) => f.kind === "spellEffect" && !f.resolvable).map((f) => f.spellName),
  );
}

/** Evaluates the table's die once (silently). Returns `{ roll, total,
 * entry }`, or null when the roll throws or lands outside the table. */
export async function evaluateRandomTableRoll(random) {
  try {
    const roll = await new globalThis.Roll(`1d${random.die}`).evaluate();
    const entry = random.entries.find((e) => e.index === roll.total);
    return entry ? { roll, total: roll.total, entry } : null;
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #988: rolling the random table failed:`, err?.message);
    return null;
  }
}

/** Posts the roll publicly with the ability's name as flavor. Never throws. */
export async function announceRandomTableRoll(rolled, abilityName) {
  try {
    await rolled.roll.toMessage({
      flavor: `${abilityName}: ${rolled.entry.text}`,
    });
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #988: posting the random-table roll failed:`, err?.message);
  }
}

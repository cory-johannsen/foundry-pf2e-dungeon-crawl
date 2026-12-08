/**
 * #983: pure recognition for NPC summon and conjure abilities (Summon Steed,
 * Spider Minions, Summon Aquatic Ally, Spirit Blades, ...) -- no Foundry API
 * surface, mirroring npc-self-parse.mjs's boundary.
 *
 * Three shapes, recognized all-or-nothing (every sentence must be consumed
 * by a named clause, or the ability is `null` and never offered):
 *  - namedCreature: "<who> summons a <creature> [or <creature>] [with
 *    elite|weak adjustments] [and the <trait> and <trait> traits]." plus a
 *    duration sentence and a count rule.
 *  - summonSpell: "... casting a <N>th-rank Summon <X> spell." with an
 *    optional closed restriction ("can summon only an aquatic creature") and
 *    a duration sentence. The creature options come from SUMMON_SPELL_TABLE
 *    (the PF2e `summon` trait's own rank -> maximum creature level table).
 *  - conjuredObjects: only an ability named in the reviewed
 *    CONJURED_ITEM_DEFINITIONS table, whose lead sentence matches the table's
 *    marker (the text carries no item statistics of its own).
 *
 * A fourth shape, `derivedMount` (#1069), is the graveknight's Phantom Mount:
 * a steed whose statistics are derived from the summoner's own (see
 * summon-derive.mjs). It is recognized before the generic grammar (its text
 * opens with an already-derived stat line the generic parser would reject) and
 * is just as all-or-nothing.
 *
 * Not summons (and so `null`): storms, boulders, debris, visions, disguises
 * and the like; a summon behind a Requirements clause (Ritual Gate's kill
 * requirement is corpse/kill wording the module doesn't track).
 */

import { splitAbilityBlocks, renderPlain } from "./npc-self-parse.mjs";
import { PHANTOM_MOUNT_BASE } from "./summon-derive.mjs";

/** PF2e summon trait: spell rank -> highest creature level (Player Core
 * p. 360, the compendium's gm-screen journal "summon" page). */
export const SUMMON_MAX_LEVEL_BY_RANK = Object.freeze({
  1: -1, 2: 1, 3: 2, 4: 3, 5: 5, 6: 7, 7: 9, 8: 11, 9: 13, 10: 15,
});

/** The summon spells an ability may cast, with the trait the summoned
 * creature must carry (each spell's own text: "a creature that has the
 * <trait> trait"). */
export const SUMMON_SPELL_TABLE = Object.freeze({
  "summon-animal": { trait: "animal" },
  "summon-fey": { trait: "fey" },
  "summon-fiend": { trait: "fiend" },
  "summon-celestial": { trait: "celestial" },
  "summon-elemental": { trait: "elemental" },
  "summon-undead": { trait: "undead" },
  "summon-dragon": { trait: "dragon" },
  "summon-construct": { trait: "construct" },
  "summon-plant-or-fungus": { traitAny: ["plant", "fungus"] },
});

/** The closed restriction list ("can summon only an <word> creature"):
 * restriction -> the trait a candidate must carry. */
export const SUMMON_RESTRICTIONS = Object.freeze({ aquatic: { trait: "aquatic" } });

/** Reviewed conjured-object abilities, keyed by the ability's slugified
 * name. `textMarker` must match the ability's lead sentence; the remaining
 * prose (where the objects appear, the dispel rule) is covered by this
 * entry. Spirit Blades: six blades, dispelled by a counteract check (rank
 * 10, DC 42) -- the bikkhasura's own "Spirit Blade" Strike is already on its
 * sheet, so the conjuring is recorded as state, not as new weapons. */
export const CONJURED_ITEM_DEFINITIONS = Object.freeze({
  "spirit-blades": Object.freeze({
    name: "Spirit Blade",
    count: 6,
    textMarker: /^The [a-z' -]+ summons six blades made out of spiritual energy\./i,
    dispel: Object.freeze({ dc: 42, counteractRank: 10 }),
  }),
});

/** Reviewed full descriptors for summons the grammar misses, keyed by the
 * slugified ability name; each entry is `{ textIncludes, descriptor }` and
 * applies only while the text still contains `textIncludes` (so a
 * compendium rewrite shows up as a diff, not a silent mismatch). Empty:
 * the first slice's three real abilities all parse. */
export const NPC_SUMMON_OVERRIDES = Object.freeze({});

const UUID_LINK_RE = /@UUID\[([^\]]+)\](?:\{([^}]*)\})?/g;

function slugify(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

function actionCost(item) {
  if (item?.system?.actionType?.value !== "action") return null;
  const n = item.system?.actions?.value;
  return Number.isInteger(n) && n >= 1 && n <= 3 ? n : null;
}

const DURATION_UNIT_SECONDS = { round: 6, minute: 60, hour: 3600, day: 86400 };

const SPELL_ORDINAL = "(\\d+)(?:st|nd|rd|th)-rank";

/** Duration sentence A: "<These|This> <noun> (have|has) the summoned trait
 * and remain for N <unit> or until reduced to 0 Hit Points, whichever comes
 * first." */
const TIMED_DURATION_RE = /^(?:These|This|The) [a-z' -]+? (?:have|has) the summoned trait and remains? for (\d+) (round|minute|hour)s? or until reduced to 0 Hit Points, whichever comes first\.$/i;
/** Duration sentence B: "This <noun> remains until it is slain, the <who>
 * Dismisses <this effect|it>, or the <who> Summons <a X again|another X>." */
const REPLACED_DURATION_RE = /^This [a-z' -]+? remains until it is slain, the ([a-z' -]+?) Dismisses (?:this effect|it), or the \1 summons? (?:an? [a-z' -]+? again|another [a-z' -]+?|again)\.$/i;
/** "<who> does not need to Sustain the Spell to direct these summoned
 * creatures, and <who> can have any number of summoned <noun> in existence
 * at once." */
const ANY_NUMBER_RE = /^The ([a-z' -]+?) does not need to Sustain the Spell to direct these summoned creatures, and the \1 can have any number of summoned [a-z' -]+? in existence at once\.$/i;
/** The sensory-link clause (#983 Investigation finding 4): matched and
 * discarded -- nothing in this module models what the summoner "sees". */
const SENSORY_LINK_RE = /^The ([a-z' -]+?) can see through the eyes of (?:any of )?(?:their|its|his|her) summoned [a-z' -]+? at any time\.$/i;

function sentencesOf(plain) {
  return plain.split(/(?<=\.)\s+/).map((s) => s.trim()).filter(Boolean);
}

/** Consumes the duration/count sentences common to the creature shapes.
 * Returns `{ duration, maxAlive, directsAll, dismissable }` or null when a
 * sentence is left over or no lifetime rule is stated. */
function parseLifetimeSentences(sentences) {
  let duration = null;
  let maxAlive;
  let directsAll = false;
  let dismissable = false;
  for (const s of sentences) {
    let m;
    if ((m = TIMED_DURATION_RE.exec(s))) {
      if (duration) return null;
      duration = { seconds: Number(m[1]) * DURATION_UNIT_SECONDS[m[2].toLowerCase()], persistsUntil: "duration", replacePrevious: false };
    } else if (REPLACED_DURATION_RE.test(s)) {
      if (duration) return null;
      duration = { seconds: null, persistsUntil: "untilSlainDismissedReplaced", replacePrevious: true };
      maxAlive = 1;
      dismissable = true;
    } else if (ANY_NUMBER_RE.test(s)) {
      maxAlive = null;
      directsAll = true;
    } else if (SENSORY_LINK_RE.test(s)) {
      // matched and discarded
    } else {
      return null;
    }
  }
  if (!duration || maxAlive === undefined) return null;
  return { duration, maxAlive, directsAll, dismissable };
}

function actorLinks(html) {
  const links = [];
  for (const m of String(html).matchAll(UUID_LINK_RE)) {
    if (/^Compendium\.[^.]+\.[^.]+\.Actor\./.test(m[1])) {
      links.push({ uuid: m[1], name: (m[2] ?? m[1].split(".").pop()).trim() });
    }
  }
  return links;
}

function recognizeNamedCreature(sentences, html) {
  const lead =
    /^The [a-z' -]+? summons (?:an? |one )(.+?)(?: with (elite|weak) adjustments?)?(?: and the ([a-z]+)(?: and ([a-z]+))? traits?)?\.$/i.exec(sentences[0]);
  if (!lead) return null;
  const names = lead[1].split(/,? or |, /).map((n) => n.trim()).filter(Boolean);
  if (!names.length || names.some((n) => /\b(?:spell|storm|cloud|vision|disguise)\b/i.test(n))) return null;
  const links = actorLinks(html);
  let choices;
  if (links.length) {
    // Linked creatures: the prose names must be exactly the links, in order.
    if (links.length !== names.length || links.some((l, i) => l.name.toLowerCase() !== names[i].toLowerCase())) return null;
    choices = links.map((l) => ({ uuid: l.uuid, name: l.name }));
  } else {
    choices = names.map((name) => ({ name }));
  }
  const lifetime = parseLifetimeSentences(sentences.slice(1));
  if (!lifetime) return null;
  return {
    shape: "namedCreature",
    params: {
      choices,
      adjustment: lead[2] ? lead[2].toLowerCase() : null,
      addTraits: [lead[3], lead[4]].filter(Boolean).map((t) => t.toLowerCase()),
      count: 1,
      ...lifetime,
    },
  };
}

function recognizeSummonSpell(sentences, html) {
  const lead = new RegExp(
    `^The [a-z' -]+? (?:[a-z' -]+, )?casting an? ${SPELL_ORDINAL} (Summon [A-Z][a-z]+(?: [a-z]+ [A-Z][a-z]+)?) spell\\.$`,
  ).exec(sentences[0]);
  if (!lead) return null;
  const spellLinks = [...String(html).matchAll(UUID_LINK_RE)].filter((m) => /\.Item\./.test(m[1]));
  if (spellLinks.length !== 1) return null;
  const spellSlug = slugify(lead[2]);
  if (!SUMMON_SPELL_TABLE[spellSlug]) return null;
  const rank = Number(lead[1]);
  if (!(rank in SUMMON_MAX_LEVEL_BY_RANK)) return null;
  let restriction = null;
  let rest = sentences.slice(1);
  const restrictionMatch = rest[0] ? /^The [a-z' -]+? can summon only an? ([a-z]+) creature(?:, such as [^.]+)?\.$/i.exec(rest[0]) : null;
  if (restrictionMatch) {
    restriction = restrictionMatch[1].toLowerCase();
    if (!SUMMON_RESTRICTIONS[restriction]) return null;
    rest = rest.slice(1);
  }
  const lifetime = parseLifetimeSentences(rest);
  if (!lifetime || lifetime.maxAlive !== 1) return null;
  return {
    shape: "summonSpell",
    params: { spellSlug, rank, restriction, maxLevel: SUMMON_MAX_LEVEL_BY_RANK[rank], ...lifetime },
  };
}

function recognizeConjuredObjects(item, sentences) {
  const definition = CONJURED_ITEM_DEFINITIONS[slugify(item.name ?? "")];
  if (!definition || !sentences.length || !definition.textMarker.test(sentences[0])) return null;
  return { shape: "conjuredObjects", params: { definition } };
}

// --- #1069: derivedMount (Phantom Mount) -----------------------------------

/** The reviewed values the Phantom Mount sentences may state. */
const MOUNT_OFFSETS_ALLOWED = new Set([4]);
const MOUNT_FRACTIONS = Object.freeze({ "one-third": 3 });
const MOUNT_LOCKOUTS_ALLOWED = new Set([3600]);
// #1680: name-form (`Item.Marvelous Mount]`) or pf2e 8.7.2's id-form, which must
// carry the label (`Item.<16-char id>]{Marvelous Mount}`).
const MARVELOUS_MOUNT_LINK_RE =
  /@UUID\[Compendium\.pf2e\.spells-srd\.Item\.(?:Marvelous Mount\](?:\{Marvelous Mount\})?|[A-Za-z0-9]{16}\]\{Marvelous Mount\})/;
/** The printed, already-derived stat line that precedes an `<hr />` (used by
 * tests as the oracle, never at runtime): it must carry AC, the three saves
 * and the Hit Points, in either of the two printings. */
const MOUNT_HEADER_RES = [/\bAC \d+/, /\bFort \+\d+/, /\bRef \+\d+/, /\bWill \+\d+/, /\b(?:HP \d+|\d+ Hit Points)/];

/**
 * Phantom Mount (Monster Core / Monster Core 2): three closed sentences after
 * the printed stat line --
 *  1. "The <who> summons a supernatural mount, as <Marvelous Mount> heightened
 *     to a rank equal to half the <who>'s level."
 *  2. "Unlike marvelous mount, the steed's AC and saving throw bonuses are all
 *     4 lower than the <who>'s, and the steed has one-third the <who>'s Hit
 *     Points (rounded down)."
 *  3. "If the steed is destroyed, the <who> must wait 1 hour before using this
 *     ability again."
 * Anything else (a different number, fraction, spell link, an extra or missing
 * sentence) is `null`. The numbers come from the text, checked against the
 * reviewed tables above.
 */
function recognizeDerivedMount(html) {
  const hr = /<hr\s*\/?>/i.exec(html);
  if (!hr) return null;
  const header = renderPlain(html.slice(0, hr.index));
  if (header.length > 200 || !MOUNT_HEADER_RES.every((re) => re.test(header))) return null;
  const body = html.slice(hr.index + hr[0].length);
  if (!MARVELOUS_MOUNT_LINK_RE.test(body) || (body.match(/@UUID\[/g) ?? []).length !== 1) return null;
  // stripHtml leaves a space where an <em> closed ("marvelous mount , the").
  const sentences = sentencesOf(renderPlain(body).replace(/\s+([,.;])/g, "$1"));
  if (sentences.length !== 3) return null;
  const lead = /^The ([a-z' -]+?) summons a supernatural mount, as Marvelous Mount,? heightened to a rank equal to half the \1's level\.$/i.exec(sentences[0]);
  if (!lead) return null;
  const who = lead[1].toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stat = new RegExp(
    `^Unlike marvelous mount, the steed's AC and saving throw bonuses are all (\\d+) lower than the ${who}'s, and the steed has ([a-z-]+) the ${who}'s Hit Points \\(rounded down\\)\\.$`,
    "i",
  ).exec(sentences[1]);
  if (!stat) return null;
  const offset = Number(stat[1]);
  const hpDivisor = MOUNT_FRACTIONS[stat[2].toLowerCase()];
  if (!MOUNT_OFFSETS_ALLOWED.has(offset) || !hpDivisor) return null;
  const lock = new RegExp(`^If the steed is destroyed, the ${who} must wait (\\d+) (hour|minute|day)s? before using this ability again\\.$`, "i").exec(sentences[2]);
  if (!lock) return null;
  const lockoutSeconds = Number(lock[1]) * DURATION_UNIT_SECONDS[lock[2].toLowerCase()];
  if (!MOUNT_LOCKOUTS_ALLOWED.has(lockoutSeconds)) return null;
  return {
    shape: "derivedMount",
    params: {
      spellSlug: "marvelous-mount",
      rankRule: "halfLevel",
      acOffset: -offset,
      saveOffset: -offset,
      hpDivisor,
      lockoutSeconds,
      base: PHANTOM_MOUNT_BASE,
    },
  };
}

/**
 * `null` or `{ shape, cost, frequency, params }` for an NPC action item.
 * Never throws.
 */
export function parseSummonAbility(item) {
  try {
    return parseUnsafe(item);
  } catch {
    return null;
  }
}

function parseUnsafe(item) {
  if (item?.type !== "action") return null;
  const cost = actionCost(item);
  if (cost === null) return null;
  const html = String(item.system?.description?.value ?? "");
  if (!html.trim()) return null;
  // #1069: Phantom Mount's text opens with a printed stat line the generic
  // grammar rejects, so it is recognized first and on its own closed structure.
  const derived = recognizeDerivedMount(html);
  if (derived) return { ...derived, cost, frequency: item.system?.frequency ?? null };
  const blocks = splitAbilityBlocks(html);
  if (blocks.trigger != null || blocks.other) return null;
  // A requirement (Ritual Gate's kill requirement) is never modeled.
  if (blocks.requirements != null && renderPlain(blocks.requirements)) return null;
  // A Frequency paragraph must also be the structured system.frequency.
  if (blocks.frequency != null && !item.system?.frequency) return null;
  // Inline damage, saves, templates and rolls belong to other families.
  if (/@(?:Check|Template|Damage)\[|\[\[\/|@Localize/.test(html)) return null;

  const plain = renderPlain(blocks.effect);
  const sentences = sentencesOf(plain);
  if (!sentences.length) return null;

  const override = NPC_SUMMON_OVERRIDES[slugify(item.name ?? "")];
  let recognized = null;
  if (override && plain.includes(override.textIncludes)) {
    recognized = override.descriptor;
  } else {
    // Links must come from the Effect text only (the Frequency block has none).
    recognized =
      recognizeConjuredObjects(item, sentences) ??
      recognizeSummonSpell(sentences, blocks.effect) ??
      recognizeNamedCreature(sentences, blocks.effect);
  }
  if (!recognized) return null;
  return { ...recognized, cost, frequency: item.system?.frequency ?? null };
}

/** The deterministic one-line description the reasoning model sees -- it
 * never reads the ability's prose. `creatureLabel` names the specific
 * creature a namedCreature/summonSpell entry would summon. */
export function describeNpcSummon(descriptor, { creatureLabel = null, adjustment = null, stats = null } = {}) {
  const { shape, params } = descriptor;
  if (shape === "derivedMount") return describeDerivedMount(stats);
  if (shape === "conjuredObjects") {
    const d = params.definition;
    return `conjures ${d.count} ${d.name.toLowerCase()}s (dispelled by a counteract check, rank ${d.dispel.counteractRank} DC ${d.dispel.dc})`;
  }
  const adj = (adjustment ?? params.adjustment) ? ` (${adjustment ?? params.adjustment})` : "";
  const what = `${creatureLabel ?? "a creature"}${adj}`;
  const traits = params.addTraits?.length ? `, ${params.addTraits.join(" and ")}` : "";
  const life = params.duration?.replacePrevious
    ? "until slain or dismissed (replaces any previous one)"
    : `for ${formatSeconds(params.duration?.seconds)} or until slain`;
  return `summons ${what}${traits}, ${life}`;
}

/** "Summon a steed (rank 4, HP 19, AC 23, Speed 60, walks on water) and ride it" */
function describeDerivedMount(stats) {
  if (!stats) return "summons a steed derived from its own statistics and rides it";
  const sp = stats.speeds ?? {};
  const parts = [
    `rank ${stats.rank}`,
    `HP ${stats.hp.max}`,
    `AC ${stats.ac}`,
    `Speed ${sp.land}`,
    ...(sp.fly ? [`fly ${sp.fly}`] : []),
    ...(sp.walkOnWater ? ["walks on water"] : []),
  ];
  return `Summon a steed (${parts.join(", ")}) and ride it`;
}

function formatSeconds(seconds) {
  if (!Number.isFinite(seconds)) return "a limited time";
  if (seconds % 3600 === 0) return `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`;
  if (seconds % 60 === 0) return `${seconds / 60} minute${seconds === 60 ? "" : "s"}`;
  return `${seconds} seconds`;
}

/**
 * #933: pure recognition of NPC "Strike-plus" abilities -- a Strike with a
 * twist (Wrestle, Death Roll, Gnaw, Maul, Constrict, Lunging Bite, Broad
 * Swipe, Wide Swing, Swipe, Mangling Rend, Hurl Net, Rend). No Foundry API
 * surface. An ability's description is matched against a small set of named
 * shapes; every sentence must be consumed by the shape's grammar (or be pure
 * flavor -- no rules words, enrichers or conditions at all), or the ability
 * is not offered (all-or-nothing, #915/#932's convention): a half-modeled
 * ability is never run, because GM-less runs have no one to apply the rest.
 * Shapes match an ability's TEXT, never its name: "Gnaw" and "Lunging Bite"
 * each name unrelated mechanics on different creatures.
 *
 * Grounded against the compendium text (pf2e packs: Monster Core 1-2,
 * Bestiary 1-3); see tests/fixtures/npc-strike-ability-slice.json.
 *
 * `parseStrikePlusAbility(item)` -> null or
 *   `{ shape, cost, frequency, requirement, params }` where `requirement` is
 *   `{ grabbed: boolean, grabLimb: string|null, item: string|null }` and
 *   `params` depends on `shape`:
 *   - strikeAgainstGrabbed: `{ limb, count, mapRule, attackBonus, onHit,
 *     onMissRelease }` -- `onHit` is a list of `{ kind: "condition", slug }`
 *     or `{ kind: "save", save, dc, traits, rollOptions, degrees }`
 *     (#915's degree shape); `mapRule` "normal" (each Strike escalates) or
 *     "same" (all at the current penalty, which rises only afterwards).
 *   - constrictLike: `{ damage, save, dc, degrees }` -- a basic-save damage
 *     with optional per-degree riders (Greater Constrict).
 *   - extendedReachStrike: `{ limb, reachFeet }`.
 *   - twoTargetStrikes: `{ limb, mapRule, adjacentTargets }`.
 *   - singleRollMultiAC: `{ limb, maxTargets, mapCount, adjacency,
 *     damageOnce }` -- `limb` null means any melee Strike;
 *     `adjacency` "none" | "eachOther" | "atLeastOne".
 *   - bundleWithBothHitRider: `{ limb, count, extraDamage, conditions,
 *     effectName }`.
 *   - strikeWithOnHit: `{ fixedModifier, rangeFeet, sizeCap, effectName,
 *     escapeDc }` (Hurl Net: the linked effect applies Off-Guard and the
 *     Speed penalty on a hit, Restrained on a critical hit).
 *   - rend: `{ limb }`.
 *   - equipmentStrike (#979): `{ limb, targetMode, damageToArmor, breakArmor,
 *     onHit, bleedWhen }` -- Armor-Rending Bite (the damage goes to the
 *     target's armor), Rending Mandibles and Pierce Armor (break armor up to
 *     a Hardness; `bleedWhen` is Pierce Armor's extra bleed damage).
 *   - strikeWithBleedOnDamage (#1672, override only): `{ limb,
 *     targetTraitsAny, bleed: { formula, dc }, setMemory }` -- Flay (Skitterstitch,
 *     Skinstitch): a `limb` Strike against a target with one of the traits; a hit
 *     records `setMemory` (read by Stitch Skin) and, if it dealt damage, adds the
 *     persistent bleed.
 * Never throws.
 */

import { parseDegreeBlock, resolveDegreeReferences, extractTargetFilter, KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";
import { findSpellRider, cachedSpellRiderTable } from "./npc-spell-riders.mjs";
import { strikeSaveEntryFor, describeStrikeSave } from "./npc-strike-save.mjs"; // #2379
import { hatTossEntryFor, describeHatToss } from "./hat-toss.mjs"; // #2758

const NUMBER_WORDS = Object.freeze({ two: 2, three: 3, four: 4, five: 5 });
const SIZE_WORDS = Object.freeze({ tiny: "tiny", small: "sm", medium: "med", large: "lg", huge: "huge", gargantuan: "grg" });

const SUBJECT_POSSESSIVE = "(?:its|their|his|her|the [\\w'’ -]+?['’]s?)";
const LIMB = "(?<limb>[A-Za-z][A-Za-z'’-]*(?: [A-Za-z][A-Za-z'’-]*){0,2}?)";

/** Rules words: a sentence containing none of these (and no enricher or
 * condition) is flavor ("The crocodile tucks its legs and rolls rapidly,
 * twisting its victim.") and is safely ignored. Anything else must be
 * consumed by the shape's grammar. */
const RULES_WORDS = /\b(?:strikes?|attacks?|hits?|damage|saves?|saving|DC|bonus|penalty|penalties|AC|reach|feet|foot|speeds?|strides?|steps?|moves?|movement|actions?|reactions?|rounds?|turns?|minutes?|hours?|grab\w*|releases?|checks?|immune|resist\w*|weak\w*|frequency|requirements?|trigger|spells?|casts?|persistent|bleed|healing|hit points|escape|instead|unless|until|while|each|every|additional|extra)\b/i;
const CONDITION_WORDS = new RegExp(`\\b(?:${KNOWN_CONDITION_SLUGS.join("|").replace(/-/g, "[- ]")})\\b`, "i");

function isFlavor(text) {
  const t = String(text ?? "").replace(/[\s.,;:!—–-]+/g, " ").trim();
  if (!t) return true;
  if (/[@[\]{}]|\d/.test(t)) return false;
  if (RULES_WORDS.test(t) || CONDITION_WORDS.test(t)) return false;
  return true;
}

/** `regex` must match inside `sentence`; whatever is left must be flavor
 * (the creature's own name, "lunges their head forward", ...). */
function consume(sentence, regex) {
  const m = regex.exec(sentence);
  if (!m) return null;
  const leftover = sentence.slice(0, m.index) + " " + sentence.slice(m.index + m[0].length);
  return isFlavor(leftover) ? m : null;
}

/** Enriched HTML -> plain text with the tokens the grammar needs kept:
 * condition links become their name, `@Damage[...]`/`@Check[...]` stay,
 * `[[/r 1d20+9 ...]]{+9}` becomes `ROLL(9)`, other inline rolls their
 * label, `@Localize[...Glossary.X]` becomes `GLOSSARY(X)`. */
function plainText(html) {
  return String(html ?? "")
    .replace(/@Localize\[PF2E\.NPC\.Abilities\.Glossary\.(\w+)\]/g, " GLOSSARY($1) ")
    .replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/@UUID\[Compendium\.pf2e\.conditionitems\.Item\.([^\]]+)\]/g, "$1")
    .replace(/@UUID\[[^\]]*?\.([^\].]+)\]/g, "$1")
    .replace(/\[\[\/r 1d20\+(\d+)[^\]]*\]\](?:\{[^}]*\})?/g, "ROLL($1)")
    // #1805: pf2e 8.7.2 writes the same modifier as `@Check[<ability-slug>|against:<defense>]{+N}`
    // (the {+N} label is always present on these; a check without one carries no number).
    .replace(/@Check\[[a-z][a-z0-9-]*\|against:[a-z]+[^\]]*\]\{\+(\d+)\}/g, "ROLL($1)")
    .replace(/\[\[\/act (\w+)[^\]]*\]\](?:\{([^}]*)\})?/g, (_m, act, label) => label ?? act.replace(/^\w/, (c) => c.toUpperCase()))
    .replace(/(@Damage\[[^\]]*(?:\][^\]]*)*?\]\])\{[^}]*\}/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function splitSentences(text) {
  return text
    .replace(/\.{2,}/g, ".")
    .split(/(?<=\.)\s+(?=[A-Z@(]|GLOSSARY)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** `<p><strong>Label</strong> ...</p>` blocks by label, the effect HTML
 * (everything that is not Requirements/Frequency/Trigger/a degree block),
 * and the linked bestiary effects. */
function splitBlocks(html) {
  const out = { requirements: null, trigger: null, frequency: null, degrees: {}, effectHtml: "", effectLinks: [] };
  let rest = String(html ?? "").replace(/<hr\s*\/?>/gi, " ");
  // #1680: pf2e 8.7.2's link is `Item.<id>]{Effect: Name}`; the label is the effect's
  // name (checked against the pack), the uuid tail is the name only in the older form.
  rest = rest.replace(/@UUID\[Compendium\.pf2e\.bestiary-effects\.Item\.([^\]]+)\](?:\{([^}]*)\})?/g, (_m, name, label) => {
    out.effectLinks.push((label ?? name).trim());
    return " ";
  });
  const blockRe = /<p>\s*<strong>\s*([^<]+?)\s*<\/strong>([\s\S]*?)<\/p>/g;
  rest = rest.replace(blockRe, (whole, label, body) => {
    const key = label.trim().toLowerCase();
    if (key === "requirements" || key === "requirement") {
      out.requirements = body;
      return " ";
    }
    if (key === "trigger") {
      out.trigger = body;
      return " ";
    }
    if (key === "frequency") {
      out.frequency = body;
      return " ";
    }
    if (key === "effect") return `<p>${body}</p>`;
    const degree = { "critical success": "criticalSuccess", success: "success", failure: "failure", "critical failure": "criticalFailure" }[key];
    if (degree) {
      if (out.degrees[degree] !== undefined) out.duplicateDegree = true;
      out.degrees[degree] = body;
      return " ";
    }
    return whole;
  });
  out.effectHtml = rest;
  return out;
}

function limbName(text) {
  return String(text ?? "").trim().toLowerCase();
}

function parseCheck(params) {
  const parts = params.split("|").map((p) => p.trim());
  const out = { type: parts[0], dc: null, basic: false, traits: [], options: [], other: false };
  for (const part of parts.slice(1)) {
    const [key, value = ""] = part.split(":");
    if (key === "dc" && /^\d+$/.test(value)) out.dc = Number(value);
    else if (key === "basic") out.basic = true;
    else if (key === "traits") out.traits.push(...value.split(",").map((t) => t.trim()).filter(Boolean));
    else if (key === "options") out.options.push(...value.split(",").map((t) => t.trim()).filter(Boolean));
    else out.other = true;
  }
  return out;
}

/** `@Damage[(1d8+9)[bludgeoning],1d6[acid]]` -> the DamageRoll formula
 * ("(1d8+9)[bludgeoning],1d6[acid]"), or null for anything with options
 * (`|traits:...`) or no damage type. */
function damageFormula(token) {
  const m = /^@Damage\[([\s\S]+)\]$/.exec(token);
  if (!m || m[1].includes("|")) return null;
  if (!/\[[a-z]+\]/.test(m[1])) return null;
  return m[1];
}

const DAMAGE_TOKEN = "@Damage\\[(?:[^\\[\\]]|\\[[^\\]]*\\])+\\]";

// --- requirement ----------------------------------------------------------

const REQ_GRABBED = new RegExp(
  `^(?:The |the )?[\\w'’ -]+? (?:must have|has|have) a creature (?:Grabbed|grabbed)(?: (?:with|by|from) ${SUBJECT_POSSESSIVE} (?<limb>[a-z]+?)(?: Strike)?)?\\.?$`,
);
const REQ_GRABBING = /^(?:The |the )?[\w'’ -]+? (?:is|are) grabbing a creature\.?$/;
const REQ_NET = /^(?:The |the )?[\w'’ -]+? (?:is|are) (?:wielding|holding) a net in two (?:hands|appendages)\.?$/;

// #978: "The creature's last action was a [successful] [limb] Strike [that
// dealt <type> damage]" and "The creature hit a living creature with a <limb>
// Strike on its previous action" -- a closed predicate set; anything else
// makes the ability null.
const REQ_LAST_ACTION = /^(?:The |the )?[\w'’ -]+?['’]s last action was a(?<succ> successful)?(?: (?<limb>[a-z][a-z-]*(?: [a-z-]+)?))? Strike(?: that dealt (?<dtype>[a-z]+) damage)?\.?$/;
const REQ_PREVIOUS_HIT = /^(?:The |the )?[\w'’ -]+? hit an? (?<type>living) creature with an? (?<limb>[a-z][a-z' -]*?) Strike on (?:its|their) previous action\.?$/;

function parseLastActionRequirement(text) {
  const last = REQ_LAST_ACTION.exec(text);
  if (last) {
    const predicates = [];
    if (last.groups.succ) predicates.push({ type: "lastStrikeHit" });
    if (last.groups.limb) predicates.push({ type: "lastStrikeLimb", value: limbName(last.groups.limb) });
    if (last.groups.dtype) predicates.push({ type: "lastStrikeDamageType", value: last.groups.dtype.toLowerCase() });
    return predicates;
  }
  const prev = REQ_PREVIOUS_HIT.exec(text);
  if (prev) {
    return [
      { type: "lastStrikeHit" },
      { type: "lastStrikeLimb", value: limbName(prev.groups.limb) },
      { type: "lastStrikeTargetType", value: prev.groups.type },
    ];
  }
  return null;
}

const normLimb = (value) => String(value ?? "").toLowerCase().replace(/[-_]+/g, " ").replace(/s\b/g, "").trim();

/**
 * #978: whether the turn state's `lastAction` record satisfies every
 * predicate of a lastActionFollowUp ability. A missing record, a non-Strike
 * last action or any unmet predicate is false -- a stale or absent record is
 * never assumed valid. `isLiving(targetId)` answers a target-type gate;
 * `targetId` is the creature a feat chose (#1118's `target: "same"`).
 */
export function lastActionSatisfies(lastAction, predicates, { isLiving = null, targetId = null } = {}) {
  const strike = lastAction?.strike;
  if (!strike || !["strike", "multiStrike", "npcStrike"].includes(lastAction.type)) return false;
  for (const predicate of predicates ?? []) {
    switch (predicate.type) {
      case "lastStrikeHit":
        if (!strike.hit) return false;
        break;
      case "lastStrikeLimb":
        if (normLimb(strike.limb) !== normLimb(predicate.value)) return false;
        break;
      case "lastStrikeDamageType":
        if (!strike.dealtDamage || !(strike.damageTypes ?? []).includes(predicate.value)) return false;
        break;
      case "lastStrikeTargetType":
        if (predicate.value !== "living" || typeof isLiving !== "function" || !isLiving(strike.targetId)) return false;
        break;
      // #1118: "your last action dealt damage to a creature" -- only Strikes are
      // recorded (a spell's damage is not), so a cast reads as no. `target:
      // "same"` also needs the chosen target to be that creature.
      case "lastActionDealtDamage":
        if (!strike.dealtDamage) return false;
        if (predicate.target === "same" && (targetId == null || strike.targetId !== targetId)) return false;
        break;
      // #1118: the record is only ever a Strike's (guarded above).
      case "lastActionWasStrike":
        break;
      default:
        return false;
    }
  }
  return true;
}

function parseRequirement(html) {
  if (html == null) return { grabbed: false, grabLimb: null, item: null };
  const text = plainText(html);
  const lastAction = parseLastActionRequirement(text);
  if (lastAction) return { grabbed: false, grabLimb: null, item: null, lastAction };
  const grabbed = REQ_GRABBED.exec(text);
  if (grabbed) return { grabbed: true, grabLimb: grabbed.groups.limb ? limbName(grabbed.groups.limb) : null, item: null };
  if (REQ_GRABBING.test(text)) return { grabbed: true, grabLimb: null, item: null };
  if (REQ_NET.test(text)) return { grabbed: false, grabLimb: null, item: "net" };
  return null;
}

// --- shapes ---------------------------------------------------------------

const AGAINST_GRABBED =
  "against (?:a creature (?:it|they) (?:is|are|has|have) (?:Grabbing|Grabbed|grabbed)|the (?:grabbed|Grabbed) creature|the creature (?:it|they)(?:'s|’s| is| are) grabbing)";

const GRAB_STRIKE = new RegExp(
  `\\bmakes? (?:a|an|one) ${LIMB} Strike(?: with a \\+(?<bonus>\\d+) circumstance bonus(?: to the attack roll)?)? ${AGAINST_GRABBED}\\.$`,
);
const GRAB_STRIKE_NO_TARGET = new RegExp(
  `\\b(?:makes? (?:a|an|one) ${LIMB} Strike(?: with a \\+(?<bonus>\\d+) circumstance bonus(?: to the attack roll)?)?|with (?:a|an|its|their) ${LIMB.replace("limb", "limb2")} Strike)\\.$`,
);
const GRAB_MULTI = new RegExp(`\\bmakes? (?<count>two|three|four) ${LIMB} Strikes ${AGAINST_GRABBED}\\.$`);
const HIT_PRONE =
  /^If (?:the attack|it|the Strike|this Strike) hits, (?:it also knocks the (?:creature|target) Prone|(?:that|the) (?:creature|target) is knocked Prone)\.$/;
const HIT_SAVE = /^If (?:the attack|it|the Strike|this Strike) hits, the target must attempt a (?<check>@Check\[[^\]]+\]) save\.$/;
const MISS_RELEASE = /^If (?:it|the attack|this Strike|the Strike) fails, (?:it|they|the [\w'’ -]+?) releases? the (?:creature|target)\.$/;
const SAME_MAP_SENTENCES = [
  /^Both (?:attacks )?count toward (?:its|their|the [\w'’ -]+?['’]s?) multiple attack penalty, but the penalty (?:increases only after both attacks are made|doesn't increase until after both attacks)\.$/,
];
const NORMAL_MAP_SENTENCES = [
  /^Each attack counts toward (?:its|their|the [\w'’ -]+?['’]s?) multiple attack penalty, and the multiple attack penalty increases with each attack\.$/,
];

/** Gnaw-style degree blocks after a hit: #915's degree grammar, plus PF2e's
 * convention that an unlisted critical failure uses the failure effect and
 * an unlisted critical success the success effect. */
function parseSaveDegrees(blocks) {
  if (blocks.duplicateDegree) return null;
  const raw = { ...blocks.degrees };
  if (raw.success === undefined || raw.failure === undefined) return null;
  const degrees = {};
  for (const key of ["criticalSuccess", "success", "failure", "criticalFailure"]) {
    if (raw[key] === undefined) {
      degrees[key] = { none: false, asFailure: false, conditions: [], immuneSeconds: null, asKey: key === "criticalFailure" ? "failure" : "success" };
      continue;
    }
    const parsed = parseDegreeBlock(raw[key]);
    if (!parsed) return null;
    degrees[key] = parsed;
  }
  for (const key of ["criticalSuccess", "criticalFailure"]) {
    if (degrees[key].asKey) degrees[key] = degrees[degrees[key].asKey];
  }
  // #935: an "As <degree>" block is a reference the degree grammar returns
  // unresolved.
  const resolved = resolveDegreeReferences(degrees);
  return Object.values(resolved).every(Boolean) ? resolved : null;
}

function parseStrikeAgainstGrabbed(sentences, blocks, requirement) {
  // Leading flavor ("The crocodile tucks its legs and rolls rapidly ...").
  let lead = 0;
  while (lead < sentences.length - 1 && isFlavor(sentences[lead])) lead++;
  if (lead >= sentences.length) return null;
  const [first, ...rest] = sentences.slice(lead);
  let limb;
  let count = 1;
  let attackBonus = 0;
  let m = consume(first, GRAB_STRIKE);
  if (m) {
    limb = m.groups.limb;
    attackBonus = Number(m.groups.bonus ?? 0);
  } else if ((m = consume(first, GRAB_MULTI))) {
    limb = m.groups.limb;
    count = NUMBER_WORDS[m.groups.count];
  } else if (requirement?.grabbed && (m = consume(first, GRAB_STRIKE_NO_TARGET))) {
    // The Requirements block names the grabbed creature ("has a creature
    // Grabbed with its talons"); the Strike is against "the creature".
    limb = m.groups.limb ?? m.groups.limb2;
    attackBonus = Number(m.groups.bonus ?? 0);
  } else {
    return null;
  }
  const onHit = [];
  let onMissRelease = false;
  let mapRule = count > 1 ? null : "normal";
  for (const sentence of rest) {
    if (HIT_PRONE.test(sentence) && count === 1) {
      onHit.push({ kind: "condition", slug: "prone" });
      continue;
    }
    const save = HIT_SAVE.exec(sentence);
    if (save && count === 1) {
      const check = parseCheck(/@Check\[([^\]]+)\]/.exec(save.groups.check)[1]);
      if (!["fortitude", "reflex", "will"].includes(check.type) || check.dc == null || check.basic || check.other) return null;
      const degrees = parseSaveDegrees(blocks);
      if (!degrees) return null;
      onHit.push({ kind: "save", save: check.type, dc: check.dc, traits: check.traits, rollOptions: check.options, degrees });
      continue;
    }
    if (MISS_RELEASE.test(sentence) && count === 1) {
      onMissRelease = true;
      continue;
    }
    if (count > 1 && !mapRule && SAME_MAP_SENTENCES.some((re) => re.test(sentence))) {
      mapRule = "same";
      continue;
    }
    if (count > 1 && !mapRule && NORMAL_MAP_SENTENCES.some((re) => re.test(sentence))) {
      mapRule = "normal";
      continue;
    }
    if (isFlavor(sentence)) continue;
    return null;
  }
  if (!mapRule) return null;
  // Degree blocks are only consumed by a save rider.
  if (Object.keys(blocks.degrees).length && !onHit.some((h) => h.kind === "save")) return null;
  return { limb: limbName(limb), count, mapRule, attackBonus, onHit, onMissRelease };
}

const CONSTRICT_LIMB_SENTENCES = [
  /^\(?Grabbed by (?<limb>[a-z]+?) only\)?\.?$/,
  /^(?:The |the )?[\w'’ -]+? can only Constrict creatures Grabbed by (?:its|their) (?<limb>[a-z]+)\.$/,
];

function parseConstrictLike(sentences, blocks) {
  const text = sentences.join(" ");
  const glossary = /GLOSSARY\((Constrict|GreaterConstrict)\)/.exec(text);
  if (!glossary) return null;
  const greater = glossary[1] === "GreaterConstrict";
  let grabLimb = null;
  let found = null;
  for (const sentence of sentences) {
    const s = sentence.replace(/GLOSSARY\(\w+\)/g, " ").trim();
    if (!s) continue;
    const roll = new RegExp(
      `^(?<damage>${DAMAGE_TOKEN})(?: damage)?,? (?<check>@Check\\[[^\\]]+\\])(?: save)?(?: \\((?<limbClause>Grabbed by [a-z]+? only)\\))?\\.?(?: (?<rest>.+))?$`,
    ).exec(s);
    if (roll && !found) {
      if (roll.groups.rest) {
        const limb = CONSTRICT_LIMB_SENTENCES.map((re) => re.exec(roll.groups.rest)).find(Boolean);
        if (!limb) return null;
        grabLimb = limb.groups.limb;
      }
      if (roll.groups.limbClause) grabLimb = /Grabbed by ([a-z]+?) only/.exec(roll.groups.limbClause)[1];
      found = roll;
      continue;
    }
    const limb = CONSTRICT_LIMB_SENTENCES.map((re) => re.exec(s)).find(Boolean);
    if (limb && !grabLimb) {
      grabLimb = limb.groups.limb;
      continue;
    }
    return null;
  }
  if (!found) return null;
  const damage = damageFormula(found.groups.damage);
  const check = parseCheck(/@Check\[([^\]]+)\]/.exec(found.groups.check)[1]);
  if (!damage || check.type !== "fortitude" || !check.basic || check.dc == null || check.other) return null;
  if (Object.keys(blocks.degrees).length) return null;
  // Greater Constrict's glossary: a failed save knocks the creature
  // Unconscious; a success makes it immune to that for 1 minute.
  const degrees = greater
    ? {
        criticalSuccess: { none: true, conditions: [], immuneSeconds: 60 },
        success: { none: true, conditions: [], immuneSeconds: 60 },
        failure: { none: false, conditions: [{ slug: "unconscious", value: null, durationSeconds: null }], immuneSeconds: null },
        criticalFailure: { none: false, conditions: [{ slug: "unconscious", value: null, durationSeconds: null }], immuneSeconds: null },
      }
    : null;
  return {
    params: { damage, save: "fortitude", dc: check.dc, traits: check.traits, rollOptions: check.options, degrees, greater },
    grabLimb: grabLimb ? limbName(grabLimb.replace(/s$/, "")) : null,
  };
}

const EXTENDED_REACH = new RegExp(`\\bmak(?:es|ing) (?:a|an) ${LIMB} Strike with an extended reach of (?<feet>\\d+) feet\\.$`);

function parseExtendedReachStrike(sentences) {
  if (sentences.length !== 1) return null;
  const m = consume(sentences[0], EXTENDED_REACH);
  if (!m) return null;
  return { limb: limbName(m.groups.limb), reachFeet: Number(m.groups.feet) };
}

const TWO_ADJACENT = new RegExp(
  `\\bmakes? two Strikes with (?:its|their) ${LIMB} against two adjacent foes, both of whom are within (?:its|their) reach\\.$`,
);
const TWO_DIFFERENT = new RegExp(`\\bmakes? two ${LIMB} Strikes against different targets within (?:its|their) reach\\.$`);
const SAME_MAP_BOTH =
  /^Both attacks count toward (?:its|their|the [\w'’ -]+?['’]s?) multiple attack penalty, but the penalty doesn't increase until after both attacks\.$/;

function parseTwoTargetStrikes(sentences) {
  if (!sentences.length) return null;
  let m = consume(sentences[0], TWO_ADJACENT);
  if (m) {
    if (sentences.length !== 2 || !SAME_MAP_BOTH.test(sentences[1])) return null;
    return { limb: limbName(m.groups.limb), mapRule: "same", adjacentTargets: true };
  }
  m = consume(sentences[0], TWO_DIFFERENT);
  if (m && sentences.length === 1) return { limb: limbName(m.groups.limb), mapRule: "normal", adjacentTargets: false };
  return null;
}

const SINGLE_ROLL = new RegExp(
  `\\bmakes? a (?:single )?(?:(?<melee>melee)|${LIMB}) Strike and compares the attack roll(?: result)? to the ACs? of up to (?<count>two|three|four) foes` +
    `(?:,? each of whom must be within (?:its|their|the [\\w'’ -]+?['’]s?|its tail['’]s) (?:melee )?reach and adjacent to (?<adj>each other|at least one other target)| within (?:its|their) reach)\\.$`,
);
const DAMAGE_ONCE = /^(?:It )?[Rr]olls? damage only once and appl(?:y|ies) it to each creature hit\.$/;
const COUNTS_AS = /^(?:This|It|A [A-Z][\w'’ -]*) counts as (?<count>two|three|four) attacks for (?:its|their|the [\w'’ -]+?['’]s?) multiple attack penalty\.$/;

function parseSingleRollMultiAC(sentences) {
  if (!sentences.length) return null;
  // A flavor sentence may lead ("The draugr powers their hate ...").
  let index = 0;
  let m = null;
  for (; index < sentences.length; index++) {
    m = consume(sentences[index], SINGLE_ROLL);
    if (m) break;
    if (!isFlavor(sentences[index])) return null;
  }
  if (!m) return null;
  let damageOnce = false;
  let mapCount = null;
  for (const sentence of sentences.slice(index + 1)) {
    if (DAMAGE_ONCE.test(sentence)) {
      damageOnce = true;
      continue;
    }
    const counts = COUNTS_AS.exec(sentence);
    if (counts && mapCount == null) {
      mapCount = NUMBER_WORDS[counts.groups.count];
      continue;
    }
    return null;
  }
  if (mapCount == null) return null;
  const adjacency = m.groups.adj === "each other" ? "eachOther" : m.groups.adj ? "atLeastOne" : "none";
  return {
    limb: m.groups.melee ? null : limbName(m.groups.limb),
    maxTargets: NUMBER_WORDS[m.groups.count],
    mapCount,
    adjacency,
    damageOnce,
  };
}

const SAME_TARGET = new RegExp(`\\bmakes? (?<count>two|three) ${LIMB} Strikes against the same target\\.$`);
const BOTH_HIT = /^If (?:both|all) (?:hit|Strikes hit|attacks hit), (?<rest>.+)\.$/;

/** The clauses of an "If both hit, ..." rider (everything after the comma):
 * flat extra damage, plain conditions, and the Speed penalty carried by the
 * linked bestiary effect. `null` for anything else (a save-scaled damage, a
 * death clause, ...): the all-hit rider grammar is closed. */
function parseAllHitRider(rest, blocks) {
  let durationSeconds = null;
  const until = /,? until the end of (?:its|the target's) next turn$/.exec(rest);
  if (until) {
    durationSeconds = "untilNextTurn";
    rest = rest.slice(0, until.index);
  }
  let extraDamage = null;
  const conditions = [];
  let speedPenalty = false;
  for (const clause of rest.split(/,\s*(?:and\s+)?|\s+and\s+(?=the )/)) {
    const c = clause.trim();
    if (!c) continue;
    const dmg = new RegExp(`^the (?:attack deals an additional|target takes an extra) (?<damage>${DAMAGE_TOKEN}) damage$`).exec(c);
    if (dmg && !extraDamage) {
      extraDamage = damageFormula(dmg.groups.damage);
      if (!extraDamage) return null;
      continue;
    }
    const cond = /^the target is (?<name>[A-Za-z -]+?)$/.exec(c);
    if (cond) {
      const slug = cond.groups.name.toLowerCase().replace(/\s+/g, "-");
      if (!KNOWN_CONDITION_SLUGS.includes(slug)) return null;
      conditions.push({ slug, value: null });
      continue;
    }
    if (/^the target takes a -\s?\d+-foot status penalty to all Speeds$/.test(c)) {
      speedPenalty = true;
      continue;
    }
    return null;
  }
  // The Speed penalty is the linked bestiary effect; without it the rider
  // is only half-modeled.
  const effectName = blocks.effectLinks[0] ?? null;
  if (speedPenalty && !effectName) return null;
  if (!extraDamage && !conditions.length && !effectName) return null;
  return { extraDamage, conditions: conditions.map((c) => ({ ...c, durationSeconds })), effectName };
}

function parseBundleWithBothHitRider(sentences, blocks) {
  if (sentences.length !== 2) return null;
  const m = consume(sentences[0], SAME_TARGET);
  const hit = BOTH_HIT.exec(sentences[1]);
  if (!m || !hit) return null;
  const rider = parseAllHitRider(hit.groups.rest, blocks);
  if (!rider) return null;
  return { limb: limbName(m.groups.limb), count: NUMBER_WORDS[m.groups.count], ...rider };
}

const NET_STRIKE = /\bmakes? a ranged Strike \(with a ROLL\((?<mod>\d+)\)(?: attack)? modifier\) against a (?<size>Tiny|Small|Medium|Large|Huge) or smaller creature within (?<feet>\d+) feet\.$/;
const NET_HIT =
  /^On a hit, the target is Off-Guard and takes a -\s?\d+-foot circumstance penalty to its Speeds\.$/;
const NET_CRIT = /^On a critical hit, the creature is (?:instead )?Restrained(?: instead)?\.$/;
const NET_ESCAPE = /^The DC to Escape the net is (?<dc>\d+)\.$/;
const NET_REMOVE = /^A creature adjacent to the target can Interact with the net to remove it(?: from the target)?\.$/;

function parseStrikeWithOnHit(sentences, blocks, requirement) {
  if (requirement?.item !== "net") return null;
  const effectName = blocks.effectLinks[0] ?? null;
  if (!effectName) return null;
  let strike = null;
  let hit = false;
  let crit = false;
  let escapeDc = null;
  for (const sentence of sentences) {
    const m = !strike ? consume(sentence, NET_STRIKE) : null;
    if (m) {
      strike = m;
      continue;
    }
    if (strike && NET_HIT.test(sentence)) {
      hit = true;
      continue;
    }
    if (strike && NET_CRIT.test(sentence)) {
      crit = true;
      continue;
    }
    const esc = NET_ESCAPE.exec(sentence);
    if (esc) {
      escapeDc = Number(esc.groups.dc);
      continue;
    }
    if (NET_REMOVE.test(sentence)) continue;
    if (!strike && isFlavor(sentence)) continue;
    return null;
  }
  if (!strike || !hit || !crit) return null;
  return {
    fixedModifier: Number(strike.groups.mod),
    rangeFeet: Number(strike.groups.feet),
    sizeCap: SIZE_WORDS[strike.groups.size.toLowerCase()],
    effectName,
    escapeDc,
  };
}

// --- #978: last-action follow-ups and multi-Strike variants --------------

const FOLLOW_UP_DAMAGE = new RegExp(
  `(?:^|[ ,])(?:dealing|deals?|takes?) (?<damage>${DAMAGE_TOKEN})(?: damage)? (?:to )?(?<who>each creature adjacent to that target|that creature|the target|that target)(?: with)? a (?<check>@Check\\[[^\\]]+\\]) save\\.$`,
);
const FOLLOW_UP_TAKES = new RegExp(
  `^(?:That|The) (?:creature|target) takes (?<damage>${DAMAGE_TOKEN}) damage with a (?<check>@Check\\[[^\\]]+\\]) save\\.$`,
);

function parseLastActionFollowUp(sentences, blocks, requirement) {
  if (Object.keys(blocks.degrees).length || blocks.effectLinks.length) return null;
  let found = null;
  for (const sentence of sentences) {
    const takes = !found ? FOLLOW_UP_TAKES.exec(sentence) : null;
    const dealing = !found && !takes ? consume(sentence, FOLLOW_UP_DAMAGE) : null;
    const m = takes ?? dealing;
    if (m) {
      found = { damage: m.groups.damage, check: m.groups.check, who: m.groups.who ?? "that creature" };
      continue;
    }
    if (isFlavor(sentence)) continue;
    return null;
  }
  if (!found) return null;
  const damage = damageFormula(found.damage);
  const check = parseCheck(/@Check\[([^\]]+)\]/.exec(found.check)[1]);
  if (!damage || !["fortitude", "reflex", "will"].includes(check.type) || !check.basic || check.dc == null || check.other) return null;
  return {
    predicates: requirement.lastAction,
    damage,
    save: check.type,
    dc: check.dc,
    traits: check.traits,
    rollOptions: check.options,
    targetMode: /adjacent/.test(found.who) ? "adjacent" : "struck",
  };
}

const MV_DIFFERENT_TARGETS = new RegExp(
  `\\bmakes? (?<count>two|three|four|five) ${LIMB} Strikes(?: at a -(?<pen>\\d+) penalty)?,? each against a different target\\.$`,
);
const MV_PENALTY_SAME = new RegExp(
  `\\bmakes? (?<count>two|three|four|five) ${LIMB} Strikes at a -(?<pen>\\d+) penalty against the same target\\.$`,
);
const MV_DIFFERENT_LIMBS = /\bmakes? (?<count>two|three|four|five) Strikes with different (?<limb>[a-z]+) against the same target\.$/;
const MV_DEFERRED = [
  /^(?:These|The) attacks count toward (?:its|their|the [\w'’ -]+?['’]s?) multiple attack penalty, but the multiple attack penalty doesn't increase until after (?:it|they) makes? all (?:its|their) attacks\.$/,
  /^(?:The |the )?[\w'’ -]+?['’]s? multiple attack penalty increases only after all the attacks are made\.$/,
];

function parseMultiStrikeVariant(sentences, blocks) {
  if (!sentences.length) return null;
  let first = null;
  let params = null;
  for (const re of [MV_DIFFERENT_TARGETS, MV_PENALTY_SAME, MV_DIFFERENT_LIMBS]) {
    const m = consume(sentences[0], re);
    if (!m) continue;
    first = m;
    params = {
      limb: limbName(m.groups.limb),
      count: NUMBER_WORDS[m.groups.count],
      limbMode: re === MV_DIFFERENT_LIMBS ? "differentEach" : "same",
      penalty: m.groups.pen ? -Number(m.groups.pen) : 0,
      targetMode: re === MV_DIFFERENT_TARGETS ? "different" : "same",
      mapRule: "normal",
      allHitRider: null,
    };
    break;
  }
  if (!first) return null;
  for (const sentence of sentences.slice(1)) {
    if (params.mapRule === "normal" && MV_DEFERRED.some((re) => re.test(sentence))) {
      params.mapRule = "deferredIncrease";
      continue;
    }
    const hit = params.targetMode === "same" && !params.allHitRider ? BOTH_HIT.exec(sentence) : null;
    if (hit) {
      const rider = parseAllHitRider(hit.groups.rest, blocks);
      if (!rider) return null;
      params.allHitRider = rider;
      continue;
    }
    return null;
  }
  if (blocks.effectLinks.length && !params.allHitRider?.effectName) return null;
  return params;
}

// --- #978: each creature in reach (the Thrash family) --------------------

const EACH_IN_REACH = /\b(?:makes? a Strike|Strikes) once against each creature in (?:its|their) reach\.$/;
const EACH_LIMBS = /^It can (?:make one of these Strikes|Strike) (?<clauses>.+)\.$/;
const EACH_MAP =
  /^Each attack(?: takes a -(?<pen>\d+) circumstance penalty and)? counts toward (?:its|their|the [\w'’ -]+?['’]s?) multiple attack penalty, but the multiple attack penalty doesn't increase until after (?:(?:it|they) makes? all (?:the|its|their) attacks|all the attacks are made)\.$/;
const LIMB_CLAUSES = [
  [/^(?:one of these Strikes )?with each of (?:its|their) (?<limb>[a-z][a-z -]*)$/, "each"],
  [/^(?:up to once|one) with (?:its|their) (?<limb>[a-z][a-z -]*)$/, 1],
  [/^(?:any number of times|the rest) with (?:its|their) (?<limb>[a-z][a-z -]*)$/, "any"],
];

function parseEachInReach(sentences) {
  if (sentences.length < 3) return null;
  if (!consume(sentences[0], EACH_IN_REACH)) return null;
  const limbs = EACH_LIMBS.exec(sentences[1]);
  const map = EACH_MAP.exec(sentences[2]);
  if (!limbs || !map || sentences.length !== 3) return null;
  const perLimbMax = {};
  for (const clause of limbs.groups.clauses.split(/,\s*(?:and\s+)?|\s+and\s+(?=(?:up to|one|any|the rest))/)) {
    const entry = LIMB_CLAUSES.map(([re, cap]) => [re.exec(clause.trim()), cap]).find(([m]) => m);
    if (!entry) return null;
    const limb = limbName(entry[0].groups.limb);
    if (limb in perLimbMax) return null;
    perLimbMax[limb] = entry[1];
  }
  if (!Object.keys(perLimbMax).length) return null;
  return { perLimbMax, mapRule: "deferredIncrease", perAttackPenalty: map.groups.pen ? -Number(map.groups.pen) : 0 };
}

// --- #978: Strike plus an area save, and Strike plus a self buff ----------

const STRIKE_CLAUSES = [
  new RegExp(`\\bmakes? an? ${LIMB} Strike\\.$`),
  /\bmakes? an? Strike with (?:its|their) (?<limb>[a-z][a-z-]*)\.$/,
  /\bStrikes an? creature with (?:its|their) (?<limb>[a-z][a-z-]*)/,
];

function parseStrikeClause(sentence) {
  for (const re of STRIKE_CLAUSES) {
    const m = consume(sentence, re);
    if (m) return limbName(m.groups.limb);
  }
  return null;
}

const DURATION_UNIT_SECONDS = Object.freeze({ round: 6, minute: 60, hour: 3600 });

const AREA_ON_HIT = new RegExp(
  `^On a hit, the target takes an additional (?:(?<token>${DAMAGE_TOKEN})|(?<dice>\\d+d\\d+(?:\\+\\d+)?) (?<type>[a-z]+)) damage` +
    `(?: and is (?<cond>[A-Za-z-]+?)(?: (?<val>\\d))? for (?<n>\\d+) (?<unit>round|minute|hour)s?)?\\.$`,
);
const AREA_SAVE = new RegExp(
  `^(?<whether>Whether or not the Strike hits, )?each (?<subject>(?:non-[\\w'’-]+(?: [\\w'’-]+)? )?creature|non-[\\w'’-]+(?: [\\w'’-]+)?) within an? (?<tmpl>@Template\\[[^\\]]+\\])(?<mid>[^@]*?)` +
    `must (?:succeed at an? (?<check>@Check\\[[^\\]]+\\])(?: save)?(?: or be (?:knocked )?(?<cond>[A-Za-z-]+))?|attempt an? (?<check2>@Check\\[[^\\]]+\\]) sav(?:e|ing throw))\\.$`,
);

function conditionSlugOf(name) {
  const slug = String(name ?? "").toLowerCase().replace(/\s+/g, "-");
  return KNOWN_CONDITION_SLUGS.includes(slug) ? slug : null;
}

function parseStrikeWithAreaSave(sentences, blocks) {
  if (blocks.effectLinks.length) return null;
  let lead = 0;
  while (lead < sentences.length - 1 && isFlavor(sentences[lead])) lead++;
  const limb = parseStrikeClause(sentences[lead] ?? "");
  if (!limb) return null;
  let onHit = null;
  let area = null;
  for (const sentence of sentences.slice(lead + 1)) {
    const hit = !onHit && !area ? AREA_ON_HIT.exec(sentence) : null;
    if (hit) {
      const extraDamage = hit.groups.token ? damageFormula(hit.groups.token) : `${hit.groups.dice}[${hit.groups.type}]`;
      if (!extraDamage) return null;
      const conditions = [];
      if (hit.groups.cond) {
        const slug = conditionSlugOf(hit.groups.cond);
        if (!slug) return null;
        conditions.push({ slug, value: hit.groups.val ? Number(hit.groups.val) : null, durationSeconds: Number(hit.groups.n) * DURATION_UNIT_SECONDS[hit.groups.unit] });
      }
      onHit = { extraDamage, conditions };
      continue;
    }
    const save = !area ? AREA_SAVE.exec(sentence) : null;
    if (save) {
      if (!isFlavor(save.groups.mid.replace(/including the target of the Strike|is buffeted by roaring winds and|[,]/g, " "))) return null;
      const tmpl = /^@Template\[emanation\|distance:(\d+)\]$/.exec(save.groups.tmpl);
      const check = parseCheck(/@Check\[([^\]]+)\]/.exec(save.groups.check ?? save.groups.check2)[1]);
      if (!tmpl || !["fortitude", "reflex", "will"].includes(check.type) || check.dc == null || check.basic || check.other) return null;
      const subjectFilter = extractTargetFilter(`${sentences.join(" ")} ${save.groups.subject}`);
      if (subjectFilter === undefined) return null;
      let degrees;
      if (save.groups.cond) {
        const slug = conditionSlugOf(save.groups.cond);
        if (!slug || Object.keys(blocks.degrees).length) return null;
        const none = { none: true, conditions: [], immuneSeconds: null };
        const applied = { none: false, conditions: [{ slug, value: null, durationSeconds: null }], immuneSeconds: null };
        degrees = { criticalSuccess: none, success: none, failure: applied, criticalFailure: applied };
      } else {
        degrees = parseSaveDegrees(blocks);
        if (!degrees) return null;
      }
      area = {
        shape: "emanation",
        distanceFeet: Number(tmpl[1]),
        center: "actor",
        whetherOrNot: Boolean(save.groups.whether),
        save: check.type,
        dc: check.dc,
        traits: check.traits,
        rollOptions: check.options,
        subjectFilter,
        degrees,
      };
      continue;
    }
    if (isFlavor(sentence)) continue;
    return null;
  }
  if (!area) return null;
  const { whetherOrNot, ...rest } = area;
  return { strike: { limb }, onHit, area: { shape: rest.shape, distanceFeet: rest.distanceFeet, center: rest.center }, areaOnHitOnly: !whetherOrNot, save: rest.save, dc: rest.dc, traits: rest.traits, rollOptions: rest.rollOptions, subjectFilter: rest.subjectFilter, degrees: rest.degrees };
}

const BUFF_QUICKENED = new RegExp(
  `^(?<hit>If (?:it|the Strike|the attack) hits, )?(?:the )?[\\w'’ -]+? gains the Quickened condition for (?<n>\\d+) (?<unit>round|minute|hour)s? and can use the extra action only for (?<kinds>[A-Za-z]+(?: and [A-Za-z]+)?) actions\\.$`,
);
const BUFF_BONUS =
  /^(?<hit>If (?:it|the Strike|the attack) hits, )?(?:the )?[\w'’ -]+? gains a \+(?<n>\d) (?<type>circumstance|status) bonus to (?<sel>AC|attack rolls) until the (?<when>start|end) of (?:its|their) next turn\.$/;
const BUFF_CONDITION = new RegExp(
  `^(?<hit>If (?:it|the Strike|the attack) hits, )?(?:the )?[\\w'’ -]+? (?:gains|becomes|is) the?\\s?(?<cond>[A-Za-z-]+?)(?: (?<val>\\d))? condition for (?<n>\\d+) (?<unit>round|minute|hour)s?\\.$`,
);

function parseStrikePlusSelfBuff(sentences, blocks) {
  if (blocks.effectLinks.length || Object.keys(blocks.degrees).length) return null;
  let lead = 0;
  while (lead < sentences.length - 1 && isFlavor(sentences[lead])) lead++;
  const limb = parseStrikeClause(sentences[lead] ?? "");
  if (!limb || sentences.length !== lead + 2) return null;
  const text = sentences[lead + 1];
  let m = BUFF_QUICKENED.exec(text);
  if (m) {
    const restrictTo = m.groups.kinds.toLowerCase().split(" and ");
    if (!restrictTo.every((k) => ["strike", "stride"].includes(k))) return null;
    return { limb, buffOn: m.groups.hit ? "hit" : "always", buff: { kind: "extraAction", restrictTo, durationSeconds: Number(m.groups.n) * DURATION_UNIT_SECONDS[m.groups.unit] } };
  }
  m = BUFF_BONUS.exec(text);
  if (m) {
    return {
      limb,
      buffOn: m.groups.hit ? "hit" : "always",
      buff: { kind: "bonus", value: Number(m.groups.n), type: m.groups.type, selectors: [m.groups.sel === "AC" ? "ac" : "attack"], duration: m.groups.when === "start" ? "untilNextTurnStart" : "untilNextTurnEnd" },
    };
  }
  m = BUFF_CONDITION.exec(text);
  if (m) {
    const slug = conditionSlugOf(m.groups.cond);
    if (!slug || slug === "quickened") return null;
    return {
      limb,
      buffOn: m.groups.hit ? "hit" : "always",
      buff: { kind: "condition", slug, value: m.groups.val ? Number(m.groups.val) : null, durationSeconds: Number(m.groups.n) * DURATION_UNIT_SECONDS[m.groups.unit] },
    };
  }
  return null;
}

function parseRend(sentences) {
  const text = sentences.join(" ").trim();
  const m = /^(?<limb>[A-Za-z][A-Za-z'’ -]*?)\.? GLOSSARY\(Rend\)$/.exec(text);
  if (!m) return null;
  return { limb: limbName(m.groups.limb) };
}

// --- #979: equipment-damaging Strikes ---------------------------------------

// Closed phrasings (Monster Core): Armor-Rending Bite, Rending Mandibles,
// Pierce Armor. Anything else in the ability leaves it unparsed.
const ARMOR_BITE = new RegExp(
  `\\bmakes? (?:a|an|one) ${LIMB} Strike; if the Strike hits, the target['’]s armor takes the damage and the (?<dtype>[a-z]+) damage bypasses the armor['’]s Hardness\\.$`,
);
const STRIKE_GRABBED_OR_RESTRAINED = new RegExp(
  `\\bmakes? (?:a|an|one) ${LIMB} Strike against a creature that['’]s (?:Grabbed|grabbed) or (?:Restrained|restrained)\\.$`,
);
const BREAK_ON_HIT =
  /^If (?:that Strike|the Strike|this Strike|the attack|it) hits and the creature is wearing armor with [Hh]ardness (?<max>\d+) or lower, the armor is [Bb]roken\.$/;
const PRONE_AND_BREAK_ON_HIT =
  /^If (?:the attack|the Strike|this Strike|it) hits, the creature is knocked Prone; if the creature is wearing armor with [Hh]ardness (?<max>\d+) or lower, the armor is [Bb]roken\.$/;
const NOT_FURTHER_DAMAGE = /^This Strike doesn['’]t further damage armor that['’]s already broken\.$/;
const BLEED_WHEN_ARMOR_BROKEN = new RegExp(
  `^If this Strike breaks a creature['’]s armor or damages a creature who is unarmored or wearing broken armor, the creature also takes (?<dmg>${DAMAGE_TOKEN})\\.$`,
);

/** #979: a Strike whose damage goes to the target's armor (Armor-Rending
 * Bite) or that breaks the armor it hits (Rending Mandibles, Pierce Armor).
 * `targetMode`: "any" | "grabbed" | "grabbedOrRestrained". Returns
 * `{ params }` or null; at least one equipment effect is required. */
function parseEquipmentStrike(sentences) {
  let lead = 0;
  while (lead < sentences.length - 1 && isFlavor(sentences[lead])) lead++;
  const [first, ...rest] = sentences.slice(lead);
  if (!first) return null;
  const params = { limb: null, targetMode: "any", damageToArmor: false, breakArmor: null, onHit: [], bleedWhen: null };
  let m;
  if ((m = consume(first, ARMOR_BITE))) {
    params.limb = limbName(m.groups.limb);
    params.damageToArmor = true;
  } else if ((m = consume(first, GRAB_STRIKE)) && !m.groups.bonus) {
    params.limb = limbName(m.groups.limb);
    params.targetMode = "grabbed";
  } else if ((m = consume(first, STRIKE_GRABBED_OR_RESTRAINED))) {
    params.limb = limbName(m.groups.limb);
    params.targetMode = "grabbedOrRestrained";
  } else {
    return null;
  }
  for (const sentence of rest) {
    let r;
    if ((r = BREAK_ON_HIT.exec(sentence)) && !params.breakArmor) {
      params.breakArmor = { maxHardness: Number(r.groups.max) };
    } else if ((r = PRONE_AND_BREAK_ON_HIT.exec(sentence)) && !params.breakArmor) {
      params.breakArmor = { maxHardness: Number(r.groups.max) };
      params.onHit.push({ kind: "condition", slug: "prone" });
    } else if (NOT_FURTHER_DAMAGE.test(sentence)) {
      // Already the rule itemBreak implements.
    } else if ((r = BLEED_WHEN_ARMOR_BROKEN.exec(sentence)) && !params.bleedWhen) {
      const formula = damageFormula(r.groups.dmg);
      if (!formula || !/\[bleed\]/.test(formula)) return null;
      params.bleedWhen = { when: "brokeArmorOrUnarmored", formula };
    } else if (!isFlavor(sentence)) {
      return null;
    }
  }
  if (!params.damageToArmor && !params.breakArmor) return null;
  // The bleed rider is only meaningful with an armor-breaking Strike.
  if (params.bleedWhen && !params.breakArmor) return null;
  return { params };
}

// --- #978: the reviewed override table -------------------------------------

/** #978: hand-written descriptors for strike-plus abilities whose text the
 * shapes' grammars deliberately do not consume. An entry applies only while
 * the item's own name and text still read exactly as reviewed (`text`), so a
 * rewritten or same-named ability falls back to the grammar. Pull Apart's
 * all-hit rider is a basic-save-scaled extra damage plus an unconditional
 * critical-failure death: one bespoke rider, taken out of the base
 * multiStrikeVariant grammar rather than half-modeled there (#978
 * Investigation finding 2). */
export const NPC_STRIKE_OVERRIDES = Object.freeze([
  Object.freeze({
    name: "Pull Apart",
    text: "makes two Strikes with different maws against the same target. If both hit, the target takes an extra @Damage[(2d12+13)[slashing]] damage, with a @Check[fortitude|dc:36|basic] save. On a critical failure, the creature is torn to pieces and dies.",
    review: "Monster Core, Mukradi: two different-maw Strikes at the deferred MAP; both hit -> (2d12+13) slashing with a basic Fortitude DC 36 save, critical failure kills.",
    descriptor: Object.freeze({
      shape: "multiStrikeVariant",
      params: Object.freeze({
        limb: "maws",
        count: 2,
        limbMode: "differentEach",
        penalty: 0,
        targetMode: "same",
        mapRule: "deferredIncrease",
        allHitRider: Object.freeze({
          kind: "basicSaveDamagePlusCriticalDeath",
          save: "fortitude",
          dc: 36,
          formula: "(2d12+13)[slashing]",
          damageType: "slashing",
          extraDamage: null,
          conditions: Object.freeze([]),
          effectName: null,
        }),
      }),
    }),
  }),
  // #1763: Surgical Rend -- Rend, plus a wound on a living target (the +1d6 is
  // the module's damage hook, surgical-wound.mjs). The trait list is flagged for owner review.
  Object.freeze({
    name: "Surgical Rend",
    text: "This functions as the Rend ability, dealing claw Strike damage. In addition, if the target is a living creature with organs and muscle, the interlocutor opens a precise wound. Until the creature is restored to its maximum Hit Points, thus closing the wound, Strikes against the creature deal an additional 1d6 precision damage.",
    review: "Monster Core 2, Interlocutor: Rend with the claw; a hit target that is a living creature with organs and muscle (not undead, construct, ooze, plant, fungus, elemental or incorporeal; list for owner review) is wounded via Effect: Surgical Rend until restored to maximum HP; Strikes against it deal +1d6 precision.",
    descriptor: Object.freeze({
      shape: "rend",
      params: Object.freeze({
        limb: "claw",
        wound: Object.freeze({
          effectName: "Effect: Surgical Rend",
          excludedTraits: Object.freeze(["undead", "construct", "ooze", "plant", "fungus", "elemental", "incorporeal"]),
        }),
      }),
    }),
  }),
  // #2049: the Stolen Fate Voricose's Surgical Rend -- the same Rend + wound with its own
  // wording. Its "+1d6" is added by the Voricose's own DamageDice rule on its Strikes (no
  // module follow-up, see attackerAddsWoundDie); the wound effect is the Interlocutor's.
  Object.freeze({
    name: "Surgical Rend",
    text: "This functions as the Rend ability, dealing claw damage. In addition, if the target is a living creature with organs and muscle, the interlocutor opens a precise wound. Until the creature is restored to its maximum Hit Points, thus closing the wound, Strikes against the creature deal 1d6 extra precision damage.",
    review: "Monster Core 2, Stolen Fate Voricose: Rend with the claw, same wound as the Interlocutor's; excluded-trait list approved on #1763.",
    descriptor: Object.freeze({
      shape: "rend",
      params: Object.freeze({
        limb: "claw",
        wound: Object.freeze({
          effectName: "Effect: Surgical Rend",
          excludedTraits: Object.freeze(["undead", "construct", "ooze", "plant", "fungus", "elemental", "incorporeal"]),
        }),
      }),
    }),
  }),
  // #1763: Sixfold Flurry -- up to two longsword and four fist Strikes, each at a
  // different target, plus a circumstance bonus to AC for the Strikes not taken.
  Object.freeze({
    name: "Sixfold Flurry",
    text: "The calikang makes up to two longsword Strikes and up to four fist Strikes. Each Strike must be against a different target. These attacks count toward the calikang's multiple attack penalty, which doesn't increase until after all the attacks are complete. For 1 round, the calikang gains a circumstance bonus to their AC equal to the number of Strikes they choose not to take, to a maximum of +4 for taking only two Strikes.",
    review: "Monster Core 2, Calikang: up to 2 longsword and 4 fist Strikes (2 to 6), each at a different target, all at the deferred MAP; AC bonus = Strikes not taken (6 - taken), max +4, for 1 round via Effect: Sixfold Flurry.",
    descriptor: Object.freeze({
      shape: "multiStrikeVariant",
      params: Object.freeze({
        limb: "longsword",
        limbCaps: Object.freeze({ longsword: 2, fist: 4 }),
        limbMode: "capped",
        count: 6,
        upTo: 6,
        minCount: 2,
        penalty: 0,
        targetMode: "different",
        mapRule: "deferredIncrease",
        allHitRider: null,
        acBonusEffect: Object.freeze({ effectName: "Effect: Sixfold Flurry", baseCount: 6, maxBonus: 4 }),
      }),
    }),
  }),
  // #3356: Mercy Stroke -- two glaive Strikes against the creature another wild hunt creature critically hit (the `allyEvent` requirement,
  // scripts/ally-event-targets.mjs). The target planner narrows the Strike targets to the required creatures in reach; the executor is the
  // multiStrikeVariant one (the same limb twice, one target, both at the deferred MAP). "A creature within reach" is the glaive's own reach.
  Object.freeze({
    name: "Mercy Stroke",
    text: "The wild hunt monarch makes two monarch's glaive Strikes against the required creature. The monarch's multiple attack penalty doesn't increase until after they make all their attacks.",
    review: "Feybound Bestiary, Wild Hunt Monarch (2 actions, once per round): Requirements 'A creature within reach was critically hit by another wild hunt creature since the end of the wild hunt monarch's last turn'; two Glaive Strikes against that creature, MAP rising only after both.",
    requirement: Object.freeze({ allyEvent: Object.freeze({ type: "allyEvent", kind: "strike", outcome: "criticalHit", subject: "target", traitOfStriker: "wild-hunt" }) }),
    descriptor: Object.freeze({
      shape: "multiStrikeVariant",
      params: Object.freeze({
        limb: "glaive",
        count: 2,
        limbMode: "same",
        penalty: 0,
        targetMode: "same",
        mapRule: "deferredIncrease",
        allHitRider: null,
      }),
    }),
  }),
  // #1048: long-tail entries -- whole ability text maps onto an existing shape.
  Object.freeze({
    name: "Twin Bites",
    text: "makes a fangs Strike with each of its heads, each against a different target. Both Strikes count toward its multiple attack penalty, but the penalty doesn't increase until after it has made both attacks.",
    review: "Monster Core 2, Amphisbaena: one fangs Strike per head (two), each against a different target, both at the deferred MAP.",
    descriptor: Object.freeze({
      shape: "multiStrikeVariant",
      params: Object.freeze({
        limb: "fangs",
        count: 2,
        limbMode: "same",
        penalty: 0,
        targetMode: "different",
        mapRule: "deferredIncrease",
        allHitRider: null,
      }),
    }),
  }),
  Object.freeze({
    name: "Spike Storm",
    text: "makes a spike Strike against each target within its reach. These attacks count toward the mithral golem's multiple attack penalty, but its multiple attack penalty doesn't increase until after all the attacks.",
    review: "Bestiary 3, Mithral Golem: one spike Strike against each target in reach, MAP rises only after all of them.",
    descriptor: Object.freeze({
      shape: "eachInReach",
      params: Object.freeze({ perLimbMax: Object.freeze({ spike: "any" }), mapRule: "deferredIncrease", perAttackPenalty: 0 }),
    }),
  }),
  Object.freeze({
    name: "Vine Lash",
    text: "makes a vine Strike against each creature within reach. Its multiple attack penalty increases only after all the attacks.",
    review: "Bestiary, Shambler: one vine Strike against each creature in reach, MAP rises only after all of them.",
    descriptor: Object.freeze({
      shape: "eachInReach",
      params: Object.freeze({ perLimbMax: Object.freeze({ vine: "any" }), mapRule: "deferredIncrease", perAttackPenalty: 0 }),
    }),
  }),
  // #1672: Flay -- a blade Strike against an animal or humanoid; a hit sets the "flay"
  // use-memory (Stitch Skin) and, when it dealt damage, adds persistent bleed. One
  // entry per distinct text (the subject word differs per creature).
  Object.freeze({
    name: "Flay",
    text: "The skitterstitch makes a blade Strike against an animal or humanoid. On a success, the skitterstitch slices a long strip of flesh from the target; if the skitterstitch dealt damage, it deals an additional 1d6 persistent bleed damage.",
    review: "Agents of Edgewatch Bestiary, Skitterstitch: one blade Strike at the current MAP against an animal or humanoid; a success (hit) records Flay as successfully used and, if the Strike dealt damage, adds 1d6 persistent bleed (flat DC 15).",
    descriptor: Object.freeze({
      shape: "strikeWithBleedOnDamage",
      params: Object.freeze({
        limb: "blade legs", // the Skitterstitch's Strike is named "Blade Legs" (the text says "blade Strike")
        targetTraitsAny: Object.freeze(["animal", "humanoid"]),
        bleed: Object.freeze({ formula: "1d6[bleed]", dc: 15 }),
        setMemory: "flay",
      }),
    }),
  }),
  // #1672: Flay -- a blade Strike against an animal or humanoid; a hit sets the "flay"
  // use-memory (Stitch Skin) and, when it dealt damage, adds persistent bleed. One
  // entry per distinct text (the subject word differs per creature).
  Object.freeze({
    name: "Flay",
    text: "The skinstitch makes a blade Strike against an animal or humanoid. On a success, the skinstitch slices a long strip of flesh from the target; if the skinstitch dealt damage, it deals an additional 1d6 persistent bleed damage.",
    review: "Bestiary 3, Skinstitch: one blade Strike at the current MAP against an animal or humanoid; a success (hit) records Flay as successfully used and, if the Strike dealt damage, adds 1d6 persistent bleed (flat DC 15).",
    descriptor: Object.freeze({
      shape: "strikeWithBleedOnDamage",
      params: Object.freeze({
        limb: "blade",
        targetTraitsAny: Object.freeze(["animal", "humanoid"]),
        bleed: Object.freeze({ formula: "1d6[bleed]", dc: 15 }),
        setMemory: "flay",
      }),
    }),
  }),
]);

/** The reviewed override whose name and text `item` still matches, or null. */
export function findStrikeOverride(item) {
  const name = String(item?.name ?? "").trim();
  const html = item?.system?.description?.value;
  if (!name || typeof html !== "string") return null;
  const raw = plainText(html.replace(/<\/p>\s*<p>/g, " ")).replace(/\s+/g, " ");
  return NPC_STRIKE_OVERRIDES.find((o) => o.name === name && raw.includes(o.text)) ?? null;
}

/** `parseStrikePlusAbility(item)` -- see the file comment. */
export function parseStrikePlusAbility(item) {
  try {
    return parseUnsafe(item);
  } catch {
    return null;
  }
}

function parseUnsafe(item) {
  if (item?.type !== undefined && item.type !== "action") return null;
  const actionType = item?.system?.actionType?.value;
  if (actionType !== undefined && actionType !== "action") return null;
  const cost = Number(item?.system?.actions?.value ?? 1);
  if (!(cost >= 1 && cost <= 3)) return null;
  const raw = item?.system?.description?.value;
  if (!raw || typeof raw !== "string") return null;

  // #2758: the Millindemalion's Hat Toss (a reviewed ranged attack with a save on a hit) is its own shape.
  const hatToss = hatTossEntryFor(item);
  if (hatToss) return { shape: "hatToss", cost, frequency: item.system?.frequency ?? null, requirement: { grabbed: false, grabLimb: null, item: null }, params: { entry: hatToss } };

  // #2379: a reviewed Strike that carries a save on a hit (Calculated Blow, Stunning Strike, ...) is its own shape; the two
  // own-Strike-hit triggers in the same table are riders, never candidates.
  const strikeSave = strikeSaveEntryFor(item);
  if (strikeSave) {
    if (strikeSave.family !== "strike") return null;
    return { shape: "strikeThenSave", cost, frequency: item.system?.frequency ?? null, requirement: { grabbed: false, grabLimb: null, item: null }, params: { entry: strikeSave } };
  }

  // #1047: a reviewed spell rider (Dimensional Ambush, Drain Magic) is
  // consulted before the grammar; a Dispelling Strike is a post-hit rider
  // inside the Strike seam, never a candidate.
  const rider = findSpellRider(item, cachedSpellRiderTable());
  if (rider) return rider.shape === "dispelRider" ? null : rider;

  // #978: a reviewed override replaces the grammar's result.
  const override = findStrikeOverride(item);
  if (override) {
    return {
      shape: override.descriptor.shape,
      cost,
      frequency: item.system?.frequency ?? null,
      requirement: { grabbed: false, grabLimb: null, item: null, ...(override.requirement ? { allyEvent: { ...override.requirement.allyEvent } } : {}) }, // #3356
      params: structuredClone(override.descriptor.params),
    };
  }

  const blocks = splitBlocks(raw);
  if (blocks.trigger != null) return null;
  // A Frequency paragraph must be the structured `system.frequency` too.
  if (blocks.frequency != null && !item.system?.frequency) return null;
  const requirement = parseRequirement(blocks.requirements);
  if (!requirement) return null;
  const sentences = splitSentences(plainText(blocks.effectHtml));
  const frequency = item.system?.frequency ?? null;
  const base = (shape, params, req = requirement) => ({ shape, cost, frequency, requirement: req, params });

  // #978: a last-action requirement belongs to lastActionFollowUp alone.
  if (requirement.lastAction) {
    const followUp = parseLastActionFollowUp(sentences, blocks, requirement);
    return followUp ? base("lastActionFollowUp", followUp) : null;
  }

  const rend = parseRend(sentences);
  if (rend) return requirement.grabbed || requirement.item ? null : base("rend", rend);

  const constrict = parseConstrictLike(sentences, blocks);
  if (constrict) {
    if (requirement.item) return null;
    return base("constrictLike", constrict.params, { grabbed: true, grabLimb: constrict.grabLimb ?? requirement.grabLimb, item: null });
  }
  if (sentences.some((s) => /GLOSSARY\(/.test(s))) return null;

  // #979: Strikes that damage or break the target's armor (must precede
  // strikeAgainstGrabbed, which would refuse their armor sentences).
  if (!requirement.item && !Object.keys(blocks.degrees).length && !blocks.effectLinks.length) {
    const equipment = parseEquipmentStrike(sentences);
    if (equipment) {
      return base("equipmentStrike", equipment.params, equipment.params.targetMode === "grabbed" ? { ...requirement, grabbed: true } : requirement);
    }
  }
  const grab = parseStrikeAgainstGrabbed(sentences, blocks, requirement);
  if (grab) {
    if (requirement.item) return null;
    return base("strikeAgainstGrabbed", grab, { ...requirement, grabbed: true });
  }
  if (!requirement.item && !requirement.grabbed) {
    const areaSave = parseStrikeWithAreaSave(sentences, blocks);
    if (areaSave) return base("strikeWithAreaSave", areaSave);
  }
  if (Object.keys(blocks.degrees).length) return null;

  if (requirement.item) {
    const net = parseStrikeWithOnHit(sentences, blocks, requirement);
    return net ? base("strikeWithOnHit", net) : null;
  }
  if (requirement.grabbed) return null;
  if (blocks.effectLinks.length > 1) return null;

  const reach = parseExtendedReachStrike(sentences);
  if (reach) return blocks.effectLinks.length ? null : base("extendedReachStrike", reach);
  const two = parseTwoTargetStrikes(sentences);
  if (two) return blocks.effectLinks.length ? null : base("twoTargetStrikes", two);
  const multi = parseSingleRollMultiAC(sentences);
  if (multi) return blocks.effectLinks.length ? null : base("singleRollMultiAC", multi);
  const bundle = parseBundleWithBothHitRider(sentences, blocks);
  if (bundle) return base("bundleWithBothHitRider", bundle);
  const variant = parseMultiStrikeVariant(sentences, blocks);
  if (variant) return base("multiStrikeVariant", variant);
  const each = parseEachInReach(sentences);
  if (each) return blocks.effectLinks.length ? null : base("eachInReach", each);
  const buff = parseStrikePlusSelfBuff(sentences, blocks);
  if (buff) return base("strikePlusSelfBuff", buff);
  return null;
}

function durationText(seconds) {
  if (seconds % 3600 === 0) return `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`;
  if (seconds % 60 === 0) return `${seconds / 60} minute${seconds === 60 ? "" : "s"}`;
  return `${Math.ceil(seconds / 6)} round${seconds <= 6 ? "" : "s"}`;
}

const SIZE_LABEL = Object.freeze({ tiny: "Tiny", sm: "Small", med: "Medium", lg: "Large", huge: "Huge", grg: "Gargantuan" });

function degreeSummary(degrees) {
  const label = (d) => {
    if (!d || d.none) return "no effect";
    return d.conditions.map((c) => (c.value != null ? `${c.slug} ${c.value}` : c.slug)).join(", ") || "no effect";
  };
  return `success: ${label(degrees.success)}; failure: ${label(degrees.failure)}`;
}

/** #933: the deterministic one-line description the reasoning model and the
 * GM card see for a parsed Strike-plus ability against `targetNames`. The
 * model never reads the ability's prose. */
export function describeStrikePlus(descriptor, targetNames = []) {
  const p = descriptor?.params ?? {};
  const who = targetNames.length ? targetNames.join(" and ") : "the target";
  switch (descriptor?.shape) {
    case "strikeAgainstGrabbed": {
      const strikes = p.count > 1 ? `${p.count} ${p.limb} Strikes` : `${p.limb} Strike`;
      const parts = [`${strikes} on grabbed ${who}`];
      if (p.attackBonus) parts.push(`+${p.attackBonus} to hit`);
      if (p.count > 1) parts.push(p.mapRule === "same" ? `MAP rises after all ${p.count}` : "normal MAP");
      for (const h of p.onHit ?? []) {
        if (h.kind === "condition") parts.push(`on hit: ${h.slug}`);
        else parts.push(`on hit: ${h.save} DC ${h.dc} (${degreeSummary(h.degrees)})`);
      }
      if (p.onMissRelease) parts.push("on a miss it releases the grab");
      return parts.join("; ");
    }
    case "equipmentStrike": {
      const target = p.targetMode === "grabbed" ? `grabbed ${who}` : p.targetMode === "grabbedOrRestrained" ? `${who} (grabbed or restrained)` : who;
      const parts = [`${p.limb} Strike on ${target}`];
      if (p.damageToArmor) parts.push("on hit: the damage goes to the target's armor, ignoring its Hardness");
      for (const h of p.onHit ?? []) parts.push(`on hit: ${h.slug}`);
      if (p.breakArmor) parts.push(`on hit: breaks armor with Hardness ${p.breakArmor.maxHardness} or lower`);
      if (p.bleedWhen) parts.push(`${p.bleedWhen.formula.replace("[bleed]", " bleed")} if it broke armor or the target is unarmored/in broken armor`);
      return parts.join("; ");
    }
    case "constrictLike":
      return `${p.damage} to grabbed ${who}, basic Fortitude DC ${p.dc}${p.greater ? "; failure: unconscious" : ""}; not an attack`;
    case "extendedReachStrike":
      return `${p.limb} Strike on ${who} with ${p.reachFeet}-ft reach`;
    case "twoTargetStrikes":
      return `${p.limb} Strike on each of ${who}${p.mapRule === "same" ? "; both at the current MAP, which then rises by 2" : "; normal MAP"}`;
    case "singleRollMultiAC":
      return `one ${p.limb ?? "melee"} Strike roll against the AC of each of ${who}; counts as ${p.mapCount} attacks for MAP`;
    case "bundleWithBothHitRider": {
      const rider = [p.extraDamage ? `+${p.extraDamage}` : null, ...(p.conditions ?? []).map((c) => c.slug), p.effectName].filter(Boolean);
      return `${p.count} ${p.limb} Strikes on ${who}; if all hit: ${rider.join(", ")}`;
    }
    case "strikeWithOnHit":
      return `ranged net Strike (+${p.fixedModifier}) on ${who} within ${p.rangeFeet} ft (${SIZE_LABEL[p.sizeCap] ?? p.sizeCap} or smaller); hit: off-guard and -10 ft Speed; critical: restrained`;
    case "lastActionFollowUp": {
      const preds = p.predicates ?? [];
      const dealt = preds.find((q) => q.type === "lastStrikeDamageType");
      const words = preds
        .filter((q) => q.type !== "lastStrikeDamageType")
        .map((q) => (q.type === "lastStrikeHit" ? "successful" : q.type === "lastStrikeLimb" ? q.value : `on a ${q.value} creature`));
      const after = `${[...words, "Strike"].join(" ")}${dealt ? ` that dealt ${dealt.value} damage` : ""}`;
      const where = p.targetMode === "adjacent" ? `each creature adjacent to ${who}` : who;
      return `${p.damage} to ${where}, basic ${p.save[0].toUpperCase()}${p.save.slice(1)} DC ${p.dc} (after a ${after}); not an attack`;
    }
    case "multiStrikeVariant": {
      if (p.limbCaps) {
        const n = targetNames.length || p.count;
        const who2 = targetNames.length > 1 ? `${targetNames.slice(0, -1).join(", ")} and ${targetNames.at(-1)}` : who;
        const caps = Object.entries(p.limbCaps).map(([limb, cap]) => `up to ${cap} ${limb}`).join(" and ");
        const bonus = p.acBonusEffect ? Math.min(p.acBonusEffect.maxBonus, Math.max(0, p.acBonusEffect.baseCount - n)) : 0;
        const ac = p.acBonusEffect ? `; +${bonus} circumstance bonus to AC for 1 round` : "";
        return `${n} Strikes (${caps}), one on each of ${who2}; MAP rises after all of them${ac}`;
      }
      const list = targetNames.length > 1 ? `${targetNames.slice(0, -1).join(", ")} and ${targetNames.at(-1)}` : who;
      const pen = p.penalty ? ` at ${p.penalty}` : "";
      const where =
        p.targetMode === "different"
          ? `, one on each of ${list}`
          : p.limbMode === "differentEach"
            ? ` with different ${p.limb} on ${who}`
            : ` on ${who}`;
      const label = p.limbMode === "differentEach" ? "Strikes" : `${p.limb} Strikes`;
      const map = p.mapRule === "deferredIncrease" ? `; MAP rises after all of them` : "; normal MAP";
      const r = p.allHitRider;
      const riderParts = !r
        ? []
        : r.kind === "basicSaveDamagePlusCriticalDeath"
          ? [`${r.formula}, basic ${r.save[0].toUpperCase()}${r.save.slice(1)} DC ${r.dc}`, "dies on a critical failure"]
          : [r.extraDamage ? `+${r.extraDamage}` : null, ...(r.conditions ?? []).map((c) => c.slug), r.effectName];
      const rider = riderParts.some(Boolean) ? `; if all hit: ${riderParts.filter(Boolean).join(", ")}` : "";
      return `${p.count} ${label}${pen}${where}${map}${rider}`;
    }
    case "eachInReach": {
      const list = targetNames.length > 1 ? `${targetNames.slice(0, -1).join(", ")} and ${targetNames.at(-1)}` : who;
      const caps = Object.entries(p.perLimbMax ?? {})
        .map(([limb, cap]) => `${limb} ${cap === "any" ? "any number" : cap === "each" ? "one each" : `up to ${cap}`}`)
        .join(", ");
      const pen = p.perAttackPenalty ? `; ${p.perAttackPenalty} to each` : "";
      return `one Strike on each of ${list} (${caps})${pen}; MAP rises after all of them`;
    }
    case "strikeWithAreaSave": {
      const parts = [`${p.strike.limb} Strike on ${who}`];
      if (p.onHit) parts.push(`on hit: ${[`+${p.onHit.extraDamage}`, ...p.onHit.conditions.map((c) => c.slug)].join(", ")}`);
      const failure = (p.degrees?.failure?.conditions ?? []).map((c) => c.slug).join(", ");
      parts.push(`then ${p.save} DC ${p.dc} in a ${p.area.distanceFeet}-ft ${p.area.shape}${failure ? ` (${failure} on a failure)` : ""}, ${p.areaOnHitOnly ? "on a hit only" : "hit or miss"}`);
      return parts.join("; ");
    }
    case "strikePlusSelfBuff": {
      const b = p.buff ?? {};
      const when = p.buffOn === "hit" ? "on hit" : "then";
      if (b.kind === "extraAction") return `${p.limb} Strike on ${who}; ${when}: quickened ${durationText(b.durationSeconds)}, the extra action only for ${b.restrictTo.join(" and ")}`;
      if (b.kind === "bonus") return `${p.limb} Strike on ${who}; ${when}: +${b.value} ${b.type} bonus to ${b.selectors[0] === "ac" ? "AC" : "attack rolls"} until its next turn`;
      return `${p.limb} Strike on ${who}; ${when}: ${b.slug}${b.value != null ? ` ${b.value}` : ""} ${durationText(b.durationSeconds)}`;
    }
    case "strikeWithBleedOnDamage":
      return `${p.limb} Strike on ${who} (an ${p.targetTraitsAny.join(" or ")} only); on a hit: records ${p.setMemory} as used, and if it dealt damage, ${p.bleed.formula.replace("[bleed]", "")} persistent bleed (DC ${p.bleed.dc})`;
    case "rend":
      return `${p.limb} damage again to ${who} (hit by two ${p.limb} Strikes in a row); not an attack${p.wound ? "; if it is a living creature with organs and muscle, wounds it: Strikes against it deal +1d6 precision until it is restored to maximum Hit Points" : ""}`;
    // #1047
    case "castThenStrike":
      return `Teleports next to ${who} and Strikes with +${p.extraDice} dice (counts as ${p.mapCount} attacks)`;
    case "strikeThenSave":
      return describeStrikeSave(p.entry, who); // #2379
    case "hatToss":
      return describeHatToss(p.entry, who); // #2758
    case "lastActionDispel":
      return `After a ${p.limb} Strike: Dispel Magic on ${who}; a counteract grants temp HP equal to ${p.tempHpMultiplier}x its rank`;
    default:
      return "";
  }
}

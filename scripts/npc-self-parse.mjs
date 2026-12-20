/**
 * #934: pure recognition/parsing for NPC self-buff and self-heal abilities
 * (Form a Phalanx, Reef Armor, Thesis Shield, Bob, Feed on Fear, Self-Repair,
 * ...) -- no Foundry API surface at all, mirroring npc-ability-parse.mjs's
 * own boundary (the Foundry-touching half -- effect lookup, requirement
 * evaluation, readiness -- lives in dungeon-combat.mjs's
 * computeNpcSelfVocabulary).
 *
 * Five families only, chosen all-or-nothing (the last two are #981's
 * ally-targeting buffs, see recognizeAllyEffect):
 *  - selfEffectAction: `system.selfEffect.uuid` is set (the PF2e system's own
 *    "apply this effect to yourself" marker).
 *  - linkedEffectSelf: no selfEffect, but the prose links exactly one effect
 *    item (bestiary/other/spell/feat/equipment/campaign effects) and names no
 *    other creature at all.
 *  - selfHeal: exactly one `@Damage[<formula>[healing]]` enricher, a self
 *    healing verb, and nothing else this grammar doesn't model.
 *  - allyEffectArea (#981): "gives themself and all <filter> allies within N
 *    feet <benefit>" with exactly one linked effect.
 *  - allyEffectSingle (#981): "gives a willing <noun> within N feet
 *    <benefit>" with exactly one linked effect.
 *
 * Runtime text is the COMPILED pack text: every @UUID is id-form with a
 * `{Label}` (`@UUID[Compendium.pf2e.bestiary-effects.Item.l62iAFL3EO7wSsLL]{Effect: Form a Phalanx}`),
 * never the name-form the pf2e source repo uses -- so a linked effect's uuid
 * is carried through verbatim, never rebuilt from its label.
 *
 * Everything else -- allies or any other creature, corpses, summons, zones,
 * transformations (the polymorph trait), triggers, inline saves/damage/
 * templates, a requirement outside the closed predicate set below, any
 * restriction or conditional rider -- is `null`. The design spec's `inForm`
 * predicate is deliberately absent: no NPC "Change Shape" leaves readable
 * form state anywhere (see the #934 plan's Investigation findings).
 */

import { KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";
import { recognizeAllyHeal, describeAllyHeal } from "./npc-ally-heal-parse.mjs";
import { recognizeHearCommand, describeHearCommand } from "./npc-hear-command-parse.mjs";
import { parseCheckHeal, describeCheckHeal } from "./npc-check-heal.mjs";
import { recognizeAreaHeal, describeAreaHeal } from "./npc-area-heal.mjs";
import { recognizeCollectBrain, describeCorpseCollect, describeBrainSecure } from "./npc-brain-collect.mjs";
import { recognizeCorpseTargeting, describeCorpseTargeting } from "./npc-corpse-targeting-parse.mjs";
import { corpseEntryFor, descriptorFromCorpseEntry } from "./npc-corpse-table.mjs"; // #1685
import { timedEntryFor, descriptorFromTimedEntry, describeTimedSelfState } from "./npc-timed-self-state.mjs"; // #1743
import { ownStateEntryFor, descriptorFromOwnStateEntry } from "./npc-own-state.mjs"; // #1686
import { rageEntryFor, descriptorFromRageEntry, describeRage } from "./npc-rage.mjs"; // #1668
import { allyAreaEntryFor, descriptorFromEntry as descriptorFromAllyAreaEntry } from "./npc-ally-area-table.mjs"; // #1758
import { allySingleEntryFor, descriptorFromSingleEntry, describeAllySingle } from "./npc-ally-single-table.mjs"; // #1759
import { recognizeDyingAbility, describeDyingAbility } from "./npc-dying-abilities.mjs";

// #1613: built on first use, not at load: npc-ability-parse -> npc-ability-overrides -> npc-save-overrides-table ->
// npc-prose-table -> this file is an import cycle, and KNOWN_CONDITION_SLUGS is not initialised yet when npc-ability-parse loads first.
let conditionSetCache = null;
const CONDITION_SET = { has: (slug) => (conditionSetCache ??= new Set(KNOWN_CONDITION_SLUGS)).has(slug) };

/** Effect-item compendia a prose link may point at for linkedEffectSelf. */
const EFFECT_PACK_RE = /^Compendium\.pf2e\.(?:bestiary-effects|other-effects|spell-effects|feat-effects|equipment-effects|campaign-effects)\.Item\./;
const CONDITION_PACK_RE = /^Compendium\.pf2e\.conditionitems\.Item\./;

/** A prose-linked effect must be one authored for monsters (bestiary-effects)
 * or a generic one (Raise a Shield's equipment effect). A character effect
 * linked from a stat block (the ragewight's Rage -> the barbarian's
 * Effect: Rage) carries the character's own formulas, not the monster's
 * numbers, so it doesn't model the ability. */
const NPC_LINKED_EFFECT_RE = /^Compendium\.pf2e\.(?:bestiary-effects|equipment-effects|other-effects)\.Item\./;

const UUID_LINK_RE = /@UUID\[([^\]]+)\](?:\{([^}]*)\})?/g;

function stripHtml(html) {
  return String(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Human-readable plain text: links/enrichers become their label (or, for
 * an unlabelled link, the last uuid segment). */
export function renderPlain(html) {
  return stripHtml(
    String(html)
      .replace(UUID_LINK_RE, (_m, uuid, label) => label ?? uuid.split(".").pop())
      .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1"),
  );
}

function slugify(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

const LABEL_RE = /<p>\s*<strong>\s*(Frequency|Requirements?|Trigger|Effect|Cost|Special|Note)\s*<\/strong>([\s\S]*?)<\/p>/gi;

/**
 * Splits raw (enriched) HTML into its labelled `<p><strong>Label</strong>
 * ...</p>` blocks. Every byte outside a matched label span (a trailing
 * unlabelled `<p>`, an item with no labels at all) is collected into
 * `effect`, so nothing is ever silently dropped.
 */
export function splitAbilityBlocks(html) {
  const blocks = { frequency: null, requirements: null, trigger: null, other: false, effect: "" };
  const spans = [];
  let match;
  LABEL_RE.lastIndex = 0;
  while ((match = LABEL_RE.exec(html))) {
    spans.push([match.index, match.index + match[0].length]);
    const key = match[1].toLowerCase();
    if (key.startsWith("requirement")) blocks.requirements = `${blocks.requirements ?? ""} ${match[2]}`;
    else if (key === "frequency") blocks.frequency = match[2];
    else if (key === "trigger") blocks.trigger = match[2];
    else if (key === "effect") blocks.effect += ` ${match[2]}`;
    else blocks.other = true;
  }
  let cursor = 0;
  for (const [start, end] of spans) {
    blocks.effect += ` ${html.slice(cursor, start)}`;
    cursor = end;
  }
  blocks.effect += ` ${html.slice(cursor)}`;
  return blocks;
}

/** Corpse/kill wording anywhere (Blood Soak's corpse requirement is plain
 * Effect prose, no Requirements label) -- corpse tracking is #982. */
/** #1674: Abandon Body's closing flavor ("The corpse they leave behind is little more than a husk"); the
 * husk itself is the module's own rule, so the corpse-word screen skips this one sentence. */
const HUSK_SENTENCE_RE = /\s*The corpse (?:they|it) leaves? behind is little more than a husk\.?/i;
const CORPSE_OR_KILL_RE = /\b(?:corpses?|dead|died|dies|slain|killed|kills|helped kill)\b/i;

/** A requirement clause additionally may not name a destroyed creature
 * (Augrael's "undead creature that was destroyed within the last hour"). */
const DESTROYED_RE = /\bdestroy(?:ed|s)?\b/i;

/** Any other creature named in the text -- the slice is self-only (#981
 * covers allies; targeted marks are #922's shape, not this one). */
const OTHER_CREATURE_RE = /\b(?:creatures?|enem(?:y|ies)|foes?|all(?:y|ies)|targets?|victims?|prey|another|willing|anyone|everyone|each|commands?|earshot)\b/i;

/** Wording this grammar never models: a further action or check inside the
 * ability, a restriction, a conditional or repeating rider, an area, a
 * spent resource, or a lost ability. */
const UNMODELED_RE = new RegExp(
  [
    String.raw`\battempts?\b`,
    String.raw`\bmakes?\b[^.]*\bStrikes?\b`,
    String.raw`\bStrikes,`,
    String.raw`\bStrikes? (?:once|twice|and|then)\b`,
    String.raw`\bhas a reach of\b`,
    String.raw`\b(?:Interacts?|Stride|Strides|Step|Steps|Demoralize|Seek|Bucks|Releases?|Casts?|Casting|teleports?|Sustains?)\b`,
    String.raw`\bif\b`,
    String.raw`\bunless\b`,
    String.raw`\binstead\b`,
    String.raw`\beach time\b`,
    String.raw`\bevery\b`,
    String.raw`\bagain\b`,
    String.raw`\bcan(?:'|’)?t\b`,
    String.raw`\bcannot\b`,
    String.raw`\bonly\b`,
    String.raw`\bloses?\b`,
    String.raw`\bpermanently\b`,
    String.raw`\buntil [^.]*\b(?:takes?|uses?|moves?|spends?|leaves?)\b`,
    String.raw`\bwithin \d+ feet\b`,
    String.raw`\baura\b`,
    String.raw`\bemanation\b`,
    String.raw`\bthe area\b`,
    String.raw`\badjacent\b`,
    String.raw`\b\d+ (?:cp|sp|gp|pp)\b`,
    String.raw`\bcounteract\b`,
    String.raw`\btemporary (?:Hit Points|HP)\b[^.]*\bexcess\b|\bexcess\b`,
    String.raw`\bfor each\b`,
    String.raw`\bchoose|chooses|choice|selects?\b`,
    String.raw`\broll\b`,
  ].join("|"),
  "i",
);

/** "<subject> (can't|cannot) use <Name> again for [[/gmr <F> #Recharge ...]]{...}"
 * -- the ability's own recharge (Vine Splint) or, under another name, a
 * different ability's (the voidglutton's Feed on Fear -> Consume Light). */
const RECHARGE_RIDER_RE = /(?:^|[.!]\s*)[^.]*?\b(?:can(?:'|’)?t|cannot) use ([A-Z][A-Za-z'’ -]+?) again for \[\[\/gmr (\d+d\d+(?:\s*[+-]\s*\d+)?) #Recharge[^\]]*\]\](?:\{[^}]*\})?[^.]*\./;

function extractRechargeRider(html, itemName) {
  const match = RECHARGE_RIDER_RE.exec(html);
  if (!match) return { rechargeFormula: null, crossRecharge: null, remaining: html };
  const name = match[1].trim();
  const formula = match[2].replace(/\s+/g, "");
  const remaining = html.replace(match[0], match[0].startsWith(".") ? ". " : " ");
  if (slugify(name) === slugify(itemName ?? "")) return { rechargeFormula: formula, crossRecharge: null, remaining };
  return { rechargeFormula: null, crossRecharge: { name, formula }, remaining };
}

/** The will-o'-wisp family's own riders, recognized so they don't count as
 * unmodeled text: ", and if it has Gone Dark, its glow reignites" / "and
 * its Glow reignites if it had been extinguished" (this module never has an
 * AI creature Go Dark, so the clause never applies -- reported to the GM by
 * the executor all the same), and "<X> can take this action only once per
 * round." restating a structured once-per-round frequency. */
const GLOW_RIDER_RE = /,?\s*(?:and )?(?:if (?:it|they)(?: has| have|'ve|’ve) Gone Dark, (?:its|their) glow reignites|(?:its|their) Glow reignites if (?:it|they) (?:had|has|have) been extinguished)/gi;
const ONCE_PER_ROUND_RE = /[^.]*\bcan take this action only once per round\./gi;

/** One requirement clause -> a Predicate, or `null` when it is outside the
 * closed set (handFree, wearing/wielding, enemyWithin, hasCondition/
 * notHasCondition). There is deliberately no `inForm`. Exported for the
 * requirement tests. */
export function parseRequirementClause(clause) {
  const text = String(clause).trim().replace(/\.$/, "");
  if (!text) return null;
  if (CORPSE_OR_KILL_RE.test(text) || DESTROYED_RE.test(text)) return null;
  if (/\bhas (?:a |one |its )?hand free\b/i.test(text)) return { type: "handFree" };
  // #1674: the vermleks' inhabited-body state ("is Inhabiting a Body" / "a Centaur Body" / "isn't already Inhabiting a Body").
  const inhabiting = /^(?:the [a-z'’ -]+?|it|they)\s+(is|isn(?:'|’)t(?: already)?)\s+inhabiting an? (centaur )?body$/i.exec(text);
  if (inhabiting) return /^is$/i.test(inhabiting[1]) ? { type: "inhabitingBody", kind: inhabiting[2] ? "centaur" : "body" } : inhabiting[2] ? null : { type: "notInhabitingBody" };
  // #1672: "hasn't used this ability since the last time it successfully used its Flay ability".
  const since = /^(?:the [a-z'’ -]+?|it|they|he|she)\s+(?:hasn(?:'|’)t|has not) used this ability since the last time (?:it|they|he|she) successfully used (?:its|their|his|her) ([A-Za-z][A-Za-z' -]*?) ability$/i.exec(text);
  if (since) return { type: "abilityUsedSince", memory: slugify(since[1]), state: "succeeded" };
  // #1671: regeneration's own state, from exactly two phrasings (Forced Regeneration); the subject is any "the <name>'s" or possessive.
  if (/^(?:the [a-z'’ -]+?['’]s|its|their|his|her) regeneration is (?:currently active|not currently deactivated)$/i.test(text)) return { type: "regenerationActive" };
  // #1673: the bond wordings of Interpose (Chakanaj; Tattoo Guardian, Thorn Guardian). The subject is the creature itself.
  if (/^(?:the [a-z'’ -]+?|it|they)\s+is bonded with a host$/i.test(text)) return { type: "bondedWithHost" };
  if (/^(?:the [a-z'’ -]+?|it|they)\s+is bonded with or adjacent to its ward$/i.test(text)) return { type: "bondedOrAdjacentToWard" };
  const wearing = /\b(?:is )?wearing (?:a |an |its |their )?([a-z0-9'’ -]+?)\s*$/i.exec(text);
  if (wearing) return { type: "wearing", name: wearing[1].trim().toLowerCase() };
  const wielding = /\b(?:is )?(?:wielding|holding) (?:a |an |its |their )?([a-z0-9'’ -]+?)\s*$/i.exec(text);
  if (wielding) return { type: "wielding", name: wielding[1].trim().toLowerCase() };
  const enemy = parseEnemyWithinClause(text);
  if (enemy !== undefined) return enemy;
  const not = /^(?:the [a-z'’ -]+?|it|they|he|she|you)\s+(?:is not|isn(?:'|’)t|are not|aren(?:'|’)t)\s+([a-z-]+)$/i.exec(text);
  if (not) {
    const slug = slugify(not[1]);
    return CONDITION_SET.has(slug) ? { type: "notHasCondition", slug } : null;
  }
  const is = /^(?:the [a-z'’ -]+?|it|they|he|she|you)\s+(?:is|are)\s+([a-z-]+)$/i.exec(text);
  if (is) {
    const slug = slugify(is[1]);
    return CONDITION_SET.has(slug) ? { type: "hasCondition", slug } : null;
  }
  return null;
}

/**
 * "An enemy within 15 feet is under a fear effect or Dying", "An enemy is
 * under a fear effect or Dying within 15 feet of the will-o'-wisp", "An
 * enemy is affected by a fear effect or has the Frightened or Dying
 * condition, and is within 25 feet of the voidglutton" -- enemy, range
 * (either order) and a disjunction of states: a real condition slug or the
 * reserved `fear-effect`. `undefined` when the clause isn't about an enemy
 * at all; `null` when it is but doesn't parse completely.
 */
function parseEnemyWithinClause(text) {
  if (!/^an enemy\b/i.test(text)) return undefined;
  const range = /\bwithin (\d+) feet\b(?: of (?:the [a-z'’ -]+?|it|them|him|her)(?=\s*(?:,|$)))?/i.exec(text);
  if (!range) return null;
  let rest = text
    .replace(/^an enemy\b/i, " ")
    .replace(range[0], " ")
    .replace(/,?\s*and is\s*$/i, " ")
    .replace(/,?\s*and is\b/i, " ");
  const conditions = [];
  rest = rest.replace(/\b(?:is |being )?(?:under|affected by) a fear effect\b/i, () => {
    conditions.push("fear-effect");
    return " ";
  });
  rest = rest.replace(/\b(?:has the |is )?([A-Za-z-]+)(?= condition\b| or\b|\s*$|,)/g, (whole, word) => {
    const slug = slugify(word);
    if (!CONDITION_SET.has(slug)) return whole;
    conditions.push(slug);
    return " ";
  });
  const leftover = rest.replace(/\b(?:is|or|condition|has|the|being)\b/gi, " ").replace(/[,.\s]+/g, "");
  if (leftover || !conditions.length) return null;
  return { type: "enemyWithin", feet: Number(range[1]), conditions };
}

/** Splits a Requirements block on "and"/commas and maps every clause; one
 * unparsed clause nulls the whole list. An absent block is `[]`. */
function parseRequirements(requirementsHtml) {
  if (requirementsHtml == null) return [];
  const text = renderPlain(requirementsHtml).replace(/\.\s*$/, "");
  if (!text) return [];
  // An enemy clause carries its own "and is within" -- parse it whole.
  if (/^an enemy\b/i.test(text)) {
    const predicate = parseRequirementClause(text);
    return predicate ? [predicate] : null;
  }
  const clauses = text.split(/,\s*|\s+and\s+/i);
  const subject = /^(the [a-z'’ -]+?|it|they|he|she|you)\s+(?=is|are|has|have|isn|aren|wear|wield|hold)/i.exec(clauses[0])?.[1];
  const predicates = [];
  for (const raw of clauses) {
    // "The dero is wearing a toolkit and has a hand free": the second
    // clause inherits the first's subject.
    const clause = subject && !/^(?:the |it\b|they\b|he\b|she\b|you\b|an enemy\b)/i.test(raw) ? `${subject} ${raw}` : raw;
    const predicate = parseRequirementClause(clause);
    if (!predicate) return null;
    predicates.push(predicate);
  }
  return predicates;
}

function actionCost(item) {
  const actionType = item.system?.actionType?.value;
  if (actionType === "free") return 0;
  if (actionType !== "action") return null;
  const cost = item.system?.actions?.value;
  return typeof cost === "number" && cost >= 1 && cost <= 3 ? cost : null;
}

/** Every @UUID link in `html`, classified. */
function classifyLinks(html) {
  const effects = [];
  const conditions = [];
  const others = [];
  for (const [, uuid, label] of String(html).matchAll(UUID_LINK_RE)) {
    if (EFFECT_PACK_RE.test(uuid)) effects.push({ uuid, label: label ?? null });
    else if (CONDITION_PACK_RE.test(uuid)) conditions.push({ uuid, label: label ?? null });
    else others.push({ uuid, label: label ?? null });
  }
  return { effects, conditions, others };
}

/** Condition names that are also everyday adjectives ("its broken
 * branches", "a hidden blade") count only when capitalized, the way the
 * compiled text writes a condition (a link's label, or a bare "Broken"). */
const ADJECTIVE_CONDITIONS = new Set(["broken", "hidden", "controlled"]);

/** Known condition names mentioned in plain text (linked or bare). */
function mentionedConditions(plain) {
  return KNOWN_CONDITION_SLUGS.filter((slug) => {
    const word = slug.replace("-", "[- ]");
    if (ADJECTIVE_CONDITIONS.has(slug)) return new RegExp(`\\b${word[0].toUpperCase()}${word.slice(1)}\\b`).test(plain);
    return new RegExp(`\\b${word}\\b`, "i").test(plain);
  });
}

/** The plain text an effect family's screen runs on: the effect prose minus
 * its own effect link(s) (the trailing "Effect: X" paragraph many bestiary
 * entries carry). */
function effectProsePlain(effectHtml) {
  return renderPlain(String(effectHtml).replace(UUID_LINK_RE, (whole, uuid) => (EFFECT_PACK_RE.test(uuid) ? " " : whole)));
}

function failsEffectScreen(plain) {
  return OTHER_CREATURE_RE.test(plain) || UNMODELED_RE.test(plain) || CORPSE_OR_KILL_RE.test(plain);
}

/** #981: a closed subject-filter noun ("orc", "hryngars") -> a trait slug.
 * The compiled text pluralizes the ancestry ("allied hryngars"). */
function singularSlug(word) {
  const slug = slugify(word);
  return slug.length > 3 && slug.endsWith("s") ? slug.slice(0, -1) : slug;
}

/** #981: the benefit clause of an ally buff ("a +1 status bonus to attack
 * rolls ... until the start of its next turn") is modelled by the linked
 * effect itself, so it only has to open like a benefit and carry nothing
 * this grammar can't model (a further save, restriction, rider ...). */
function isPlainBenefit(text) {
  const clause = String(text).trim();
  if (!/^(?:with\s+)?(?:an?(?=[\s+-])|the\s)/i.test(clause)) return false;
  if (UNMODELED_RE.test(clause) || CORPSE_OR_KILL_RE.test(clause)) return false;
  return !/\b(?:creatures?|enem(?:y|ies)|foes?|targets?|willing|hear|understand)\b/i.test(clause);
}

const SELF_WORD = "(?:themselves|themself|herself|himself|itself)";
const ALLY_AREA_SELF_RE = new RegExp(
  String.raw`^(.*?)\b(?:gives|giving|grants|granting)\s+${SELF_WORD}\s+and\s+all\s+(?:([a-z-]+)\s+)?allies\s+within\s+(\d+)\s+feet\s+(.+)$`,
  "i",
);
const ALLY_AREA_ALLIED_RE =
  /^all (?:allied ([a-z-]+?)s?(?: (of equal or lower level))?|allies) (?:that are |who are )?within (\d+) feet(?: of [a-z' -]+?)? (?:gains?|receives?|gets?) (.+)$/i;
const ALLY_SINGLE_RE =
  /^(.*?)\b(?:gives|grants|infuses)\s+an?\s+willing\s+([a-z-]+)\s+(?:within\s+(\d+)\s+feet|(adjacent) to\s+[a-z' -]+?)\s+(.+)$/i;

/**
 * #981: the two ally-targeting buff families. Everything must be consumed:
 * exactly one linked bestiary/other/equipment effect and no other link, no
 * enricher but one emanation template, at most one flavor sentence before
 * the single mechanical sentence, a closed subject filter (an ancestry or
 * trait, "of equal or lower level", "themself and"), and a benefit clause
 * with nothing unmodeled. Any other restriction ("who can hear them",
 * "within their confessor's aura"), save, condition link or second
 * mechanic makes the whole ability `null` -- Profane Gift's telepathic link
 * and curse, Invigorating Passion's deferred Fatigued save.
 */
function recognizeAllyEffect(blocks) {
  const html = blocks.effect;
  if (/\[\[/.test(html) || /@(?:Check|Damage)\[/.test(html)) return null;
  const links = classifyLinks(html);
  if (links.effects.length !== 1 || links.others.length || links.conditions.length) return null;
  if (!NPC_LINKED_EFFECT_RE.test(links.effects[0].uuid)) return null;
  const templates = [...html.matchAll(/@Template\[([^\]]*)\]/g)];
  if (templates.length > 1) return null;
  let templateFeet = null;
  if (templates.length) {
    const template = /^emanation\|distance:(\d+)$/i.exec(templates[0][1]);
    if (!template) return null;
    templateFeet = Number(template[1]);
  }
  const sentences = effectProsePlain(html)
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!sentences.length || sentences.length > 2) return null;
  const mechanic = sentences.at(-1).replace(/\.$/, "");
  if (sentences.length === 2) {
    const flavor = sentences[0];
    if (/\d/.test(flavor) || UNMODELED_RE.test(flavor) || CORPSE_OR_KILL_RE.test(flavor)) return null;
  }
  const effectUuid = links.effects[0].uuid;

  const single = ALLY_SINGLE_RE.exec(mechanic);
  if (single) {
    const [, prefix, noun, feet, adjacent, benefit] = single;
    if (/\d/.test(prefix) || UNMODELED_RE.test(prefix) || !isPlainBenefit(benefit) || templates.length) return null;
    const rangeFeet = adjacent ? 5 : Number(feet);
    return {
      family: "allyEffectSingle",
      params: { rangeFeet, targetFilter: slugify(noun), effectUuid },
      conditions: [],
    };
  }

  let area = null;
  const viaSelf = ALLY_AREA_SELF_RE.exec(mechanic);
  if (viaSelf) {
    const [, prefix, ancestry, feet, benefit] = viaSelf;
    if (/\d/.test(prefix) || UNMODELED_RE.test(prefix)) return null;
    area = { includeSelf: true, filters: ancestry ? [{ type: "ancestryOrTrait", value: singularSlug(ancestry) }] : [], feet: Number(feet), benefit };
  } else {
    const allied = ALLY_AREA_ALLIED_RE.exec(mechanic);
    if (allied) {
      const [, ancestry, level, feet, benefit] = allied;
      const filters = [];
      // "All allied creatures of equal or lower level": any creature.
      if (ancestry && singularSlug(ancestry) !== "creature") filters.push({ type: "ancestryOrTrait", value: singularSlug(ancestry) });
      if (level) filters.push({ type: "levelAtMost", value: "self" });
      area = { includeSelf: false, filters, feet: Number(feet), benefit };
    }
  }
  if (!area || !isPlainBenefit(area.benefit)) return null;
  if (templateFeet !== null && templateFeet !== area.feet) return null;
  return {
    family: "allyEffectArea",
    params: { shape: "emanation", distanceFeet: area.feet, includeSelf: area.includeSelf, filters: area.filters, effectUuid },
    conditions: [],
  };
}

/** #982: every `@Damage[<formula>[healing]]` enricher (optionally followed
 * by a `{label}`), found by `[`/`]` depth so a formula with arbitrary nested
 * parentheses -- the ghoul glossary's level-scaled
 * `(1+(max(0,floor(@actor.level/2))))d6` -- is captured whole. */
function findHealingEnrichers(html) {
  const found = [];
  for (let at = html.indexOf("@Damage["); at !== -1; at = html.indexOf("@Damage[", at + 1)) {
    let depth = 1;
    let i = at + "@Damage[".length;
    for (; i < html.length && depth > 0; i += 1) {
      if (html[i] === "[") depth += 1;
      else if (html[i] === "]") depth -= 1;
    }
    if (depth !== 0) continue;
    const match = /^([\s\S]*)\[healing\]$/.exec(html.slice(at + "@Damage[".length, i - 1));
    if (!match) continue;
    const label = /^\{[^}]*\}/.exec(html.slice(i));
    found.push({ start: at, end: i + (label ? label[0].length : 0), formula: match[1] });
  }
  return found;
}

/** A healing formula this grammar can roll: dice/flat terms, the closed
 * functions `max`/`min`/`floor`/`ceil` and `@actor.level` (resolved by the
 * executor against the acting actor's roll data), balanced parentheses. */
function normalizeHealingFormula(raw) {
  let formula = raw.replace(/\s+/g, "");
  const wrapped = /^\(([0-9d+-]+)\)$/.exec(formula);
  if (wrapped) formula = wrapped[1];
  if (/^(?:\d+d\d+|\d+)(?:[+-](?:\d+d\d+|\d+))*$/.test(formula)) return formula;
  const stripped = formula.replace(/@actor\.level|\b(?:max|min|floor|ceil)(?=\()/g, "");
  if (!/^[0-9d+\-*/(),]+$/.test(stripped) || !/\d/.test(stripped)) return null;
  let depth = 0;
  for (const ch of stripped) {
    depth += ch === "(" ? 1 : ch === ")" ? -1 : 0;
    if (depth < 0) return null;
  }
  return depth === 0 && /@actor\.level/.test(formula) ? formula : null;
}

function replaceHealingEnrichers(html, found, token) {
  let out = "";
  let cursor = 0;
  for (const { start, end } of found) {
    out += html.slice(cursor, start) + token;
    cursor = end;
  }
  return out + html.slice(cursor);
}

/** #982: the corpse requirement in the one form the compendium uses for a
 * self-benefiting corpse ability (Consume Flesh, Feed): the WHOLE Requirements
 * block is "<subject> is adjacent to the corpse of a creature that died within
 * the last <unit>". Any variant ("a Small or larger creature", "evil or
 * chaotic", "or is carrying ...") stays unrecognized (`null`). #2028: the subject may also be a single name word ("Lyari is adjacent ..."),
 * the same condition. */
const CORPSE_REQUIREMENT_RE =
  /^(?:the [a-z'’ -]+?|it|[a-z][\w'’-]*)\s+is adjacent to the corpse of a creature that died within the last (?:(\d+)\s+)?(round|minute|hour|day)s?$/i;
const CORPSE_UNIT_SECONDS = { round: 6, minute: 60, hour: 3600, day: 86400 };
/** #2028: "<subject> can regain Hit Points / regain HP / gain these benefits from any given corpse / a given body only once." The subject is a
 * capitalised word then at most three lowercase words ("It", "He", "She", "They", "The cultist", a name): the real pf2e 8.7.2 wordings. One source
 * string builds the test and both strip patterns so they cannot drift. */
const ONCE_SENTENCE_SRC = "[A-Z][\\w'’-]*(?: [a-z][\\w'’-]*){0,3} can (?:regain Hit Points|regain HP|gain these benefits) from (?:any given corpse|a given body) only once\\.";
const ONCE_PER_CORPSE_RE = new RegExp(`\\b${ONCE_SENTENCE_SRC}`);
const ONCE_PARAGRAPH_RE = new RegExp(`<p>\\s*${ONCE_SENTENCE_SRC}\\s*</p>`, "i");
const ONCE_INLINE_RE = new RegExp(`\\s*${ONCE_SENTENCE_SRC}`, "i");
/** The flavor that names the corpse, once the requirement carries it. */
const DEVOURS_RE = /\bdevours a chunk of the corpse(?: and (?=regains))?/i;
/** Restates the level-scaled heal formula in prose. */
const LEVEL_SCALING_PROSE_RE = /\s*plus 1d6 for every 2 levels it has/i;

/** `null`, or `{ maxAgeSeconds, oncePerCorpse, effect }` where `effect` is
 * the effect block with the corpse flavor and rider consumed. */
function recognizeCorpseClauses(blocks) {
  if (blocks.requirements == null) return null;
  const match = CORPSE_REQUIREMENT_RE.exec(renderPlain(blocks.requirements).replace(/\.\s*$/, ""));
  if (!match) return null;
  let effect = blocks.effect;
  const oncePerCorpse = ONCE_PER_CORPSE_RE.test(renderPlain(effect));
  if (oncePerCorpse) {
    effect = effect.replace(ONCE_PARAGRAPH_RE, " ");
    effect = effect.replace(ONCE_INLINE_RE, " ");
  }
  effect = effect.replace(DEVOURS_RE, " ").replace(LEVEL_SCALING_PROSE_RE, "");
  return { maxAgeSeconds: (match[1] ? Number(match[1]) : 1) * CORPSE_UNIT_SECONDS[match[2].toLowerCase()], oncePerCorpse, effect };
}

/** Family 1: a structural selfEffect. Its prose is still screened -- a
 * selfEffect field doesn't mean the effect models the whole ability (Defensive
 * Assault's two Strikes, Swig's Interact, Hobgoblin Phalanx protecting allies).
 * Conditions the prose names are returned for the caller to check against
 * the effect's own GrantItem rules. */
function recognizeSelfEffectAction(item, blocks) {
  const uuid = item.system?.selfEffect?.uuid;
  if (!uuid) return null;
  const links = classifyLinks(blocks.effect);
  if (links.others.length) return null;
  if (links.effects.some((l) => l.uuid !== uuid)) return null;
  const plain = effectProsePlain(blocks.effect);
  if (failsEffectScreen(plain)) return null;
  return { family: "selfEffectAction", params: { effectUuid: uuid }, conditions: mentionedConditions(plain) };
}

/** Family 2: no selfEffect, exactly one linked effect item, no other
 * creature, nothing unmodeled. */
function recognizeLinkedEffectSelf(item, blocks) {
  if (item.system?.selfEffect?.uuid) return null;
  const links = classifyLinks(blocks.effect);
  if (links.effects.length !== 1 || links.others.length) return null;
  if (!NPC_LINKED_EFFECT_RE.test(links.effects[0].uuid)) return null;
  const plain = effectProsePlain(blocks.effect);
  if (failsEffectScreen(plain)) return null;
  return { family: "linkedEffectSelf", params: { effectUuid: links.effects[0].uuid }, conditions: mentionedConditions(plain) };
}

/** Family 3: exactly one plain-dice/flat healing enricher (no `@actor`
 * formula), a self healing verb, nothing unmodeled once the recognized
 * riders are consumed, and no effect link (a heal plus a buff is two
 * mechanics). */
function recognizeSelfHeal(item, blocks, rider) {
  if (item.system?.selfEffect?.uuid) return null;
  const html = rider.remaining.replace(GLOW_RIDER_RE, () => {
    rider.glow = true;
    return "";
  });
  const heals = findHealingEnrichers(html);
  if (heals.length !== 1) return null;
  if ((html.match(/@Damage\[/g) ?? []).length !== 1) return null;
  const links = classifyLinks(html);
  if (links.effects.length || links.others.length || links.conditions.length) return null;
  const formula = normalizeHealingFormula(heals[0].formula);
  if (!formula) return null;
  let plain = renderPlain(replaceHealingEnrichers(html, heals, " HEAL "));
  if (item.system?.frequency?.per === "round" && item.system?.frequency?.max === 1) plain = plain.replace(ONCE_PER_ROUND_RE, " ");
  if (/\[\[/.test(plain) || /\[\[/.test(html)) return null;
  // The creature itself must be the one healed: "regains HEAL", "restores
  // HEAL ... to itself", "heals HEAL", "repairs itself, regaining HEAL".
  if (!/\b(?:regains?|regaining|recovers?|heals?|healing)\s+HEAL\b|\brestor(?:es|ing)\s+HEAL\s+(?:Hit Points|HP)\s+to (?:itself|themselves|themself|himself|herself)\b/i.test(plain)) return null;
  const screened = plain.replace(/\bto (?:itself|themselves|themself|himself|herself)\b/gi, " ");
  if (/\brestor(?:es|ing)\s+HEAL\s+(?:Hit Points|HP)\s+to\b/i.test(screened)) return null;
  if (failsEffectScreen(screened) && !/^\s*$/.test(screened)) {
    // The will-o'-wisp's own "feeds on the creature's terror" flavor names
    // the frightened enemy its Requirements already gate on.
    const withoutFeeds = screened.replace(/\bfeeds on the creature(?:'|’)s (?:terror|fear)\b/gi, " ");
    if (failsEffectScreen(withoutFeeds)) return null;
  }
  if (mentionedConditions(screened).length) return null;
  return { family: "selfHeal", params: { formula } };
}

/**
 * `null` or `{ family, cost, frequency, requirements, rechargeFormula,
 * crossRecharge, glowRider, conditions, params }` for an NPC action item.
 * `conditions` (effect families) are the condition slugs the prose names;
 * the caller only offers the ability when the effect itself grants each one.
 * Never throws.
 */
export function parseSelfAbility(item) {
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
  const traits = item.system?.traits?.value ?? [];
  // Transformations (Crystalline Dust Form, Regain Anonymity) are #984.
  if (traits.includes("polymorph")) return null;
  const html = String(item.system?.description?.value ?? "");
  if (!html.trim()) return null;
  // #1685: a reviewed corpse exception (pinned by name and description hash)
  // is read from the table before the regex grammar sees its text. The hash
  // does not cover the action count, so a mismatch disables the entry.
  const corpseEntry = corpseEntryFor(item);
  if (corpseEntry) return corpseEntry.cost === cost ? descriptorFromCorpseEntry(corpseEntry) : null;
  // #1743: a reviewed timed self-state (Ectoplasmic Form, Death Gasp, Shed Armor) is read from its table,
  // pinned by name and description hash; the action count is not in the hash, so a mismatch disables it. A
  // teleport entry is the movement parser's (npc-move-parse.mjs), never offered here.
  const timedEntry = timedEntryFor(null, item);
  if (timedEntry) return timedEntry.teleport || timedEntry.cost !== cost ? null : descriptorFromTimedEntry(timedEntry, item);
  // #1686: a reviewed own-state ability (pinned by name and description hash; the action count must match too).
  const ownEntry = ownStateEntryFor(item);
  if (ownEntry) return ownEntry.cost === cost ? descriptorFromOwnStateEntry(ownEntry, item) : null;
  // #1668: a reviewed rage or frenzy (Rage, Tainted Rage, Divine Frenzy, Renewed Vigor ...) likewise; the
  // action count is not in the hash either.
  const rageEntry = rageEntryFor(item);
  if (rageEntry && !rageEntry.triggered) return rageEntry.cost === cost ? descriptorFromRageEntry(rageEntry) : null;
  // #1758: a reviewed ally-area buff or heal (Battle Cry, Dire Warning, Lantern of Hope, Healing Pulse ...) is read
  // from its table, pinned by name and description hash, before the ally-area regexes see its text; the action
  // count is not in the hash, so a mismatch disables the entry. Other texts keep their regex result.
  const allyAreaEntry = allyAreaEntryFor(item);
  if (allyAreaEntry) return allyAreaEntry.cost === cost ? descriptorFromAllyAreaEntry(allyAreaEntry, item) : null;
  // #1759: likewise a reviewed single-ally buff, temp HP or heal (Word of Heroism, the Commands, Medic! ...).
  const allySingleEntry = allySingleEntryFor(item);
  if (allySingleEntry) return allySingleEntry.cost === cost ? descriptorFromSingleEntry(allySingleEntry, item) : null;
  const blocks = splitAbilityBlocks(html);
  if (blocks.trigger != null || blocks.other) return null;
  // A Frequency paragraph must also be the structured system.frequency.
  if (blocks.frequency != null && !item.system?.frequency) return null;
  // #1176: Instinctual/Uncanny Tinker (a Crafting check, then a degree-keyed
  // heal) have their own closed prose, with a @Check, so they are
  // recognized before the check screen below.
  const checkHeal = parseCheckHeal(item);
  if (checkHeal) {
    return {
      family: "checkHeal",
      cost: checkHeal.cost,
      frequency: null,
      requirements: [],
      rechargeFormula: null,
      crossRecharge: null,
      glowRider: false,
      corpse: null,
      conditions: [],
      params: checkHeal,
    };
  }
  // #1772: Bellowing Command and Tactician of Cocytus act on allies who hear
  // and understand a command; closed prose, recognized by name.
  const hearCommand = recognizeHearCommand(item, { renderPlain });
  if (hearCommand) {
    return {
      family: hearCommand.family,
      cost: hearCommand.cost,
      frequency: null,
      requirements: [],
      rechargeFormula: null,
      crossRecharge: null,
      glowRider: false,
      corpse: null,
      conditions: [],
      params: hearCommand.params,
    };
  }
  // #1062: Collect Brain is a two-step corpse ability with its own prose, so
  // it is recognized before the corpse-word screens below.
  const collectBrain = recognizeCollectBrain(item, { splitAbilityBlocks, renderPlain, findHealingEnrichers, replaceHealingEnrichers, normalizeHealingFormula });
  if (collectBrain) {
    return {
      family: collectBrain.family,
      cost,
      frequency: null,
      requirements: [],
      rechargeFormula: null,
      crossRecharge: null,
      glowRider: false,
      corpse: null,
      conditions: [],
      params: collectBrain.params,
    };
  }
  // #1064: Drain Soul / Trap Soul act on a dying creature; the family models
  // the "adjacent dying creature" requirement itself. Trap Soul's once-per-day
  // item frequency is really once per gem, so it is reported as none and the
  // gems are tracked on a flag instead.
  const dying = recognizeDyingAbility(item, { splitAbilityBlocks });
  if (dying) {
    return {
      family: dying.family,
      cost,
      frequency: null,
      requirements: [],
      rechargeFormula: null,
      crossRecharge: null,
      glowRider: false,
      corpse: null,
      conditions: [],
      params: dying.params,
    };
  }
  // #1063: Necro Puppeteer, Font of Death and Ravenous Repast have their own
  // closed prose (with corpse words, templates and saves), recognized before
  // the corpse-word and template screens below.
  const corpseTargeting = recognizeCorpseTargeting(item, { splitAbilityBlocks });
  if (corpseTargeting) {
    return {
      family: corpseTargeting.family,
      cost,
      frequency: corpseTargeting.family === "corpseStrikeTransform" ? (item.system?.frequency ?? null) : null,
      requirements: [],
      rechargeFormula: null,
      crossRecharge: null,
      glowRider: false,
      corpse: null,
      conditions: [],
      params: corpseTargeting.params,
    };
  }
  // #1057: a choose-one-effect aura pulse (Halo Pulse) carries its own
  // saves and healing enrichers, so it is recognized before those guards.
  const areaHeal = recognizeAreaHeal(blocks, item, { renderPlain, findHealingEnrichers, replaceHealingEnrichers, normalizeHealingFormula, extractRechargeRider });
  if (areaHeal) {
    return {
      family: "areaHeal",
      cost,
      frequency: null,
      requirements: [],
      rechargeFormula: areaHeal.rechargeFormula,
      crossRecharge: null,
      glowRider: false,
      corpse: null,
      conditions: [],
      params: areaHeal.params,
    };
  }
  // #981: an ally buff may carry its own emanation template.
  const allyRecognized = recognizeAllyEffect(blocks);
  // Inline saves, area templates and non-healing damage belong to #915 and
  // the breath-weapon code; checks/counteracts are never modeled here.
  if (!allyRecognized && /@(?:Check|Template)\[/.test(html)) return null;
  if (/@Damage\[(?![^\]]*\[healing\]\])/.test(html)) return null;
  if (/\[\[\/act\b/.test(html)) return null;
  // #982: a recognized corpse requirement is consumed here (along with its
  // flavor and once-per-corpse rider); any other corpse/kill wording is not.
  const corpse = recognizeCorpseClauses(blocks);
  if (corpse && allyRecognized) return null;
  // #1674: an Abandon Body text (gated on inhabiting a body) keeps its husk sentence out of the corpse screen.
  const husk = !corpse && /\binhabiting\b/i.test(renderPlain(blocks.requirements ?? "")) && HUSK_SENTENCE_RE.test(html);
  const effectBlocks0 = corpse ? { ...blocks, requirements: null, effect: corpse.effect } : husk ? { ...blocks, effect: blocks.effect.replace(HUSK_SENTENCE_RE, "") } : blocks;
  const screenHtml = corpse ? [blocks.frequency, corpse.effect].join(" ") : husk ? html.replace(HUSK_SENTENCE_RE, "") : html;
  if (CORPSE_OR_KILL_RE.test(renderPlain(screenHtml))) return null;
  const requirements = corpse
    ? [{ type: "corpseNear", adjacent: true, maxAgeSeconds: corpse.maxAgeSeconds }]
    : parseRequirements(blocks.requirements);
  if (requirements === null) return null;

  const rider = { ...extractRechargeRider(effectBlocks0.effect, item.name), glow: false };
  const isHeal = /\[healing\]\]/.test(effectBlocks0.effect);
  let recognized = null;
  // #1056: "healing themself or an ally in reach" is tried before the
  // self-only heal grammar (which it would otherwise never satisfy).
  const allyHeal = !allyRecognized && isHeal
    ? recognizeAllyHeal(effectBlocks0, item, { renderPlain, findHealingEnrichers, replaceHealingEnrichers, normalizeHealingFormula })
    : null;
  if (allyRecognized) {
    recognized = allyRecognized;
  } else if (allyHeal) {
    recognized = allyHeal;
  } else if (isHeal) {
    recognized = recognizeSelfHeal(item, effectBlocks0, rider);
  } else {
    if (rider.crossRecharge) return null;
    const effectBlocks = { ...effectBlocks0, effect: rider.remaining };
    if (/\[\[/.test(effectBlocks.effect)) return null;
    recognized = recognizeSelfEffectAction(item, effectBlocks) ?? recognizeLinkedEffectSelf(item, effectBlocks);
  }
  if (!recognized) return null;
  // A free heal with no limit would be offered again every decision.
  if (recognized.family === "selfHeal" && cost === 0 && !item.system?.frequency && !rider.rechargeFormula) return null;

  return {
    family: recognized.family,
    cost,
    frequency: item.system?.frequency ?? null,
    requirements,
    rechargeFormula: rider.rechargeFormula,
    crossRecharge: rider.crossRecharge,
    glowRider: rider.glow,
    // #982: the corpse the ability feeds on, when its Requirements name one.
    corpse: corpse ? { maxAgeSeconds: corpse.maxAgeSeconds, oncePerCorpse: corpse.oncePerCorpse } : null,
    conditions: recognized.conditions ?? [],
    params: recognized.params,
  };
}

/** #934: the deterministic one-line description the reasoning model sees
 * -- it never reads the ability's prose. Effect families get the linked
 * effect's own #914 summary when the caller has one; a heal states its
 * formula and the creature's current HP percentage. */
export function describeNpcSelfAbility(descriptor, { hpFraction = null, effectSummary = null, durationLabel = null, allyNames = [], corpse = null, targetHp = null, blast = null, targetName = null, side = null, dying = null, checkHeal = null, swallow = null, timedEntry = null, timedActor = null, rageEntry = null, choice = null } = {}) {
  // #1743: a timed self-state describes itself from its reviewed entry (duration, early end, recharge).
  if (descriptor.family === "timedSelfState") return timedEntry ? describeTimedSelfState(timedEntry, timedActor, { hpFraction }) : "timed self-state (reviewed entry)";
  // #1668: a rage describes itself from its reviewed entry.
  if (descriptor.family === "rage") return rageEntry ? describeRage(rageEntry) : "rage (reviewed entry)";
  // #1421: Swallow Whole names the grabbed creature, the DC and the listed damage.
  if (descriptor.family === "swallowWhole") return describeSwallowWhole(descriptor.params, swallow ?? {});
  // #1176: a Tinker entry names its target, DC and mode.
  if (descriptor.family === "checkHeal") return describeCheckHeal(descriptor.params, { mode: "heal", targetName: "an adjacent construct or hazard", dc: "?", ...checkHeal });
  // #1064: the dying-creature families describe one dying target.
  if (descriptor.family === "dyingDrain" || descriptor.family === "dyingTrap" || descriptor.family === "dyingFeed") return describeDyingAbility(descriptor, { targetName: targetName ?? undefined, side: side ?? undefined, dying: dying ?? undefined });
  // #2301: Claim Corpse merges with the corpse rather than feeding on it.
  if (descriptor.family === "corpseClaim") return `merges with the adjacent ${corpse?.name ?? "corpse"} corpse and causes it to Stand, regains ${descriptor.params.formula} HP and gains Claim Corpse - Fleshy or Skeletal`;
  // #1063: the corpse-targeting families describe themselves.
  const targeting = describeCorpseTargeting(descriptor, { blast });
  if (targeting) return targeting;
  const base = describeNpcSelfAbilityBase(descriptor, { hpFraction, effectSummary, durationLabel, allyNames, targetHp, corpse, choice });
  // #982: names the corpse this entry would feed on.
  if (descriptor.family === "corpseCollect") return base;
  return corpse ? `${base} -- devours the ${corpse.name} corpse (died ${corpse.ageLabel})` : base;
}

/** #1421: one line for the picker. */
function describeSwallowWhole(params, { targetName = "the grabbed creature", dc = null } = {}) {
  const check = dc != null ? `Athletics vs Reflex DC ${dc}` : "Athletics vs Reflex DC";
  return `Swallow Whole: swallow ${targetName} (${check}) -- up to ${params.size}, ${params.damage} on swallowing and each turn inside, Rupture ${params.rupture}`;
}

function describeNpcSelfAbilityBase(descriptor, { hpFraction, effectSummary, durationLabel, allyNames, targetHp, corpse = null, choice = null }) {
  if (descriptor.family === "corpseCollect") return describeCorpseCollect(corpse);
  if (descriptor.family === "brainSecure") return describeBrainSecure(descriptor);
  if (descriptor.family === "areaHeal") return describeAreaHeal(descriptor);
  if (descriptor.family === "allyHeal") return describeAllyHeal(descriptor, { targetName: allyNames[0] ?? null, targetHp: targetHp ?? null });
  if (descriptor.family === "hearCommandQuickened" || descriptor.family === "telepathicStride") return describeHearCommand(descriptor, { allyNames });
  if (descriptor.family === "allyEffectArea" || descriptor.family === "allyEffectSingle") {
    // #981: names the allies it would affect right now.
    const what = effectSummary ?? "effect";
    const tail = durationLabel ? `${what}; lasts ${durationLabel}` : what;
    // #1759: a reviewed single-ally entry names its ally, the choice of a Command, the heal or temp HP and its window.
    if (descriptor.allySingleEntryKey) return describeAllySingle(descriptor.params, { allyName: allyNames[0] ?? null, effectSummary, durationLabel, choice });
    if (descriptor.family === "allyEffectSingle") return `buffs ${allyNames[0] ?? "a willing ally"}: ${tail}`;
    const count = allyNames.length;
    // #1758: a reviewed heal-only entry (Healing Pulse) heals instead of buffing; the windows are part of the wording.
    const heal = descriptor.params.heal;
    if (heal) {
      const win = descriptor.params.immunityWindow;
      const lock = win ? `; cannot be used again for ${Math.round(win.seconds / 60)} min` : "";
      return `heals ${count} ${count === 1 ? "ally" : "allies"} within ${descriptor.params.distanceFeet} ft${count ? ` (${allyNames.join(", ")})` : ""}${heal.includeSelf ? " and itself" : ""} for ${heal.formula} HP, even those normally immune to the damage${lock}`;
    }
    const window = descriptor.params.immunityWindow;
    const windowTail = window && window.appliesTo === "benefited" ? `; each ally benefits once per ${Math.round(window.seconds / 60)} min` : "";
    // #1762: an audience-all area (Scraping Clamor) reaches every creature in it, foes included.
    if (descriptor.params.audience === "all") return `buffs ${count} ${count === 1 ? "creature" : "creatures"} within ${descriptor.params.distanceFeet} ft, foes included (${allyNames.join(", ")}): ${tail}${windowTail}`;
    // #2270: a scene-wide entry (Commanding Shout) names no distance: earshot is not measured.
    const reach = descriptor.params.distanceFeet === "scene" ? "on the scene (earshot not measured)" : `within ${descriptor.params.distanceFeet} ft`;
    return `buffs ${count} ${count === 1 ? "ally" : "allies"} ${reach} (${allyNames.join(", ")}): ${tail}${windowTail}`;
  }
  // #1685: the corpse-exception families.
  if (descriptor.family === "corpseTempHp") {
    const { amount } = descriptor.params;
    return effectSummary ? `gains ${amount} temporary HP and ${effectSummary}` : `gains ${amount} temporary HP`;
  }
  if (descriptor.family === "corpseHealEffect") return effectSummary ? `heals itself ${descriptor.params.formula} HP and ${effectSummary}${durationLabel ? `; lasts ${durationLabel}` : ""}` : `heals itself ${descriptor.params.formula} HP`; // #3041
  if (descriptor.family === "corpseSelfEffect") return `dips its cap in the blood of a slain foe it helped kill: ${effectSummary ?? "gains an effect"}${durationLabel ? `; lasts ${durationLabel}` : ""}`; // #2088
  if (descriptor.family === "corpseExtractBones") {
    const { tempHp, restrictTo } = descriptor.params;
    return `destroys the corpse in its space for ${tempHp} temporary HP and an extra action (Quickened, ${restrictTo.join(" or ")} only)`;
  }
  if (descriptor.family === "selfHeal") {
    const frac = hpFraction != null ? ` (now at ${Math.round(hpFraction * 100)}% HP)` : "";
    return `heals itself ${descriptor.params.formula} HP${frac}`;
  }
  const what = effectSummary ? `self-buff: ${effectSummary}` : "self-buff (effect)";
  return durationLabel ? `${what}; lasts ${durationLabel}` : what;
}

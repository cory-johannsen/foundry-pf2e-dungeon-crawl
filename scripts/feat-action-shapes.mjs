/**
 * #947: pure recognition of a CHARACTER's targeted feats/class actions that
 * have no `selfEffect` -- the long tail #910/#914/#922/#946 never offered.
 * No Foundry API surface; dungeon-combat.mjs owns every live read and the
 * execution.
 *
 * Scope (the #947 spec's first slice): `feat`/`action` items whose action
 * type is `action` or `free`, that carry one of the nine first-slice class
 * traits (FEAT_ACTION_CLASS_SET), and have no `selfEffect`. A feat is
 * recognized by SHAPE from its own description, all-or-nothing: every
 * sentence must be consumed by the shape's grammar (leading flavor prose
 * excepted, see isFlavorSentence), and its Requirements must be in the
 * closed set below. Two shapes are modeled, both checked against the pf2e
 * 8.5.0 compendium (tests/fixtures/targeted-feat-action-audit.json):
 *
 * - `strikePlus`: "Make a [melee] Strike. If you hit and deal damage, the
 *   target is <condition>[, or <condition> on a critical hit][ <duration>]
 *   [(or <duration> on a critical hit)]." (Intimidating Strike, Vicious
 *   Evisceration, Resounding Blow, Unbalancing Finisher).
 * - `twoUnarmedStrikes` (#1718): "Make two unarmed Strikes." plus its three
 *   known companion sentences (Flurry of Blows).
 * - `threeRangedStrikes` (#1754): Triangle Shot's "Make three ranged Strikes against a single
 *   target ..." with its stance-and-bow Requirements and four exact companion sentences.
 * - `targetEffect`: "Choose a target within N feet. It's Off-Guard against
 *   your attacks <duration>." (Instant Opening), with its "auditory or
 *   visual trait" sentence.
 *
 * The spec's skill-check/save families (`rollVsTargetDefense` in the #947
 * plan) are NOT modeled: no first-slice feat of that shape has outcomes this
 * module can apply (Predictable!'s effect is a ChoiceSet/GrantItem pair with
 * a one-use save bonus, Sabotage deals item damage, Leading Dance and
 * Whirling Throw move creatures, Connect the Dots needs an ally, Pointed
 * Question's outcomes hang on a later Devise a Stratagem). The audit fixture
 * records each such feat's reason.
 */

import { renderPlain, splitAbilityBlocks } from "./npc-self-parse.mjs";
import { KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";
import { findFeatActionOverride } from "./feat-action-overrides.mjs";
import { summarizeSequence } from "./feat-action-sequences.mjs";
import { parseFeatRequirements } from "./marked-target-requirements.mjs";
import { KINETIC_STATE_TEXT_RE, parseStateRequirement } from "./kinetic-requires.mjs";
import { isReviewedClearAsAir, CLEAR_AS_AIR_HASH } from "./clear-as-air.mjs";
import { isReviewedFreshProduce, FRESH_PRODUCE_HASH } from "./fresh-produce.mjs";
import { isReviewedConflagration, CONFLAGRATION_HASH } from "./conflagration-walk.mjs";
import { classifySpellshape, modificationExecutable, sameModification, ENERGY_ABLATION_PIN_HASH } from "./spellshape-state.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";
import {
  ARCHETYPE_MYTHIC_ALLOWLIST,
  featStateMeta,
  isInFeatAllowlist,
  isMythicSpendSentence,
  mythicFeatMeta,
  parseMythicSpend,
  spendsMythicPoints,
} from "./feat-action-allowlist.mjs";

export const FEAT_ACTION_CLASS_SET = new Set([
  "fighter", "rogue", "champion", "swashbuckler", "monk", "ranger", "barbarian", "investigator", "thaumaturge",
]);

/** #910's hand-written composite feats keep their own executors. */
const COMPOSITE_SLUGS = new Set(["sudden-charge", "lunge", "twin-feint", "power-attack"]);

/** Traits that keep an item out of an encounter turn (as #910). */
const EXCLUDED_TRAITS = new Set(["exploration", "downtime"]);

/** pf2e's Off-Guard condition item -- the EphemeralEffect a
 * `targetEffect` "Off-Guard against your attacks" grants (the same uuid the
 * system's own Effect: Pointed Question uses). */
export const OFF_GUARD_CONDITION_UUID = "Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg";

const CONDITION_SET = new Set(KNOWN_CONDITION_SLUGS);
const SECONDS = { round: 6, rounds: 6, minute: 60, minutes: 60, hour: 3600, hours: 3600 };

/** An item's action cost: 0 for a free action, 1-3, or null. */
function actionCost(item) {
  const actionType = item?.system?.actionType?.value;
  if (actionType === "free") return 0;
  if (actionType !== "action") return null;
  const cost = item.system?.actions?.value;
  return typeof cost === "number" && cost > 0 ? cost : null;
}

function sentences(text) {
  return String(text)
    .split(/(?<=[.!?])\s+(?=[A-Z(])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Leading descriptive prose ("Your blow not only wounds creatures but also
 * shatters their confidence.") -- a sentence before the shape's first
 * mechanical sentence that carries no rules vocabulary at all: no number,
 * no capitalized game term (Strike), no condition name, no check/DC/
 * damage/bonus/penalty/turn/range wording. Anything else is mechanics the
 * grammar must consume, so the feat is rejected. */
function isFlavorSentence(sentence) {
  if (/\d|@|\bStrike\b/.test(sentence)) return false;
  if (/\b(?:check|DC|saves?|saving throw|bonus|penalty|damage|turn|round|feet|reaction|condition|you can|choose|select)\b/i.test(sentence)) {
    return false;
  }
  const lower = sentence.toLowerCase();
  return !KNOWN_CONDITION_SLUGS.some((slug) => new RegExp(`\\b${slug}\\b`).test(lower));
}

/** "Frightened 1" -> {slug, value}; null for anything that isn't a known
 * condition. */
function parseCondition(text) {
  const match = /^([a-z][a-z-]*)(?: (\d+))?$/i.exec(String(text).trim());
  if (!match) return null;
  const slug = match[1].toLowerCase();
  if (!CONDITION_SET.has(slug)) return null;
  return { slug, value: match[2] ? Number(match[2]) : null };
}

/** A duration phrase, from the ACTOR's point of view (these are the actor's
 * own feats): "until the start/beginning of your next turn" ->
 * `actorNextTurnStart`, "until the end of your next turn" ->
 * `actorNextTurnEnd`, "for N rounds/minutes/hours" -> seconds. `undefined`
 * for anything else. */
function parseDuration(text) {
  const t = String(text ?? "").trim().toLowerCase();
  if (!t) return null;
  if (/^until the (?:start|beginning) of your next turn$/.test(t)) return "actorNextTurnStart";
  if (/^until the end of your next turn$/.test(t)) return "actorNextTurnEnd";
  const timed = /^for (\d+|an?|one) (rounds?|minutes?|hours?)$/.exec(t);
  if (timed) {
    const n = /^\d+$/.test(timed[1]) ? Number(timed[1]) : 1;
    return n * SECONDS[timed[2]];
  }
  return undefined;
}

const DURATION_SRC = "until the (?:start|beginning|end) of your next turn|for (?:\\d+|an?|one) (?:rounds?|minutes?|hours?)";
const COND_SRC = "[A-Za-z][A-Za-z-]*(?: \\d+)?";

/** "If you hit and deal damage, the target is Frightened 1, or Frightened 2
 * on a critical hit." / "If the Strike hits and deals damage, the target is
 * Deafened until the start of your next turn (or for 1 minute on a critical
 * hit)." -> `{ success, criticalSuccess }` degree descriptors
 * (`{ conditions: [{slug, value, durationSeconds}] }`), or null. */
const ON_HIT_DAMAGE_RE = new RegExp(
  "^if (?:you hit|it hits|the strike hits) and deals? damage, the target is " +
    `(${COND_SRC})(?: (${DURATION_SRC}))?` +
    `(?:, or (${COND_SRC}) on a critical (?:hit|success))?` +
    `(?:,? (${DURATION_SRC}))?` +
    `(?: \\(or (${DURATION_SRC}) on a critical hit\\))?\\.$`,
  "i",
);

function parseOnHitDamageRider(sentence) {
  const m = ON_HIT_DAMAGE_RE.exec(sentence);
  if (!m) return null;
  const [, hitCond, hitDur, critCond, sharedDur, critDurAlt] = m;
  const hit = parseCondition(hitCond);
  if (!hit) return null;
  const crit = critCond ? parseCondition(critCond) : { ...hit };
  if (!crit) return null;
  if (critCond && crit.slug !== hit.slug) return null;
  if (hitDur && sharedDur) return null;
  const baseDuration = parseDuration(hitDur ?? sharedDur);
  if (baseDuration === undefined) return null;
  const critDuration = critDurAlt ? parseDuration(critDurAlt) : baseDuration;
  if (critDuration === undefined) return null;
  return {
    success: { conditions: [{ ...hit, durationSeconds: baseDuration }] },
    criticalSuccess: { conditions: [{ ...crit, durationSeconds: critDuration }] },
  };
}

/** Requirements this module can check for a targeted feat: none, or exactly
 * "You are wielding a melee weapon that deals <type> damage" (Resounding
 * Blow) -- read as the Strike's own weapon requirement. Anything else
 * (a previous action, a stance, a grabbed creature, an implement, a Raised
 * Shield, ...) is untracked state: `null`, never "no requirement". */
function parseWeaponRequirement(requirementsHtml) {
  if (requirementsHtml == null) return { weapon: null };
  const text = renderPlain(requirementsHtml).replace(/\.\s*$/, "").trim();
  if (!text) return { weapon: null };
  const m = /^you are wielding a melee weapon that deals (bludgeoning|piercing|slashing) damage$/i.exec(text);
  return m ? { weapon: { melee: true, damageType: m[1].toLowerCase() } } : null;
}

const STRIKE_SENTENCE_RE = /^make an? (melee )?strike\.$/i;

function recognizeStrikePlus(lines) {
  const strikeIndex = lines.findIndex((s) => STRIKE_SENTENCE_RE.test(s));
  if (strikeIndex < 0) return { reason: "no plain 'Make a Strike.' sentence" };
  if (!lines.slice(0, strikeIndex).every(isFlavorSentence)) return { reason: "mechanics before the Strike" };
  const rest = lines.slice(strikeIndex + 1);
  if (rest.length !== 1) return { reason: rest.length ? "unmodeled rider text" : "no rider" };
  const degrees = parseOnHitDamageRider(rest[0]);
  if (!degrees) return { reason: "unmodeled rider text" };
  return {
    descriptor: {
      shape: "strikePlus",
      params: { melee: !!STRIKE_SENTENCE_RE.exec(lines[strikeIndex])[1], degrees },
    },
  };
}

const TWO_UNARMED_RE = /^make two unarmed strikes\.$/i;
/** #1718: Flurry of Blows' companion sentences. The combined-damage rule and
 * the MAP rule are enforced by the executor (one combined damage roll, MAP
 * escalating per Strike); the once-per-turn rule by the flourish gate. Each is
 * matched exactly, so any other added mechanic still rejects the feat. */
const FLURRY_KNOWN_RES = [
  /^if both hit the same creature, combine their damage for the purpose of resistances and weaknesses\.$/i,
  /^apply your multiple attack penalty to the strikes normally\.$/i,
  /^as (?:it has the flourish trait|a flourish ability), you can use [a-z' -]+ only once per turn\.$/i,
];

function recognizeTwoUnarmedStrikes(lines) {
  const index = lines.findIndex((s) => TWO_UNARMED_RE.test(s));
  if (index < 0) return { reason: "no 'Make two unarmed Strikes.' sentence" };
  if (!lines.slice(0, index).every(isFlavorSentence)) return { reason: "mechanics before the Strikes" };
  const rest = lines.slice(index + 1);
  if (!rest.every((s) => FLURRY_KNOWN_RES.some((re) => re.test(s)))) return { reason: "unmodeled rider text" };
  return { descriptor: { shape: "twoUnarmedStrikes", params: { count: 2 } } };
}

/** #1754: Triangle Shot's closed grammar. The Requirements sentence and every effect sentence are matched
 * exactly (the en dash of "-2" included), so a reworded or extended feat still rejects. */
const STANCE_BOW_REQUIREMENT_RE = /^you are in monastic archer stance and wielding a bow usable with that stance\.?$/i;
export const MONASTIC_ARCHER_STANCE = "monastic-archer-stance";
const THREE_RANGED_START_RE = /^make \w+ ranged strikes\b/i;
const THREE_RANGED_RE = /^make three ranged strikes against a single target with the required weapon, each using your current multiple attack penalty, and you take an additional [\u2013\u2212-]2 penalty\.$/i;
const THREE_RANGED_KNOWN_RES = [
  /^this counts as two attacks when calculating your multiple attack penalty, and you combine the attacks['\u2019] damage for the purpose of resistances and weaknesses\.$/i,
  /^your stunning blows benefit applies to triangle shot, even though it isn['\u2019]t a flurry of blows\.$/i,
  /^if all three strikes hit, the target takes @damage\[3d6\[persistent,bleed\]\] damage\.$/i,
];

function recognizeThreeRangedStrikes(lines) {
  const index = lines.findIndex((s) => THREE_RANGED_RE.test(s));
  if (index < 0) return { reason: "no 'Make three ranged Strikes' sentence" };
  if (!lines.slice(0, index).every(isFlavorSentence)) return { reason: "mechanics before the Strikes" };
  const rest = lines.slice(index + 1);
  const closed = rest.every((s) => THREE_RANGED_KNOWN_RES.some((re) => re.test(s))) && THREE_RANGED_KNOWN_RES.every((re) => rest.some((s) => re.test(s)));
  if (!closed) return { reason: "unmodeled rider text" };
  return { descriptor: { shape: "threeRangedStrikes", params: { count: 3, penalty: -2, bleed: "3d6" } } };
}

const CHOOSE_TARGET_RE =/^choose a target within (\d+) feet\.$/i;
const TARGET_EFFECT_RE = new RegExp(`^(?:it's|it is) (${COND_SRC}) against your attacks (${DURATION_SRC})\\.$`, "i");
/** Instant Opening's own trait choice; the actor picks whichever sense the
 * target has (visual: it must see; auditory: it must hear). */
const SENSE_TRAIT_RE = /^depending on the way you describe your distraction, this action gains either the auditory or visual trait\.$/i;

function recognizeTargetEffect(lines) {
  const chooseIndex = lines.findIndex((s) => CHOOSE_TARGET_RE.test(s));
  if (chooseIndex < 0) return { reason: "no 'Choose a target within N feet.' sentence" };
  if (!lines.slice(0, chooseIndex).every(isFlavorSentence)) return { reason: "mechanics before the target choice" };
  const rest = lines.slice(chooseIndex + 1);
  const effect = rest.length ? TARGET_EFFECT_RE.exec(rest[0]) : null;
  if (!effect) return { reason: "unmodeled target effect" };
  const condition = parseCondition(effect[1]);
  // Only Off-Guard has a per-attacker form in the system (an EphemeralEffect
  // of the Off-Guard condition on the actor's own attack rolls).
  if (!condition || condition.slug !== "off-guard" || condition.value != null) {
    return { reason: "unmodeled target effect" };
  }
  const durationSeconds = parseDuration(effect[2]);
  if (durationSeconds === undefined || durationSeconds === null) return { reason: "unmodeled duration" };
  const trailing = rest.slice(1);
  const senseChoice = trailing.length === 1 && SENSE_TRAIT_RE.test(trailing[0]);
  if (trailing.length && !senseChoice) return { reason: "unmodeled target effect" };
  return {
    descriptor: {
      shape: "targetEffect",
      params: {
        rangeFeet: Number(CHOOSE_TARGET_RE.exec(lines[chooseIndex])[1]),
        condition: { slug: "off-guard", uuid: OFF_GUARD_CONDITION_UUID },
        scope: "actorAttacks",
        durationSeconds,
        senseChoice,
      },
    },
  };
}

/** #1858: the Requirement predicates read off the character sheet at offering
 * time (dungeon-combat.mjs calls parseFeatRequirements itself), so the audit
 * treats a Requirement made only of these as inside the closed set. The
 * descriptor neither carries nor enforces them. */
export const SHEET_REQUIREMENT_TYPES = new Set(["nimbusActive", "hasEffect", "energyDamageTakenLastMinute", "wieldingWarshardWeapon", "wieldingMeleeWarshardWeapon", "wieldingWeaponGroup"]);

/**
 * Explains how #947 treats `item`: `{ descriptor, reason }` -- `descriptor`
 * is `{ shape, cost, traits, requirements: { weapon }, params, source }`
 * (`source`: "shape" or "override") when the feat is offered, otherwise
 * null with a short `reason`. Never throws.
 *
 * #1117: a feat that spends Mythic Points is offered only when it is
 * allowlisted WITH reviewed `mythicCost` metadata (mythicFeatMeta); its
 * descriptor then carries `mythic: { mythicCost, extraSpend? }` and the closed
 * spend sentences ("Spend a Mythic Point.") are consumed by that metadata
 * rather than the shape grammar, which still consumes every other sentence.
 * `opts.mythicMeta` is the audit's override (it measures the shapes with the
 * allowlist and class gates bypassed).
 */
export function explainTargetedFeat(item, opts = {}) {
  try {
    if (item?.type !== "action" && item?.type !== "feat") return { descriptor: null, reason: "not a feat/action" };
    const traits = item.system?.traits?.value ?? [];
    // #1118: a reviewed override is itself approval: it is hand-checked against
    // the item's own text (verifiedText), carries its own Mythic spend
    // (`params.spend`) and bypasses the allowlist/class/mythic-metadata gates.
    const override = findFeatActionOverride(item);
    const allowlisted = !!override || ARCHETYPE_MYTHIC_ALLOWLIST.has(item.slug) || isInFeatAllowlist(item.slug); // #998/#999
    if (!allowlisted && !traits.some((t) => FEAT_ACTION_CLASS_SET.has(t))) return { descriptor: null, reason: "outside the first-slice classes" };
    // #998/#1117: a Mythic-Point-spending feat is offered only with reviewed mythicCost metadata.
    const mythic = override ? null : (opts.mythicMeta ?? mythicFeatMeta(item.slug));
    if (allowlisted && !override && !mythic && spendsMythicPoints(item.system?.description?.value)) return { descriptor: null, reason: "spends Mythic Points" };
    // The reviewed metadata must agree with the text it was reviewed against.
    if (mythic && !opts.mythicMeta && spendsMythicPoints(item.system?.description?.value)) {
      const parsed = parseMythicSpend(item.system?.description?.value);
      if (!parsed || parsed.mythicCost !== mythic.mythicCost || !!parsed.extraSpend !== !!mythic.extraSpend) {
        return { descriptor: null, reason: "Mythic Point metadata disagrees with the feat text" };
      }
    }
    // #3318: an override whose own `selfEffect` step applies the feat's effect handles the selfEffect itself.
    const overrideAppliesSelfEffect = !!override && override.shape === "sequence" && override.params?.steps?.some((st) => st?.kind === "selfEffect" || st?.kind === "applyEffectItem");
    // #4038: the ONE pinned feat whose selfEffect the spellshape executor applies itself (Energy Ablation: by slug and text hash; a drifted text or another feat keeps the refusal).
    const spellshapeAppliesSelfEffect = item.slug === "energy-ablation" && descriptionHash(item.system?.description?.value ?? "") === ENERGY_ABLATION_PIN_HASH;
    if (item.system?.selfEffect && !overrideAppliesSelfEffect && !spellshapeAppliesSelfEffect) return { descriptor: null, reason: "has a selfEffect (#910/#914/#922/#946)" };
    if (COMPOSITE_SLUGS.has(item.slug)) return { descriptor: null, reason: "#910 composite feat" };
    if (traits.some((t) => EXCLUDED_TRAITS.has(t))) return { descriptor: null, reason: "exploration/downtime" };
    const cost = actionCost(item);
    if (cost === null) return { descriptor: null, reason: "not an action or free action" };

    if (override) return { descriptor: { ...override, cost, traits, source: "override" }, reason: null };

    // #1120: a spellshape feat is offered only when allowlisted WITH a reviewed
    // modification that the feat's own text still reduces to (drift disables it).
    const spellshapeMeta = traits.includes("spellshape") ? featStateMeta(item.slug) : null;
    if (spellshapeMeta?.modification) {
      const meta = spellshapeMeta;
      const parsed = classifySpellshape({
        actions: item.system?.actions?.value ?? null,
        actionType: item.system?.actionType?.value ?? null,
        description: item.system?.description?.value ?? "",
      });
      if (parsed.outcome !== "parses-with-modification" || !sameModification(parsed.modification, meta.modification) || !modificationExecutable(meta.modification)) {
        return { descriptor: null, reason: "spellshape metadata disagrees with the feat text" };
      }
      return { descriptor: { shape: "spellshape", params: { modification: meta.modification }, cost, traits, requirements: { weapon: null }, source: "shape" }, reason: null };
    }

    // #1857: a reviewed spellEffectSelf entry (Elemental Transformation) is its own shape: its frequency is
    // the item's own, spent by the executor, and its text must still be exactly the reviewed text.
    const selfSpellMeta = opts.stateMeta !== undefined ? opts.stateMeta : featStateMeta(item.slug);
    if (selfSpellMeta?.spellEffectSelf) {
      const parsed = classifyElementalTransformation(item.system?.description?.value);
      if (!parsed || !selfSpellMeta.requires?.length || JSON.stringify(parsed.requires) !== JSON.stringify(selfSpellMeta.requires)) {
        return { descriptor: null, reason: "elemental transformation metadata disagrees with the feat text" };
      }
      return { descriptor: { shape: "spellEffectSelf", params: { ...selfSpellMeta.spellEffectSelf }, cost, traits, requirements: { weapon: null }, requires: selfSpellMeta.requires, source: "shape" }, reason: null };
    }

    // #2167: Clear as Air is its own shape: the module builds the effect and owns its lifecycle; the description hash is the pin.
    if (selfSpellMeta?.conditionSelf) {
      if (selfSpellMeta.conditionSelf.hash !== CLEAR_AS_AIR_HASH || !isReviewedClearAsAir(item.system?.description?.value) || !selfSpellMeta.requires?.length) {
        return { descriptor: null, reason: "clear as air metadata disagrees with the feat text" };
      }
      return { descriptor: { shape: "conditionSelf", params: { ...selfSpellMeta.conditionSelf }, cost, traits, requirements: { weapon: null }, requires: selfSpellMeta.requires, source: "shape" }, reason: null };
    }

    // #2170: Fresh Produce is its own shape: the module builds the produce and owns its lifecycle; the description hash is the pin.
    if (selfSpellMeta?.producePlant) {
      if (selfSpellMeta.producePlant.hash !== FRESH_PRODUCE_HASH || !isReviewedFreshProduce(item.system?.description?.value) || !selfSpellMeta.requires?.length) {
        return { descriptor: null, reason: "fresh produce metadata disagrees with the feat text" };
      }
      return { descriptor: { shape: "producePlant", params: { ...selfSpellMeta.producePlant }, cost, traits, requirements: { weapon: null }, requires: selfSpellMeta.requires, source: "shape" }, reason: null };
    }
    // #2168: Walk Through the Conflagration is its own shape: a teleport the module plans and executes; the description hash is the pin.
    if (selfSpellMeta?.conflagration) {
      if (selfSpellMeta.conflagration.hash !== CONFLAGRATION_HASH || !isReviewedConflagration(item.system?.description?.value) || !selfSpellMeta.requires?.length) {
        return { descriptor: null, reason: "conflagration metadata disagrees with the feat text" };
      }
      return { descriptor: { shape: "conflagration", params: { ...selfSpellMeta.conflagration }, cost, traits, requirements: { weapon: null }, requires: selfSpellMeta.requires, source: "shape" }, reason: null };
    }

    const html = String(item.system?.description?.value ?? "");
    const blocks = splitAbilityBlocks(html);
    if (blocks.trigger != null) return { descriptor: null, reason: "has a trigger" };
    if (blocks.frequency != null) return { descriptor: null, reason: "has a frequency" };
    if (blocks.other) return { descriptor: null, reason: "has a Special/other labelled block" };
    let requirements = parseWeaponRequirement(blocks.requirements);
    // #1120: an allowlisted impulse with reviewed kinetic state metadata (FEAT_STATE_META)
    // has its closed state Requirements phrase ("Your kinetic aura is active.") consumed by
    // the metadata, which must agree with the text: every predicate the text states is
    // declared, and no other kinetic aura/gate/junction text remains in the effect.
    let stateRequires = null;
    const stateMeta = override ? null : (opts.stateMeta !== undefined ? opts.stateMeta : featStateMeta(item.slug));
    if (stateMeta?.requires) {
      const fromText = blocks.requirements == null ? null : parseStateRequirement(renderPlain(blocks.requirements));
      const declared = (p) => stateMeta.requires.some((q) => q.type === p.type && q.element === p.element);
      if (!(fromText ?? []).every(declared) || KINETIC_STATE_TEXT_RE.test(renderPlain(blocks.effect))) {
        return { descriptor: null, reason: "state metadata disagrees with the feat text" };
      }
      if (fromText) requirements = { weapon: null };
      stateRequires = stateMeta.requires;
    }
    // #1754: Triangle Shot's closed stance-and-bow Requirements sentence (only the threeRangedStrikes shape may carry it).
    if (!requirements && blocks.requirements != null && STANCE_BOW_REQUIREMENT_RE.test(renderPlain(blocks.requirements).trim())) {
      requirements = { weapon: null, stance: MONASTIC_ARCHER_STANCE };
    }
    if (!requirements) {
      const sheet = parseFeatRequirements(html);
      if (sheet?.length && sheet.every((p) => SHEET_REQUIREMENT_TYPES.has(p.type))) requirements = { weapon: null };
    }
    if (!requirements) return { descriptor: null, reason: "requirement outside the closed set" };
    // An Access line, a trailing "Effect: <name>" link and degree blocks all
    // leave sentences the grammars below don't consume.
    const allLines = sentences(renderPlain(blocks.effect));
    // #1117: the closed spend sentences belong to the reviewed metadata, not the shape.
    const lines = mythic ? allLines.filter((s) => !isMythicSpendSentence(s)) : allLines;
    if (!lines.length) return { descriptor: null, reason: "no text" };

    const strike = recognizeStrikePlus(lines);
    // #1718: "Make two unarmed Strikes." (Flurry of Blows) is its own shape.
    const two = strike.descriptor || !lines.some((s) => TWO_UNARMED_RE.test(s)) ? null : recognizeTwoUnarmedStrikes(lines);
    // #1754: "Make three ranged Strikes ..." (Triangle Shot) is its own shape.
    const three = strike.descriptor || two || !lines.some((s) => THREE_RANGED_START_RE.test(s)) ? null : recognizeThreeRangedStrikes(lines);
    const target = strike.descriptor || two || three ? null : recognizeTargetEffect(lines);
    const found = strike.descriptor ?? two?.descriptor ?? three?.descriptor ?? target?.descriptor ?? null;
    if (!found) {
      if (two) return { descriptor: null, reason: two.reason };
      if (three) return { descriptor: null, reason: three.reason };
      const reason = lines.some((s) => STRIKE_SENTENCE_RE.test(s) || /\bstrike\b/i.test(s)) ? strike.reason : target.reason;
      return { descriptor: null, reason };
    }
    // #1754: the stance requirement belongs to Triangle Shot's shape alone, and that shape needs it.
    if ((found.shape === "threeRangedStrikes") !== !!requirements.stance) return { descriptor: null, reason: "requirement outside the closed set" };
    if (found.shape === "twoUnarmedStrikes" && requirements.weapon) return { descriptor: null, reason: "requirement outside the closed set" };
    if (found.shape === "targetEffect" && requirements.weapon) return { descriptor: null, reason: "requirement outside the closed set" };
    if (found.shape === "strikePlus" && requirements.weapon && !found.params.melee) {
      return { descriptor: null, reason: "weapon requirement on a non-melee Strike" };
    }
    // #1117: extra spend buys extra weapon damage dice -- only a Strike has weapon damage.
    if (mythic?.extraSpend && found.shape !== "strikePlus") return { descriptor: null, reason: "extra Mythic Point spend needs a Strike" };
    return { descriptor: { ...found, cost, traits, requirements, source: "shape", ...(mythic ? { mythic } : {}), ...(stateRequires ? { requires: stateRequires } : {}) }, reason: null };
  } catch {
    return { descriptor: null, reason: "unreadable" };
  }
}

/**
 * #1857: the reviewed pf2e 8.7.2 text of Elemental Transformation (the Requirements, the frequency and the
 * whole effect, curly apostrophes and whitespace normalized). A reworded feat no longer classifies, which
 * disables its FEAT_STATE_META entry (the allowlist's text pin is this classifier, not a hash).
 */
const ELEMENTAL_TRANSFORMATION_EFFECT =
  "You open your kinetic gate, but rather than activating your kinetic aura, you instead become overwhelmed with transformative elemental energy. You're affected by an Elemental Form spell with the same trait as your kinetic element. You can heighten it to any spell rank up to half your level rounded up.";
const flatText = (t) => String(t ?? "").replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();

/** `{ requires }` when `description` is exactly the reviewed Elemental Transformation text, else null. Never throws. */
export function classifyElementalTransformation(description) {
  try {
    const blocks = splitAbilityBlocks(String(description ?? ""));
    if (blocks.trigger != null || blocks.other || flatText(blocks.frequency).toLowerCase() !== "once per day") return null;
    const requires = blocks.requirements == null ? null : parseStateRequirement(renderPlain(blocks.requirements));
    if (!requires || requires.length !== 1 || requires[0].type !== "gateDeactivated") return null;
    if (flatText(renderPlain(blocks.effect)) !== ELEMENTAL_TRANSFORMATION_EFFECT) return null;
    return { requires };
  } catch {
    return null;
  }
}

/** The #947 descriptor for `item`, or null when it isn't offered. */
export function parseTargetedFeat(item) {
  return explainTargetedFeat(item).descriptor;
}

const DURATION_LABELS = { actorNextTurnStart: "until your next turn", actorNextTurnEnd: "until the end of your next turn" };

function durationLabel(seconds) {
  if (seconds == null) return null;
  if (typeof seconds === "string") return DURATION_LABELS[seconds] ?? seconds;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${Math.ceil(seconds / 6)} rd`;
}

function conditionLabel(c) {
  const name = c.value != null ? `${c.slug} ${c.value}` : c.slug;
  const d = durationLabel(c.durationSeconds);
  return d ? `${name} ${d}` : name;
}

/** The deterministic vocabulary summary of a parsed feat against
 * `targetName` (the reasoning model never reads feat prose). */
export function summarizeTargetedFeat(descriptor, targetName) {
  if (descriptor?.shape === "strikePlus") {
    const { success, criticalSuccess } = descriptor.params.degrees;
    const hit = success.conditions.map(conditionLabel).join(", ");
    const crit = criticalSuccess.conditions.map(conditionLabel).join(", ");
    const finisher = (descriptor.traits ?? []).includes("finisher") ? "; finisher: spends panache, no more attacks this turn" : "";
    return `${descriptor.params.melee ? "melee " : ""}Strike ${targetName}; hit+damage: ${hit}${crit !== hit ? `, crit: ${crit}` : ""}${finisher}`;
  }
  if (descriptor?.shape === "twoUnarmedStrikes") {
    return `two unarmed Strikes at ${targetName}; damage combined for resistances and weaknesses`;
  }
  if (descriptor?.shape === "threeRangedStrikes") {
    return `three ranged Strikes at ${targetName}; damage combined; bleed if all hit`;
  }
  if (descriptor?.shape === "targetEffect") {
    const d = durationLabel(descriptor.params.durationSeconds);
    return `${targetName} off-guard to your attacks${d ? ` (${d})` : ""}`;
  }
  // #1118: a reviewed override sequence; `descriptor.dc` is the resolved DC
  // (dungeon-combat.mjs fills it in), so the summary names it.
  if (descriptor?.shape === "sequence") return summarizeSequence(descriptor.params, targetName, { dc: descriptor.dc ?? null });
  return targetName;
}

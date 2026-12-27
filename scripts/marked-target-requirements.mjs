/**
 * #946: requirement and target-constraint parsing for a CHARACTER's own
 * self-effect feats/actions, read from the item's own description (a linked
 * effect's description is only "Granted by @UUID[...]" boilerplate -- the
 * real "you can see" / "within 60 feet" / Requirements text lives on the
 * feat or action). Pure, no Foundry API surface.
 *
 * Folded onto #934's closed requirement grammar (npc-self-parse.mjs): the
 * same labelled-block split and the same predicate vocabulary (`handFree`,
 * `wielding`/`wearing`, `hasCondition`/`notHasCondition`), evaluated by the
 * same dungeon-combat.mjs evaluator. Character text is second person, so two
 * clause shapes are added in front of #934's own clause parser: "You have
 * one or more hands free" (handFree) and "You are wielding a ranged weapon"
 * (`wieldingRanged`, a held weapon with a range -- WeaponPF2e#isRanged).
 * Anything outside the closed set is `null`: never defaulted to "no
 * requirement".
 */

import { parseRequirementClause, renderPlain, splitAbilityBlocks } from "./npc-self-parse.mjs";

/** Character-voice clauses #934's NPC-voice grammar doesn't cover. */
/** #992: the three requirement clauses that read tracked per-feature state
 * (agent-feature-state.mjs, evaluated by feat-requirement-predicates.mjs):
 *  - "Your previous action was a Strike [with your <weapon>] [that dealt
 *    <type> damage]" (Hungry Blade) -> previousActionWasStrike, the weapon
 *    slug and damage type captured only when stated.
 *  - "You have an active course of action planned" (Nothing Personal) ->
 *    courseOfActionActive.
 *  - "You can see a creature you've sworn an oath against" (Enforce Oath)
 *    -> swornOathAgainst. */
const PREVIOUS_STRIKE_RE =
  /^your previous action was a strike(?: with (?:your|the) ([a-z][a-z' -]*?))?(?: that dealt ([a-z]+) damage)?$/i;
const COURSE_RE = /^you have an active course of action planned$/i;
const OATH_RE = /^you can see a creature you(?:'|’)ve sworn an oath against$/i;

/** #1389: "Your Spellstrike is charged" (Spell Swipe; Distracting
 * Spellstrike's second clause arrives as "and your Spellstrike is charged"),
 * and Cascading Ray's "Your last action was a successful Spellstrike[, and
 * the spell you cast dealt energy damage (acid, ...)]" (matched whole, before
 * the clause split, because of its commas). */
const CHARGED_RE = /^(?:and )?your spellstrike is charged$/i;
const LAST_SPELLSTRIKE_RE =
  /^your last action was a successful spellstrike(,? and the spell you cast dealt energy damage(?: \([^)]*\))?)?$/i;

/** #1390: the exact firearm Requirements strings (matched whole, before the
 * clause split, because of Reloading Strike's comma): wielding a firearm
 * [loaded] [or crossbow], a loaded crossbow, a two-handed firearm or crossbow,
 * and a one-handed firearm or crossbow with a melee-or-empty other hand. Any
 * other firearm clause is not matched and stays outside the closed set. */
const YOURE = "you(?:'|\u2019)re wielding";
const FIREARM_RE = new RegExp(`^${YOURE} a firearm$`, "i");
const LOADED_FIREARM_RE = new RegExp(`^${YOURE} a loaded firearm$`, "i");
const LOADED_FIREARM_OR_CROSSBOW_RE = new RegExp(`^${YOURE} a loaded firearm or crossbow$`, "i");
const LOADED_CROSSBOW_RE = new RegExp(`^${YOURE} a loaded crossbow$`, "i");
const TWO_HANDED_RANGED_RE = new RegExp(`^${YOURE} a two-handed firearm or (?:a )?two-handed crossbow$`, "i");
const ONE_HAND_RELOADING_RE = new RegExp(
  `^${YOURE} a firearm or crossbow in one hand, and your other hand either wields a one-handed melee weapon or is empty$`,
  "i",
);

function parseFirearmRequirement(text) {
  if (FIREARM_RE.test(text)) return [{ type: "wieldingFirearm" }];
  if (LOADED_FIREARM_RE.test(text)) return [{ type: "wieldingFirearm", loaded: true }];
  if (LOADED_FIREARM_OR_CROSSBOW_RE.test(text)) return [{ type: "wieldingFirearm", loaded: true, crossbowToo: true }];
  if (LOADED_CROSSBOW_RE.test(text)) return [{ type: "wieldingFirearm", loaded: true, crossbowToo: true, crossbowOnly: true }];
  if (TWO_HANDED_RANGED_RE.test(text)) return [{ type: "wieldingTwoHandedRanged" }];
  if (ONE_HAND_RELOADING_RE.test(text)) return [{ type: "wieldingFirearmOrCrossbowOneHand", otherHand: "meleeOrEmpty" }];
  return null;
}

function parseStatefulClause(text) {
  if (CHARGED_RE.test(text)) return { type: "spellstrikeCharged" };
  const previous = PREVIOUS_STRIKE_RE.exec(text);
  if (previous) {
    return {
      type: "previousActionWasStrike",
      ...(previous[1] ? { weaponSlug: previous[1].trim().toLowerCase().replace(/['’]/g, "").replace(/\s+/g, "-") } : {}),
      ...(previous[2] ? { damageType: previous[2].toLowerCase() } : {}),
    };
  }
  if (COURSE_RE.test(text)) return { type: "courseOfActionActive" };
  if (OATH_RE.test(text)) return { type: "swornOathAgainst" };
  return null;
}

/**
 * #3315: the reviewed names a "You're under the effects of <Name>" requirement may name (lower case), each mapped to the slug the
 * applied effect item carries on the sheet and the compendium uuid it is applied from (a data table: add a row per reviewed effect).
 * A name not listed makes the whole requirement null (the feat is not offered). Live values (read on the ticket): the applied copy
 * keeps the pack slug and `_stats.compendiumSource` is the compendium uuid.
 */
export const REVIEWED_EFFECT_NAMES = Object.freeze({
  "enter spirit trance": Object.freeze({ slug: "effect-enter-spirit-trance", sourceUuid: "Compendium.pf2e.feat-effects.Item.2O1MmFvLdGZodvVc" }),
  // #3317 (Null Field's "You are overflowing"): the pack effect "Effect: Overflowing" has no system.slug, so the applied slug is the
  // name's slug, the same derivation as Enter Spirit Trance's live-confirmed one; confirmed live on the ticket before release.
  overflowing: Object.freeze({ slug: "effect-overflowing", sourceUuid: "Compendium.pf2e.feat-effects.Item.SGM1wyBdYyv9bZBT" }),
});
const UNDER_EFFECTS_RE = /^you(?:'|\u2019)re under the effects of (.+)$|^you are under the effects of (.+)$/i;

/** #3315: whether `actor` carries an effect item with slug `slug`, or applied from that reviewed slug's compendium effect (closed-world: no actor or no effect list is false). */
export function actorHasEffectSlug(actor, slug) {
  if (!slug) return false;
  const effects = actor?.itemTypes?.effect;
  if (!Array.isArray(effects)) return false;
  const sourceUuid = Object.values(REVIEWED_EFFECT_NAMES).find((r) => r.slug === slug)?.sourceUuid;
  return effects.some((e) => (e?.slug ?? e?.system?.slug) === slug || (!!sourceUuid && e?._stats?.compendiumSource === sourceUuid));
}

function parseCharacterClause(clause) {
  const text = String(clause).trim().replace(/\.$/, "");
  const stateful = parseStatefulClause(text);
  if (stateful) return stateful;
  if (/^you have (?:a|one|one or more) hands? free$/i.test(text)) return { type: "handFree" };
  if (/^you are wielding a ranged weapon$/i.test(text)) return { type: "wieldingRanged" };
  // #1858: the mythic feats' exact clauses (Army of One / Shining Glory, Athlete's Ally, Throw and Catch,
  // Writhing Runelord Weapon); any other wording is not matched.
  if (/^your nimbus is active$/i.test(text)) return { type: "nimbusActive" };
  if (/^you(?:'|\u2019)re wielding your warshard weapon$/i.test(text)) return { type: "wieldingWarshardWeapon" };
  if (/^you are wielding a melee warshard weapon$/i.test(text)) return { type: "wieldingMeleeWarshardWeapon" };
  if (/^you are wielding a polearm or spear$/i.test(text)) return { type: "wieldingWeaponGroup", groups: ["polearm", "spear"] };
  // #3317: Null Field's two clauses (the Requirements line is split on "and", so the second has no subject).
  if (/^you are overflowing$/i.test(text)) return { type: "hasEffect", effectSlug: REVIEWED_EFFECT_NAMES.overflowing.slug };
  if (/^(?:you )?have taken energy damage within the last minute$/i.test(text)) return { type: "energyDamageTakenLastMinute" };
  const under = UNDER_EFFECTS_RE.exec(text);
  if (under) {
    const name = (under[1] ?? under[2]).trim().toLowerCase();
    return Object.hasOwn(REVIEWED_EFFECT_NAMES, name) ? { type: "hasEffect", effectSlug: REVIEWED_EFFECT_NAMES[name].slug } : null;
  }
  return parseRequirementClause(text);
}

/**
 * The item's own Requirements block as closed-set predicates: `[]` when it
 * has none, `null` when any clause is outside the set (Monastic Archer
 * Stance's "unarmored", Hungry Blade's "previous action was a Strike with
 * your spectral dagger that dealt spirit damage", Enforce Oath's sworn
 * oath, Nothing Personal's planned course of action -- #992 now parses the
 * last three into tracked-state predicates).
 */
export function parseFeatRequirements(descriptionHtml) {
  const { requirements } = splitAbilityBlocks(String(descriptionHtml ?? ""));
  if (requirements == null) return [];
  const text = renderPlain(requirements).replace(/\.\s*$/, "");
  if (!text) return [];
  const lastSpellstrike = LAST_SPELLSTRIKE_RE.exec(text);
  if (lastSpellstrike) {
    return [{ type: "lastActionWasSpellstrike", success: true, ...(lastSpellstrike[1] ? { energyDamage: true } : {}) }];
  }
  const firearm = parseFirearmRequirement(text);
  if (firearm) return firearm;
  const predicates = [];
  for (const clause of text.split(/,\s*|\s+and\s+/i)) {
    const predicate = parseCharacterClause(clause);
    if (!predicate) return null;
    predicates.push(predicate);
  }
  return predicates;
}

/** Target-choice wording this module has no state for: a faction allegiance
 * or GM judgment (Hunt the Razer's Pawn), a per-target immunity it doesn't
 * track (Whispers of Weakness's "temporarily immune for 1 day"), the last
 * action's details (Harvest Blood), and -- unless the Requirements block
 * parsed into the matching #992 state predicate -- a sworn oath (Enforce
 * Oath), a planned course of action (Nothing Personal) or the previous
 * action (Hungry Blade). */
const ALWAYS_UNTRACKED = "agent of|subject to the GM|temporarily immune|last action";
const TRACKED_BY_PREDICATE = {
  swornOathAgainst: "sworn an oath",
  courseOfActionActive: "course of action",
  previousActionWasStrike: "previous action",
};

function untrackedRegexFor(requirements) {
  const handled = new Set(requirements.map((p) => p.type));
  const words = Object.entries(TRACKED_BY_PREDICATE)
    .filter(([type]) => !handled.has(type))
    .map(([, phrase]) => phrase);
  return new RegExp(`\\b(?:${[ALWAYS_UNTRACKED, ...words].join("|")})\\b`, "i");
}

/** "the prior creature loses the designation" (Hunt Prey, Size Up, Nothing
 * Personal), "Your current Smite ends if you use the Smite action again",
 * "you use Harsh Judgment on a different creature": a new use moves the
 * mark rather than adding a second one. */
const REDESIGNATE_RE =
  /\bprior (?:creature|target) loses the designation\b|\bends if you use (?:the )?[A-Za-z'’ -]+? again\b|\bon a different creature\b/i;

/**
 * `null`, or how a marked-target feat chooses its creature:
 * `{ requirements, needsSight, needsHearing, rangeFeet, targetNotMindless,
 * reDesignates }`.
 *  - needsSight: "you can see" / "see and hear"; "see or hear" or "aware
 *    of" only needs the creature to be detected.
 *  - needsHearing: "see and hear" (Size Up) -- the actor mustn't be deafened.
 *  - rangeFeet: "within N feet".
 *  - targetNotMindless: "non-mindless" (Size Up).
 * The text must say how the creature is perceived or how far it may be;
 * otherwise the target constraint can't be read and the feat is `null`.
 */
export function parseMarkedTargetRequirement(descriptionHtml) {
  const requirements = parseFeatRequirements(descriptionHtml);
  if (requirements === null) return null;
  const text = renderPlain(String(descriptionHtml ?? ""));
  if (!text || untrackedRegexFor(requirements).test(text)) return null;
  const seeAndHear = /\bsee and hear\b/i.test(text);
  const needsSight = seeAndHear || /\byou can see\b/i.test(text);
  const detected = /\bsee or hear\b|\baware of\b/i.test(text);
  const range = /\bwithin (\d+) feet\b/i.exec(text);
  // #992: Hungry Blade names no perception test: its target is the creature
  // the required previous Strike hit (the predicate itself pins it).
  const pinnedByStrike = requirements.some((p) => p.type === "previousActionWasStrike");
  if (!needsSight && !detected && !range && !pinnedByStrike) return null;
  return {
    requirements,
    needsSight,
    needsHearing: seeAndHear,
    rangeFeet: range ? Number(range[1]) : null,
    targetNotMindless: /\bnon-mindless\b/i.test(text),
    reDesignates: REDESIGNATE_RE.test(text),
  };
}

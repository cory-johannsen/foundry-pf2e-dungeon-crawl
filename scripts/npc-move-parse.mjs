/**
 * #932: pure recognition of NPC movement abilities (Gallop, Speed Surge,
 * Swift Leap, Swoop, Eagle Dive, Rush, Phase Jump, ...) -- no Foundry API
 * surface. An ability's description is matched against a small closed
 * grammar; every sentence must be recognized or the ability is not offered
 * at all (all-or-nothing, #915's convention): a movement this module only
 * partly understands is never executed with a wrong or incomplete effect.
 *
 * Grounded against the compendium text (pf2e 8.5.0 packs, every bestiary):
 *   - movement sentence: "<creature> Strides twice", "Strides or Flies
 *     twice", "Strides, Flies, or Swims twice", "jumps up to half its
 *     Speed", "Flies up to double its fly Speed in a straight line,
 *     descending at least 10 feet, and then makes a talon Strike", "Strides
 *     and makes a Strike at the end of that movement", "Flies up to its
 *     Speed and makes one beak or talon Strike at any point during that
 *     movement", "uses 2 move actions, each of which can be either Stride or
 *     Fly";
 *   - Speed-bonus sentence: "It has a +10-foot circumstance bonus to its
 *     Speed during these Strides", "During the Stride, it gains a +10-foot
 *     circumstance bonus to its Speed";
 *   - teleport sentence: "teleports up to 75 feet", "teleports into an
 *     unoccupied space it can see within 50 feet", "teleports up to 40 feet
 *     to a location it can see";
 *   - rider table: "This movement doesn't trigger reactions" (Swift Leap),
 *     Phase Jump's "If they are airborne ... do not fall" (elevation and
 *     falling are not modeled at all, so the clause changes nothing here),
 *     and a recharge sentence ("It can't use Jaunt again for 1d4 rounds").
 *   #972 adds five riders: a charge clause ("As long as it moved at least
 *   20 feet, it gains a +2 circumstance bonus to its attack roll" / "the
 *   Strike's damage increases to 3d8+6 piercing damage"), push on hit,
 *   Pounce's hiding clause, and Intimidating Display's post-move save.
 *   #1408 adds "Stride / Fly / Climb and make up to N <limb> Strikes at any
 * point during the movement, each against a different target" (Flying
 * Fists, Mauling Rush, Flying Strafe, Lumbering Swings, ...), with either
 * multiple-attack-penalty sentence: "the penalty doesn't increase until
 * after ..." (deferredIncrease) or "takes the normal multiple attack
 * penalty" / "applies as usual" (normal). The MAP sentence is required.
 * Anything else -- extra-damage charges, Requirements/Trigger gates, Leap
 * without a stated distance, a Strikes sentence with riders this grammar
 * does not model -- leaves the ability unrecognized.
 */

import { parseSaveAbility } from "./npc-ability-parse.mjs";
import { parseTrample, describeTrample, SIZE_WORDS } from "./npc-trample.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";
import { troopTokens, segmentViewOf } from "./troop-segments.mjs"; // #4432
import { DAMAGE_LINK_PATTERN, parseOptionList } from "./damage-link-options.mjs";

/**
 * #1898: the texts whose rider sentences this grammar reads, pinned by `descriptionHash` (the hash of the
 * rendered plain text, #1888) and their action cost (not in the hash). A rider step that is not part of
 * the plain #1408 grammar is accepted only for an item whose hash is listed here, so a drifted text, or
 * a same-named different ability, is not parsed. Reviewed against the pf2e 8.7.2 packs
 * (tests/fixtures/npc-move-multi-strike-8.7.2.json).
 */
export const REVIEWED_RIDER_HASHES = Object.freeze({
  // Vorpal Dragon / Archdragon, every stat block.
  "10e79d57d978f8": Object.freeze({ id: "heads-will-roll", cost: 2 }),
  // Wereant Disciple's Flying Leap (not the Desmohund's, "Leaps 10 feet into the air and then Glides").
  "1af2132d3efdf2": Object.freeze({ id: "flying-leap", cost: 1, perRound: true }),
  // Rocketeer's Rocketing Strafe (the melee option only; the slide-pistol option is #2317).
  "0087e3f9ef1c19": Object.freeze({ id: "rocketing-strafe", cost: 2 }),
  // The Rabbit Prince's Darting Flurry.
  "05ff4cff184d9a": Object.freeze({ id: "darting-flurry", cost: 2 }),
  // #2691 Terrifying Charge: skeletal giant (every stat block), bloody beetle exoskeleton, skeletal cyclops, lesser skeletal cyclops, bone gladiator.
  "1fbb20b4a01499": Object.freeze({ id: "terrifying-charge", cost: 2 }),
  "10523afe95ab2c": Object.freeze({ id: "terrifying-charge", cost: 2 }),
  "186c453d936572": Object.freeze({ id: "terrifying-charge", cost: 2 }),
  "1264c1411a12d6": Object.freeze({ id: "terrifying-charge", cost: 2 }),
  "07dfa77590be09": Object.freeze({ id: "terrifying-charge", cost: 2 }),
  // #3258: the Bog Strider's Water Sprint (pf2e 8.7.2, 3 actions): three Strides in a straight line across smooth water, then one Strike.
  "15ce36722e559f": Object.freeze({ id: "water-sprint", cost: 3 }),
});

const PRON = "(?:its|their|his|her)";
// The acting creature's name ("The giant short-faced bear", "Bun the
// Black", "It"): no clause words, so "The dwarf warrior Raises a Shield and
// Strides twice" (a second action) never reads as a subject.
const SUBJECT_WORD = "(?!(?:and|or|then|a|an|to|with|of|in|its|their|his|her|uses|makes)\\b)[\\w'’-]+";
const SUBJECT = `(?!(?:If|When|While|After|Once|Each|Every)\\b)[A-Z][\\w'’-]*(?:\\s+${SUBJECT_WORD}){0,6}?`;

const VERB_MODE = Object.freeze({
  Strides: "land",
  Flies: "fly",
  Swims: "swim",
  Burrows: "burrow",
  Climbs: "climb",
  jumps: "land",
  Leaps: "land",
});
const JUMP_VERBS = new Set(["jumps", "Leaps"]);
const VERB = "(?:Strides|Flies|Swims|Burrows|Climbs|jumps|Leaps)";
const VERB_LIST = `${VERB}(?:(?:,\\s*${VERB})*,?\\s+or\\s+${VERB})?`;

const MODE_WORDS = new Set(["land", "fly", "swim", "burrow", "climb"]);
// #2379: the valued conditions a post-hit save may name (the texts: Slowed, Stunned).
const POST_HIT_CONDITIONS = Object.freeze(["Slowed", "Stunned", "Clumsy", "Enfeebled", "Frightened", "Sickened", "Drained", "Stupefied"]);
const FACTOR_WORDS = Object.freeze({ half: 0.5, double: 2, twice: 2 });
const REPEAT_WORDS = Object.freeze({ twice: 2, "three times": 3 });

const STRIKE_TIMING = "at the end of (?:that|its|the) movement|at any point during (?:that|its|the|it's) movement";

const MOVE_SENTENCE = new RegExp(
  `^${SUBJECT}\\s+(?<verbs>${VERB_LIST})` +
    `(?:\\s+(?<repeat>twice|three times)` +
    `|\\s+up to (?:(?<factor>half|double|twice)\\s+)?(?:${PRON}\\s+)?(?:(?<modeWord>land|fly|swim|burrow|climb)\\s+)?[Ss]peed` +
    `|\\s+up to (?<fixedFeet>\\d+) feet)?` +
    `(?:,?\\s+with ${PRON} [Ss]peed increased by (?<increase>\\d+) feet)?` +
    `(?:\\s+with a \\+(?<inlineBonus>\\d+)-foot (?<inlineBonusType>circumstance|status) bonus to ${PRON} [Ss]peeds?)?` +
    `(?<straight>\\s+in a straight line)?` +
    `(?:,?\\s+(?<elevation>(?:descending|ascending) at least \\d+ feet),?)?` +
    `(?:,?\\s+(?:and|then|and then)\\s+(?:makes|attempts)\\s+(?:a|an|one)\\s+(?:(?<melee>melee)\\s+|(?<limb>[a-z]+(?:\\s+or\\s+[a-z]+)?)\\s+)?Strike` +
    `(?:\\s+with a \\+(?<strikeBonus>\\d+) (?<strikeBonusType>circumstance|status) bonus to damage)?` +
    `(?:\\s+(?<timing>${STRIKE_TIMING}))?)?` +
    `\\.?$`,
);

/** "The pegasus uses 2 move actions, each of which can be either Stride or Fly." */
const MOVE_ACTIONS_SENTENCE = new RegExp(
  `^${SUBJECT}\\s+uses (?:2|two) move actions, each of which can be either (?<first>Stride|Fly|Swim|Burrow|Climb) or (?<second>Stride|Fly|Swim|Burrow|Climb)\\.?$`,
);
const ACTION_MODE = Object.freeze({ Stride: "land", Fly: "fly", Swim: "swim", Burrow: "burrow", Climb: "climb" });

/** A subject later in a sentence ("During the Stride, it gains ..."). */
const INNER_SUBJECT = `(?:it|they|he|she|the(?:\\s+${SUBJECT_WORD}){1,6}?|${SUBJECT})`;

const BONUS_SENTENCE = new RegExp(
  `^(?:During (?:the|this|these) Strides?,\\s+)?${INNER_SUBJECT}\\s+(?:has|have|gains|gain)\\s+a\\s+\\+(?<bonus>\\d+)-foot\\s+(?<bonusType>circumstance|status)\\s+bonus\\s+to\\s+${PRON}\\s+[Ss]peeds?` +
    `(?:\\s+during\\s+(?:these Strides|this Stride|the Stride|this movement|that movement|an? [A-Z][\\w' ]*))?\\.?$`,
);

const TELEPORT_SENTENCE = new RegExp(
  `^${SUBJECT}\\s+teleports(?:\\s+(?:itself|themself|themselves|himself|herself))?\\s+` +
    `(?:up to (?<upTo>\\d+) feet(?: to (?:a location|a space|an? (?:unoccupied|empty|open|clear) space) (?:it|they|he|she) can see)?` +
    `|(?:to|into) an? (?:(?:unoccupied|empty|open|clear) )?space(?: (?:it|they|he|she) can see)? within (?<within>\\d+) feet(?: (?:that|which) (?:it|they|he|she) can see)?)\\.?$`,
);

/** Sudden Charge's own wording (Player Core, and NPCs that copy it):
 * "If they end their movement within melee reach of at least one enemy,
 * they can make a melee Strike against that enemy." -- the same as a Strike
 * at the end of the movement, which already needs the target in reach. */
const CONDITIONAL_STRIKE_SENTENCE = new RegExp(
  `^If ${INNER_SUBJECT} ends? ${PRON} movement within (?:a )?melee reach of (?:at least one enemy|an enemy|a target), ${INNER_SUBJECT} can make an? (?:(?<melee>melee)|(?<limb>[a-z]+)) Strike against that (?:enemy|target)\\.?$`,
);

/**
 * #1408: "Stride/Fly/Climb and make up to N <limb> Strikes at any point
 * during the movement, each against a different target". Grounded against
 * pf2e 8.7.2 (Flying Fists, Mauling Rush, Flying Strafe, Lumbering Swings,
 * Whirling Slashes, Aerial Attack, Slashing Surge, Rampaging Strikes, Tear
 * Them Down!, Rolling Assault, Reap the Treacherous). The limb must be named
 * ("melee" = any melee Strike, stored as `limb: null`; "ranged" is not
 * supported) and the count is a word from two to six.
 */
const STRIKE_COUNTS = Object.freeze({ two: 2, three: 3, four: 4, five: 5, six: 6 });
const STRIKE_COUNT_RE = Object.keys(STRIKE_COUNTS).join("|");
const STRIKE_LIMB = "(?!ranged\\b)[a-z]+(?:\\s+[a-z]+){0,2}?";
const STRIKE_MOVE_MODES = new Set(["land", "fly", "climb"]);
const MOVE_STRIKES_WHEN = "at any points? during (?:that|this|the|its|their|his|her|it['’]s) (?:movement|Stride)";
const MOVE_STRIKES_DIFFERENT = "each against a different (?:target|creature)(?: within reach)?";

/** The whole opening in one sentence ("Flies up to its Speed and makes two
 * talon Strikes at any point during that movement."); `head` is the movement
 * clause for parseMoveSentence. */
const MOVE_STRIKES_OPENING = new RegExp(
  `^(?<head>.+?)\\s+and\\s+(?:can\\s+)?(?:makes?\\s+(?:up to\\s+)?(?<count>${STRIKE_COUNT_RE})\\s+(?<limb>${STRIKE_LIMB})\\s+Strikes` +
    `|Strikes\\s+(?<twice>twice)\\s+with\\s+${PRON}\\s+(?<limb2>(?!ranged\\b)[a-z]+))` +
    `(?<diffA>\\s+against\\s+different\\s+targets)?\\s+${MOVE_STRIKES_WHEN}(?<diffB>,\\s+${MOVE_STRIKES_DIFFERENT})?\\.?$`,
);

/** #1898 (reviewed text only): "The dragon Flies twice; at any point during this movement, the dragon makes
 * up to two chin blade Strikes, each against a different creature within reach." */
const MOVE_STRIKES_SEMI_OPENING = new RegExp(
  `^(?<head>[^;]+?);\\s+at any point during (?:this|that) movement,\\s+${INNER_SUBJECT}\\s+makes?\\s+up\\s+to\\s+(?<count>${STRIKE_COUNT_RE})\\s+(?<limb>${STRIKE_LIMB})\\s+Strikes,\\s+${MOVE_STRIKES_DIFFERENT}\\.?$`,
);

/** #1898 (reviewed text only): "The wereant disciple Flies and makes two Strikes against different targets at
 * any point during that movement." No limb is named: any ready melee Strike (`limb: null`). */
const MOVE_STRIKES_UNNAMED_OPENING = new RegExp(
  `^(?<head>.+?)\\s+and\\s+makes\\s+(?<count>two)\\s+Strikes\\s+against\\s+different\\s+targets\\s+at any point during (?:this|that) movement\\.?$`,
);

/** #1898 (reviewed text only): "The Rabbit Prince Strides and makes a blade of the Rabbit Prince Strike and a
 * harrow card Strike at any point during the Stride." The two named Strikes, in order. */
const MOVE_STRIKES_NAMED_OPENING = new RegExp(
  `^(?<head>.+?)\\s+and\\s+makes\\s+an?\\s+(?<first>[\\w'’ -]+?)\\s+Strike\\s+and\\s+an?\\s+(?<second>[\\w'’ -]+?)\\s+Strike\\s+at any point during the Stride\\.?$`,
);

/** The Strikes sentence after a plain movement sentence ("It can make up to
 * four claw Strikes at any point during this movement, each against a
 * different target."). */
const MOVE_STRIKES_SENTENCE = new RegExp(
  `^${INNER_SUBJECT}\\s+can\\s+make\\s+up\\s+to\\s+(?<count>${STRIKE_COUNT_RE})\\s+(?<limb>${STRIKE_LIMB})\\s+Strikes` +
    `(?<diffA>,\\s+${MOVE_STRIKES_DIFFERENT},)?\\s+${MOVE_STRIKES_WHEN}(?<diffB>,\\s+${MOVE_STRIKES_DIFFERENT})?\\.?$`,
);

/** One limb word ("fist", "feywrath blade", "wings" -> "wing", "melee" -> null). */
function strikeLimbOf(text) {
  const limb = String(text).trim().toLowerCase();
  return limb === "melee" ? null : limb.replace(/s$/, "");
}

/**
 * #1408: a sentence that opens the ability with the movement AND the
 * Strikes -> `{ move, strideStrikes, distinct }` or null. `distinct`: the
 * sentence itself says each Strike is against a different target (not so for the named Darting Flurry, #3056).
 */
function parseMoveStrikesOpening(sentence, reviewed = null) {
  const semi = reviewed?.id === "heads-will-roll" ? MOVE_STRIKES_SEMI_OPENING.exec(sentence) : null;
  const unnamed = reviewed?.id === "flying-leap" ? MOVE_STRIKES_UNNAMED_OPENING.exec(sentence) : null;
  const named = reviewed?.id === "darting-flurry" ? MOVE_STRIKES_NAMED_OPENING.exec(sentence) : null;
  const m = semi ?? unnamed ?? named ?? MOVE_STRIKES_OPENING.exec(sentence);
  if (!m) return null;
  const g = m.groups;
  const move = parseMoveSentence(g.head);
  if (!move || move.strike) return null;
  return {
    move,
    strideStrikes: {
      limb: unnamed || named ? null : strikeLimbOf(g.limb ?? g.limb2),
      ...(named ? { strikes: [g.first, g.second] } : {}),
      maxStrikes: named ? 2 : g.twice ? 2 : STRIKE_COUNTS[g.count],
      mapRule: null,
      perStride: false,
      endsOnCritFailure: false,
    },
    // #3056: the Darting Flurry text names two Strikes but never requires different creatures, so it is not `distinct`
    // (the plan then allows a repeat target: both named Strikes may hit the one creature in reach).
    distinct: !!semi || !!unnamed || !!(g.diffA || g.diffB),
  };
}

/**
 * #3258 (Water Sprint, the reviewed text only): "The bog strider Strides up to three times in a straight line across smooth water.
 * They can make a single Strike against a creature at the end of this movement." The ordinary move plan (three Strides, straight
 * line, a required melee Strike at the end) plus `overWaterOnly: true`, which planNpcMove reads as "every square of the line is
 * smooth water". Both sentences must match exactly, and the item must carry the pinned name.
 */
const WATER_SPRINT_MOVE = /^The [\w'’ -]+? Strides up to three times in a straight line across smooth water\.$/;
const WATER_SPRINT_STRIKE = /^(?:They|It) can make a single Strike against a creature at the end of this movement\.$/;
const WATER_SPRINT_NAME = "Water Sprint";
function parseWaterSprint(item, sentences) {
  if (item?.name !== WATER_SPRINT_NAME || sentences.length !== 2) return null;
  if (!WATER_SPRINT_MOVE.test(sentences[0]) || !WATER_SPRINT_STRIKE.test(sentences[1])) return null;
  const move = parseMoveSentence("It Strides three times in a straight line");
  if (!move) return null;
  const plan = {
    kind: "move", strikeDamageBonus: null, ...move, strike: { limbs: [], timing: "end" }, suppressReactions: false, charge: null, pushOnHit: null,
    pounceHidden: false, postMoveSave: null, pathDamage: null, grabOnHit: null, strideStrikes: null, postHitSave: null, demoralizeOnHit: null,
    overWaterOnly: true,
  };
  return baseDescriptor(item, plan, null);
}

/** A flavor-only first sentence ("The avarek curls into a ball and rolls
 * rapidly, impaling enemies with its spines."): no numbers, enrichers,
 * Strikes, movement verbs or anything that reads as a rule. Tolerated ONLY
 * before a #1408 opening sentence. */
function isFlavorLeadIn(sentence) {
  if (!/^[A-Z]/.test(sentence) || /[\d@[]/.test(sentence)) return false;
  if (new RegExp(`\\b${VERB}\\b|\\bStrikes?\\b`).test(sentence)) return false;
  return !/\b(?:becomes?|gains?|is|are|can|cannot|can['’]t|must|unless|if|damage|resistance|immune|Concealed|Hidden|Invisible|Off-Guard|bonus|penalty|heals?|regains?)\b/i.test(sentence);
}

/** Trailing sentences that are recognized. `apply` folds one into the plan. */
const RIDER_TABLE = Object.freeze([
  {
    id: "no-reactions",
    re: /^This movement (?:doesn't|does not) (?:trigger|provoke) reactions\.?$/,
    apply: (plan) => {
      plan.suppressReactions = true;
    },
  },
  {
    // Phase Jump: elevation and falling are not modeled (spec Resolved
    // Decision #3), so this clause has nothing to change.
    id: "airborne-momentum",
    re: /^If (?:they are|it is|he is|she is) airborne, (?:they|it|he|she) maintains? (?:their|its|his|her) momentum, and (?:do|does) not fall at the end of (?:their|its|his|her) turn, even if (?:they|it|he|she) didn't use an action to Fly\.?$/,
    apply: () => {},
  },
  {
    // "It can't use Jaunt again for [[/gmr 1d4 #Recharge Jaunt]]{1d4 rounds}."
    // -- the formula is read from the inline roll; this only accepts it.
    id: "recharge",
    re: new RegExp(`^(?:${SUBJECT}) can't use [\\w'’ -]+? again for \\d+d\\d+ rounds\\.?$`),
    apply: () => {},
  },
  {
    // #972: Boar Charge / Powerful Charge / Lurching Charge. `measure`:
    // "from its starting position" is the straight-line distance between the
    // start and end squares; otherwise the length of the path walked.
    id: "charge",
    re: /^(?:As long as|If) (?:it|they|he|she|the [\w'’ -]+?) moved at least (\d+) feet(?: (?:away )?(from (?:its|their|his|her) starting position))?, (?:(?:it|they|he|she) gains? a \+(\d+) circumstance bonus to (?:its|their|this) attack roll|the Strike(?:'s|’s) damage (?:increases|is increased) to ([\dd+\-\s]*\d)(?: (?!damage\b)([a-z]+))?(?: damage)?)\.?$/,
    apply: (plan, match) => {
      plan.charge = {
        minFeet: Number(match[1]),
        measure: match[2] ? "straightLine" : "pathLength",
        attackBonus: match[3] ? Number(match[3]) : null,
        damageOverride: match[4] ? { formula: match[4].replace(/\s+/g, ""), type: match[5] ?? null } : null,
      };
    },
  },
  {
    // #972: Shield Push, Massive Rush. Both need the Strike to hit (an
    // "automatic" push has no Athletics check, but still follows a hit).
    id: "push-on-hit",
    re: /^If the (?:attack|Strike) hits, (?:the target is pushed|(?:it|they|the [\w'’ -]+?) (automatically )?pushes the target) (\d+) feet\.?$/i,
    apply: (plan, match) => {
      plan.pushOnHit = { feet: Number(match[2]), automatic: !!match[1] };
    },
  },
  {
    // #2691 (Terrifying Charge, reviewed texts only): the free Demoralize on a hit.
    id: "demoralize-on-hit",
    reviewedIds: ["terrifying-charge"],
    re: /^If the (?:S|s)trike hits, (?:the [\w'’ -]+?|it) attempts to Demoralize the target\.?$/,
    apply: (plan) => {
      plan.demoralizeOnHit = true;
    },
  },
  {
    // #972: Pounce (griffon, lion, sphinx, ...).
    id: "pounce-hidden",
    re: /^If (?:it|they|he|she|the [\w'’ -]+?) (?:began|begins) this action Hidden(?: or Undetected)?, (?:it|they|he|she) remains? hidden until after (?:the attack|the Strike|(?:this|the) ability(?:'s|’s) Strikes?)\.?$/i,
    apply: (plan) => {
      plan.pounceHidden = true;
    },
  },
  {
    // #1038: Impaling Charge (narwhal) -- an EXTRA damage term on top of the
    // Strike's own damage (not an override), same distance gate as a charge.
    id: "charge-extra-damage",
    re: /^(?:As long as|If) (?:it|they|he|she|the [\w'’ -]+?) moved at least (\d+) feet(?: (?:away )?(from (?:its|their|his|her) starting position))?, (?:it|they|he|she|the [\w'’ -]+?) deals? an? (?:extra|additional) (\d+d\d+(?:\s*[+-]\s*\d+)?)(?: (?!damage\b)([a-z]+))? damage on (?:this Strike|the Strike|a hit)\.?$/,
    apply: (plan, match) => {
      plan.charge = {
        minFeet: Number(match[1]),
        measure: match[2] ? "straightLine" : "pathLength",
        attackBonus: null,
        damageOverride: null,
        extraDamage: { formula: match[3].replace(/\s+/g, ""), type: match[4] ?? null },
      };
    },
  },
  {
    // #1038: Impaling Charge (narwhal): the Strike's target is Grabbed when
    // it takes damage, until the start of the creature's next turn.
    id: "grab-on-hit",
    re: /^A target damaged by [\w'’ -]+? is Grabbed until the start of (?:its|their|the [\w'’ -]+?['’]s) next turn unless (?:it|they) Escapes? before then \(DC (\d+)\)\.?$/,
    apply: (plan, match) => {
      plan.grabOnHit = { escapeDc: Number(match[1]), untilNextTurn: true };
    },
  },
  {
    // #1345: Daeodon / Rhinoceros Charge -- a save after a hit, with an
    // optional shove, ending in Prone; capped by the target's size.
    id: "post-hit-save",
    // #2379: "struck" / "hit" (the save follows a hit) or "damaged" (Thundering Charge: only a Strike that dealt damage); the effect is
    // Prone (with an optional shove) or a valued condition with an optional duration (Slowed 1 for 1 round, Stunned 1).
    re: new RegExp(
      "^An? (Tiny|Small|Medium|Large|Huge|Gargantuan) or smaller creature (struck|hit|damaged) by this attack must succeed at an? @Check\\[(reflex|fortitude|will)\\|dc:(\\d+)[^\\]]*\\] save or be " +
        "(?:automatically Shoved back (\\d+) feet and )?" +
        `(?:knocked Prone(?: by the force of the blow)?|(${POST_HIT_CONDITIONS.join("|")}) (\\d+)(?: for (\\d+) (round|minute)s?)?)\\.?$`,
      "i",
    ),
    apply: (plan, match) => {
      const slug = match[6] ? match[6].toLowerCase() : "prone";
      const condition = { slug };
      if (match[7]) condition.value = Number(match[7]);
      if (match[8]) condition.durationSeconds = Number(match[8]) * (match[9].toLowerCase() === "minute" ? 60 : 6);
      plan.postHitSave = {
        save: match[3].toLowerCase(),
        dc: Number(match[4]),
        maxSize: SIZE_WORDS[match[1].toLowerCase()],
        shoveFeet: match[5] ? Number(match[5]) : null,
        conditions: [condition],
        when: match[2].toLowerCase() === "damaged" ? "damaged" : "hit",
      };
    },
  },
  {
    // #1038: Skittering Assault (gogiteth) -- one Strike per Stride, each at
    // a different creature, the multiple attack penalty applied only after
    // all of them. #1408: the `perStride` special case of plan.strideStrikes.
    id: "stride-strike-each",
    re: /^Once per Stride, (?:it|they|he|she) can (?:attempt|make) an? ([a-z]+) Strike against a creature in (?:its|their|his|her) reach at any point during the Stride; (?:it|they|he|she) must make each attack against a different creature, but (?:it|they|he|she) (?:doesn['’]t|does not|don['’]t|do not) apply (?:its|their|his|her) multiple attack penalty until after making all (?:its|their|his|her) Strikes\.?$/,
    apply: (plan, match) => {
      plan.strideStrikes = { limb: match[1].toLowerCase(), maxStrikes: null, mapRule: "deferredIncrease", perStride: true, endsOnCritFailure: false };
    },
  },
  {
    id: "stride-strike-crit-fail-ends",
    re: /^If any of the Strikes result in a critical failure, [\w'’ -]+? ends\.?$/,
    apply: (plan) => {
      plan.strideStrikes.endsOnCritFailure = true;
    },
  },
  {
    // #1408: "It can make up to four claw Strikes at any point during this
    // movement, each against a different target." after a plain movement.
    id: "move-strikes-up-to",
    re: MOVE_STRIKES_SENTENCE,
    apply: (plan, match, ctx) => {
      plan.strideStrikes = { limb: strikeLimbOf(match.groups.limb), maxStrikes: STRIKE_COUNTS[match.groups.count], mapRule: null, perStride: false, endsOnCritFailure: false };
      ctx.distinct = !!(match.groups.diffA || match.groups.diffB);
    },
  },
  {
    id: "move-strikes-different-target",
    re: /^Each Strike must target a different (?:creature|target)\.?$/,
    apply: (plan, match, ctx) => {
      ctx.distinct = true;
    },
  },
  {
    // #1408: Mauling Rush, Flying Fists, Rolling Assault, Aerial Attack,
    // Rampaging Strikes, Tear Them Down!: "These attacks count toward the
    // X's multiple attack penalty, but the (multiple attack) penalty doesn't
    // increase until after X makes all of its attacks / X is complete."
    id: "move-map-deferred",
    re: /^(?:These|The|Each) attacks? counts? toward [\w'’ -]+? multiple attack penalty(?: normally)?, but the (?:multiple attack )?penalty (?:doesn['’]t|does not) increase until after (?:[\w'’! -]+? makes? all (?:of )?(?:the|its|his|her|their) attacks|[\w'’! -]+? is complete)\.?$/,
    apply: (plan) => {
      plan.strideStrikes.mapRule = "deferredIncrease";
    },
  },
  {
    // #1898 (Heads Will Roll!, reviewed text only): "The dragon's multiple attack penalty doesn't increase
    // until all Strikes are made."
    id: "move-map-deferred-all-strikes",
    reviewedIds: ["heads-will-roll"],
    re: /^The [\w'’ -]+?['’]s multiple attack penalty (?:doesn['’]t|does not) increase until all Strikes are made\.?$/,
    apply: (plan) => {
      plan.strideStrikes.mapRule = "deferredIncrease";
    },
  },
  {
    // #1898 (Flying Leap): "Both attacks count toward the disciple's multiple attack penalty, but the penalty
    // doesn't increase until after both Strikes."
    id: "move-map-deferred-both-strikes",
    reviewedIds: ["flying-leap"],
    re: /^Both attacks count toward the [\w'’ -]+?['’]s multiple attack penalty, but the penalty (?:doesn['’]t|does not) increase until after both Strikes\.?$/,
    apply: (plan, match, ctx) => {
      plan.strideStrikes.mapRule = "deferredIncrease";
      ctx.mapBoth = true;
    },
  },
  {
    // #1898 (Flying Leap): the precision rider, only with the mover above the target (token elevation).
    id: "move-bonus-damage-above",
    reviewedIds: ["flying-leap"],
    needsStrikes: true,
    re: /^These Strikes deal an additional (\d+d\d+) precision damage if the [\w'’ -]+? is above the target\.?$/,
    apply: (plan, match) => {
      plan.strideStrikes.bonusDamage = { dice: match[1], precision: true, whenAbove: true };
    },
  },
  {
    // #1898/#2317 (Rocketing Strafe): the slide-pistol alternative is the plan's `pistolOption`; its Strike, round and
    // Interact are rocketing-strafe-pistol.mjs's. The +2d6 and the normal MAP are the next sentence's, copied there.
    id: "move-forgo-pistol-option",
    reviewedIds: ["rocketing-strafe"],
    needsStrikes: true,
    re: /^The [\w'’ -]+? can forgo the melee Strikes to instead make one slide pistol Strike at any point during that movement and Interact to select the next loaded chamber of their slide pistol; they can do these in either order\.?$/,
    apply: (plan) => {
      plan.strideStrikes.pistolOption = { limb: "slide pistol", maxStrikes: 1, mapRule: "normal", bonusDamage: null, ranged: true };
    },
  },
  {
    // #1898 (Rocketing Strafe): "Any Strike made as part of a Rocketing Strafe deals an additional 2d6 damage and
    // takes the normal multiple attack penalty."
    id: "move-bonus-damage-normal-map",
    reviewedIds: ["rocketing-strafe"],
    needsStrikes: true,
    re: /^Any Strike made as part of [\w'’! -]+? deals an additional (\d+d\d+) damage and takes the normal multiple attack penalty\.?$/,
    apply: (plan, match) => {
      plan.strideStrikes.bonusDamage = { dice: match[1], precision: false, whenAbove: false };
      plan.strideStrikes.mapRule = "normal";
      // #2317: "Any Strike made as part of a Rocketing Strafe", the pistol Strike included.
      if (plan.strideStrikes.pistolOption) plan.strideStrikes.pistolOption.bonusDamage = { ...plan.strideStrikes.bonusDamage };
    },
  },
  {
    // #1898 (Darting Flurry): "His multiple attack penalty increases only after both attacks."
    id: "move-map-increases-after-both",
    reviewedIds: ["darting-flurry"],
    re: /^(?:His|Her|Its|Their) multiple attack penalty increases only after both attacks\.?$/,
    apply: (plan, match, ctx) => {
      plan.strideStrikes.mapRule = "deferredIncrease";
      ctx.mapBoth = true;
    },
  },
  {
    // #1408: Slashing Surge's "The multiple attack penalty doesn't increase
    // until after both attacks." (only meaningful for exactly two Strikes).
    id: "move-map-deferred-both",
    re: /^The multiple attack penalty (?:doesn['’]t|does not) increase until after both attacks\.?$/,
    apply: (plan, match, ctx) => {
      plan.strideStrikes.mapRule = "deferredIncrease";
      ctx.mapBoth = true;
    },
  },
  {
    // #1408: Flying Strafe, Lumbering Swings: each Strike takes the penalty
    // of the Strikes before it.
    id: "move-map-normal",
    re: /^(?:Each attack takes|The attacks take) the normal multiple attack penalty\.?$/,
    apply: (plan) => {
      plan.strideStrikes.mapRule = "normal";
    },
  },
  {
    // #1408: Whirling Slashes.
    id: "move-map-applies-as-usual",
    re: /^(?:His|Her|Its|Their) multiple attack penalty applies as usual\.?$/,
    apply: (plan) => {
      plan.strideStrikes.mapRule = "normal";
    },
  },
  {
    // #1038: the narwhal "can't Grapple to extend the duration of this grab"
    // -- honored by recordGrab keeping the original expiry.
    id: "no-grapple-extension",
    re: /^(?:The [\w'’ -]+?|It|They) can(?:'|’)t Grapple to extend the duration of this grab\.?$/,
    apply: (plan) => {
      plan.noGrabExtension = true;
    },
  },
]);

const STRIDE_RIDERS = new Set(["stride-strike-crit-fail-ends", "move-strikes-different-target"]);
// #1408: the multiple-attack-penalty sentences fold into an existing Strikes plan, once.
const MAP_RIDERS = new Set(["move-map-deferred", "move-map-deferred-all-strikes", "move-map-deferred-both-strikes", "move-map-increases-after-both", "move-bonus-damage-normal-map", "move-map-deferred-both", "move-map-normal", "move-map-applies-as-usual"]);
const STRIKE_RIDERS = new Set(["charge", "charge-extra-damage", "push-on-hit", "pounce-hidden", "grab-on-hit", "post-hit-save", "demoralize-on-hit"]);

// #1037: path-damage movement. Grounded against the compendium text:
//   Flaming Strafe: "They deal @Damage[6d6[fire]] damage to each creature
//     within 20 feet of each square they move through (@Check[reflex|dc:37|
//     basic] save)."
//   Spine Rake: "Each creature the serpent is adjacent to at any point
//     during its movement takes @Damage[(4d6+8)[slashing]] damage
//     (@Check[reflex|dc:32|basic] save)."
// (the @Damage enricher is flattened to "6d6 fire" before sentence parsing).
const PATH_DAMAGE_SUBJECT = "(?:they|it|he|she|the [\\w'’ -]+?)";
const PATH_DAMAGE_FORMULA = "(?<formula>\\d+d\\d+(?:\\s*[+-]\\s*\\d+)?)\\s+(?<type>[a-z]+)";
const PATH_DAMAGE_SAVE = "\\(@Check\\[(?<save>\\w+)\\|dc:(?<dc>\\d+)\\|basic\\] save\\)";
const PATH_DAMAGE_RADIUS_RE = new RegExp(
  `^${PATH_DAMAGE_SUBJECT} deals? ${PATH_DAMAGE_FORMULA} damage to each creature within (?<feet>\\d+) feet of each square ${PATH_DAMAGE_SUBJECT} moves? through ${PATH_DAMAGE_SAVE}\\.?$`,
  "i",
);
const PATH_DAMAGE_ADJACENT_RE = new RegExp(
  `^Each creature (?:the|this) [\\w'’ -]+? is adjacent to at any point during (?:its|their|his|her) movement takes? ${PATH_DAMAGE_FORMULA} damage ${PATH_DAMAGE_SAVE}\\.?$`,
  "i",
);

/** #1037: one path-damage sentence -> `{ feet: number | "adjacent", save,
 * dc, formula, type }` or null. Only a basic save is recognized (both real
 * wordings are basic); anything else is not a path-damage sentence. */
export function parsePathDamage(sentence) {
  const text = String(sentence ?? "");
  const radius = PATH_DAMAGE_RADIUS_RE.exec(text);
  const adjacent = radius ? null : PATH_DAMAGE_ADJACENT_RE.exec(text);
  const g = (radius ?? adjacent)?.groups;
  if (!g) return null;
  return {
    feet: radius ? Number(g.feet) : "adjacent",
    save: g.save.toLowerCase(),
    dc: Number(g.dc),
    formula: g.formula.replace(/\s+/g, ""),
    type: g.type.toLowerCase(),
  };
}

/** The flavor lead-in before a movement verb ("The phoenix blazes with
 * superheated flame and Flies up to their Speed."), stripped only for an
 * ability that carries a path-damage sentence. */
const PATH_DAMAGE_LEAD_IN = /^(The [a-z'’-]+(?: [a-z'’-]+){0,2}?) [a-z]+s [^.]*? and (?=(?:Strides|Flies|Swims|Burrows|Climbs)\b)/;

const GAP_EPSILON = 1e-9;

/** Per-axis nearest-cell gap, in squares, between two footprints
 * (`{ x, y, width, height }`, pixel top-left, width/height in cells). */
// #4459: a token smaller than a square (0.5, Tiny) still occupies one whole square, so a span rounds up to whole squares (0.5 - 1 left a half-square gap on a creature standing in the cell).
const span = (size) => Math.ceil(size ?? 1);
function footprintGap(a, b, gridSize) {
  const axis = (aPos, aSize, bPos, bSize) => {
    const aMin = aPos / gridSize;
    const bMin = bPos / gridSize;
    return Math.max(aMin - (bMin + (span(bSize) - 1)), bMin - (aMin + (span(aSize) - 1)), 0);
  };
  return { dx: axis(a.x, a.width, b.x, b.width), dy: axis(a.y, a.height, b.y, b.height) };
}

/** #1037: the de-duplicated set of creatures a path-damage movement
 * affects, built from EVERY cell of the path actually walked (`path`: grid
 * cells `{ gx, gy }`, the same array the move executor walks), never the
 * final position alone. The mover's own footprint is placed on each cell;
 * "within N feet" is PF2e RAW distance (every second diagonal counts
 * double, footprint to footprint) and "adjacent" is one square, diagonals
 * included. The mover and defeated creatures are skipped; a `Map` keyed by
 * combatant id yields each creature once however many cells reach it. An
 * empty or malformed path yields []. Never throws on a bad path. */
export function affectedCreaturesAlongPath(combat, mover, path, { feet, gridSize, gridDistanceFt = 5 }) {
  if (!Array.isArray(path) || !path.length || !mover?.token) return [];
  const affected = new Map();
  // #4432: a troop is tested segment by segment (every segment token, not the lead alone) and each caught segment is its own entry (a
  // segment view, one per token), so each saves and takes damage separately on the troop's one HP pool. A non-troop is its own entry.
  const candidates = [...(combat?.combatants ?? [])].filter((c) => c && c.id !== mover.id && c.token && !c.isDefeated).flatMap((c) => {
    const tokens = troopTokens(c);
    return tokens.length > 1 ? tokens.map((t) => ({ key: `${c.id}|${t.id}`, creature: segmentViewOf(c, t) })) : [{ key: c.id, creature: c }];
  });
  for (const cell of path) {
    if (!Number.isFinite(cell?.gx) || !Number.isFinite(cell?.gy)) continue;
    const at = { x: cell.gx * gridSize, y: cell.gy * gridSize, width: mover.token.width ?? 1, height: mover.token.height ?? 1 };
    for (const candidate of candidates) {
      if (affected.has(candidate.key)) continue;
      const { dx, dy } = footprintGap(at, candidate.creature.token, gridSize);
      let inRange;
      if (feet === "adjacent") {
        inRange = Math.max(dx, dy) <= 1 + GAP_EPSILON;
      } else {
        const diagonal = Math.min(dx, dy);
        const straight = Math.max(dx, dy) - diagonal;
        inRange = (straight + diagonal + Math.floor(diagonal / 2)) * gridDistanceFt <= feet + GAP_EPSILON;
      }
      if (inRange) affected.set(candidate.key, candidate.creature);
    }
  }
  return [...affected.values()];
}

/** #1388: advisory enemy/ally tally of a path-damage move's affected
 * creatures. Rules as written, every creature on the path is damaged, so
 * everyone `isEnemy` rejects (allies, neutrals) counts as an ally. */
export function scorePathHits(affected, isEnemy) {
  let enemies = 0;
  let allies = 0;
  for (const creature of affected ?? []) {
    if (isEnemy(creature)) enemies += 1;
    else allies += 1;
  }
  return { enemies, allies };
}

const POST_MOVE_ADJACENT_SENTENCE =
  /^If (?:it|they|he|she|the [\w'’ -]+?) ends? (?:that|the|its|this) (?:Stride|move|movement)[\w ]*? adjacent to at least one (?:other )?creature, [^.]*\.?$/;
const POST_MOVE_SAVE_SENTENCE = /^Each adjacent creature (must succeed at an? @Check\[[^\]]+\][^.]*\.?)$/;

/**
 * #972: Intimidating Display's group -- "If it ends that Stride adjacent to
 * at least one other creature, <flavor>." + "Each adjacent creature must
 * succeed at a @Check[will|dc:21] save or become Frightened 2 (...)." + an
 * optional "The creature is then temporarily immune to X for 1 minute."
 * Consumes the adjacency and save sentences plus the immunity sentence when
 * one follows; the save itself is parsed by #915/#935's parseSaveAbility
 * (the adjacency becomes a 5-foot reach for its shape check), so the
 * outcomes, conditions, durations and immunity are exactly the ones every
 * other save ability gets. Only a fully parsed (`auto`) outcome is accepted.
 * `{ consumedCount, descriptor }` or null (consuming nothing).
 */
function parsePostMoveSaveGroup(item, sentences) {
  if (sentences.length < 2 || !POST_MOVE_ADJACENT_SENTENCE.test(sentences[0])) return null;
  const save = POST_MOVE_SAVE_SENTENCE.exec(sentences[1]);
  if (!save) return null;
  const withImmunity = sentences.length > 2 && /\bimmune\b/i.test(sentences[2]);
  const text = `Each creature within 5 feet ${save[1]}${withImmunity ? ` ${sentences[2]}` : ""}`;
  const descriptor = parseSaveAbility({
    type: "action",
    name: item?.name,
    system: {
      actionType: { value: "action" },
      actions: { value: 1 },
      description: { value: `<p>${text}</p>` },
      traits: item?.system?.traits ?? { value: [] },
    },
  });
  if (!descriptor || descriptor.mode !== "auto") return null;
  return { consumedCount: withImmunity ? 3 : 2, descriptor };
}

const RECHARGE_ROLL = /\[\[\/gmr (\d+d\d+) #Recharge[^\]]*\]\]/;

function plainText(html) {
  return String(html)
    .replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/@UUID\[[^\]]*?\.([^\].]+)\]/g, "$1")
    .replace(/\[\[[^\]]*\]\]\{([^}]*)\}/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitSentences(text) {
  return text
    .split(/(?<=\.)\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function limbList(text) {
  if (!text) return [];
  return text.split(/\s+or\s+/).map((l) => l.trim().toLowerCase()).filter(Boolean);
}

/** The movement modes a verb list names ("Strides, Flies, or Swims"). */
function modesFor(verbsText) {
  const verbs = verbsText.match(new RegExp(VERB, "g")) ?? [];
  return { modes: [...new Set(verbs.map((v) => VERB_MODE[v]))], verbs };
}

function parseMoveSentence(sentence) {
  const actions = MOVE_ACTIONS_SENTENCE.exec(sentence);
  if (actions) {
    return {
      modes: [...new Set([ACTION_MODE[actions.groups.first], ACTION_MODE[actions.groups.second]])],
      speedFactor: 1,
      repeat: 2,
      fixedFeet: null,
      bonusFeet: 0,
      bonusType: null,
      straightLine: false,
      elevationNote: null,
      strike: null,
      jump: false,
    };
  }
  const m = MOVE_SENTENCE.exec(sentence);
  if (!m) return null;
  const g = m.groups;
  let { modes, verbs } = modesFor(g.verbs);
  const jump = verbs.some((v) => JUMP_VERBS.has(v));
  // A jump/Leap's distance must be stated: PF2e's basic Leap is a fixed
  // distance, not a Speed (Breach's "Leaps and makes a Strike").
  if (jump && !g.factor && !g.fixedFeet && !/\bSpeed\b/i.test(sentence)) return null;
  if (jump && verbs.length > 1) return null;
  if (g.modeWord && MODE_WORDS.has(g.modeWord)) {
    // "Flies up to double its fly Speed": the named Speed must belong to
    // one of the verbs' own modes.
    if (!modes.includes(g.modeWord)) return null;
    modes = [g.modeWord];
  }
  const bonus = g.increase ?? g.inlineBonus ?? null;
  const strikeClause = /\bStrike\b/.test(sentence);
  let strike = null;
  if (strikeClause) {
    strike = {
      limbs: g.melee ? [] : limbList(g.limb),
      timing: g.timing && /any point/.test(g.timing) ? "any" : "end",
    };
  }
  return {
    modes,
    speedFactor: g.factor ? FACTOR_WORDS[g.factor] : 1,
    repeat: g.repeat ? REPEAT_WORDS[g.repeat] : 1,
    fixedFeet: g.fixedFeet ? Number(g.fixedFeet) : null,
    bonusFeet: bonus ? Number(bonus) : 0,
    bonusType: g.inlineBonusType ?? (g.increase ? "untyped" : null),
    straightLine: !!g.straight,
    elevationNote: g.elevation ?? null,
    strike,
    strikeDamageBonus: g.strikeBonus ? { amount: Number(g.strikeBonus), type: g.strikeBonusType } : null,
    jump,
  };
}

function baseDescriptor(item, plan, rechargeFormula) {
  const actionType = item.system?.actionType?.value;
  return {
    cost: actionType === "free" ? 0 : (item.system?.actions?.value ?? 1),
    frequency: item.system?.frequency ?? null,
    rechargeFormula,
    plan,
    mode: "auto",
  };
}

/**
 * `parseMovementAbility(item)` -> `null` or
 * `{ cost, frequency, rechargeFormula, mode: "auto", plan }` where `plan` is
 *   `{ kind: "move", modes, speedFactor, repeat, fixedFeet, bonusFeet,
 *      bonusType, straightLine, elevationNote, strike, suppressReactions }`
 *   (`modes`: the movement types the creature may use, e.g. ["land","fly"]
 *   for "Strides or Flies"; `repeat`: separate moves, e.g. 2 for "Strides
 *   twice"; `strike`: `{ limbs, timing: "end"|"any" }` or null), or
 *   `{ kind: "teleport", teleportFeet, suppressReactions }`; a Stride plan
 *   may also carry `strideStrikeChain` (#1388: Dance of Burning War).
 * Never throws.
 */
export function parseMovementAbility(item, { entryFor = null } = {}) {
  try {
    // #1743: a reviewed teleport with extras (Ride the Moonbeams, Forest Step, Shadow Step) is read from the
    // table by the lookup the executor passes in (this parser never imports the table).
    const entry = typeof entryFor === "function" ? entryFor(item) : null;
    if (entry?.teleport) return parseTimedTeleport(item, entry);
    return parseMovementAbilityUnsafe(item);
  } catch {
    return null;
  }
}

/**
 * #1743: the teleport descriptor of a table entry with a `teleport` block. The plan is the ordinary teleport
 * plan plus `extras` (the entry's terrain/light requirements, heal, granted effect and swallowed rule, with its
 * key, moonlight range and effect uuid). The text's action count is not in the hash, so a mismatch disables it.
 * A once-per-round frequency is a one-round recharge (the use count would never be restored); a per-day one
 * stays a frequency.
 */
function parseTimedTeleport(item, entry) {
  if (item?.type !== undefined && item.type !== "action") return null;
  if (item?.system?.actionType?.value !== "action" || item.system?.actions?.value !== entry.cost) return null;
  const f = item.system?.frequency ?? null;
  const perRound = f?.per === "round";
  const plan = {
    kind: "teleport",
    teleportFeet: entry.teleport.feet,
    suppressReactions: false,
    extras: {
      ...entry.teleport.extras,
      entryKey: entry.key,
      ...(entry.teleport.moonlightFeet ? { moonlightFeet: entry.teleport.moonlightFeet } : {}),
      ...(entry.effect?.uuid ? { effectUuid: entry.effect.uuid } : {}),
    },
  };
  const descriptor = baseDescriptor(item, plan, entry.recharge?.formula ?? (perRound ? "1" : null));
  descriptor.frequency = !f || perRound ? null : { ...f, value: f.value ?? f.max };
  return descriptor;
}

/**
 * #1388: Dance of Burning War's Stride/Strike chain. All-or-nothing: the
 * five sentences below must match exactly (flavor, the opening Stride +
 * melee Strike, the repeat-until-miss-or-N clause, the finishing flavor,
 * the shared basic save), else null and the generic parser (which rejects
 * the multi-part @Damage enricher) decides. Returns a descriptor whose plan
 * is a plain Stride plan plus `strideStrikeChain: { maxStrikes, damage:
 * [{ formula, type }], save, dc }` (every other rider null).
 */
const CHAIN_COUNT_WORDS = Object.freeze({ two: 2, three: 3, four: 4 });
function parseStrideStrikeChain(item) {
  if (item?.type !== undefined && item.type !== "action") return null;
  const raw = item?.system?.description?.value;
  if (!raw || typeof raw !== "string") return null;
  if (!/Strikes? during the dance/.test(raw)) return null;
  let damage = null;
  const html = raw
    .replace(/<p>\s*<strong>\s*Frequency\s*<\/strong>[\s\S]*?<\/p>/gi, " ")
    .replace(/<hr\s*\/?>/gi, " ")
    .replace(/<strong>\s*Effect\s*<\/strong>/gi, " ")
    .replace(/@Damage\[((?:[^\[\]|]+\[\w+\],?)+)(?:\|options:([^|\]]*))?\](?:\{[^}]*\})?/g, (_m, parts, tail) => {
      if (parseOptionList(tail) === null) return "@Damage[unparsed]"; // #3636: the optional `|options:` tail is read, a malformed one fails closed
      const parsed = parts.split(",").map((part) => /^(\d+d\d+(?:[+-]\d+)?)\[(\w+)\]$/.exec(part.trim()));
      if (parsed.some((m) => !m)) return "@Damage[unparsed]";
      damage = parsed.map((m) => ({ formula: m[1], type: m[2] }));
      return "DAMAGEPARTS";
    });
  if (!damage || /@(?!Check\[)\w+\[/.test(html) || /\[\[/.test(html)) return null;
  const sentences = splitSentences(plainText(html));
  if (sentences.length !== 5) return null;
  if (!/dance across the battlefield\.$/.test(sentences[0])) return null;
  if (!/^The [\w'\u2019 -]+? Strides, then makes a melee Strike\.$/.test(sentences[1])) return null;
  const repeat = /^If the Strike hits, the \w+ can Stride again and Strike again, repeating this until (?:they|it) (?:have|has) either missed with a Strike or made (?<n>\w+) Strikes total\.$/.exec(sentences[2]);
  const maxStrikes = CHAIN_COUNT_WORDS[repeat?.groups.n];
  if (!maxStrikes) return null;
  if (!/^The \w+ then finishes the dance by calling down [\w ]+ through the cloud of ash\.$/.test(sentences[3])) return null;
  const save = /^Each creature hit by a Strike during the dance takes DAMAGEPARTS with a @Check\[(?<save>\w+)\|dc:(?<dc>\d+)\|basic\] save\.$/.exec(sentences[4]);
  if (!save) return null;
  const move = parseMoveSentence("It Strides");
  if (!move) return null;
  const plan = {
    kind: "move", strikeDamageBonus: null, ...move, suppressReactions: false, charge: null, pushOnHit: null,
    pounceHidden: false, postMoveSave: null, pathDamage: null, grabOnHit: null, strideStrikes: null, postHitSave: null, demoralizeOnHit: null,
    strideStrikeChain: { maxStrikes, damage, save: save.groups.save, dc: Number(save.groups.dc) },
  };
  return baseDescriptor(item, plan, null);
}

function parseMovementAbilityUnsafe(item) {
  // #986: Trample's text has no movement sentence; tried first.
  const trample = parseTrample(item);
  if (trample) return trample;
  // #1388: Dance of Burning War's chain, also self-contained.
  const chain = parseStrideStrikeChain(item);
  if (chain) return chain;
  if (item?.type !== undefined && item.type !== "action") return null;
  const actionType = item?.system?.actionType?.value;
  if (actionType !== undefined && actionType !== "action" && actionType !== "free") return null;
  const raw = item?.system?.description?.value;
  if (!raw || typeof raw !== "string") return null;
  // Requirements/Trigger/Prerequisite gates can't be verified here.
  if (/<strong>\s*(?:Requirements?|Trigger|Prerequisites?)\s*<\/strong>/i.test(raw)) return null;
  if (/\bPrerequisites?\b/.test(raw)) return null;

  // #1898: the reviewed rider texts (hash and action cost both pinned).
  const pinned = REVIEWED_RIDER_HASHES[descriptionHash(raw)] ?? null;
  const reviewed = pinned && item?.system?.actions?.value === pinned.cost ? pinned : null;

  const rechargeFormula = RECHARGE_ROLL.exec(raw)?.[1] ?? null;
  // A free action with no limit would be offered again every decision.
  if (actionType === "free" && !rechargeFormula && !item.system?.frequency) return null;

  let html = raw
    .replace(/<p>\s*<strong>\s*Frequency\s*<\/strong>[\s\S]*?<\/p>/gi, " ")
    .replace(/<hr\s*\/?>/gi, " ")
    .replace(/<strong>\s*Effect\s*<\/strong>/gi, " ");
  // #972: "@Damage[(3d8+6)[piercing]]" in a charge clause reads as "3d8+6
  // piercing"; any sentence that isn't a recognized rider still fails the
  // whole ability below.
  // #3636: the shared pattern also reads an optional `|options:` tail (dropped here; a malformed tail, a formula with inner
  // parentheses or a non-word type leaves the enricher in place, which the any-other-enricher check below rejects).
  html = html.replace(DAMAGE_LINK_PATTERN, (m, formula, type, tail) => {
    const bare = /^\([^()]*\)$/.test(formula) ? formula.slice(1, -1) : formula;
    if (/[()]/.test(bare) || !/^\w+$/.test(type) || parseOptionList(tail) === null) return m;
    return `${bare} ${type}`;
  });
  // #2691 (Terrifying Charge, reviewed texts only): the [[/act demoralize]] enricher reads as "Demoralize", and the two cyclops texts
  // repeat "circumstance bonus to damage" verbatim in the pack.
  if (reviewed?.id === "terrifying-charge") {
    html = html.replace(/\[\[\/act demoralize\]\]/g, "Demoralize").replace(/(circumstance bonus to damage) circumstance bonus to damage/, "$1");
  }
  // Any other enricher (@Damage, @Template) is an effect this grammar
  // doesn't model. @Check is allowed only so the post-move save group
  // below can hand its sentences to the save parser.
  if (/@(?!UUID\[|Check\[)\w+\[/.test(html)) return null;
  if (/\[\[(?!\/gmr \d+d\d+ #Recharge)/.test(html)) return null;
  const sentences = splitSentences(plainText(html));
  if (!sentences.length) return null;
  // #3258: the reviewed Water Sprint text reads only through its own two sentences.
  if (reviewed?.id === "water-sprint") return parseWaterSprint(item, sentences);
  // #1037: a path-damage ability opens with flavor before its movement verb.
  if (sentences.slice(1).some((s) => parsePathDamage(s))) sentences[0] = sentences[0].replace(PATH_DAMAGE_LEAD_IN, "$1 ");

  let plan;
  const ctx = { distinct: false, mapBoth: false, reviewed };
  const teleport = TELEPORT_SENTENCE.exec(sentences[0]);
  if (teleport) {
    plan = {
      kind: "teleport",
      teleportFeet: Number(teleport.groups.upTo ?? teleport.groups.within),
      suppressReactions: false,
    };
  } else {
    let move = parseMoveSentence(sentences[0]);
    let opening = null;
    if (!move) {
      // #1408: the movement and its Strikes in one sentence, after at most a flavor lead-in.
      opening = parseMoveStrikesOpening(sentences[0], reviewed);
      if (!opening && sentences.length > 1 && isFlavorLeadIn(sentences[0])) {
        opening = parseMoveStrikesOpening(sentences[1], reviewed);
        if (opening) sentences.shift();
      }
      move = opening?.move ?? null;
    }
    if (!move) return null;
    plan = { kind: "move", strikeDamageBonus: null, ...move, suppressReactions: false, charge: null, pushOnHit: null, pounceHidden: false, postMoveSave: null, pathDamage: null, grabOnHit: null, strideStrikes: opening?.strideStrikes ?? null, postHitSave: null, demoralizeOnHit: null };
    ctx.distinct = opening?.distinct ?? false;
  }

  const rest = sentences.slice(1);
  for (let i = 0; i < rest.length; i += 1) {
    const sentence = rest[i];
    if (plan.kind === "move") {
      const bonus = BONUS_SENTENCE.exec(sentence);
      if (bonus && !plan.bonusFeet) {
        plan.bonusFeet = Number(bonus.groups.bonus);
        plan.bonusType = bonus.groups.bonusType;
        continue;
      }
      // #1037: the damage dealt to creatures along the path walked.
      const pathDamage = plan.pathDamage === null ? parsePathDamage(sentence) : null;
      if (pathDamage) {
        plan.pathDamage = pathDamage;
        continue;
      }
      // #972: the post-move save is a multi-sentence group.
      const group = plan.postMoveSave === null ? parsePostMoveSaveGroup(item, rest.slice(i)) : null;
      if (group) {
        plan.postMoveSave = group.descriptor;
        i += group.consumedCount - 1;
        continue;
      }
    }
    const conditional = plan.kind === "move" && !plan.strike ? CONDITIONAL_STRIKE_SENTENCE.exec(sentence) : null;
    if (conditional) {
      plan.strike = { limbs: conditional.groups.melee ? [] : limbList(conditional.groups.limb), timing: "end" };
      continue;
    }
    let match = null;
    const rider = RIDER_TABLE.find((r) => (match = r.re.exec(sentence)));
    if (!rider) return null;
    if (rider.id === "recharge" && !rechargeFormula) return null;
    // #1898: a reviewed-text-only step.
    if (rider.reviewedIds && !rider.reviewedIds.includes(ctx.reviewed?.id)) return null;
    // Strike riders need a Strike to ride on. #1898: Flying Leap's Hidden clause rides on the multi-Strike plan (reviewed text only).
    if (STRIKE_RIDERS.has(rider.id) && !(plan.kind === "move" && (plan.strike || (rider.id === "pounce-hidden" && plan.strideStrikes && ctx.reviewed)))) return null;
    if (rider.needsStrikes && !plan.strideStrikes) return null;
    // #1038: the Stride-Strike follow-ups need the Stride-Strike sentence first.
    if (STRIDE_RIDERS.has(rider.id) && !plan.strideStrikes) return null;
    // #1408: the multiple-attack-penalty sentence is stated once; the Strikes sentence only after a plain movement.
    if (MAP_RIDERS.has(rider.id) && (!plan.strideStrikes || plan.strideStrikes.mapRule !== null)) return null;
    if (rider.id === "move-strikes-up-to" && (plan.kind !== "move" || plan.strideStrikes || plan.strike)) return null;
    if (rider.id === "move-strikes-different-target" && (ctx.distinct || plan.strideStrikes.perStride)) return null;
    rider.apply(plan, match, ctx);
  }
  // #1038: a Strike at each Stride is its own executor: no end-of-move Strike,
  // no other move-ending rider, and more than one Stride to put Strikes in.
  // #1408: a whole-movement Strikes plan (`perStride: false`) has no such
  // repeat requirement but needs its multiple-attack-penalty sentence, the
  // different-target requirement and a Stride/Fly/Climb movement.
  if (plan.strideStrikes) {
    const ss = plan.strideStrikes;
    if (plan.strike || plan.postMoveSave || plan.pathDamage) return null;
    if (ss.perStride) {
      if (!(plan.repeat >= 2)) return null;
    } else {
      // #1958 (owner decisions on #1408), each a distinct, narrow case:
      //  - a different-target sentence but no multiple-attack-penalty sentence
      //    (Kongamato, Tamikan Flying Strafe): the normal penalty, as the rules
      //    apply it whenever the text says nothing else;
      //  - a multiple-attack-penalty sentence but no different-target sentence
      //    (Alicorn Aerial Attack): the text never forbids the same creature,
      //    so it may be struck again.
      // Neither sentence (Cleaving Rush) stays unoffered.
      if (ss.mapRule === null) {
        if (!ctx.distinct) return null;
        ss.mapRule = "normal";
      } else if (!ctx.distinct) {
        ss.allowRepeatTarget = true;
      }
      if (plan.jump || !(plan.modes ?? []).every((mode) => STRIKE_MOVE_MODES.has(mode))) return null;
      if (ctx.mapBoth && ss.maxStrikes !== 2) return null;
    }
  }
  // #1038: the no-extension sentence only qualifies a grab this ability makes.
  if (plan.noGrabExtension && !plan.grabOnHit) return null;
  // The post-move save is only executed after a plain move.
  if (plan.postMoveSave && plan.strike) return null;
  // #1037: path damage is executed after a plain move only.
  if (plan.pathDamage && plan.strike) return null;
  // Teleportation never triggers movement reactions (Player Core,
  // teleportation trait) -- the flag is about the move kind only.
  const descriptor = baseDescriptor(item, plan, rechargeFormula);
  // #1898: a reviewed once-per-round ability is a one-round recharge (a spent use count would never be restored).
  const perRound = item.system?.frequency;
  if (reviewed?.perRound && perRound?.per === "round" && perRound.max === 1) {
    descriptor.frequency = null;
    descriptor.rechargeFormula = "1";
  }
  return descriptor;
}

const MODE_LABEL = Object.freeze({ land: "Stride", fly: "Fly", swim: "Swim", burrow: "Burrow", climb: "Climb" });

/**
 * The movement budget, in grid squares, `plan` gives a mover with `speeds`
 * (`{ land, fly, swim, burrow, climb }` in feet, absent/0 = none) -- or
 * null when the mover has no Speed for any of the plan's modes. A Speed
 * bonus applies to each separate move ("Strides twice ... +10-foot bonus to
 * its Speed during these Strides": two Strides of Speed + 10), and each
 * move is floored to whole squares on its own. With several usable modes
 * ("Strides or Flies") the best Speed is used. `mode` is the one chosen.
 */
export function npcMoveBudget(plan, speeds, gridDistanceFt = 5) {
  if (!plan || plan.kind !== "move") return null;
  let best = null;
  for (const mode of plan.modes ?? []) {
    const speed = Number(speeds?.[mode] ?? 0);
    if (!(speed > 0)) continue;
    if (!best || speed > best.speed) best = { mode, speed };
  }
  if (!best) return null;
  const perMoveFeet =
    plan.fixedFeet != null
      ? plan.fixedFeet
      : Math.floor(best.speed * (plan.speedFactor ?? 1)) + (plan.bonusFeet ?? 0);
  const perMoveSquares = Math.floor(perMoveFeet / gridDistanceFt);
  const squares = perMoveSquares * (plan.repeat ?? 1);
  if (squares <= 0) return null;
  return { mode: best.mode, squares, feet: perMoveSquares * gridDistanceFt * (plan.repeat ?? 1) };
}

/**
 * The deterministic one-line description of a parsed movement ability the
 * reasoning model and the GM card see ("Stride twice, +10 ft each, toward
 * Goblin; triggers reactions"). The model never reads the ability's prose.
 */
export function describeNpcMove(plan, { mode = null, feet = null, posture = null, targetName = null, count = null, hits = null, carrying = null, carryAction = false, variant = null } = {}) {
  if (!plan) return "";
  if (plan.kind === "trample") return describeTrample(plan, { count, targetName });
  const who = targetName ?? "the target";
  // #1864: a Strike at a held creature (Punishing Momentum's stinger option).
  if (plan.kind === "heldStrike") {
    const { limb, circumstanceBonus } = plan.heldStrike;
    return `${limb} Strike at ${who}, whom it holds, with a +${circumstanceBonus} circumstance bonus to the attack roll; no movement`;
  }
  if (plan.kind === "teleport") {
    const where = posture === "away-from" ? `away from ${who}` : `next to ${who}`;
    // #1743: the reviewed extras (preconditions, heal, granted Speed) in the description the model sees.
    const x = plan.extras;
    const notes = [];
    if (x?.requireTerrain) notes.push(`from ${x.requireTerrain} terrain to ${x.requireTerrain} terrain`);
    if (x?.requireLight) notes.push(`from dim light or darkness to dim light or darkness`);
    if (x?.moonlightFeet) notes.push(`${x.moonlightFeet} ft in moonlight`);
    if (x?.heal && (variant === "heal" || !x.healAtCost)) notes.push(`heals ${x.heal} HP`);
    if (x?.grantEffect) notes.push("then gains a 25 ft fly Speed until the end of its next turn");
    if (x?.leaveSwallowed) notes.push("swallowed creatures are left behind");
    return `teleport up to ${plan.teleportFeet} ft, ${where}${notes.length ? ` (${notes.join("; ")})` : ""}; no reactions`;
  }
  if (plan.strideStrikeChain) {
    const { maxStrikes, damage, save, dc } = plan.strideStrikeChain;
    const dealt = damage.map((d) => `${d.formula} ${d.type}`).join(" + ");
    // #1564: an adjacent opponent: a first Stride to another square in reach, then the chain.
    const direction = posture === "reposition" ? `circles ${who} (a first Stride that stays in reach)` : `toward ${who}`;
    return `Stride and Strike up to ${maxStrikes} times ${direction}, ending on a miss; ${dealt} to each creature hit (basic ${save[0].toUpperCase()}${save.slice(1)} DC ${dc})`;
  }
  const verb = plan.jump ? "Leap" : (MODE_LABEL[mode] ?? MODE_LABEL[plan.modes?.[0]] ?? "Move");
  const times = plan.repeat === 2 ? " twice" : plan.repeat === 3 ? " three times" : "";
  // #1385: a carry action is "Stride carrying <name>"; any other move of a carrier gets a trailing rider.
  // #1408: a whole-movement Strikes plan names its Strike count and limb up front.
  const multiStrikes = plan.strideStrikes && !plan.strideStrikes.perStride ? plan.strideStrikes : null;
  const strikesText = multiStrikes ? ` and ${multiStrikes.ranged ? `make one ${multiStrikes.limb} Strike` : `Strike up to ${multiStrikes.maxStrikes} targets with ${multiStrikes.strikes ? multiStrikes.strikes.join(", then ") : multiStrikes.limb ?? "melee"}`}` : "";
  const parts = [`${verb}${times}${strikesText}${carrying && carryAction ? ` carrying ${carrying}` : ""}`];
  if (feet != null) parts.push(`${feet} ft in all`);
  if (plan.straightLine) parts.push(plan.overWaterOnly ? "straight line over smooth water only" : "straight line"); // #3258
  let direction;
  if (posture === "retreat") direction = `away from ${who}`;
  else if (posture === "hitAndRun") direction = `to ${who}, Strike, then away`;
  else if (posture === "reposition" && plan.strike) direction = `circles ${who} to another square still in reach`; // #2159
  else if (posture === "reposition") direction = `to another square still in reach (circles ${who}, then Strikes)`; // #1564
  else direction = `toward ${who}`;
  let text = `${parts.join(", ")} ${direction}`;
  if (plan.strike && posture !== "hitAndRun") {
    const limb = plan.strike.limbs?.length ? `${plan.strike.limbs.join(" or ")} ` : "";
    text += plan.strike.timing === "any" ? `, ${limb}Strike when in reach` : `, then ${limb}Strike`;
    // #2159: the bonus the reposition is spent for, named on the Strike.
    if (posture === "reposition" && plan.strikeDamageBonus) text += ` with +${plan.strikeDamageBonus.amount} ${plan.strikeDamageBonus.type} damage`;
  }
  text += plan.suppressReactions ? "; no reactions" : "; can trigger reactions";
  // #972: what the riders add, so the model can weigh them.
  const riders = [];
  if (multiStrikes) {
    riders.push(`${multiStrikes.mapRule === "normal" ? "normal MAP" : "MAP rises after all of them"}${multiStrikes.endsOnCritFailure ? "; a critical failure ends it" : ""}`);
  } else if (plan.strideStrikes) {
    riders.push(`up to one ${plan.strideStrikes.limb} Strike per Stride, each at a different creature, MAP applied only after all of them${plan.strideStrikes.endsOnCritFailure ? "; a critical failure ends it" : ""}`);
  }
  if (plan.charge && !plan.charge.extraDamage) {
    const gain = [
      plan.charge.attackBonus ? `+${plan.charge.attackBonus} to hit` : null,
      plan.charge.damageOverride ? `damage ${plan.charge.damageOverride.formula}` : null,
    ].filter(Boolean).join(", ");
    riders.push(`${gain} if it moves ${plan.charge.minFeet}+ ft`);
  }
  if (plan.charge?.extraDamage) riders.push(`+${plan.charge.extraDamage.formula} damage if it moves ${plan.charge.minFeet}+ ft`);
  if (plan.demoralizeOnHit) riders.push("attempts to Demoralize the target on a hit"); // #2691
  if (plan.grabOnHit?.impaled) riders.push(`impales the target on a hit (it stays Grabbed and is carried along${plan.grabOnHit.escapeDc ? `; Escape DC ${plan.grabOnHit.escapeDc}` : ""}${plan.grabOnHit.criticalRestrainedRounds ? `; Restrained ${plan.grabOnHit.criticalRestrainedRounds} round on a critical hit` : ""})`);
  else if (plan.grabOnHit) riders.push(`grabs the target on a hit until its next turn (Escape DC ${plan.grabOnHit.escapeDc})`);
  if (plan.pushOnHit) riders.push(`pushes the target ${plan.pushOnHit.feet} ft on a hit`);
  if (plan.dive) riders.push(`a dive: forward ${plan.dive.forwardFeet}+ ft and down ${plan.dive.descendFeet}+ ft, claw an enemy its size or smaller; on a hit a free ${plan.dive.onHit.default === "grab" ? "Grab" : "Prone"} or ${plan.dive.onHit.alternative === "prone" ? "Prone" : "Grab"}`); // #2397
  if (plan.strikeDamageBonus && !(posture === "reposition" && plan.strike)) riders.push(`+${plan.strikeDamageBonus.amount} damage on the Strike`);
  // #1898: the multi-Strike bonus damage.
  if (multiStrikes?.bonusDamage) {
    const b = multiStrikes.bonusDamage;
    riders.push(b.whenAbove ? `+${b.dice}${b.precision ? " precision" : ""} damage when above the target` : `+${b.dice}${b.precision ? " precision" : ""} damage on each Strike`);
  }
  if (plan.postHitSave) {
    const { save, dc, shoveFeet, conditions, when } = plan.postHitSave;
    // #2379: the conditions the save risks (Prone; Slowed 1 for 1 round; Stunned 1), and whether the Strike must have dealt damage.
    const risk = (conditions ?? []).map((c) => `${c.slug[0].toUpperCase()}${c.slug.slice(1)}${c.value ? ` ${c.value}` : ""}${c.durationSeconds ? ` for ${c.durationSeconds / 6} round${c.durationSeconds / 6 === 1 ? "" : "s"}` : ""}`).join(" and ");
    riders.push(`${save[0].toUpperCase()}${save.slice(1)} DC ${dc} save on ${when === "damaged" ? "a damaging hit" : "a hit"} or ${shoveFeet ? `shoved ${shoveFeet} ft and ` : ""}${risk}`);
  }
  if (plan.pounceHidden) riders.push("stays hidden until the Strike");
  if (plan.pathDamage) {
    const { feet: reach, formula, type, save, dc } = plan.pathDamage;
    // #1864: reach 0 is a footprint overlap: the creatures whose square it begins in or passes through (enemies only).
    const where = reach === 0 ? "every enemy whose square it begins in or passes through" : reach === "adjacent" ? "every creature it passes adjacent to" : `every creature within ${reach} ft of its path`;
    let rider = `${formula} ${type} to ${where} (basic ${save} DC ${dc})${plan.pathDamage.carryOnFailure ? "; a creature that fails is carried along for the rest of the Stride" : ""}`;
    if (hits) {
      const enemies = hits.enemies ? `${hits.enemies} ${hits.enemies === 1 ? "enemy" : "enemies"}` : "no enemies";
      const allies = hits.allies ? `, ${hits.allies} ${hits.allies === 1 ? "ally" : "allies"}` : "";
      rider += `; ≈${enemies}${allies}`;
    }
    riders.push(rider);
  }
  if (plan.moveSave) {
    // #2380: a reviewed move-through-save row: the save, who it reaches and what a failure risks.
    const e = plan.moveSave.entry;
    const reach = { path: "every creature whose space it enters", adjacent: "every creature adjacent at any point", seen: "every living creature that sees it move", near: `every creature within ${e.setParams?.feet} ft at the end` }[e.set] ?? "each creature it touches";
    const phrase = (c) => `${c.slug[0].toUpperCase()}${c.slug.slice(1)}${c.value ? ` ${c.value}` : ""}`;
    const list = (d) => (d?.conditions ?? []).map(phrase).join(" and ");
    const fail = list(e.degrees.failure);
    const crit = list(e.degrees.criticalFailure);
    const risk = e.strikeDamage ? `damage of its ${e.strikeDamage.limb} Strike (basic)` : fail && crit && fail !== crit ? `${fail} (${crit} on a critical failure)` : fail || (crit ? `${crit} on a critical failure` : "no effect");
    let rider = `${e.save.type[0].toUpperCase()}${e.save.type.slice(1)} DC ${e.save.dc} save for ${reach}: ${risk}`;
    if (hits) {
      const enemies = hits.enemies ? `${hits.enemies} ${hits.enemies === 1 ? "enemy" : "enemies"}` : "no enemies";
      const allies = hits.allies ? `, ${hits.allies} ${hits.allies === 1 ? "ally" : "allies"}` : "";
      rider += `; ≈${enemies}${allies}`;
    }
    riders.push(rider);
  }
  if (plan.postMoveSave) riders.push(`${plan.postMoveSave.save} DC ${plan.postMoveSave.dc} save for adjacent creatures at the end`);
  if (plan.carryVia?.dropAtEnd) riders.push("drops the creature at the end of the movement"); // #1864
  if (plan.thenUse) riders.push(`then uses ${String(plan.thenUse.itemSlug).replace(/-/g, " ")} for free`); // #1591
  if (carrying && !carryAction) riders.push(`carrying ${carrying}`);
  if (riders.length) text += `; ${riders.join("; ")}`;
  return text;
}

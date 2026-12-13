/**
 * #961: a reviewed, hand-written table for reactions the grammar in
 * npc-reaction-triggers.mjs misses (#935/#947's override-table posture). An
 * entry applies only when its `verifiedAgainstSubstring` is literally present
 * in the item's plain-text description, so a creature's variant wording is
 * never silently given the wrong descriptor; the entry then REPLACES the
 * parser's result.
 *
 * `executable: false` entries describe a reaction the module recognizes but
 * has no executor for yet (kept so the audit counts it and the descriptor is
 * ready when its executor lands).
 */
import { stripHtml } from "./npc-reaction-text.mjs";
import { GAZE_FAMILY } from "./npc-aura-linked-abilities.mjs";
import { descriptionHash } from "./npc-prose-table.mjs"; // #1888: Trip Up is pinned by hash (two hazards share its name)

const NO_RIDER = { penalty: null, onHitRetroactivePenalty: null };

// #1646: Petrifying Glance (Basilisk, its variants, five Dracolisks): "the target
// attempts a Fortitude save or is Slowed 1 for 1 minute". An ARRAY entry, one
// element per distinct text (the table is keyed by name); findReactionOverride
// returns the first element whose guard is in the text. The BB Basilisk prose
// trigger is not parsed by the grammar, so every element supplies the trigger.
// The DC comes from each item's inline @Check at execution time; the `visual`
// trait (read from the item) decides whether a blinded target is exempt.
// Reviewed against pf2e 8.5.0 (ten items: DC 20/20/20/23/25 and 26 x5).
const GLANCE_TRIGGER = { kind: "proximityStartTurn", params: { rangeFeet: 30 } };
const GLANCE_EFFECT = {
  shape: "saveCondition",
  params: {
    save: "fortitude",
    failureConditions: [{ slug: "slowed", value: 1, durationSeconds: 60, sourceFamily: GAZE_FAMILY }],
    requiresSightIfVisual: true,
  },
};
const glanceEntry = (verifiedAgainstSubstring) => ({ verifiedAgainstSubstring, trigger: GLANCE_TRIGGER, effect: GLANCE_EFFECT });

// #1402: the seven "after the event" reactions the grammar cannot model on its
// own. Each entry is pinned (`verifiedAgainstSubstring`) to the creature-neutral
// effect text, reviewed against pf2e 8.7.2 (43 items across every bestiary pack;
// see the afterEventReactions section of tests/fixtures/npc-other-reaction-audit.json).
// `effect.params.riders` is read by dungeon-combat's counter-Strike executor:
//   disruptOnCrit  a critical hit disrupts the triggering action (Wrappings Lash)
//   shiftFirst     Step toward the attacker before the Strike (Quill Thrust)
//   noMap          the Strike neither takes nor counts toward the multiple attack penalty
//   noRangePenalty / noRangePenaltyThroughIncrement  no range-increment penalty up to that increment (Vengeful Throw)
//   requireSourceMinFeet  the damage source must be at least this far (Vengeful Throw)
//   targetSource   "damager": the creature that dealt the triggering damage is the target
//   ranged         the Strike is the limb's ranged (thrown) Strike
//   pullFirst      pull the target adjacent to the reactor before the Strike (Deadly Mandibles, #1403)
const TAIL_RETRO = { type: "circumstance", value: -2, target: "triggeringRoll" };
// #1403: "uses an action to Strike or attempt a skill check" is actionInReach. Bog dragons word it
// "makes a Strike or attempts a skill check as part of an attack action" (attackActionOnly).
const TAIL_TRIGGER = { kind: "actionInReach", params: { limb: "tail", strike: true, skillCheck: true, attackActionOnly: false } };
const BOG_TAIL_TRIGGER = { kind: "actionInReach", params: { limb: "tail", strike: true, skillCheck: true, attackActionOnly: true } };
const tailLashEntry = (verifiedAgainstSubstring, penalty = null, trigger = TAIL_TRIGGER) => ({
  verifiedAgainstSubstring,
  trigger,
  effect: { shape: "counterStrike", params: { limb: "tail", penalty, onHitRetroactivePenalty: TAIL_RETRO } },
});
// #1421: Fast Swallow. `limb` is the body part the Grab must be made with (null: any grab).
const fastSwallowEntry = (triggerText, limb) => ({
  verifiedAgainstSubstring: [triggerText, "uses Swallow Whole."],
  trigger: { kind: "reactorGrabs", params: { limb } },
  effect: { shape: "useAbility", params: { ability: "swallowWhole" } },
});
const CRIT_MELEE_HIT = { kind: "reactorHit", params: { crit: true, melee: true, seen: false } };

// #2011: Retaliate (Chakanaj, Tattoo Guardian, Thorn Guardian): "A creature within the guardian's reach attacks its host or
// ward ... The guardian makes a <limb> Strike against the triggering creature." The grammar misses it ("attacks its host");
// the trigger is `allyAttacked` (the host or ward is the guardian's ally and shares its square while bonded, so the
// collector measures reach from the host's square), gated by the bond record (`bondGate`, bond-lifecycle.mjs
// retaliateGate): "bonded" for the Chakanaj (its text requires "Bonded with a Host"), "bond" (bonded or free, the
// attacked creature being the record's ward) for the other two. Riders (read by executeCounterStrikeReaction):
// `onHitDamage` the Thorn Guardian's "additional 2d6 bleed" on a hit (plain bleed damage, NOT persistent: its text is
// @Damage[2d6[bleed]]); `cardNote` the Chakanaj's "the Impersonation ends", which the module has no model of. Pinned by
// text and by descriptionHash; reviewed against pf2e 8.7.2 (tests/fixtures/bond-lifecycle-slice.json).
function retaliateEntry(hash, substring, limb, bondGate, riders = null) {
  return {
    descriptionHash: hash,
    verifiedAgainstSubstring: substring,
    trigger: { kind: "allyAttacked", params: { limb, rangeFeet: null, bondGate } },
    effect: { shape: "counterStrike", params: { limb, ...NO_RIDER, ...(riders ? { riders } : {}) } },
  };
}

export const NPC_REACTION_OVERRIDES = new Map([
  // #2011: Retaliate (see retaliateEntry above).
  [
    "retaliate",
    [
      retaliateEntry("1cc2f8205abf64", "makes a leg Strike against the triggering creature", "leg", "bonded", { cardNote: "Impersonating ends if the chakanaj was Impersonating clothing (not modelled: resolve it by hand)." }),
      retaliateEntry("183b1f81b195c0", "makes an ink blade Strike against the triggering creature", "ink blade", "bond"),
      retaliateEntry("1393f531e5c7a7", "makes a briar Strike against the triggering creature", "briar", "bond", { onHitDamage: { formula: "2d6", type: "bleed" } }),
    ],
  ],
  // Warg (Bestiary 1): the item is one prose sentence with no Trigger/Effect
  // blocks -- "When a creature within the reach of the warg's bite attacks one
  // of its allies, the warg can spend its reaction to make a jaws Strike
  // against that creature." Reviewed against pf2e 8.5.0 bestiary-1.
  [
    "avenging bite",
    {
      verifiedAgainstSubstring: "attacks one of its allies, the warg can spend its reaction to make a jaws Strike against that creature",
      trigger: { kind: "allyAttacked", params: { limb: "jaws", rangeFeet: null } },
      effect: { shape: "counterStrike", params: { limb: "jaws", ...NO_RIDER } },
    },
  ],
  // #1888: Trip Up (gimmerling / Werendegar): a Reflex save whose degrees mix damage WITH a
  // condition (Off-Guard, and Prone on a critical failure), neither of which #915's no-damage
  // save parser nor the counterStrike shape covers. The trigger is compound (a critically failed
  // melee attack on the reactor OR moving into its aura): `critFail` and `aura` are the two
  // halves, emitted from different seams. An ARRAY entry pinned by `descriptionHash`, not by
  // name/substring alone: two pfs-season-1 hazards, Ankle Trap (1-2) and (3-4), carry an item
  // also named "Trip Up" with "must attempt a" in it. Reviewed against pf2e 8.7.2: Gimmerling
  // (Reflex DC 32, 2d10 bludgeoning, Treacherous Aura 15 feet) and Werendegar (DC 44, 3d10,
  // Thorny Aura 15 feet). The DC and dice are read from the item text when it runs.
  [
    "trip up",
    [
      tripUpEntry("19011c8e465edb"),
      tripUpEntry("000e5e64b53ea0"),
    ],
  ],
  // #1893: Savage (Bloom/Barbtongued Wyvern, Minognos-Ushad, Bloodwing, Wyvern) and Tear Flesh (Barnacle Ghoul): a
  // creature the reactor holds critically fails a skill check to Escape, and the reactor makes a stinger (claw)
  // Strike at it. The grammar has no Escape trigger, so each element supplies it. Reviewed against pf2e 8.7.2: four
  // distinct Savage reaction texts (the shark and megalodon Savage items are actions with other text and never
  // match) and one Tear Flesh. Only the Wyvern's text also covers Restrained. The creature must be held by the
  // reactor itself (collectEscapeCritFailOptions reads the grab record), and an Escape by an unarmed attack roll is
  // not a skill check, so it is never offered.
  [
    "savage",
    [
      escapeEntry("16d859475a3952", "The wyvern makes a stinger Strike against the triggering creature", "stinger", ["grabbed"]),
      escapeEntry("1898de4b39047a", "Minognos-Ushad makes a stinger Strike against the triggering creature", "stinger", ["grabbed"]),
      escapeEntry("180ba67c3b8ed1", "The wyvern makes a stinger Strike against the triggering creature", "stinger", ["grabbed", "restrained"]),
      escapeEntry("049e55f869d466", "Bloodwing makes a stinger Strike against the triggering creature", "stinger", ["grabbed"]),
    ],
  ],
  // #2312: Toss, two Quest for the Frozen Flame bison, pinned by descriptionHash (both items are named Toss; reviewed against pf2e 8.7.2).
  // The Long-horned Bison Shoves a creature that ends its movement within reach of its horn Strike (horn reach, not adjacency:
  // `reach` makes the proximity collector use the limb's reach). The Beheaded Bison, after its own horn Strike that dealt damage,
  // rolls Athletics against the target's Fortitude DC and on a success moves it to another space within its horns' reach.
  [
    "toss",
    [
      {
        descriptionHash: "0d1690696af904",
        verifiedAgainstSubstring: "Shove the triggering creature with its horns",
        trigger: { kind: "proximityEndTurn", params: { limb: "horn", reach: true } },
        effect: { shape: "shoveReaction", params: { limb: "horn" } },
      },
      {
        descriptionHash: "000ce1b01508c9",
        verifiedAgainstSubstring: "tosses its head",
        trigger: { kind: "ownStrikeHit", params: { limb: "horn", requiresDamage: true } },
        effect: { shape: "tossMove", params: { limb: "horn" } },
      },
    ],
  ],
  // #1898: Opportune Dodge (Daemonic Rumormonger): a creature critically fails a Strike against the reactor, which
  // Strides up to 20 feet and can Strike at any point during it; "this Strike counts toward the multiple attack
  // penalty on his next turn" is carried by an actor flag. Pinned by descriptionHash (reviewed against pf2e 8.7.2:
  // one item, the Rumormonger's). The trigger covers any Strike (melee or ranged), so `melee` is false.
  [
    "opportune dodge",
    {
      descriptionHash: "14d3fa01f676c6",
      verifiedAgainstSubstring: "Strides up to 20 feet and can Strike at any point during this movement; this Strike counts toward the multiple attack penalty on his next turn",
      trigger: { kind: "attackedInReach", params: { limb: null, melee: false, targetsReactor: true, rangeFeet: null, critFail: true } },
      effect: { shape: "strideStrike", params: { maxFeet: 20, maxStrikes: 1, carryMap: true } },
    },
  ],
  ["tear flesh", escapeEntry("198c6539078429", "The barnacle ghoul makes a claw Strike against the triggering creature", "claw", ["grabbed"])],
  [
    "petrifying glance",
    [
      glanceEntry("If it fails, it's Slowed 1 for 1 minute as its body slowly stiffens"),
      glanceEntry("If it fails, it becomes Slowed 1 for 1 minute as its body stiffens"),
      glanceEntry("it gains the Slowed 1 condition for 1 minute as its body slowly stiffens"),
    ],
  ],
  // Retaliating Strike (carnivorous blob): the pseudopod Strike goes to the adjacent
  // creature that dealt the damage, else any adjacent target.
  [
    "retaliating strike",
    {
      verifiedAgainstSubstring:
        "makes a pseudopod Strike against an adjacent target. If an adjacent creature dealt the triggering damage, that creature is the target of this Retaliating Strike",
      trigger: { kind: "reactorDamaged", params: { minDistanceFeet: null } },
      effect: { shape: "counterStrike", params: { limb: "pseudopod", ...NO_RIDER, riders: { targetSource: "damager" } } },
    },
  ],
  // Vengeful Throw (sedacthy marauder): "takes damage from a creature 20 feet or
  // further away" -> a ranged spear Strike at the damager, no range-increment
  // penalty within the second increment.
  [
    "vengeful throw",
    {
      verifiedAgainstSubstring:
        "makes a ranged spear Strike against the triggering creature. This attack doesn't take a range increment penalty if the target is within the second range increment",
      trigger: { kind: "reactorDamaged", params: { minDistanceFeet: 20 } },
      effect: {
        shape: "counterStrike",
        params: {
          limb: "spear",
          ...NO_RIDER,
          riders: { targetSource: "damager", requireSourceMinFeet: 20, noRangePenalty: true, noRangePenaltyThroughIncrement: 2, ranged: true },
        },
      },
    },
  ],
  // Wrappings Lash (morrigna): a critical hit disrupts the triggering action.
  [
    "wrappings lash",
    {
      verifiedAgainstSubstring: "makes a web wrappings Strike against the triggering creature. If the strike is a critical hit, the triggering action is disrupted",
      trigger: { kind: "actionInReach", params: { limb: "web wrappings", strike: true, skillCheck: true, attackActionOnly: false } },
      effect: { shape: "counterStrike", params: { limb: "web wrappings", ...NO_RIDER, riders: { disruptOnCrit: true } } },
    },
  ],
  // Tail Lash: the grammar parses the dragon wording ("Strikes with its tail at the
  // triggering creature at a -2 penalty"); these are the drake / Ahrkinos / Bun /
  // Venexus's chosen ("attempts to Strike the triggering creature with its tail") and
  // Bog dragon ("Strikes with their tail ... with a -2 penalty") wordings.
  [
    "tail lash",
    [
      tailLashEntry("attempts to Strike the triggering creature with its tail. If it hits, the creature takes a -2 circumstance penalty to the triggering roll"),
      tailLashEntry("attempts to Strike the triggering creature with his tail. If he hits, the creature takes a -2 circumstance penalty to the triggering roll"),
      tailLashEntry("attempts to Strike the triggering creature with their tail. If it hits, the target takes a \u20132 circumstance penalty to the triggering roll"),
      tailLashEntry("attempts to Strike the triggering creature with their tail. If it hits, the creature takes a -2 circumstance penalty to the triggering roll"),
      tailLashEntry("Strikes with their tail at the triggering creature with a \u20132 penalty. If the Strike hits, the creature takes a \u20132 circumstance penalty to the triggering roll", -2, BOG_TAIL_TRIGGER),
    ],
  ],
  // Deadly Mandibles (giant mantis): when it Grabs a creature with its leg it pulls the creature
  // adjacent, then Strikes with its mandibles.
  [
    "deadly mandibles",
    {
      verifiedAgainstSubstring: "pulls the creature adjacent to it, then makes a mandibles Strike against the creature",
      trigger: { kind: "reactorGrabs", params: { limb: "leg" } },
      effect: { shape: "counterStrike", params: { limb: "mandibles", ...NO_RIDER, riders: { pullFirst: true } } },
    },
  ],
  // Fast Swallow (#1421): "<self> Grabs a creature[ with/in its jaws]" -> "<self> uses Swallow Whole".
  // Reviewed against pf2e 8.7.2 (23 items; 22 are this plain shape). Each wording is pinned by its trigger
  // phrase plus the closing "uses Swallow Whole." (the creature name between them varies). The Gluttonworm's
  // "...or a creature fails a Reflex save against a Gulping Charge" matches none of them and stays unoffered.
  [
    "fast swallow",
    [
      fastSwallowEntry("Grabs a creature Effect", null),
      fastSwallowEntry("Grabs a creature. Effect", null),
      fastSwallowEntry("Grabs a creature with its jaws Effect", "jaws"),
      fastSwallowEntry("Grabs a creature with its jaws. Effect", "jaws"),
      fastSwallowEntry("Grabs a creature with their jaws Effect", "jaws"),
      fastSwallowEntry("Grabs a creature with his jaws Effect", "jaws"),
      fastSwallowEntry("Grabs a creature in its jaws Effect", "jaws"),
      fastSwallowEntry("Grabs a creature with their maw Effect", "maw"),
    ],
  ],
  // Quill Thrust (peluda): shifts position, then a quill Strike outside the MAP.
  [
    "quill thrust",
    {
      verifiedAgainstSubstring:
        "shifts their position and makes a quill Strike against the attacking creature. This Strike doesn't count toward the peluda's multiple attack penalty, and the peluda's multiple attack penalty doesn't apply to this Strike",
      trigger: { kind: "attackedInReach", params: { limb: null, melee: true, targetsReactor: true, rangeFeet: 10 } },
      effect: { shape: "counterStrike", params: { limb: "quill", ...NO_RIDER, riders: { shiftFirst: true, noMap: true } } },
    },
  ],
  // Boiling Blood (cinder dragons) and Hell's Sting (diabolic dragons): a critical melee
  // hit on the dragon -> a basic save for the attacker. The DC and dice differ per
  // creature (inline @Check / @Damage) and are read from the item when it runs.
  [
    "boiling blood",
    {
      verifiedAgainstSubstring: "superheated blood spills onto the attacker",
      trigger: CRIT_MELEE_HIT,
      effect: { shape: "saveDamage", params: { save: "reflex", damageType: "fire", holyWorse: false } },
    },
  ],
  [
    "hell's sting",
    {
      verifiedAgainstSubstring: "Holy creatures use an outcome one degree of success worse than they roll on their saving throw",
      trigger: CRIT_MELEE_HIT,
      effect: { shape: "saveDamage", params: { save: "will", damageType: "mental", holyWorse: true } },
    },
  ],
]);

/** #1888: one reviewed Trip Up element, pinned by the hash of the item's plain-text description. */
function tripUpEntry(hash) {
  return {
    descriptionHash: hash,
    verifiedAgainstSubstring: "must attempt a",
    trigger: { kind: "attackedInReach", params: { limb: null, melee: true, targetsReactor: true, rangeFeet: null, critFail: true, aura: true } },
    effect: { shape: "saveEffectWithDamage", params: { save: "reflex" } },
  };
}

/** #1893: one reviewed escape-critical-failure element, pinned by the hash of the item's plain-text description. */
function escapeEntry(hash, substring, limb, conditions) {
  return {
    descriptionHash: hash,
    verifiedAgainstSubstring: substring,
    trigger: { kind: "escapeCritFail", params: { limb, conditions } },
    effect: { shape: "counterStrike", params: { limb, ...NO_RIDER } },
  };
}

/** The override for `item`, or null. */
export function findReactionOverride(item) {
  const key = String(item?.name ?? "").trim().toLowerCase();
  const entry = NPC_REACTION_OVERRIDES.get(key);
  if (!entry) return null;
  const text = stripHtml(item?.system?.description?.value);
  // An entry may be one object or an array (one element per distinct text).
  for (const candidate of Array.isArray(entry) ? entry : [entry]) {
    // A pin may be one substring or a list that must ALL be present (#1421: Fast Swallow's wording is
    // split by the creature's name).
    const pins = [].concat(candidate.verifiedAgainstSubstring);
    if (!pins.every((pin) => text.includes(pin))) continue;
    // #1888: an element may also pin the description's hash (descriptionHash of the raw html).
    if (candidate.descriptionHash && candidate.descriptionHash !== descriptionHash(item?.system?.description?.value)) continue;
    return candidate;
  }
  return null;
}

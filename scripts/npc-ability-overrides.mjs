/**
 * #935: the reviewed per-ability override table -- the ONLY way a
 * hand-written outcome enters the NPC save-ability pipeline
 * (npc-ability-parse.mjs). An entry is for a real ability the grammar
 * misreads or can't read; it supplies the outcome fields of the descriptor
 * (`degrees`, `immuneSeconds`, `targetFilter`, and `shape` when the
 * grammar's is wrong), while the save, DC, traits, action cost, frequency
 * and recharge still come from the item's own enrichers, so the same entry
 * serves every creature carrying the ability.
 *
 * An entry applies only while the item still reads as it did when it was
 * reviewed: its name matches and every `verifiedText` string is still
 * present in the item's plain text (condition links rendered as their
 * labels, so compiled-pack ids and raw source names compare alike). A
 * changed compendium text disables the entry at runtime (the grammar's
 * result applies) and fails tests/npc-ability-overrides.test.mjs, so it is
 * re-reviewed rather than silently serving a stale outcome.
 *
 * Pure data plus a matcher; no Foundry API surface.
 */

import { saveOverrideFor } from "./npc-save-overrides-table.mjs"; // #1613

const degree = (conditions = [], { none = false, immuneSeconds = null, effects = null, gmNote = null } = {}) => ({
  none,
  conditions,
  penalties: [],
  immuneSeconds,
  ...(effects ? { effects } : {}),
  ...(gmNote ? { gmNote } : {}),
});

/** #1103: the exposure outcome kind (the reviewed table in
 * data/npc-afflictions.json defines the affliction itself). */
const expose = (affliction) => ({ kind: "expose", affliction, source: "table", saveOnExposure: true });
const cond = (slug, value = null) => ({ slug, value, durationSeconds: null });

/** #1096: Curse of Darkness's failure outcome -- an unlimited curse that
 * grants Light Blindness (glossary id verified in pf2e's
 * bestiary-ability-glossary-srd pack), washes the token to grayscale, and is
 * unremovable short of Wish on a caligni. */
const CURSE_OF_DARKNESS = Object.freeze({
  kind: "traitCurse",
  grantsItem: { uuid: "Compendium.pf2e.bestiary-ability-glossary-srd.Item.I0HYG0ctCLP5JRsW", name: "Light Blindness" },
  tokenFilter: "grayscale",
  durationSeconds: null,
  wishIfTargetTrait: "caligni",
});

/** #1610: the environmental half of Corrupt Water, left to the GM. */
const CORRUPT_WATER_NOTE =
  "Corrupt Water: 10 cubic feet of liquid within 90 feet is permanently befouled (undrinkable, can't support water-breathing life); apply to the environment by hand.";

export const NPC_ABILITY_OVERRIDES = Object.freeze([
  {
    name: "Corrupt Water",
    save: "will",
    // The four Black Dragons (Adult / Ancient, each with a Spellcaster
    // variant), Scarhorn and Ilthuliak: one shared text, so one entry. Reviewer
    // notes (#1610, owner-approved design):
    // - the DC is read from each item's own @Check (28, 31, 35 or 41), so the
    //   verified strings stop short of it; once per day is the item's own
    //   frequency;
    // - the grammar reads "within 90 feet" as a single-target range, but the
    //   ability reaches every creature: the shape is overridden to a 90-ft
    //   emanation, enemies only (specifier's call; the GM can add others by
    //   hand);
    // - a creature with no at-risk item (a liquid magic or alchemical item of
    //   lower level than the dragon) makes no save (targetFilter);
    // - a failed save does NOT destroy anything by itself: it queues the
    //   creature's at-risk items for the GM's confirmation dialog, and only
    //   ticked items are deleted. A whole stack is destroyed, and items in
    //   containers count as in the creature's possession;
    // - the befouled 10 cubic feet of liquid is environmental, so it is a GM
    //   note, not modeled. Liquids in a creature's body are never touched.
    verifiedText: [
      "permanently befouls 10 cubic feet of liquid within 90 feet",
      "destroys liquid magic or alchemical items if they're of a lower level than the dragon",
      "save to protect liquids in its possession",
      "doesn't affect liquids in a creature's body",
    ],
    descriptor: {
      shape: { areaType: "emanation", distanceFeet: 90 },
      affectsAllies: false,
      targetFilter: { excludeTraits: [], excludeNames: [], livingOnly: false, requiresAtRiskLiquids: true },
      degrees: {
        criticalSuccess: degree([], { none: true }),
        success: degree([], { none: true }),
        failure: degree([], { effects: [{ kind: "destroyLiquids" }], gmNote: CORRUPT_WATER_NOTE }),
        criticalFailure: degree([], { effects: [{ kind: "destroyLiquids" }], gmNote: CORRUPT_WATER_NOTE }),
      },
    },
  },
  {
    name: "Steal Knowledge",
    save: "will",
    // Whisper Dragon, Young/Adult/Ancient and their Spellcaster variants (Monster
    // Core 2). Reviewer note: the DC is read from each item's own @Check (23,
    // 28 or 35), so the verified strings stop short of it. "Choosing a skill to
    // affect" is modeled as the target's highest-modifier core skill (owner
    // decision, #1609; Lore skills excluded, ties alphabetical). Failure is a
    // -1 status penalty to that skill on the target and a +1 status bonus on
    // the dragon for 1 minute; critical failure is -2/+2 (the text uses the
    // en-dash minus sign). The pair is removed together if either effect is
    // deleted early (specifier's call). Range (60 feet) is the item's.
    verifiedText: [
      "choosing a skill to affect.",
      "Success The creature is unaffected.",
      "Failure For the next minute, the creature takes a \u20131 status penalty to checks using that skill, and the dragon gets a +1 status bonus to using that skill.",
      "Critical Failure As failure, but the penalty is \u20132 and the bonus is +2.",
    ],
    descriptor: {
      degrees: {
        criticalSuccess: degree([], { none: true }),
        success: degree([], { none: true }),
        failure: degree([], { effects: [{ kind: "chosenSkillPair", pick: "targetHighest", magnitude: 1, durationSeconds: 60 }] }),
        criticalFailure: degree([], { effects: [{ kind: "chosenSkillPair", pick: "targetHighest", magnitude: 2, durationSeconds: 60 }] }),
      },
    },
  },
  {
    name: "Unveil Secret",
    save: "will",
    // Whisper Dragon, Adult and Ancient, each with a Spellcaster variant
    // (Monster Core 2): one shared text, so one entry. Reviewer notes (#1612,
    // owner-approved design):
    // - the DC (30 or 37) is read from each item's own @Check, so the verified
    //   strings stop short of it; two actions, within 60 feet (the item's own);
    // - a failure and a critical failure both apply (the text has no degree
    //   blocks): Frightened 1 for 1 minute plus the module's "Unveil Secret"
    //   marker effect; a success and a critical success do nothing;
    // - "can't reduce their frightened condition" is enforced by the marker:
    //   a lowered value, the module's own end-of-turn decay (#943) and a
    //   non-GM deletion of Frightened are blocked while it lives; raising is
    //   allowed. Collateral: a counteract or a player removing Frightened by
    //   hand is blocked too (a plain deletion cannot be told from a reduction
    //   to 0); a GM is never blocked, and deleting the marker effect lifts
    //   the lock;
    // - the reveal reaction rides the Check.roll wrapper: an AI dragon reveals
    //   on the creature's first attack roll or saving throw (never on a skill
    //   or Perception check), a person-controlled dragon gets a Reveal/Hold
    //   prompt (a timeout is Hold). The check is rolled twice, the LOWER result
    //   applies, the dragon's reaction is spent and the marker ends. A roll that
    //   already has another reroll decision (Cat's Luck, Shift Fate, Distracting
    //   Frolic, Rewrite Fate) is not also revealed.
    verifiedText: [
      "The dragon delves into the mind of a creature within 60 feet to scour for secrets, learning something the creature would find embarrassing or shameful unless they succeed",
      "The target becomes Frightened 1 and can't reduce their frightened condition for 1 minute or until the dragon reveals the secret.",
      "As a reaction when the affected creature attempts a check, the dragon can reveal their secret to discomfit them, requiring them to roll twice and take the lower result; this is a misfortune effect.",
    ],
    descriptor: {
      degrees: {
        criticalSuccess: degree([], { none: true }),
        success: degree([], { none: true }),
        failure: degree([{ slug: "frightened", value: 1, durationSeconds: 60 }], { effects: [{ kind: "unveilSecret", durationSeconds: 60 }] }),
        criticalFailure: degree([{ slug: "frightened", value: 1, durationSeconds: 60 }], { effects: [{ kind: "unveilSecret", durationSeconds: 60 }] }),
      },
    },
  },
  {
    name: "Flash Web",
    save: "reflex",
    // Shriezyx (Monster Core 2). Reviewer note: "become Immobilized and
    // exposed to numbing toxin" on a failure (a critical failure is a
    // failure: the text has no degree blocks); the Sickened 1 sentence also
    // applies on a failure. "Can't reduce its sickened condition until it
    // Escapes (DC 20)" is the flashWeb outcome (#1663): a module marker effect
    // that locks Sickened (flash-web.mjs) until an Escape frees the creature.
    // Range ("within 30 feet") is the item's.
    verifiedText: [
      "The shriezyx's shoots a fleshy web at a target within 30 feet.",
      "must succeed at a @Check[reflex|dc:20] save or become Immobilized and exposed to numbing toxin.",
      "the target becomes Sickened 1 and can't reduce its sickened condition until it Escapes (DC 20).",
    ],
    descriptor: {
      degrees: {
        criticalSuccess: degree([], { none: true }),
        success: degree([], { none: true }),
        failure: degree([cond("immobilized"), cond("sickened", 1)], {
          effects: [expose("numbing toxin"), { kind: "flashWeb", escapeDc: 20 }],
        }),
        criticalFailure: degree([cond("immobilized"), cond("sickened", 1)], {
          effects: [expose("numbing toxin"), { kind: "flashWeb", escapeDc: 20 }],
        }),
      },
    },
  },
  {
    name: "Steal Breath",
    save: "fortitude",
    // Kurobozu (Bestiary 3). Reviewer note: "Regardless of the result" the
    // creature is exposed to black apoxia; the degree blocks add Sickened 2
    // (failure) and Unconscious plus suffocating (critical failure).
    // #1664: "can't speak for 1 minute" (success, failure, critical failure)
    // and the carrion-reeking breath (every result) are the cantSpeak outcome,
    // a module marker effect (steal-breath.mjs): an AI target drops its
    // auditory actions, a player's auditory rolls are gated. Verbal components
    // are not modeled (the pf2e packs carry none): the rule is the `auditory`
    // trait on the spell or action. The Requirements block (adjacent to a
    // living creature that is Paralyzed, Slowed, Stunned or Unconscious) is
    // enforced by the target filter and the 5 ft shape, so the AI never offers
    // it against anyone else; `requirementsNoted` is kept only because the
    // parser (npc-ability-parse.mjs, the gated-item check) rejects a gated
    // ability unless its override says the requirement is handled.
    verifiedText: [
      "The kurobozu is adjacent to a living creature that is Paralyzed, Slowed, Stunned, or Unconscious",
      "Regardless of the result, the creature is exposed to black apoxia and its breath reeks of carrion for 1 minute.",
      "Critical Success The creature is unaffected.",
      "Success The creature can't speak for 1 minute.",
      "Failure The creature becomes Sickened 2 and can't speak for 1 minute.",
      "Critical Failure As failure, plus the creature falls Unconscious and begins suffocating.",
    ],
    descriptor: {
      requirementsNoted: true,
      shape: { rangeFeet: 5 },
      targetFilter: { excludeTraits: [], excludeNames: [], livingOnly: true, requiresAnyCondition: ["paralyzed", "slowed", "stunned", "unconscious"] },
      degrees: {
        criticalSuccess: degree([], {
          effects: [expose("black apoxia"), { kind: "cantSpeak", durationSeconds: 60, restrictsSpeech: false }],
        }),
        success: degree([], {
          effects: [expose("black apoxia"), { kind: "cantSpeak", durationSeconds: 60, restrictsSpeech: true }],
        }),
        failure: degree([cond("sickened", 2)], {
          effects: [expose("black apoxia"), { kind: "cantSpeak", durationSeconds: 60, restrictsSpeech: true }],
        }),
        criticalFailure: degree([cond("sickened", 2), cond("unconscious")], {
          effects: [{ kind: "breath", holdBreath: false, suffocating: true, escape: null }, expose("black apoxia"), { kind: "cantSpeak", durationSeconds: 60, restrictsSpeech: true }],
        }),
      },
    },
  },
  {
    name: "Curse of Darkness",
    save: "fortitude",
    // Owb and Owb Prophet (Monster Core 2). Reviewer note: the text has no
    // degree blocks. "On a failure" covers failure and critical failure; a
    // success has no effect. The immunity applies "regardless of the result",
    // hence descriptor-level. No range is stated: the target is a creature
    // already taking persistent cold damage from the owb's melee burning cold
    // Strike, so it is offered within melee reach and only to targets carrying
    // persistent cold damage (targetFilter.requiresPersistentDamage). The
    // equipment's coloration is flavor only (#1208). A caligni victim gets the
    // unremovable-except-by-Wish variant (applied from the target's traits).
    verifiedText: [
      "The owb inflicts a curse on one creature taking persistent cold damage from their burning cold Strike",
      "On a failure, the creature gains @UUID[Compendium.pf2e.bestiary-ability-glossary-srd.Item.Light Blindness] and its coloration turns to washed out shades of gray, along with all equipment it carries, wields, or wears. These effects have an unlimited duration.",
      "Regardless of the result of its save, the creature is temporarily immune for 1 minute.",
      "If the owb uses this ability on a caligni, the curse can't be removed short of a",
    ],
    descriptor: {
      shape: { rangeFeet: 5 },
      immuneSeconds: 60,
      targetFilter: { excludeTraits: [], excludeNames: [], livingOnly: false, requiresPersistentDamage: "cold" },
      degrees: {
        criticalSuccess: degree([], { none: true }),
        success: degree([], { none: true }),
        failure: { none: false, conditions: [], penalties: [], immuneSeconds: null, effects: [{ ...CURSE_OF_DARKNESS }] },
        criticalFailure: { none: false, conditions: [], penalties: [], immuneSeconds: null, effects: [{ ...CURSE_OF_DARKNESS }] },
      },
    },
  },
  {
    name: "Unnatural Shriek",
    save: "will",
    // Argorth (Monster Core 2). Reviewer note: the compendium misspells
    // "stupefied" as "stupefed" in both failure blocks, which no condition
    // grammar should fuzzy-match. Read as written otherwise: Frightened has
    // no duration of its own (it decays), Stupefied lasts 1 minute; every
    // creature that attempts the save is immune for 24 hours; aberrations
    // are not affected.
    verifiedText: [
      "Each non-aberration creature within 120 feet must attempt a",
      "Regardless of the result, a creature is temporarily immune to the argorth's Unnatural Shriek for 24 hours.",
      "Critical Success The creature is unaffected.",
      "Success The creature is Frightened 1.",
      "Failure The creature is stupefed 1 for 1 minute and Frightened 2.",
      "Critical Failure The creature is stupefed 2 for 1 minute and Frightened 3.",
    ],
    descriptor: {
      shape: { areaType: "emanation", distanceFeet: 120 },
      immuneSeconds: 86400,
      targetFilter: { excludeTraits: ["aberration"], excludeNames: [], livingOnly: false },
      degrees: {
        criticalSuccess: degree([], { none: true }),
        success: degree([{ slug: "frightened", value: 1, durationSeconds: null }]),
        failure: degree([
          { slug: "stupefied", value: 1, durationSeconds: 60 },
          { slug: "frightened", value: 2, durationSeconds: null },
        ]),
        criticalFailure: degree([
          { slug: "stupefied", value: 2, durationSeconds: 60 },
          { slug: "frightened", value: 3, durationSeconds: null },
        ]),
      },
    },
  },
  {
    name: "Bone-Chilling Screech",
    save: "will",
    // Skaveling (Bestiary 3). Reviewer note: the critical failure reads
    // "Frightened 2 and Stunned 1 by fear" -- "by fear" names the source of
    // the stun (the ability's fear trait), not an extra effect, but it is
    // not a qualifier the grammar may drop in general. Shape (20-ft
    // emanation) and recharge come from the item's enrichers.
    verifiedText: [
      "each creature in a",
      "Critical Success The creature is unaffected and is temporarily immune to Bone- Chilling Screech for 24 hours.",
      "Success The creature is Frightened 1.",
      "Failure The creature is Frightened 2.",
      "Critical Failure The creature is Frightened 2 and Stunned 1 by fear.",
    ],
    descriptor: {
      degrees: {
        criticalSuccess: degree([], { none: true, immuneSeconds: 86400 }),
        success: degree([{ slug: "frightened", value: 1, durationSeconds: null }]),
        failure: degree([{ slug: "frightened", value: 2, durationSeconds: null }]),
        criticalFailure: degree([
          { slug: "frightened", value: 2, durationSeconds: null },
          { slug: "stunned", value: 1, durationSeconds: null },
        ]),
      },
    },
  },
  {
    name: "Shape Ice",
    save: "reflex",
    // The six White Dragons (Young / Adult / Ancient, each with a Spellcaster
    // variant; one shared text). Reviewer notes (#1608, owner-approved design):
    // - the target chooses "a Reflex save or Acrobatics check" at DC 15; the
    //   module rolls whichever modifier is higher, a tie going to Reflex
    //   (alternativeCheck, resolved in rollNpcAbilitySaveDetailed);
    // - the "cube of ice or snow ... up to 10 feet across" the dragon touches is
    //   a 10-ft square: read as a 5-ft-radius burst centered within the dragon's
    //   melee reach (5 ft = AGENT_MELEE_REACH_FEET; a literal here because this
    //   file imports nothing), the text itself stating no template;
    // - "standing atop the ice" excludes flying creatures (groundOnly: token
    //   elevation above 0 is not atop); allies standing on it are affected too;
    // - a critical failure "falls off the ice entirely": Prone, plus a GM note
    //   because forced movement of unspecified distance is not modeled;
    // - no lasting terrain object (the text gives none).
    verifiedText: [
      "The dragon reshapes a cube of ice or snow it touches, up to 10 feet across.",
      "Any creature standing atop the ice must succeed at a @Check[reflex|dc:15] save or @Check[acrobatics|dc:15] check.",
      "On a failure, the creature falls Prone atop the ice; on a critical failure, it falls off the ice entirely and is also prone.",
    ],
    descriptor: {
      shape: { areaType: "burst", distanceFeet: 5, rangeFeet: 5 },
      alternativeCheck: { save: "reflex", skill: "acrobatics", dc: 15 },
      groundOnly: true,
      affectsAllies: true,
      cardNote: "A cube of ice or snow was reshaped.",
      degrees: {
        criticalSuccess: degree([], { none: true }),
        success: degree([], { none: true }),
        failure: degree([cond("prone")]),
        criticalFailure: degree([cond("prone")], {
          gmNote: "Fell off the ice entirely: move the creature off the ice by hand (forced movement of unspecified distance is not modeled).",
        }),
      },
    },
  },
]);

/** The reviewed outcome fields for `item`, or `null`: matched by the item's
 * name and save type, and only while every `verifiedText` is still in
 * `plainText` (the item's description rendered as plain text). A fresh
 * copy every call, so a caller can never mutate the table. */
export function findNpcAbilityOverride(item, plainText, saveType) {
  const name = item?.name;
  if (!name) return null;
  const entry = NPC_ABILITY_OVERRIDES.find((e) => e.name === name && e.save === saveType);
  // #1613: the in-file table first, then the hash-pinned JSON table (data/npc-save-overrides.json).
  if (!entry) return saveOverrideFor(item, plainText, saveType);
  // #1680: a reviewed string may hold a raw name-form link (`@UUID[...Item.Light
  // Blindness]`); pf2e 8.7.2's text renders the label instead. Compare both
  // sides with each link reduced to its label (else its name).
  const linkNames = (s) => s.replace(/@UUID\[[^\]]*\.Item\.([^\]]+)\](?:\{([^}]*)\})?/g, (_m, name, label) => label ?? name);
  const text = linkNames(String(plainText ?? "").replace(/\s+/g, " "));
  if (!entry.verifiedText.every((t) => text.includes(linkNames(t)))) return null;
  return structuredClone(entry.descriptor);
}

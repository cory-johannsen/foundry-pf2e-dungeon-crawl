/**
 * #1097: the reviewed table of aura-linked save abilities -- "Focus Gaze"
 * (medusa, evangelist, thanadaemon, giylea) and "Focus Beauty" (the four
 * nymph queens). Each makes the target save and then takes a *greater*
 * outcome on a failure when it was already affected: a condition (Slowed,
 * Frightened) or the queen's own nymph's beauty aura. The normal outcomes
 * live in a sibling aura entry of the same creature and the greater ones in
 * the ability text, so neither the #935 grammar nor its override table can
 * read them; this table is the reviewed, hand-written mapping (the #935
 * override-table pattern, extended with `priorState`, `greater`,
 * `oncePerTurnPerTarget`, `counteract`, `dismissible`).
 *
 * An entry applies only while every `verifiedText` string is still in the
 * item's plain text (condition links rendered as their labels). A changed
 * compendium text disables the entry (the ability falls back to what it was
 * before: reportOnly, or not offered) and fails
 * tests/npc-aura-linked-abilities.test.mjs, so it is re-reviewed rather than
 * serving a stale outcome. Several creatures share the ability names, so a
 * name + save pair can match more than one entry; the verified text picks.
 *
 * SCOPED EXCEPTION to #935's all-or-nothing `mode` rule (spec decision 3):
 * an entry here is `auto` when every piece of its outcome is either applied
 * or carried as a `gmNote` that is whispered to the GM when the block
 * applies (a piece the module cannot model: Concealed-from-one-creature, the
 * Lampad's confusion rule, the Hesperid's departure, ...). The rule stays in
 * force everywhere else.
 *
 * Pure data plus a matcher; no Foundry API surface.
 */

import { parseDamageLink } from "./damage-link-options.mjs";

const degree = (conditions = [], { none = false, effects = [], gmNote = null, selfEffects = [] } = {}) => ({
  none,
  conditions,
  penalties: [],
  immuneSeconds: null,
  effects,
  ...(gmNote ? { gmNote } : {}),
  // #1784: what the USER gains or suffers (not the target): { kind: "tempHp", amount } or
  // { kind: "selfDamage", formula, damageType }, applied after the target's block.
  ...(selfEffects.length ? { selfEffects } : {}),
});
const noEffect = () => degree([], { none: true });
const cond = (slug, value = null, durationSeconds = null, sourceFamily = null) => ({
  slug,
  value,
  durationSeconds,
  // #1607: the family flagged on the created condition item, so a later save
  // can tell this ability's condition from any other.
  ...(sourceFamily ? { sourceFamily } : {}),
});
/** The aura effect a failed Focus Beauty applies ("affected as if by the aura"). */
const auraMarker = (durationSeconds) => ({ kind: "auraMarker", auraSlug: "nymphs-beauty", durationSeconds });

/** One block per degree: success and critical success are never affected. */
const failures = (failure, criticalFailure = failure) => ({
  criticalSuccess: noEffect(),
  success: noEffect(),
  failure,
  criticalFailure,
});

export const GAZE_FAMILY = "petrifyingGaze";
/** #1784: the family flagged on a Drained that Consume Death applies (with `sourceActorId`). */
export const DEATH_GAZE_FAMILY = "deathStealingGaze";
/** #1784: Consume Death's raise rule: the condition, its cap, and the fresh/raised amounts per degree. */
const CONSUME_DEATH_RAISE = Object.freeze({ slug: "drained", sourceFlag: true, family: DEATH_GAZE_FAMILY, max: 4, failure: 1, criticalFailure: 2 });
/** #1785: the family flagged on the Slowed a Focused Gaze applies (with `sourceActorId`): the "slowed by the gaze" check. */
export const PARALYZING_GAZE_FAMILY = "paralyzingGaze";
/** #1795: the family flagged on the Dazzled a Focus Gaze applies (with `sourceActorId`): the "dazzled by solar flare" check. */
export const SOLAR_FLARE_FAMILY = "solarFlare";
const TEN_TEMP_HP = Object.freeze({ kind: "tempHp", amount: 10 });
const FOCUSED_GAZE_BASE_SAVE = Object.freeze({ siblingName: "paralyzing gaze", type: "fortitude" });
const FOCUSED_GAZE_PRIOR = Object.freeze({ kind: "condition", slug: "slowed", taggedBy: PARALYZING_GAZE_FAMILY, sameSource: true });
const FOCUSED_GAZE_DEGREES = () => failures(degree([cond("slowed", 1, 6, PARALYZING_GAZE_FAMILY)]), degree([cond("paralyzed", null, 6)]));
const QUEEN_ONCE = "A nymph queen can Focus Beauty on a given creature only once per turn.";
const QUEEN_GREATER = "If the creature fails and was already affected by the aura, it takes a greater effect described in the nymph queen's entry.";
const QUEEN_PRIOR = Object.freeze({ kind: "auraEffect", auraSlug: "nymphs-beauty" });
const QUEEN_SHAPE = Object.freeze({ rangeFeet: 30 });

export const AURA_LINKED_ABILITIES = Object.freeze([
  {
    name: "Focus Gaze",
    save: "fortitude",
    // Medusa (Monster Core). Reviewer note: the normal outcome is the
    // creature's Petrifying Gaze aura (Slowed 1 for 1 minute on a failure),
    // which the aura entry states and the ability text only references; a
    // critical failure is a failure there. Already Slowed "by petrifying
    // gaze" is read as already Slowed (the module cannot tell the source),
    // hence the GM note. The save carries the incapacitation trait itself.
    verifiedText: [
      "against the medusa's petrifying gaze",
      "If the creature was already Slowed by petrifying gaze before attempting its save, a failed save causes it to be Petrified permanently.",
      "After attempting its save, the creature is then temporarily immune until the start of the medusa's next turn.",
    ],
    descriptor: {
      priorState: { kind: "condition", slug: "slowed" },
      immuneUntil: "untilSourceNextTurn",
      degrees: failures(degree([cond("slowed", 1, 60)])),
      greater: {
        failure: degree([cond("petrified")], { gmNote: "Medusa's Focus Gaze: petrified permanently because the target was already slowed (the module cannot tell whether petrifying gaze caused it)." }),
      },
    },
  },
  {
    name: "Focus Gaze",
    save: "will",
    // Evangelist (Monster Core 2). Reviewer note: normal outcome is the
    // Unnerving Gaze aura (Frightened 2, 3 on a critical failure). Already
    // frightened and failing adds that the evangelist is Concealed from the
    // creature for as long as it stays frightened -- Concealed against one
    // creature is not modelable, hence the GM note (the frightened still lands).
    verifiedText: [
      "against unnerving gaze",
      "if the creature was already Frightened, on a failed save, the evangelist is Concealed from the creature for as long as the creature remains frightened.",
      "After attempting this save, the creature is then temporarily immune to Focus Gaze until the start of the evangelist's next turn.",
    ],
    descriptor: {
      priorState: { kind: "condition", slug: "frightened" },
      immuneUntil: "untilSourceNextTurn",
      degrees: failures(degree([cond("frightened", 2)]), degree([cond("frightened", 3)])),
      greater: {
        failure: degree([cond("frightened", 2)], { gmNote: "Evangelist is concealed from this creature while it remains frightened." }),
        criticalFailure: degree([cond("frightened", 3)], { gmNote: "Evangelist is concealed from this creature while it remains frightened." }),
      },
    },
  },
  {
    name: "Focus Gaze",
    save: "will",
    // Thanadaemon (Monster Core 2). Reviewer note: not already Frightened:
    // the terrifying gaze (Frightened 2 on a failure, per its aura entry).
    // Already Frightened: failing the Will save makes it Fleeing for 1d4
    // rounds, and that second effect has the incapacitation trait (added to
    // the save's traits only for that case, `greater.saveTraits`).
    verifiedText: [
      "If the target wasn't already Frightened, they must immediately attempt a",
      "or become Fleeing for",
      "this second effect has the incapacitation trait.",
      "the creature is temporarily immune to this ability until the start of the thanadaemon's next turn.",
    ],
    descriptor: {
      priorState: { kind: "condition", slug: "frightened" },
      immuneUntil: "untilSourceNextTurn",
      degrees: failures(degree([cond("frightened", 2)])),
      greater: {
        saveTraits: ["incapacitation"],
        failure: degree([cond("fleeing", null, { dice: "1d4", unit: "rounds" })]),
      },
    },
  },
  {
    name: "Focus Gaze",
    save: "will",
    // Giylea (Monster Core). Reviewer note: the text states no outcome for
    // the save itself (that is the All-Knowing Eyes aura: a Deception
    // penalty, Stupefied 1 if disguised) -- the GM is told on a failure. The
    // ability's own effect is the counteract of a disguise / shape-change
    // effect and the temporary immunity.
    verifiedText: [
      "If the creature is under any magical effect that disguises it or has altered its shape, the giylea attempts to counter that magical disguise effect",
      "After attempting its save, the creature is then temporarily immune until the start of the giylea's next turn.",
    ],
    descriptor: {
      counteract: { rank: 8, modifier: 29, targets: "disguise" },
      immuneUntil: "untilSourceNextTurn",
      degrees: failures(
        degree([], { gmNote: "Giylea's All-Knowing Eyes: any Deception check it attempts until the end of its next turn is reduced one degree of success; Stupefied 1 until then if it is disguised or shapeshifted (apply by hand)." }),
      ),
    },
  },
  {
    name: "Focus Beauty",
    save: "will",
    // Dryad Queen (Monster Core). Reviewer note: the aura (Nymph's Beauty)
    // Immobilizes in awe for 1 minute on a failure; already affected and
    // failing: can't use hostile actions against the queen for 1 hour, which
    // is not enforced by the module (a marker effect + GM note). The text
    // states no numeric range; the aura is 30 feet.
    verifiedText: [
      "On a failed save, if the target was already affected by the dryad queen's beauty, the target can't use hostile actions against the dryad queen for 1 hour.",
      QUEEN_GREATER,
      QUEEN_ONCE,
    ],
    descriptor: {
      shape: QUEEN_SHAPE,
      priorState: QUEEN_PRIOR,
      oncePerTurnPerTarget: true,
      degrees: failures(degree([cond("immobilized", null, 60)], { effects: [auraMarker(60)] })),
      greater: {
        failure: degree([cond("immobilized", null, 60)], {
          effects: [auraMarker(60), { kind: "hostileActionBlock", durationSeconds: 3600 }],
          gmNote: "Dryad queen: this creature can't use hostile actions against her for 1 hour (not enforced by the module).",
        }),
      },
    },
  },
  {
    name: "Focus Beauty",
    save: "will",
    // Naiad Queen (Monster Core). Reviewer note: the aura Stuns 1 on a
    // failure (and again at each turn start in the aura for 24 hours --
    // not modelled, GM note). Already affected and failing: effectively
    // Blinded until vision is restored (an unlimited marker the GM removes);
    // the naiad queen can Dismiss that effect.
    verifiedText: [
      "If a target already affected by nymph's beauty fails its save, the image of the queen sears into the creature's mind, effectively blinding the creature until its vision is restored with sound body or a similar effect.",
      "The naiad queen can Dismiss the effect.",
      QUEEN_GREATER,
      QUEEN_ONCE,
    ],
    descriptor: {
      shape: QUEEN_SHAPE,
      priorState: QUEEN_PRIOR,
      oncePerTurnPerTarget: true,
      dismissible: true,
      degrees: failures(
        degree([cond("stunned", 1)], { effects: [auraMarker(86400)], gmNote: "Naiad queen: it is Stunned 1 again each time it starts its turn in her aura for the next 24 hours, even if it can't see her (not tracked by the module)." }),
      ),
      greater: {
        failure: degree([cond("stunned", 1), cond("blinded")], {
          effects: [auraMarker(86400), { kind: "untilVisionRestored", dismissible: true }],
          gmNote: "Naiad queen: the blindness lasts until its vision is restored (sound body or a similar effect); remove it by hand, or the queen can Dismiss it.",
        }),
      },
    },
  },
  {
    name: "Focus Beauty",
    save: "will",
    // Lampad Queen (Monster Core 2). Reviewer note: the aura Confuses for 1
    // minute (its confused actions never harm the queen -- not modelled, GM
    // note). #1214: the greater effect (no flat check to end the confusion
    // when damaged) is a visible marker effect; the module does not run the
    // Confused flat check, so there is nothing to suppress. The follow-up
    // action that sends a Confused creature sobbing is out of scope.
    verifiedText: [
      "if it was already affected by the aura, the conflicting emotions from the lampad queen's beauty intensify, causing the target to no longer get a flat check to end the confusion when it takes damage.",
      "Regardless of the save, the target is temporarily immune to Focus Beauty until the start of the lampad queen's next turn.",
    ],
    descriptor: {
      shape: QUEEN_SHAPE,
      priorState: QUEEN_PRIOR,
      oncePerTurnPerTarget: true,
      immuneUntil: "untilSourceNextTurn",
      degrees: failures(
        degree([cond("confused", null, 60)], { effects: [auraMarker(60)], gmNote: "Lampad queen: while confused by this effect its confused actions never include harming her (apply by hand)." }),
      ),
      greater: {
        failure: degree([cond("confused", null, 60)], {
          effects: [
            auraMarker(60),
            {
              kind: "noteMarker",
              name: "Confusion intensified: no flat check to recover when damaged",
              description: "The conflicting emotions from the lampad queen's beauty intensify: this creature no longer gets a flat check to end the confusion when it takes damage.",
              durationSeconds: 60,
            },
          ],
        }),
      },
    },
  },
  {
    name: "Focus Beauty",
    save: "will",
    // Hesperid Queen (Monster Core 2). Reviewer note: the aura Stuns for 1
    // round. #1214: the greater effect departs her domain for 1 hour, then
    // forgets. Modelled as Stunned 1 round, Fleeing for 1 hour and a timed
    // memory-loss marker whose expiry whispers the GM. Approximation: the
    // domain boundary is not modeled, so the creature flees from the queen
    // rather than leaving "her domain".
    verifiedText: [
      "if it was already affected by the aura, it becomes overwhelmed with visions of bliss and beauty.",
      "The creature departs from the hesperid queen's domain as quickly and efficiently as it can for 1 hour, after which time it forgets ever reaching the hesperid queen's domain, how it did so, and everything that happened while it was within the domain.",
    ],
    descriptor: {
      shape: QUEEN_SHAPE,
      priorState: QUEEN_PRIOR,
      oncePerTurnPerTarget: true,
      degrees: failures(degree([cond("stunned", null, 6)], { effects: [auraMarker(6)] })),
      greater: {
        failure: degree([cond("stunned", null, 6), cond("fleeing", null, 3600)], {
          effects: [auraMarker(6), { kind: "memoryLoss", scope: "targetMemory", durationSeconds: 3600, notifyOnExpiry: true }],
        }),
      },
    },
  },
  {
    name: "Petrifying Gaze",
    save: "fortitude",
    // #1607: Basilisk (DC 22) and the Black, Blue, Green, Red and White
    // Dracolisk (DC 28); the DC comes from each item. The texts differ only in
    // the blood-restoration sentence and the word order of "already was
    // slowed", so the verified strings are the shared sentences. Reviewer
    // note: the text gives no duration for Slowed 1; one minute follows
    // Petrifying Glance (specifier's call). A critical failure is a failure.
    // The Slowed this ability applies is tagged `petrifyingGaze`, and only a
    // tagged Slowed counts as "already slowed by this ability": a spell's
    // Slowed never petrifies. Petrifying Glance is automated (#1646) and tags
    // its Slowed with the same family, so no note is needed. The
    // target must be able to see the creature (visual): a blinded target gets
    // no save. Blood restoration is by hand (gmNote).
    verifiedText: [
      "stares at a creature it can see within 30 feet.",
      "If it fails and has not already been slowed by Petrifying Glance or this ability, it becomes Slowed 1.",
      "slowed by this ability or Petrifying Glance, a failed save causes the creature to be Petrified permanently.",
    ],
    creatures: ["Basilisk", "Black Dracolisk", "Blue Dracolisk", "Green Dracolisk", "Red Dracolisk", "White Dracolisk"],
    descriptor: {
      targetFilter: { requiresSight: true },
      priorState: { kind: "condition", slug: "slowed", taggedBy: GAZE_FAMILY },
      degrees: failures(degree([cond("slowed", 1, 60, GAZE_FAMILY)])),
      greater: {
        failure: degree([cond("petrified")], {
          gmNote: "Petrifying Gaze: the creature is permanently petrified. Fresh basilisk blood (Dracolisk: fresh dracolisk or basilisk blood) no more than 1 hour old, coating it, restores it to flesh (apply by hand).",
        }),
      },
    },
  },
  // #1773: the Focus Gaze / Focused Gaze entries below opt in to the sibling
  // save (#1788): the ability text has no inline @Check, so the save type and
  // DC come from the creature's same-named aura item ("a Will save against
  // <aura>"); the DC is never in the entry. Each outcome below is copied from
  // that sibling aura item and the greater effect from the gaze text.
  {
    name: "Focus Gaze",
    save: "will",
    siblingSave: true,
    // Augur (Monster Core 2). Reviewer note: the sibling aura (Feel the
    // Blades, DC 17) is Frightened 1, Frightened 2 on a critical failure. The
    // gaze has no prior state or greater effect, only the immunity until the
    // augur's next turn. Visual: a blinded target can't be gazed at.
    verifiedText: [
      "The target must immediately attempt a Will save against feel the blades.",
      "After attempting this save, the creature is then temporarily immune to Focus Gaze until the start of the augur's next turn.",
    ],
    creatures: ["Augur"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true },
      immuneUntil: "untilSourceNextTurn",
      degrees: failures(degree([cond("frightened", 1)]), degree([cond("frightened", 2)])),
    },
  },
  {
    name: "Focus Gaze",
    save: "will",
    siblingSave: true,
    // Bandersnatch (Monster Core). Reviewer note: the sibling aura (Confusing
    // Gaze, DC 35) is Confused for 1 round (6 s) on a failure; a critical
    // failure is a failure. 20 feet, not 30. No prior state or greater
    // effect. Visual.
    verifiedText: [
      "The target must immediately attempt a Will save against the bandersnatch's Confusing Gaze.",
      "After attempting the save, the creature is temporarily immune to a bandersnatch's Confusing Gaze until the start of the bandersnatch's next turn.",
    ],
    creatures: ["Bandersnatch"],
    descriptor: {
      shape: { rangeFeet: 20 },
      targetFilter: { requiresSight: true },
      immuneUntil: "untilSourceNextTurn",
      degrees: failures(degree([cond("confused", null, 6)])),
    },
  },
  {
    name: "Focused Gaze",
    save: "will",
    siblingSave: true,
    // Bythos (Monster Core 2). Reviewer note: the sibling aura (Confusing
    // Gaze, DC 34) is Confused for 1 round on a failure, 1d4 rounds on a
    // critical failure. The only limit is once per turn per target (no
    // immunity window). Focused Gaze has only the concentrate trait (not
    // visual), so there is no sight requirement.
    verifiedText: [
      "The target must attempt a save against the bythos's confusing gaze.",
      "A bythos can't use this ability against the same creature more than once per turn.",
    ],
    creatures: ["Bythos"],
    descriptor: {
      shape: { rangeFeet: 30 },
      oncePerTurnPerTarget: true,
      degrees: failures(degree([cond("confused", null, 6)]), degree([cond("confused", null, { dice: "1d4", unit: "rounds" })])),
    },
  },
  {
    name: "Focus Gaze",
    save: "will",
    siblingSave: true,
    // Mothman (Bestiary 3). Reviewer note: the sibling aura (Portentous Gaze,
    // DC 25) is Frightened 1, Frightened 2 on a critical failure. Already
    // frightened and failing (a critical failure is a failure) adds Stupefied
    // 1 for 24 hours "in addition to the frightened effect", so the greater
    // block repeats each degree's Frightened. Immune for 1 minute, a numeric
    // window rather than until the source's next turn. Visual.
    verifiedText: [
      "The target must immediately attempt a Will save against the mothman's portentous gaze.",
      "If the creature is already frightened when it attempts this save, on a failure it becomes Stupefied 1 for 24 hours in addition to the frightened effect.",
      "After attempting its save, the creature is then temporarily immune for 1 minute.",
    ],
    creatures: ["Mothman"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true },
      priorState: { kind: "condition", slug: "frightened" },
      immuneSeconds: 60,
      degrees: failures(degree([cond("frightened", 1)]), degree([cond("frightened", 2)])),
      greater: {
        failure: degree([cond("frightened", 1), cond("stupefied", 1, 86400)]),
        criticalFailure: degree([cond("frightened", 2), cond("stupefied", 1, 86400)]),
      },
    },
  },
  {
    name: "Focus Gaze",
    save: "will",
    siblingSave: true,
    // Eremite (Monster Core 2). Reviewer note: the sibling aura (Paralytic
    // Perfection, DC 40) is Paralyzed for 1 round (6 s) on a failure; a
    // critical failure is a failure. Already Paralyzed and failing adds
    // Doomed 1 (no duration stated). Visual.
    verifiedText: [
      "The creature must immediately attempt a Will save against paralytic perfection.",
      "In addition, if the creature was already Paralyzed, on a failed save, its unnatural longing causes it to become Doomed 1.",
      "After attempting this save, the creature is then temporarily immune to Focus Gaze until the start of the eremite's next turn.",
    ],
    creatures: ["Eremite"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true },
      priorState: { kind: "condition", slug: "paralyzed" },
      immuneUntil: "untilSourceNextTurn",
      degrees: failures(degree([cond("paralyzed", null, 6)])),
      greater: { failure: degree([cond("paralyzed", null, 6), cond("doomed", 1)]) },
    },
  },
  {
    name: "Focus Gaze",
    save: "will",
    siblingSave: true,
    // Interlocutor (Monster Core 2). Reviewer note: the sibling aura (Glimpse
    // of Stolen Flesh, DC 29) is Stunned 1. Already stunned and failing adds
    // Clumsy 2 for 1 minute. Visual.
    verifiedText: [
      "The creature must immediately attempt a Will save against glimpse of stolen flesh.",
      "In addition, if the creature was already stunned, on a failed save, it feels its internal organs twist and writhe, and is Clumsy 2 for 1 minute.",
      "After attempting this save, the creature is then temporarily immune to Focus Gaze until the start of the interlocutor's next turn.",
    ],
    creatures: ["Interlocutor"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true },
      priorState: { kind: "condition", slug: "stunned" },
      immuneUntil: "untilSourceNextTurn",
      degrees: failures(degree([cond("stunned", 1)])),
      greater: { failure: degree([cond("stunned", 1), cond("clumsy", 2, 60)]) },
    },
  },
  {
    name: "Focus Gaze",
    save: "will",
    siblingSave: true,
    // Ostiarius (Monster Core 2). Reviewer note: the sibling aura (Whispering
    // Wounds, DC 21) is Sickened 1. Already Sickened and failing makes the
    // creature Fascinated by the ostiarius and unable to use hostile actions
    // for 1 round, ending early if the ostiarius takes a hostile action
    // against it or its allies: the Fascinated and a 1-round hostile-action
    // marker are applied, the early end is a GM note. Unlike the others the
    // immunity lasts 1 hour whether the save succeeds or fails. Visual.
    verifiedText: [
      "The creature must immediately attempt a Will save against whispering wounds.",
      "In addition, if the creature was already Sickened and fails its save, the creature is Fascinated by the ostiarius and can't use hostile actions.",
      "This fascination lasts for 1 round or until the ostiarius takes any hostile action against the creature or the creature's allies.",
      "Whether the creature succeeds at or fails the save, it's temporarily immune to Focus Gaze for 1 hour.",
    ],
    creatures: ["Ostiarius"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true },
      priorState: { kind: "condition", slug: "sickened" },
      immuneSeconds: 3600,
      degrees: failures(degree([cond("sickened", 1)])),
      greater: {
        failure: degree([cond("sickened", 1), cond("fascinated", null, 6)], {
          effects: [{ kind: "hostileActionBlock", durationSeconds: 6 }],
          gmNote: "Fascinated by the ostiarius and can't use hostile actions for 1 round; it ends early if the ostiarius takes a hostile action against the creature or its allies (not tracked by the module)",
        }),
      },
    },
  },
  {
    name: "Focus Gaze",
    save: "will",
    siblingSave: true,
    // Sacristan (Monster Core 2). Reviewer note: the sibling aura (Staggering
    // Servitude, DC 27) is Stunned 1. Already stunned and failing adds
    // Stupefied 2 for 1 minute. Visual.
    verifiedText: [
      "The creature must immediately attempt a Will save against staggering servitude.",
      "In addition, if the creature was already stunned, on a failed save, its revulsion toward the sacristan's presence causes it to be Stupefied 2 for 1 minute.",
      "After attempting this save, the creature is then temporarily immune to Focus Gaze until the start of the sacristan's next turn.",
    ],
    creatures: ["Sacristan"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true },
      priorState: { kind: "condition", slug: "stunned" },
      immuneUntil: "untilSourceNextTurn",
      degrees: failures(degree([cond("stunned", 1)])),
      greater: { failure: degree([cond("stunned", 1), cond("stupefied", 2, 60)]) },
    },
  },
  // #1784: Consume Death. The save is against the creature's own Death-Stealing Gaze (sibling aura, so the DC
  // is read from it). A failure applies Drained 1 (2 on a critical failure) to a target that is not already
  // drained by THIS creature's gaze, and raises one that is by that much, to Drained 4 (`raise`; the raise
  // is computed at execution, the `drained` value below is only the fresh value). The user gains 10
  // temporary HP on a failure or critical failure (`selfEffects`). Every Drained this entry creates is
  // flagged `sourceFamily: deathStealingGaze` and `sourceActorId` (the user's actor id): that flag pair is
  // what a later use reads, and what #1785 and #1795 reuse for their own "already affected by the gaze" check.
  // The gaze AURA's own Drained is applied by the module's aura save (#2145) and carries the same flag, so it is
  // raised like any other of this creature's; an unflagged Drained (a spell, a hand-applied one) is never the gaze's
  // and is left alone (aura-linked-save.mjs isOwnRaisable). The critical failure "+2" is the specifier's reading of "As failure, but
  // the creature increases the amount of drain by 2" and is flagged for the owner to confirm.
  {
    name: "Consume Death",
    save: "fortitude",
    siblingSave: true,
    // Vrolikai (Monster Core) and Ziberae (Spore War); the two texts are identical, "vrolikai" wording included.
    verifiedText: [
      "The vrolikai focuses their deathstealing gaze upon a single target they can see within 30 feet. The target must immediately attempt a Fortitude save against death-stealing gaze.",
      "becomes Drained 1. If the creature was already drained 1 by the death-stealing gaze before attempting the save, a failed save increases the value of the drained condition by 1, to a maximum of Drained 4.",
      "The vrolikai gains 10 temporary Hit Points, and the drained creature is temporarily immune until the start of the vrolikai's next turn.",
      "Critical Failure As failure, but the creature increases the amount of drain by 2.",
    ],
    creatures: ["Vrolikai", "Ziberae"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true },
      immuneUntil: "untilSourceNextTurn",
      raise: CONSUME_DEATH_RAISE,
      degrees: {
        criticalSuccess: noEffect(),
        success: noEffect(),
        failure: degree([cond("drained", 1, null, DEATH_GAZE_FAMILY)], { selfEffects: [TEN_TEMP_HP] }),
        criticalFailure: degree([cond("drained", 2, null, DEATH_GAZE_FAMILY)], { selfEffects: [TEN_TEMP_HP] }),
      },
    },
  },
  {
    name: "Consume Death",
    save: "fortitude",
    siblingSave: true,
    // Nabasu (Bestiary 2). Same as above, with the Nabasu's wording and its Starvation Vulnerability: a
    // critical success costs it 4d6 mental damage ("or a creature resists the effect with a critical
    // success"). The "disrupted" case of that item (a Disruptive Stance) is not tracked (gmNote).
    verifiedText: [
      "The nabasu focuses their death-stealing gaze upon a single target they can see within 30 feet. The target must immediately attempt a Fortitude save against death-stealing gaze.",
      "becomes Drained 1. If the creature was already drained 1 by the death-stealing gaze before attempting the save, a failed save increases the value of the drained condition by 1, to a maximum of drained 4.",
      "The nabasu gains 10 temporary Hit Points, and the drained creature is temporarily immune until the start of the nabasu's next turn.",
      "Critical Success The creature is unaffected and the nabasu suffers starvation vulnerability.",
      "Critical Failure As failure, but the creature increases the amount of drain by 2.",
    ],
    creatures: ["Nabasu"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true },
      immuneUntil: "untilSourceNextTurn",
      raise: CONSUME_DEATH_RAISE,
      degrees: {
        criticalSuccess: degree([], {
          none: true,
          selfEffects: [{ kind: "selfDamage", formula: "4d6", damageType: "mental" }],
          gmNote: "Nabasu's Starvation Vulnerability: it takes 4d6 mental damage (applied). If its Consume Death is disrupted (a Disruptive Stance) it takes the same damage; that case is not tracked.",
        }),
        success: noEffect(),
        failure: degree([cond("drained", 1, null, DEATH_GAZE_FAMILY)], { selfEffects: [TEN_TEMP_HP] }),
        criticalFailure: degree([cond("drained", 2, null, DEATH_GAZE_FAMILY)], { selfEffects: [TEN_TEMP_HP] }),
      },
    },
  },
  // #1785: Focused Gaze (Hatched Shemhazian DC 31, Shemhazian DC 35, The Inkmaster DC 35). A target the
  // user can see within 30 feet (a non-demon; the Inkmaster's text says non-evil) that is NOT already
  // Slowed by THIS creature's Paralyzing Gaze saves against that aura (`baseSave`: type and DC read from
  // the sibling aura item): a failure is Slowed 1 for 1 round (flagged `sourceFamily: paralyzingGaze` and
  // `sourceActorId`), a critical failure Paralyzed for 1 round. A target already Slowed by it
  // (`priorState` with `sameSource`) makes the item's own inline Fortitude save (the entry's DC, roll
  // option inflicts:paralyzed): a failure or critical failure is Paralyzed for 1 round (`greater`). Both
  // saves carry the ability's incapacitation trait. A given creature is a target once per round per user
  // (`oncePerRoundPerTarget`, kept in the ability memory).
  // LIMITATIONS: (1) the Paralyzing Gaze AURA's own Slowed is applied by hand (the module does not
  // automate the aura), so it carries no flag and counts as "not slowed by this gaze" (the not-affected
  // branch); a Slowed from a spell or another creature does too, by design. (2) "evil" is the literal
  // trait: a remaster creature with `unholy` but not `evil` counts as non-evil. Whether `unholy` should
  // also be excluded is an owner question. (3) Bythos's Focused Gaze (no second save) stays in #1773.
  {
    name: "Focused Gaze",
    save: "fortitude",
    // Hatched Shemhazian (Pathfinder Society Season 6).
    verifiedText: [
      "The shemhazian focuses their gaze on a non-demon creature they can see within 30 feet. If that creature isn't already Slowed by the shemhazian's paralyzing gaze, it must attempt a save against the shemhazian's paralyzing gaze. If that creature is slowed, it must succeed at a @Check[fortitude|dc:31|options:inflicts:paralyzed] save or be Paralyzed for 1 round.",
      "A shemhazian can't use this ability against the same creature more than once per round.",
    ],
    creatures: ["Hatched Shemhazian"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true, excludeTraits: ["demon"] },
      baseSave: FOCUSED_GAZE_BASE_SAVE,
      priorState: FOCUSED_GAZE_PRIOR,
      oncePerRoundPerTarget: true,
      degrees: FOCUSED_GAZE_DEGREES(),
      greater: { failure: degree([cond("paralyzed", null, 6)]) },
    },
  },
  {
    name: "Focused Gaze",
    save: "fortitude",
    // Shemhazian (Monster Core).
    verifiedText: [
      "The shemhazian focuses their gaze on a non-demon creature they can see within 30 feet. If that creature isn't already Slowed by the shemhazian's paralyzing gaze, it must attempt a save against the shemhazian's paralyzing gaze. If that creature is slowed, it must succeed at a @Check[fortitude|dc:35|options:inflicts:paralyzed] save or be Paralyzed for 1 round.",
      "A shemhazian can't use this ability against the same creature more than once per round.",
    ],
    creatures: ["Shemhazian"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true, excludeTraits: ["demon"] },
      baseSave: FOCUSED_GAZE_BASE_SAVE,
      priorState: FOCUSED_GAZE_PRIOR,
      oncePerRoundPerTarget: true,
      degrees: FOCUSED_GAZE_DEGREES(),
      greater: { failure: degree([cond("paralyzed", null, 6)]) },
    },
  },
  {
    name: "Focused Gaze",
    save: "fortitude",
    // The Inkmaster (Book 5: Belly of the Black Whale); the text says non-evil and uses the shemhazian's name.
    verifiedText: [
      "The shemhazian focuses their gaze on a non-evil creature they can see within 30 feet. If that creature isn't already slowed by the shemhazian's paralyzing gaze, it must attempt a save against the shemhazian's paralyzing gaze. If that creature is Slowed, it must succeed at a @Check[fortitude|dc:35|options:inflicts:paralyzed] save or be Paralyzed for 1 round.",
      "A shemhazian can't use this ability against the same creature more than once per round.",
    ],
    creatures: ["The Inkmaster"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true, excludeTraits: ["evil"] },
      baseSave: FOCUSED_GAZE_BASE_SAVE,
      priorState: FOCUSED_GAZE_PRIOR,
      oncePerRoundPerTarget: true,
      degrees: FOCUSED_GAZE_DEGREES(),
      greater: { failure: degree([cond("paralyzed", null, 6)]) },
    },
  },
  // #1795: the Anguished Flame's Focus Gaze. Requirements: the Solar Flare aura is active (`requires`: the
  // aura's toggleable `solar-flare` roll option; checked when offering and again when executing). The save is
  // the sibling aura's (`siblingSave`, found by `siblingName` because the text says "solar fare"): its
  // Fortitude DC (33) and, because that save is BASIC, its 2d6 fire damage (`siblingBasic`; `basicDamage` is
  // read from the sibling at parse time, never hard-coded here). Damage is a basic save (none / half / full /
  // double); a failure or critical failure is also Dazzled until the end of the target's next turn (flagged
  // `sourceFamily: solarFlare` and `sourceActorId`). A target already Dazzled by THIS creature's Solar
  // Flare (`priorState` with `sameSource`) that fails is also Blinded until the end of its next turn.
  // Owner-confirmed reading (2026-12-13): the gaze text names no damage; "the save is against solar flare" is
  // the aura's whole outcome (basic Fortitude save, fire damage, Dazzled on a failure), with Blinded added on top.
  // The Solar Flare AURA's own save is automated (#2145: data/npc-aura-save-table.json, npc-aura-save.mjs), and the
  // Dazzled it applies is flagged `sourceFamily: solarFlare` and `sourceActorId` (the bearer's actor id) by the same
  // applyConditionWithReactions path this entry uses, so a Dazzled from the aura counts as "already Dazzled by solar
  // flare" for the bearer's own Focus Gaze and for no other creature's (`sameSource`). A Dazzled from a spell, by hand or
  // from another Anguished Flame never counts, by design. The family string must stay equal to the aura row's
  // `sourceFamily` in that table (tests/dungeon-combat-anguished-flame-pipeline.test.mjs runs both).
  {
    name: "Focus Gaze",
    save: "fortitude",
    siblingSave: true,
    siblingBasic: true,
    siblingName: "solar flare",
    verifiedText: [
      "The anguished fame fixes their fery eyes on a creature they can see within 30 feet. The target must immediately attempt a Fortitude save against the anguished fame's solar fare.",
      "If the creature was already Dazzled by solar fare before attempting its save, a failed save causes it to become Blinded until the end of its next turn.",
    ],
    creatures: ["Anguished Flame"],
    descriptor: {
      shape: { rangeFeet: 30 },
      targetFilter: { requiresSight: true },
      requires: Object.freeze({ kind: "rollOption", option: "solar-flare" }),
      priorState: Object.freeze({ kind: "condition", slug: "dazzled", taggedBy: SOLAR_FLARE_FAMILY, sameSource: true }),
      degrees: failures(degree([cond("dazzled", null, "untilNextTurn", SOLAR_FLARE_FAMILY)])),
      greater: { failure: degree([cond("dazzled", null, "untilNextTurn", SOLAR_FLARE_FAMILY), cond("blinded", null, "untilNextTurn")]) },
    },
  },
]);

/** The reviewed aura-linked descriptor for `item`, or `null`: matched by
 * name and save type, and only while every `verifiedText` is still in
 * `plainText` (the item's description rendered as plain text). A fresh copy
 * every call, so a caller can never mutate the table. */
export function findAuraLinkedAbility(item, plainText, saveType, entries = AURA_LINKED_ABILITIES) {
  const name = item?.name;
  if (!name) return null;
  const text = String(plainText ?? "").replace(/\s+/g, " ");
  const entry = entries.find(
    (e) => e.name === name && e.save === saveType && e.verifiedText.every((t) => text.includes(t)),
  );
  return entry ? structuredClone(entry.descriptor) : null;
}

/**
 * #1788: the sibling-save opt-in. An entry with `siblingSave: true` applies to
 * an ability whose own text has NO inline @Check: the save type and DC are read
 * from the creature's same-named sibling item (the aura entry the text points
 * at) instead. `siblingName` (optional) overrides the name read from the text
 * ("solar fare" in the text, "Solar Flare" the item). Only the sibling's save
 * type and DC are taken -- never its outcome text, traits or options.
 */

/** The name after "save against" ("... a Will save against feel the blades. After ..."
 * -> "feel the blades"), lowercased, up to the next `.`, `,` or `;`; a possessive
 * keeps only what follows the last "'s " ("the bandersnatch's Confusing Gaze" ->
 * "confusing gaze"). Null when the phrase is absent. */
export function siblingNameFromText(plainText) {
  const m = /\bsave against ([^.,;]+)/i.exec(String(plainText ?? "").replace(/\s+/g, " "));
  if (!m) return null;
  let name = m[1].trim().toLowerCase();
  const possessive = Math.max(name.lastIndexOf("'s "), name.lastIndexOf("’s "));
  if (possessive >= 0) name = name.slice(possessive + 3).trim();
  return name || null;
}

/** The first entry that opts in (`siblingSave: true`) whose name equals the
 * item's and whose every verified text is still in the plain text. The save
 * type is compared later, against the sibling's check. */
export function findSiblingSaveEntry(item, plainText, entries = AURA_LINKED_ABILITIES) {
  const name = item?.name;
  if (!name) return null;
  const text = String(plainText ?? "").replace(/\s+/g, " ");
  return entries.find((e) => e.siblingSave === true && e.name === name && e.verifiedText.every((t) => text.includes(t))) ?? null;
}

/** #1795: `{ formula, damageType, rollOptions }` of the first single-term @Damage line among `siblings`, or null. #3635:
 * `rollOptions` is the line's own `|options:` tail (`[]` without one), read by damage-link-options.mjs; the formula
 * grammar is that leaf's (one dice term, optional +/-N, one lowercase damage type), anything else is unreadable. */
function siblingDamageOf(siblings) {
  for (const sibling of siblings) {
    const link = parseDamageLink(sibling.system?.description?.value ?? "");
    if (link) return { formula: link.formula, damageType: link.damageType, rollOptions: link.rollOptions };
  }
  return null;
}

/**
 * Resolves the synthetic check (save type and DC only) from the sibling item.
 * `parseCheck` is passed in (it is private to npc-ability-parse.mjs) so no
 * import cycle is added. `{ ok: false, reason: "noEntry" }` means "not
 * applicable" (no entry opts in); the other reasons are audit failures:
 * siblingNameUnreadable, siblingMissing, siblingNoCheck, siblingNoDc,
 * siblingSaveMismatch, siblingBasic. Never a guessed DC.
 */
export function resolveSiblingCheck(item, plainText, siblings, { parseCheck, entries = AURA_LINKED_ABILITIES } = {}) {
  const entry = findSiblingSaveEntry(item, plainText, entries);
  if (!entry) return { ok: false, reason: "noEntry" };
  const name = (entry.siblingName ?? siblingNameFromText(plainText))?.trim().toLowerCase();
  if (!name) return { ok: false, reason: "siblingNameUnreadable" };
  const named = Array.from(siblings ?? []).filter((s) => s && s !== item && String(s.name ?? "").trim().toLowerCase() === name);
  if (!named.length) return { ok: false, reason: "siblingMissing" };
  let match = null;
  for (const sibling of named) {
    match = /@Check\[([^\]]+)\]/.exec(sibling.system?.description?.value ?? "");
    if (match) break;
  }
  if (!match) return { ok: false, reason: "siblingNoCheck" };
  const parsed = parseCheck(match[1]);
  if (parsed.dc == null) return { ok: false, reason: "siblingNoDc" };
  if (parsed.type !== entry.save) return { ok: false, reason: "siblingSaveMismatch" };
  if (parsed.basic && entry.siblingBasic !== true) return { ok: false, reason: "siblingBasic" };
  const check = { type: parsed.type, dc: parsed.dc, basic: parsed.basic === true, traits: [], overrideTraits: false, options: [] };
  if (!check.basic) return { ok: true, entry, check };
  // #1795: a `siblingBasic` entry takes the aura's damage too: its FIRST @Damage line, one dice term and a
  // damage type ("@Damage[2d6[fire]|...]"). Anything else is unreadable: not offered, never a guessed value.
  const damageMatch = siblingDamageOf(named);
  if (!damageMatch) return { ok: false, reason: "siblingNoDamage" };
  return { ok: true, entry, check, damage: damageMatch };
}

/**
 * #1785: the base-branch save of an entry whose descriptor carries `baseSave: { siblingName, type }`
 * (Focused Gaze: "it must attempt a save against the shemhazian's paralyzing gaze"). Reads the type,
 * DC and roll options of the creature's same-named sibling aura item with the module's own check parser
 * (passed in, as in resolveSiblingCheck, so no import cycle). The aura's area-effect option is dropped:
 * this is a focused save, not an area one. `null` (the ability is not offered) when the sibling is
 * missing, has no inline check or DC, is not the expected save type, or is a basic save. Never a
 * guessed DC.
 */
export function resolveBaseSave(spec, siblings, { parseCheck, item = null } = {}) {
  const name = spec?.siblingName?.trim().toLowerCase();
  if (!name || !spec?.type) return null;
  const named = Array.from(siblings ?? []).filter((s) => s && s !== item && String(s.name ?? "").trim().toLowerCase() === name);
  let match = null;
  for (const sibling of named) {
    match = /@Check\[([^\]]+)\]/.exec(sibling.system?.description?.value ?? "");
    if (match) break;
  }
  if (!match) return null;
  const parsed = parseCheck(match[1]);
  if (parsed.dc == null || parsed.basic || parsed.type !== spec.type) return null;
  return { type: parsed.type, dc: parsed.dc, options: parsed.options.filter((o) => o !== "area-effect") };
}

const CREATURES = Object.freeze(["Medusa", "Evangelist", "Thanadaemon", "Giylea", "Dryad Queen", "Naiad Queen", "Lampad Queen", "Hesperid Queen"]);

/** Every entry's name, creature and the pieces left to the GM, for the
 * golden audit (`auraLinked` counter and the gmNote list). */
export function auraLinkedAuditRows() {
  return AURA_LINKED_ABILITIES.map((entry, i) => {
    const d = entry.descriptor;
    const blocks = [...Object.values(d.degrees), ...Object.values(d.greater ?? {}).filter((b) => b && typeof b === "object" && "conditions" in b)];
    const gmNotes = [...new Set(blocks.map((b) => b.gmNote).filter(Boolean))];
    // #1773: `siblingSave` marks the entries whose creatures are outside the
    // slice golden (the audit compares only the non-sibling rows with it).
    return { name: entry.name, creatures: entry.creatures ?? [CREATURES[i]], gmNotes, siblingSave: entry.siblingSave === true };
  });
}

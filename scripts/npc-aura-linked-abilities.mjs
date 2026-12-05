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

const degree = (conditions = [], { none = false, effects = [], gmNote = null } = {}) => ({
  none,
  conditions,
  penalties: [],
  immuneSeconds: null,
  effects,
  ...(gmNote ? { gmNote } : {}),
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

const GAZE_FAMILY = "petrifyingGaze";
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
    // note). The greater effect (no flat check to end the confusion when
    // damaged) is pending #1214, so it is a GM note only. The follow-up
    // action that sends a Confused creature sobbing is out of scope (#1214).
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
          effects: [auraMarker(60)],
          gmNote: "Lampad queen: the confusion intensifies: the target no longer gets a flat check to end it when it takes damage (not enforced by the module).",
        }),
      },
    },
  },
  {
    name: "Focus Beauty",
    save: "will",
    // Hesperid Queen (Monster Core 2). Reviewer note: the aura Stuns for 1
    // round. The greater effect (departs her domain for 1 hour, then forgets)
    // is pending #1214, so it is a GM note only.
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
        failure: degree([cond("stunned", null, 6)], {
          effects: [auraMarker(6)],
          gmNote: "Hesperid queen: the target departs her domain as quickly and efficiently as it can for 1 hour, then forgets reaching the domain and everything that happened in it (not enforced by the module).",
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
    // Slowed never petrifies. Petrifying Glance is a reaction the module does
    // not run (#1646), so a Slowed from it is untagged and the GM is told. The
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
      untaggedPriorNote: "Slowed present but not tagged as from Petrifying Gaze; if it came from Petrifying Glance, the creature is petrified.",
      degrees: failures(degree([cond("slowed", 1, 60, GAZE_FAMILY)])),
      greater: {
        failure: degree([cond("petrified")], {
          gmNote: "Petrifying Gaze: the creature is permanently petrified. Fresh basilisk blood (Dracolisk: fresh dracolisk or basilisk blood) no more than 1 hour old, coating it, restores it to flesh (apply by hand).",
        }),
      },
    },
  },
]);

/** The reviewed aura-linked descriptor for `item`, or `null`: matched by
 * name and save type, and only while every `verifiedText` is still in
 * `plainText` (the item's description rendered as plain text). A fresh copy
 * every call, so a caller can never mutate the table. */
export function findAuraLinkedAbility(item, plainText, saveType) {
  const name = item?.name;
  if (!name) return null;
  const text = String(plainText ?? "").replace(/\s+/g, " ");
  const entry = AURA_LINKED_ABILITIES.find(
    (e) => e.name === name && e.save === saveType && e.verifiedText.every((t) => text.includes(t)),
  );
  return entry ? structuredClone(entry.descriptor) : null;
}

const CREATURES = Object.freeze(["Medusa", "Evangelist", "Thanadaemon", "Giylea", "Dryad Queen", "Naiad Queen", "Lampad Queen", "Hesperid Queen"]);

/** Every entry's name, creature and the pieces left to the GM, for the
 * golden audit (`auraLinked` counter and the gmNote list). */
export function auraLinkedAuditRows() {
  return AURA_LINKED_ABILITIES.map((entry, i) => {
    const d = entry.descriptor;
    const blocks = [...Object.values(d.degrees), ...Object.values(d.greater ?? {}).filter((b) => b && typeof b === "object" && "conditions" in b)];
    const gmNotes = [...new Set(blocks.map((b) => b.gmNote).filter(Boolean))];
    return { name: entry.name, creatures: entry.creatures ?? [CREATURES[i]], gmNotes };
  });
}

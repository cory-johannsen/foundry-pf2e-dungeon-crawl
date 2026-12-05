/**
 * #1102: the reviewed table of SUSTAINABLE save abilities -- effects that
 * last "until the end of the source's next turn" unless the source Sustains
 * them (Haunting Melody, Hypnosis), repeat each time they are Sustained
 * (Soul Scream), or are extended by a Sustain (Mark Target). Same pattern as
 * npc-ability-overrides.mjs (#935): an entry supplies the descriptor fields
 * the grammar cannot read, matched by the item's name + save type and only
 * while every `verifiedText` string is still in the item's plain text, so a
 * changed compendium text disables the entry (and fails
 * tests/npc-sustained-abilities.test.mjs) instead of serving a stale outcome.
 *
 * Besides the #935 outcome fields (`shape`, `degrees`, `targetFilter`,
 * `immuneSeconds`) an entry carries:
 *   sustain:    { expiry, maxRounds?, repeatsWithoutSave, actionName,
 *                 dismissible?, allyDesignation?: { max } }
 *   targeting:  { allowModes?, affectsMindless? }   (on top of targetFilter)
 *   escalation: { condition, perFail, perCritFail, max }
 *   compulsion: { kind: "moveToward", stayWithin?, criticalFailureOnly?,
 *                 onlyIfSourceMoved?, endsOnAttack }
 * A condition with `durationSeconds: "actorNextTurnEnd"` lapses at the end of
 * the SOURCE's next turn (dungeon-combat.mjs already tracks that expiry).
 *
 * Pure data plus a matcher; no Foundry API surface.
 */

const degree = (conditions = [], { none = false, immuneSeconds = null, effects } = {}) => ({
  none,
  conditions,
  penalties: [],
  immuneSeconds,
  ...(effects ? { effects } : {}),
});

const UNTIL_SOURCE_TURN_END = "actorNextTurnEnd";

/** Mark Target's effect: the system's own bestiary effect item (verified in
 * pf2e's bestiary-effects pack: -1 status penalty to attacks against, and
 * saves against effects from, aeons; 1 day). */
const VENATORS_MARK = Object.freeze({
  kind: "grantEffect",
  uuid: "Compendium.pf2e.bestiary-effects.Item.2TlbtDHEGcFG8NPF",
  name: "Effect: Venator's Mark",
});

export const SUSTAINED_ABILITIES = Object.freeze([
  {
    name: "Haunting Melody",
    save: "will",
    // Nosoi (Monster Core). Reviewer note: no success block -- a success is
    // no effect, but "a creature that succeeds at its save is temporarily
    // immune for 24 hours" (a critical success is a success). A failure is
    // Fascinated until the end of the nosoi's next turn; a critical failure
    // also compels the creature toward the nosoi (compulsion, critical
    // failure only; ends if attacked). Living or undead creatures only, mindless
    // undead included ("despite being a mental effect"), psychopomps immune.
    verifiedText: [
      "Each living or undead creature within a",
      "The effect lasts until the end of the nosoi's next turn, but the nosoi can Sustain it.",
      "A creature that succeeds at its save is temporarily immune for 24 hours.",
      "Despite being a mental effect, this ability affects mindless undead.",
      "Psychopomps are immune to this ability.",
      "Failure The creature is Fascinated with the nosoi.",
      "must spend each of its actions on its turn to move closer to the nosoi",
    ],
    descriptor: {
      shape: { areaType: "emanation", distanceFeet: 60 },
      immuneSeconds: null,
      targetFilter: { excludeTraits: ["psychopomp"], excludeNames: [], livingOnly: false },
      targeting: { allowModes: ["living", "undead"], affectsMindless: true },
      sustain: { expiry: UNTIL_SOURCE_TURN_END, repeatsWithoutSave: true, actionName: "Sustain" },
      compulsion: { kind: "moveToward", criticalFailureOnly: true, endsOnAttack: true },
      degrees: {
        criticalSuccess: degree([], { none: true, immuneSeconds: 86400 }),
        success: degree([], { none: true, immuneSeconds: 86400 }),
        failure: degree([{ slug: "fascinated", value: null, durationSeconds: UNTIL_SOURCE_TURN_END }]),
        criticalFailure: degree([{ slug: "fascinated", value: null, durationSeconds: UNTIL_SOURCE_TURN_END }]),
      },
    },
  },
  {
    name: "Soul Scream",
    save: "will",
    // Irnakurse (Monster Core). Reviewer note: "failure: stupefied 1" has no
    // stated end (a full night's rest lowers it), so it is applied unlimited;
    // a critical failure is "as failure, except the stupefied value increases
    // by 2 instead of by 1" (so Stupefied 2 on a first use). Further failed
    // saves raise the value (escalation, max 4). A Sustain repeats the
    // effect without a new save for up to 6 rounds.
    verifiedText: [
      "All non-aberration creatures within a",
      "The irnakurse can Sustain Soul Scream for up to 6 rounds; each time it does, it repeats the effect without a new save.",
      "Critical Success The creature is unaffected, and it's temporarily immune to Soul Scream for 24 hours.",
      "Success The creature is Stupefied 1 for 1 round.",
      "Further failed saves against Soul Scream increase the stupefied value by 1, to a maximum of Stupefied 4.",
      "As failure, except the stupefied value increases by 2 instead of by 1.",
    ],
    descriptor: {
      shape: { areaType: "emanation", distanceFeet: 10 },
      immuneSeconds: null,
      targetFilter: { excludeTraits: ["aberration"], excludeNames: [], livingOnly: false },
      sustain: { expiry: UNTIL_SOURCE_TURN_END, maxRounds: 6, repeatsWithoutSave: true, actionName: "Sustain" },
      escalation: { condition: "stupefied", perFail: 1, perCritFail: 2, max: 4 },
      degrees: {
        criticalSuccess: degree([], { none: true, immuneSeconds: 86400 }),
        success: degree([{ slug: "stupefied", value: 1, durationSeconds: 6 }]),
        failure: degree([{ slug: "stupefied", value: 1, durationSeconds: null }]),
        criticalFailure: degree([{ slug: "stupefied", value: 2, durationSeconds: null }]),
      },
    },
  },
  {
    name: "Hypnosis",
    save: "will",
    // Lunar Naga (Bestiary 2). Reviewer note: no degree blocks; "must succeed
    // at a Will save or become fascinated" -- a success is no effect, a
    // critical failure also drops what the creature carries (every held item;
    // the executor drops them). "If the naga moves, affected creatures are
    // compelled to remain within 30 feet ... If a creature is unable to end its
    // turn within 30 feet of the naga, the effect ends for that creature":
    // compulsion with stayWithin 30. Sustained with Sustain a Spell. The text
    // spells the area "30.foot emanation" (no template), so the shape is stated here.
    verifiedText: [
      "All creatures within a 30.foot emanation must succeed at a",
      "or become Fascinated until the end of the naga's next turn",
      "on a critical failure, fascinated creatures drop whatever items they are carrying as well",
      "The lunar naga can Sustain a Spell on Hypnosis.",
      "If a creature is unable to end its turn within 30 feet of the naga, the effect ends for that creature.",
    ],
    descriptor: {
      shape: { areaType: "emanation", distanceFeet: 30 },
      immuneSeconds: null,
      targetFilter: { excludeTraits: [], excludeNames: [], livingOnly: false },
      sustain: { expiry: UNTIL_SOURCE_TURN_END, repeatsWithoutSave: false, actionName: "Sustain a Spell" },
      compulsion: { kind: "moveToward", stayWithin: 30, onlyIfSourceMoved: true, endsOnAttack: true },
      degrees: {
        criticalSuccess: degree([], { none: true }),
        success: degree([], { none: true }),
        failure: degree([{ slug: "fascinated", value: null, durationSeconds: UNTIL_SOURCE_TURN_END }]),
        criticalFailure: degree(
          [{ slug: "fascinated", value: null, durationSeconds: UNTIL_SOURCE_TURN_END }],
          { effects: [{ kind: "dropHeldItems" }] },
        ),
      },
    },
  },
  {
    name: "Mark Target",
    save: "reflex",
    // Venator (Monster Core 2). Reviewer note: "The target can avoid becoming
    // marked with a successful save": success and critical success are no
    // effect; failure and critical failure are marked (the system's Effect:
    // Venator's Mark, 1 day). Sustain designates up to 5 trusted allies the
    // same penalties apply against; the venator can Dismiss. The mark is
    // not subject to the turn-end lapse (it "fades away naturally after 1
    // day"), so there is no `until`. The compendium text drops "ff" ligatures
    // ("efect", "fnds"); the strings below are exactly as shipped.
    verifiedText: [
      "The target can avoid becoming marked with a successful",
      "The target takes a –1 status penalty to all attacks against the venator and other aeons",
      "The venator can Sustain this efect to designate up to 5 other creatures as trusted allies",
      "The venator can Dismiss the mark. Otherwise, it fades away naturally after 1 day.",
    ],
    descriptor: {
      shape: { rangeFeet: 60 },
      immuneSeconds: null,
      targetFilter: { excludeTraits: [], excludeNames: [], livingOnly: false },
      sustain: {
        expiry: null,
        repeatsWithoutSave: false,
        actionName: "Sustain",
        dismissible: true,
        allyDesignation: { max: 5 },
      },
      degrees: {
        criticalSuccess: degree([], { none: true }),
        success: degree([], { none: true }),
        failure: degree([], { effects: [{ ...VENATORS_MARK }] }),
        criticalFailure: degree([], { effects: [{ ...VENATORS_MARK }] }),
      },
    },
  },
]);

/** The reviewed sustainable-ability fields for `item`, or `null`: matched by
 * name and save type, and only while every `verifiedText` is still in
 * `plainText` (the item's description rendered as plain text). A fresh copy
 * every call, so a caller can never mutate the table. */
export function findSustainedAbility(item, plainText, saveType) {
  const name = item?.name;
  if (!name) return null;
  const entry = SUSTAINED_ABILITIES.find((e) => e.name === name && e.save === saveType);
  if (!entry) return null;
  const text = String(plainText ?? "").replace(/\s+/g, " ");
  if (!entry.verifiedText.every((t) => text.includes(t))) return null;
  return structuredClone(entry.descriptor);
}

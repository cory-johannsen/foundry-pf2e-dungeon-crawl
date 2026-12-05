/**
 * #1104: the reviewed table of area forced-movement and zone-plus-save
 * abilities -- "Hurricane Blast" (Jaathoom, Djinni) and "Solidify Mist"
 * (Mist Stalker), plus #1611's "Entangling Rune" (Rune Dragon). None fits the #935 grammar: the aura they act in is a
 * separate aura item of the same creature (the ability text names no radius),
 * Hurricane Blast moves every creature in the aura in a direction the source
 * CHOOSES per use, and Solidify Mist both reshapes the terrain and forces a
 * save on one creature the executor picks. This table is the reviewed,
 * hand-written mapping (the #935 override-table pattern, the same shape as
 * npc-aura-linked-abilities.mjs).
 *
 * An entry applies only while every `verifiedText` string is still in the
 * item's plain text (condition links rendered as their labels). A changed
 * compendium text disables the entry (the ability is not offered, exactly as
 * before) and fails tests/npc-area-move-abilities.test.mjs, so it is
 * re-reviewed rather than serving a stale outcome. The save, DC, action cost
 * and frequency still come from the item's own enrichers; this table
 * supplies the aura radius (read from each creature's own aura item and
 * checked by an oracle test), the targeting exclusions and the outcome.
 *
 * Pure data plus a matcher; no Foundry API surface.
 */

const noEffect = () => ({ none: true, conditions: [], penalties: [], immuneSeconds: null, effects: [] });
const prone = { slug: "prone", value: null, durationSeconds: null };
const immobilized = { slug: "immobilized", value: null, durationSeconds: null };
const heldOneMinute = { slug: "immobilized", value: null, durationSeconds: 60 };
/** The generic "move this creature" effect of a Hurricane Blast failure; the
 * direction is the source's per-use choice (resolved by executeAreaMove). */
const moved = (feet) => ({ kind: "forcedMove", op: "areaChoice", feet });

/** Success and critical success avoid the effect (PF2e: an unlisted critical
 * success uses the success effect). `failure` also serves critical failure
 * unless a critical failure block is given. */
const blasted = ({ feet, criticalFailureConditions = [] }) => ({
  criticalSuccess: noEffect(),
  success: noEffect(),
  failure: { none: false, conditions: [], penalties: [], immuneSeconds: null, effects: [moved(feet)] },
  criticalFailure: { none: false, conditions: criticalFailureConditions, penalties: [], immuneSeconds: null, effects: [moved(feet)] },
});

const BLAST_CHOICE = Object.freeze(["push", "orbit-cw", "orbit-ccw"]);
// "Creatures with the air trait are immune" (Djinni) / "without the air
// trait" (Jaathoom). Allies of the source are moved too (rules as written).
const BLAST_TARGETING = Object.freeze({ excludeTraits: ["air"], includeAllies: true });

export const AREA_MOVE_ABILITIES = Object.freeze([
  {
    name: "Hurricane Blast",
    save: "fortitude",
    // Jaathoom (Monster Core; air, arcane; 1 action; once per round).
    // Reviewer note: "moves all creatures without the air trait in their
    // turbulent skies aura 20 feet directly away, clockwise, or
    // counterclockwise"; the aura (Turbulent Skies) is 20 feet. Success
    // avoids being moved; the text has no critical-failure rider. The
    // creature's per-use choice is push (directly away), orbit clockwise or
    // orbit counterclockwise. The aura can be deactivated by its own action
    // ("activate or deactivate this aura") -- the module has no aura on/off
    // state to read, so it is treated as active.
    verifiedText: [
      "The jaathoom moves all creatures without the air trait in their turbulent skies aura 20 feet directly away, clockwise, or counterclockwise.",
      "A creature avoids being moved if it succeeds at a",
    ],
    descriptor: {
      shape: { areaType: "emanation", distanceFeet: 20 },
      areaMove: { kind: "hurricaneBlast", choice: BLAST_CHOICE, feet: 20, targeting: BLAST_TARGETING },
      degrees: blasted({ feet: 20 }),
    },
  },
  {
    name: "Hurricane Blast",
    save: "fortitude",
    // Djinni (Bestiary; air, arcane; 1 action; once per round). Reviewer
    // note: the aura (Whirlwind) is 20 feet. "pushes back 20 feet, or forces
    // all creatures in the aura to move 20 feet clockwise or
    // counterclockwise"; success avoids being moved; a critical failure also
    // knocks the creature Prone; creatures with the air trait are immune.
    verifiedText: [
      "The djinni all creatures in its whirlwind pushes back 20 feet, or forces all creatures in the aura to move 20 feet clockwise or counterclockwise.",
      "On a success, it avoids being moved, and on a critical failure it falls Prone in addition to being moved.",
      "Creatures with the air trait are immune.",
    ],
    descriptor: {
      shape: { areaType: "emanation", distanceFeet: 20 },
      areaMove: { kind: "hurricaneBlast", choice: BLAST_CHOICE, feet: 20, targeting: BLAST_TARGETING },
      degrees: blasted({ feet: 20, criticalFailureConditions: [prone] }),
    },
  },
  {
    name: "Solidify Mist",
    save: "reflex",
    // Mist Stalker (Monster Core 2; primal, water; 1 action). Reviewer note:
    // the aura (Mist Cloud) is 15 feet. Two steps in one action: the aura
    // becomes difficult terrain until the start of the stalker's next turn
    // (every movement mode, the stalker included -- the text excludes no
    // one), and the stalker thickens the mist around ONE Medium-or-smaller
    // creature in the cloud, which must save or be Immobilized until it
    // Escapes or is no longer in the cloud's emanation. The text states no
    // Escape DC: the save DC (20) is used.
    verifiedText: [
      "The mist stalker makes its mist cloud congeal, causing the aura to be difficult terrain until the start of the mist stalker's next turn.",
      "the mist stalker can make the mist even thicker around a single Medium or smaller creature within the cloud.",
      "become Immobilized until it Escapes or is no longer in the mist cloud's emanation.",
    ],
    descriptor: {
      shape: { areaType: "emanation", distanceFeet: 15 },
      areaMove: {
        kind: "solidifyMist",
        zone: {
          shape: "emanation",
          distanceFeet: 15,
          // The module's terrain vocabulary has no bare "difficult" kind: a
          // mode-scoped zone is a pure cost zone for exactly the listed modes
          // (terrain-modes.mjs), so every mode is listed.
          terrain: { kind: "rubble", appliesToModes: ["land", "fly", "swim", "burrow", "climb"] },
          durationUntil: "sourceNextTurnStart",
          followsSource: true,
        },
        singleTargetSave: {
          save: "reflex",
          maxSize: "medium",
          target: "executorPicks",
          immobilized: { endsWhen: ["leavesZone", "escape"], escapeDC: "saveDC" },
        },
      },
      degrees: {
        criticalSuccess: noEffect(),
        success: noEffect(),
        failure: { none: false, conditions: [immobilized], penalties: [], immuneSeconds: null, effects: [] },
        criticalFailure: { none: false, conditions: [immobilized], penalties: [], immuneSeconds: null, effects: [] },
      },
    },
  },
  {
    name: "Entangling Rune",
    save: "reflex",
    // Rune Dragon, four rows (Adult and Ancient, each with a Spellcaster
    // variant; Monster Core 2; arcane; 1 action; no frequency). Reviewer note:
    // a trapping rune in a 10-foot burst within 60 feet (the parser reads the
    // shape and the DC, 34 or 41, from each item). A creature other than the
    // dragon that enters it or ends its turn in it rolls the save; success
    // removes the rune, failure Immobilizes for 1 minute or until it Escapes
    // (a critical failure is a failure; the text states no Escape DC, so the
    // save DC is used). The rune holds one creature at a time and vanishes on
    // a success against it, a successful Escape, after 1 minute, or when an
    // adjacent creature uses Interact. It outlives the dragon (the text ties
    // its lifetime to those conditions only).
    verifiedText: [
      "creates a large trapping rune in a",
      "A creature other than the dragon that enters a trapped area or ends their turn in the trapped area activates the rune, causing it to entangle them.",
      "save or become Immobilized for 1 minute or until it Escapes.",
      "The rune can trap only a single creature at a time.",
      "The rune vanishes either when a creature succeeds against the rune, when a creature successfully Escapes the rune, or after 1 minute.",
      "A creature adjacent to the rune can use an Interact action to remove the rune.",
    ],
    descriptor: {
      areaMove: {
        kind: "entanglingRune",
        zone: { shape: "burst", distanceFeet: 10, durationSeconds: 60, persistsWithoutSource: true },
      },
      degrees: {
        criticalSuccess: noEffect(),
        success: noEffect(),
        failure: { none: false, conditions: [heldOneMinute], penalties: [], immuneSeconds: null, effects: [] },
        criticalFailure: { none: false, conditions: [heldOneMinute], penalties: [], immuneSeconds: null, effects: [] },
      },
    },
  },
]);

/** The reviewed area-move descriptor for `item`, or `null`: matched by name
 * and save type, and only while every `verifiedText` is still in `plainText`
 * (the item's description rendered as plain text). A fresh copy every call,
 * so a caller can never mutate the table. */
export function findAreaMoveAbility(item, plainText, saveType) {
  const name = item?.name;
  if (!name) return null;
  const text = String(plainText ?? "").replace(/\s+/g, " ");
  const entry = AREA_MOVE_ABILITIES.find(
    (e) => e.name === name && e.save === saveType && e.verifiedText.every((t) => text.includes(t)),
  );
  return entry ? structuredClone(entry.descriptor) : null;
}

// The creatures each entry serves, in table order.
const CREATURES = Object.freeze([
  ["Jaathoom"],
  ["Djinni"],
  ["Mist Stalker"],
  ["Rune Dragon (Adult)", "Rune Dragon (Adult, Spellcaster)", "Rune Dragon (Ancient)", "Rune Dragon (Ancient, Spellcaster)"],
]);

/** Every entry's name and creatures, for the golden audit. */
export function areaMoveAuditRows() {
  return AREA_MOVE_ABILITIES.map((entry, i) => ({ name: entry.name, creatures: [...CREATURES[i]] }));
}

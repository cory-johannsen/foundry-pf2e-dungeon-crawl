/**
 * #1120: kinetic state for AI kineticists -- a pure reader over the actor's own
 * items/effects/roll options (nothing stored but the once-per-round junction
 * marker), plus the audit classifier that decides which `impulse-state` rows
 * reduce to the closed predicates in kinetic-requires.mjs.
 *
 * Slugs verified in #1120 against the pf2e 8.5.0 packs (class-features,
 * feat-effects, actions) and system source (pf2e.mjs):
 *  - class features (type feat, pack class-features): `kinetic-gate` (grants
 *    the element gate(s) via a ChoiceSet `kinetic-gate:initial` = single-gate |
 *    dual-gate), element gates `air-gate` `earth-gate` `fire-gate` `metal-gate`
 *    `water-gate` `wood-gate` (tag kineticist-kinetic-gate), `kinetic-aura`
 *    (grants Channel Elements), Gate's Threshold `gates-threshold` (lvl 5),
 *    `second-gates-threshold` (9), `third-gates-threshold` (13),
 *    `fourth-gates-threshold` (17), `gate-junction`, `final-gate`;
 *  - the aura: action `channel-elements` (1 action, selfEffect Compendium.pf2e.
 *    feat-effects.Item.pLurcSPQb2gjAzoP = effect `effect-kinetic-aura`, an
 *    unlimited-duration effect with an Aura rule element, slug `kinetic-aura`);
 *    the system itself tests `actor.rollOptions.all["self:effect:kinetic-aura"]`
 *    (ElementalBlast.attack) and the `effect-kinetic-aura` item (the blast
 *    macro);
 *  - the system keeps the kinetic elements in `flags.pf2e.kineticist.elements`
 *    (ActiveEffectLike from the kinetic gate and each Gate's Threshold);
 *  - impulse junctions: roll option `junction:<element>:impulse` (a gate
 *    junction chosen as "impulse"), plus the single-gate kineticist's own
 *    element ("kinetic-gate:initial:single-gate" roll option).
 * NEEDS LIVE VERIFICATION: the exact key under which the kinetic-gate item
 * stores its single/dual choice (read defensively below) and which roll
 * options the live actor exposes.
 */
import { splitAbilityBlocks, renderPlain } from "./npc-self-parse.mjs";
import { explainTargetedFeat } from "./feat-action-shapes.mjs";
import { KINETIC_ELEMENTS, KINETIC_STATE_TEXT_RE, kineticRequiresHold, parseStateRequirement } from "./kinetic-requires.mjs";

export { KINETIC_ELEMENTS, kineticRequiresHold };

export const MODULE_ID = "pf2e-dungeon-crawl";

export const KINETIC_SLUGS = Object.freeze({
  gate: "kinetic-gate",
  aura: "kinetic-aura",
  elementGates: Object.freeze(Object.fromEntries(KINETIC_ELEMENTS.map((el) => [el, `${el}-gate`]))),
  thresholds: Object.freeze(["gates-threshold", "second-gates-threshold", "third-gates-threshold", "fourth-gates-threshold"]),
  gateJunction: "gate-junction",
  auraEffect: "effect-kinetic-aura",
  auraEffectUuid: "Compendium.pf2e.feat-effects.Item.pLurcSPQb2gjAzoP",
  channelElements: "channel-elements",
  rollOptions: Object.freeze({ aura: "self:effect:kinetic-aura", singleGate: "kinetic-gate:initial:single-gate" }),
});

const slugOf = (i) => String(i?.system?.slug ?? i?.slug ?? "");
const itemsOf = (actor) => {
  const raw = actor?.items;
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.contents) ? raw.contents : raw && typeof raw[Symbol.iterator] === "function" ? [...raw] : [];
  return list.filter(Boolean);
};

/** The round the junction last fired for `actor`, or null. */
export function junctionRoundOf(actor) {
  try {
    const stored = actor?.getFlag?.(MODULE_ID, "junctionRound") ?? actor?.flags?.[MODULE_ID]?.junctionRound;
    return Number.isInteger(stored) ? stored : null;
  } catch {
    return null;
  }
}

const currentRound = (actor, opts) => (Number.isInteger(opts?.round) ? opts.round : Number.isInteger(actor?.combat?.round) ? actor.combat.round : Number.isInteger(globalThis.game?.combat?.round) ? globalThis.game.combat.round : null);

const NOT_KINETICIST = Object.freeze({ isKineticist: false, elements: [], gateDepth: 0, auraActive: false, singleGate: false, junctionElements: [], junctionUsedThisRound: false });

/**
 * `{ isKineticist, elements[], gateDepth, auraActive, auraElement?, singleGate,
 * junctionElements[], junctionUsedThisRound }`. A pure read; never throws. An
 * actor without the kinetic gate class feature and at least one element gate
 * (data drift, or simply not a kineticist) is `isKineticist: false` and no
 * kinetic feat is offered for it.
 */
export function kineticState(actor, opts = {}) {
  try {
    const items = itemsOf(actor);
    const bySlug = new Map();
    for (const i of items) {
      const s = slugOf(i);
      if (s && !bySlug.has(s)) bySlug.set(s, i);
    }
    const gate = bySlug.get(KINETIC_SLUGS.gate);
    const fromItems = KINETIC_ELEMENTS.filter((el) => bySlug.has(KINETIC_SLUGS.elementGates[el]));
    const flagged = actor?.flags?.pf2e?.kineticist?.elements ?? actor?.flags?.system?.kineticist?.elements;
    const flaggedElements = Array.isArray(flagged) ? flagged.filter((el) => KINETIC_ELEMENTS.includes(el)) : [];
    const elements = KINETIC_ELEMENTS.filter((el) => fromItems.includes(el) || flaggedElements.includes(el));
    if (!gate || !elements.length) return { ...NOT_KINETICIST, junctionElements: [] };

    const ro = actor?.rollOptions?.all ?? {};
    const auraActive = bySlug.has(KINETIC_SLUGS.auraEffect) || ro[KINETIC_SLUGS.rollOptions.aura] === true;
    const selections = Object.values(gate.flags?.pf2e?.rulesSelections ?? {});
    const singleGate = ro[KINETIC_SLUGS.rollOptions.singleGate] === true || selections.includes("single-gate");
    // A single-gate kineticist's impulse junction belongs to its initial element
    // (the first element gate on the sheet; forks add later ones); a gate
    // junction chosen as "impulse" adds `junction:<element>:impulse`.
    const initial = items.map(slugOf).map((s) => KINETIC_ELEMENTS.find((el) => KINETIC_SLUGS.elementGates[el] === s)).find(Boolean);
    const junctionElements = KINETIC_ELEMENTS.filter((el) => ro[`junction:${el}:impulse`] === true || (singleGate && el === initial));
    const round = currentRound(actor, opts);
    const used = junctionRoundOf(actor);
    return {
      isKineticist: true,
      elements,
      gateDepth: KINETIC_SLUGS.thresholds.filter((s) => bySlug.has(s)).length,
      auraActive,
      ...(auraActive && elements.length === 1 ? { auraElement: elements[0] } : {}),
      singleGate,
      junctionElements,
      junctionUsedThisRound: round !== null && used === round,
    };
  } catch {
    return { ...NOT_KINETICIST, junctionElements: [] };
  }
}

/** `kineticRequiresHold` over a live actor: computes the state first. */
export function evaluateKineticRequires(requires, { actor, round, actionCost = null, impulseElement = null, state = null } = {}) {
  return kineticRequiresHold(requires, { state: state ?? kineticState(actor, { round }), actionCost, impulseElement });
}

/**
 * Records that `actor`'s impulse junction fired in `round` (flags.pf2e-dungeon-
 * crawl.junctionRound). Must run on a client allowed to write the actor (the
 * GM/owner). Returns true when written, false (never throws) on failure.
 */
export async function markJunctionUsed(actor, round) {
  try {
    if (!Number.isInteger(round)) return false;
    await actor.setFlag(MODULE_ID, "junctionRound", round);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1120: could not record the junction round:`, err?.message ?? err);
    return false;
  }
}

// --- audit classification ---------------------------------------------------

const elementTraitsOf = (traits) => (traits ?? []).filter((t) => KINETIC_ELEMENTS.includes(t));

/**
 * Re-evaluates an `impulse-state` audit entry: `{ outcome: "parses-with-state",
 * requires }` when the ONLY state in its text is a closed Requirements phrase
 * (plus the rules-implied aura/element gating of an impulse) and the rest parses
 * through #947's shapes; otherwise `{ outcome: "impulse-state", reason }`.
 */
export function classifyImpulseState(entry) {
  try {
    const blocks = splitAbilityBlocks(String(entry.description ?? ""));
    const requirementText = blocks.requirements == null ? null : renderPlain(blocks.requirements).replace(/\s+/g, " ").trim();
    const requires = [];
    if (requirementText) {
      const parsed = parseStateRequirement(requirementText);
      if (parsed) requires.push(...parsed);
      else if (KINETIC_STATE_TEXT_RE.test(requirementText)) return { outcome: "impulse-state", reason: "requirement refers to the kinetic aura/gate/junction outside the closed phrases (#1120)" };
    }
    const effectText = renderPlain(blocks.effect);
    if (KINETIC_STATE_TEXT_RE.test(effectText)) return { outcome: "impulse-state", reason: "effect text refers to the kinetic aura/gate/junction beyond the closed predicates (#1120)" };
    // Rules-implied gating: an impulse can't be used with the aura down, and is
    // of the actor's own element.
    const isImpulse = (entry.traits ?? []).includes("impulse");
    if (isImpulse && !requires.some((p) => p.type === "auraActive")) requires.unshift({ type: "auraActive" });
    for (const element of elementTraitsOf(entry.traits)) requires.push({ type: "elementIs", element });
    const stripped = requirementText && parseStateRequirement(requirementText) ? `<p>${blocks.effect}</p>` : String(entry.description ?? "");
    const item = {
      type: entry.type, slug: entry.slug, name: entry.name,
      system: {
        actionType: { value: entry.actionType }, actions: { value: entry.actions },
        traits: { value: [...(entry.traits ?? []), "fighter"] }, frequency: entry.frequency, selfEffect: null, description: { value: stripped },
      },
    };
    const { descriptor, reason } = explainTargetedFeat(item);
    if (!descriptor) return { outcome: "impulse-state", reason: reason ?? "text does not parse through the shapes" };
    return { outcome: "parses-with-state", shape: descriptor.shape, requires };
  } catch {
    return { outcome: "impulse-state", reason: "unreadable" };
  }
}

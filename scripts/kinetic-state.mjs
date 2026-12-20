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
import { explainTargetedFeat, classifyElementalTransformation } from "./feat-action-shapes.mjs";
import { CLEAR_AS_AIR_SLUG, isReviewedClearAsAir } from "./clear-as-air.mjs";
import { TWO_ELEMENT_INFUSION_SLUG, isReviewedTwoElementInfusion } from "./two-element-infusion.mjs"; // #2169
import { FRESH_PRODUCE_SLUG, isReviewedFreshProduce } from "./fresh-produce.mjs";
import { CONFLAGRATION_SLUG, isReviewedConflagration } from "./conflagration-walk.mjs";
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
    // #3014: live the flag is an Array of { label, value } objects (pf2e's prepared flag); a plain string is accepted too.
    const flaggedElements = Array.isArray(flagged) ? flagged.map((el) => (typeof el === "string" ? el : el?.value)).filter((el) => KINETIC_ELEMENTS.includes(el)) : [];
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

// --- per-row impulse-state reasons (#1857) -------------------------------------------------------

/**
 * #1857: why each kineticist `impulse-state` row stays unmodelled, keyed by the feat's slug (the audit
 * fixture's `reason` column). A row names its follow-up ticket where one exists; a "reason only" row has
 * none (the machinery it would need is out of scope). Elemental Transformation is modelled (spellEffectSelf);
 * its reason applies only if its text drifts from the reviewed wording.
 */
export const IMPULSE_STATE_REASONS = Object.freeze({
  "clear-as-air": "its text no longer matches the reviewed pf2e 8.7.2 wording, so the modelled entry is disabled (#2167)",
  "walk-through-the-conflagration": "its text no longer matches the reviewed pf2e 8.7.2 wording, so the modelled entry is disabled (#2168)",
  "two-element-infusion": "its text no longer matches the reviewed pf2e 8.7.2 wording, so the modelled entry is disabled (#2169)",
  "fresh-produce": "its text no longer matches the reviewed pf2e 8.7.2 wording, so the modelled entry is disabled (#2170)",
  "crawling-fire": "summons a creature (a fire that crawls), which an impulse cannot yet request from the summon machinery; reason only, no ticket",
  "igneogenesis": "creates a stone object from fire in the aura; object creation is not modelled; reason only, no ticket",
  "rattle-the-earth": "casts Earthquake with you as the source; the spell's area and terrain effects from the actor are not modelled; reason only, no ticket",
  "drowning-mist": "a stance that makes the aura terrain and imposes breath-holding on creatures in it; aura terrain and breath tracking for it are not modelled; reason only, no ticket",
  "eternal-torch": "lights an object with unlimited-duration light; unlimited-duration light sources are not modelled; reason only, no ticket",
  "omnikinesis": "replaces one of your impulse feats outside combat; feat replacement is not modelled; reason only, no ticket",
  "extract-element": "not found in the pf2e 8.7.2 packs by name, so the audit entry is the only reference and no reviewed text exists to pin; reason only, no ticket",
  "elemental-transformation": "its text no longer matches the reviewed pf2e 8.7.2 wording, so the modelled entry is disabled (#1857)",
});

/** The recorded reason for a row, or null when the slug has none (a row outside the 14). */
export function impulseStateReason(slug) {
  return Object.hasOwn(IMPULSE_STATE_REASONS, slug) ? IMPULSE_STATE_REASONS[slug] : null;
}

// --- Elemental Transformation (#1857) -----------------------------------------------------------

/** The lowest spell rank Elemental Form can be cast at (it is a 5th-rank spell). */
export const ELEMENTAL_FORM_MIN_RANK = 5;
const MAX_SPELL_RANK = 10;

/**
 * The spell rank Elemental Transformation heightens Elemental Form to: "any spell rank up to half your
 * level rounded up", taken at the highest, capped at the top spell rank (10). Null when that is below the
 * spell's own rank 5 (a rank-4 Elemental Form does not exist) or the level is not a number.
 */
export function elementalFormRank(level) {
  if (!Number.isFinite(level)) return null;
  const rank = Math.min(MAX_SPELL_RANK, Math.ceil(level / 2));
  return rank >= ELEMENTAL_FORM_MIN_RANK ? rank : null;
}

/**
 * `{ element, rank }` for an actor with `state` (kineticState) at `level`, or null. The feat's prerequisite is
 * exactly one kinetic element and its effect is "the same trait as your kinetic element", so a kineticist
 * with two elements is not offered it: no element is chosen for it.
 */
export function elementalTransformationPlan(state, level) {
  if (!state?.isKineticist || state.elements?.length !== 1) return null;
  const rank = elementalFormRank(level);
  return rank === null ? null : { element: state.elements[0], rank };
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
      else if (KINETIC_STATE_TEXT_RE.test(requirementText)) return { outcome: "impulse-state", reason: impulseStateReason(entry.slug) ?? "requirement refers to the kinetic aura/gate/junction outside the closed phrases (#1120)" };
    }
    // #1857: Elemental Transformation's reviewed text reduces to the spellEffectSelf shape.
    const transformation = classifyElementalTransformation(entry.description);
    if (transformation && entry.slug === "elemental-transformation") return { outcome: "parses-with-state", shape: "spellEffectSelf", requires: transformation.requires };
    // #2167: Clear as Air's reviewed text (the description hash) reduces to the conditionSelf shape.
    if (entry.slug === CLEAR_AS_AIR_SLUG && isReviewedClearAsAir(entry.description)) return { outcome: "parses-with-state", shape: "conditionSelf", requires: [{ type: "auraActive" }, { type: "elementIs", element: "air" }] };
    // #2170: Fresh Produce's reviewed text (the description hash) reduces to the producePlant shape.
    if (entry.slug === FRESH_PRODUCE_SLUG && isReviewedFreshProduce(entry.description)) return { outcome: "parses-with-state", shape: "producePlant", requires: [{ type: "auraActive" }, { type: "elementIs", element: "wood" }] };
    // #2168: Walk Through the Conflagration's reviewed text (the description hash) reduces to the conflagration shape.
    if (entry.slug === CONFLAGRATION_SLUG && isReviewedConflagration(entry.description)) return { outcome: "parses-with-state", shape: "conflagration", requires: [{ type: "auraActive" }, { type: "elementIs", element: "fire" }] };
    // #2169: Two-Element Infusion's reviewed text (the description hash) is the infusion shape (free action, pending record, pair blast).
    if (entry.slug === TWO_ELEMENT_INFUSION_SLUG && isReviewedTwoElementInfusion(entry.description)) return { outcome: "parses-with-state", shape: "infusion", requires: [{ type: "auraActive" }] };
    const effectText = renderPlain(blocks.effect);
    if (KINETIC_STATE_TEXT_RE.test(effectText)) return { outcome: "impulse-state", reason: impulseStateReason(entry.slug) ?? "effect text refers to the kinetic aura/gate/junction beyond the closed predicates (#1120)" };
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

// --- Channel Elements / aura activation -----------------------------------------------------------

/** The first element trait of an impulse's traits, or null. */
export function impulseElementOf(traits) {
  return (traits ?? []).find((t) => KINETIC_ELEMENTS.includes(t)) ?? null;
}

/**
 * The `kineticAura` vocabulary entry for `actor`, or null: the actor is a
 * kineticist with the aura DOWN, owns the Channel Elements action, can afford
 * its cost, has not channelled this round, and `availableImpulses` (the
 * allowlisted aura-dependent impulses that would be available once the aura is
 * up, computed by the caller) is non-empty -- Channel Elements is only worth an
 * action when it unlocks something.
 */
export function kineticAuraEntry(actor, availableImpulses, { actionsRemaining = 0, round } = {}) {
  try {
    const state = kineticState(actor, { round });
    if (!state.isKineticist || state.auraActive || !availableImpulses?.length) return null;
    const channel = [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])].find((i) => slugOf(i) === KINETIC_SLUGS.channelElements);
    if (!channel) return null;
    const cost = channel.system?.actions?.value ?? 1;
    if (!Number.isInteger(cost) || cost < 1 || cost > actionsRemaining) return null;
    const r = currentRound(actor, { round });
    if (r !== null && auraChannelRoundOf(actor) === r) return null;
    return {
      itemId: channel.id, slug: KINETIC_SLUGS.channelElements, name: channel.name ?? "Channel Elements", cost,
      traits: [],
      effectSummary: `Channel Elements: kinetic aura up (${state.elements.join("/")})`,
    };
  } catch {
    return null;
  }
}

/** The round Channel Elements last ran for `actor`, or null. */
export function auraChannelRoundOf(actor) {
  try {
    const stored = actor?.getFlag?.(MODULE_ID, "auraChannelRound") ?? actor?.flags?.[MODULE_ID]?.auraChannelRound;
    return Number.isInteger(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** Records that Channel Elements ran in `round` (never throws; true when written). */
export async function markAuraChannelled(actor, round) {
  try {
    if (!Number.isInteger(round)) return false;
    await actor.setFlag(MODULE_ID, "auraChannelRound", round);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1120: could not record the aura channel round:`, err?.message ?? err);
    return false;
  }
}

/**
 * `effectSource` (the Effect: Kinetic Aura source) with its aura-size ChoiceSet
 * pre-answered to `radius` feet (10 is always a legal choice; the others need
 * Aura Shaping) so the system never prompts -- the same mirroring
 * feat-effect-choices.mjs does (rule `selection` + `flags.pf2e.rulesSelections`).
 * Returns a copy; the input is untouched.
 */
export function auraEffectSource(effectSource, radius = 10) {
  const source = JSON.parse(JSON.stringify(effectSource));
  for (const rule of source.system?.rules ?? []) {
    if (rule?.key === "ChoiceSet" && rule.flag === "auraRadius") rule.selection = radius;
  }
  source.flags = { ...source.flags, pf2e: { ...source.flags?.pf2e, rulesSelections: { ...source.flags?.pf2e?.rulesSelections, auraRadius: radius } } };
  return source;
}

// --- junctions --------------------------------------------------------------------------------------

const JUNCTION_ORDER = ["Air", "Earth", "Fire", "Metal", "Water", "Wood"];
const JUNCTION_START = "described in full below.";
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** A short deterministic text hash (FNV-1a, 32-bit, hex) -- a drift pin, not security. */
export function junctionTextHash(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text ?? "").replace(/\s+/g, " ").trim()) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * The per-element impulse-junction paragraph of the Kinetic Gate class feature's
 * description ("Single Gate ... Air <text> Earth <text> ... Wood <text> Dual
 * Gate"), plain text; null when the text is not in that shape (then no junction
 * text is trusted).
 */
export function extractJunctionText(gateDescriptionHtml, element) {
  try {
    const text = renderPlain(String(gateDescriptionHtml ?? "")).replace(/\s+/g, " ").trim();
    const start = text.indexOf(JUNCTION_START);
    if (start < 0) return null;
    const wanted = JUNCTION_ORDER.indexOf(cap(element));
    if (wanted < 0) return null;
    let cursor = start + JUNCTION_START.length;
    const marks = [];
    for (const name of JUNCTION_ORDER) {
      const at = text.indexOf(` ${name} `, cursor);
      if (at < 0) return null;
      marks.push({ at, end: at + name.length + 2 });
      cursor = at + name.length + 2;
    }
    const dual = text.indexOf(" Dual Gate ", cursor);
    if (dual < 0) return null;
    const from = marks[wanted].end;
    const to = wanted + 1 < marks.length ? marks[wanted + 1].at : dual;
    const out = text.slice(from, to).trim();
    return out || null;
  } catch {
    return null;
  }
}

/**
 * Validates data/kinetic-junctions.json into `Map<element, entry>` (empty on a
 * malformed table, with a warning -- never throws). Every entry must be
 * `reviewed: true`. With the live `gateDescription` (the actor's own Kinetic
 * Gate item text), an element whose current junction text no longer hashes to
 * its pinned `textHash` is DISABLED (`descriptor: null`, `disabled` reason):
 * the compendium text changed since the descriptor was reviewed.
 */
export function loadJunctions(raw, { gateDescription = null } = {}) {
  const out = new Map();
  try {
    if (!raw || raw.version !== 1 || !Array.isArray(raw.entries)) throw new Error("not a version-1 junction table");
    for (const e of raw.entries) {
      const okDescriptor = e?.descriptor === null || (e?.descriptor?.kind === "applyEffect" && typeof e.descriptor.effectUuid === "string" && typeof e.descriptor.effectSlug === "string");
      if (!KINETIC_ELEMENTS.includes(e?.element) || e.reviewed !== true || typeof e.textHash !== "string" || typeof e.sourceText !== "string" || !okDescriptor) throw new Error(`bad entry ${JSON.stringify(e?.element)}`);
    }
    for (const e of raw.entries) {
      let entry = { element: e.element, descriptor: e.descriptor, note: e.note ?? null, textHash: e.textHash };
      if (gateDescription !== null) {
        const live = extractJunctionText(gateDescription, e.element);
        if (live === null || junctionTextHash(live) !== e.textHash) entry = { ...entry, descriptor: null, disabled: `junction text changed since it was reviewed (${e.element})` };
      }
      out.set(e.element, entry);
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #1120: kinetic junction table rejected:`, err?.message ?? err);
    return new Map();
  }
  return out;
}

/**
 * The junction step for one resolving impulse, run BEFORE the impulse's other
 * effects. `impulse` = `{ element, cost }`; `deps` = `{ junctions: Map, applyEffect(descriptor) }`.
 * When the junction is available (kinetic-requires `junctionAvailable`: the
 * impulse takes 2+ actions, its element has an impulse junction for this actor,
 * none fired this round) the round is marked used FIRST (so a failure cannot
 * grant a second junction), then the element's reviewed descriptor is applied;
 * no/disabled descriptor -> not applied, with a GM note. Returns `{ applied,
 * note?, skipped? }`; never throws -- a failure is logged and noted and the
 * impulse still resolves.
 */
export async function runJunction({ combatant, impulse, round, deps = {} } = {}) {
  try {
    const actor = combatant?.actor;
    const state = kineticState(actor, { round });
    if (!kineticRequiresHold([{ type: "junctionAvailable" }], { state, actionCost: impulse?.cost, impulseElement: impulse?.element })) {
      return { applied: false, skipped: "unavailable" };
    }
    await markJunctionUsed(actor, Number.isInteger(round) ? round : currentRound(actor, {}));
    const entry = deps.junctions?.get?.(impulse.element) ?? null;
    if (!entry?.descriptor) {
      const why = entry?.disabled ?? entry?.note ?? "no reviewed descriptor";
      return { applied: false, note: `${cap(impulse.element)} impulse junction not applied (${why}) -- adjudicate by hand` };
    }
    try {
      const done = await deps.applyEffect(entry.descriptor);
      if (done === false) return { applied: false, note: `${cap(impulse.element)} impulse junction could not be applied -- adjudicate by hand` };
      return { applied: true };
    } catch (err) {
      console.warn(`${MODULE_ID} | #1120: the ${impulse.element} impulse junction failed:`, err?.message ?? err);
      return { applied: false, note: `${cap(impulse.element)} impulse junction failed (${err?.message ?? err}) -- adjudicate by hand` };
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #1120: junction step failed:`, err?.message ?? err);
    return { applied: false, note: "impulse junction step failed -- adjudicate by hand" };
  }
}

/** The AI-history `kinetic` field for an action just taken (GM-only): the Channel
 * Elements action or an impulse gated on kinetic state -> `{ auraActive, element,
 * junctionUsed }` (junctionUsed: THIS action fired the round's junction); anything
 * else -> null. `state` is `kineticState(actor)` read after the action. */
export function kineticHistory(candidate, executionResult, state) {
  if (!state?.isKineticist) return null;
  if (candidate?.kind !== "kineticAura" && !(Array.isArray(candidate?.requires) && candidate.requires.length)) return null;
  return { auraActive: state.auraActive === true, element: state.auraElement ?? (candidate.kind === "kineticAura" ? state.elements?.[0] ?? null : impulseElementOf(candidate.traits)), junctionUsed: executionResult?.junctionFired === true };
}

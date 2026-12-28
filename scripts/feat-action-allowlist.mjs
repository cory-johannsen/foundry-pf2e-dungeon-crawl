/**
 * #998: the reviewed allowlist of archetype/mythic feats that #947's
 * `parseTargetedFeat` also offers (those carry the `archetype`/`mythic`
 * trait, not one of FEAT_ACTION_CLASS_SET's class traits). Shapes only: a
 * slug here must classify `parses` in tests/fixtures/archetype-mythic-feat-audit.json
 * (tools/audit-archetype-feats.mjs), enforced by tests/feat-action-allowlist.test.mjs.
 * Feats needing a bespoke override are #1118; Mythic-Point-spending feats
 * are #1117: such a slug must ALSO carry MYTHIC_FEAT_META (its `mythicCost`),
 * and is only ever added after the owner approves it from the audit's ranked
 * point-spending rows. Empty today -- no point-spending slug is approved.
 */
import { validateKineticRequires } from "./kinetic-requires.mjs";
import { validateModification, CHAOTIC_SPELL_MODIFICATION, ENERGY_ABLATION_MODIFICATION } from "./spellshape-state.mjs";

export const ARCHETYPE_MYTHIC_ALLOWLIST = new Set([]);

/**
 * #1117: `{ [slug]: { mythicCost, extraSpend?: { max, per } } }` for the
 * allowlisted feats that spend Mythic Points. `mythicCost` is the base number
 * of points; `extraSpend.max` the most additional points that buy `per`
 * (only "weaponDamageDie": one extra die of weapon damage per point, which a
 * strikePlus shape applies). Parallel to the Set so `.has(slug)` keeps
 * working for every existing caller.
 */
export const MYTHIC_FEAT_META = {};

/** The reviewed point-spending metadata for `slug`, or null (also null when
 * the slug is not allowlisted or has no numeric `mythicCost`). */
export function mythicFeatMeta(slug) {
  if (!ARCHETYPE_MYTHIC_ALLOWLIST.has(slug)) return null;
  const meta = MYTHIC_FEAT_META[slug];
  return meta && Number.isInteger(meta.mythicCost) && meta.mythicCost >= 1 ? meta : null;
}

/** A character holds at most 3 Mythic Points (system `mythicPoints.max`). */
export const MYTHIC_POOL_MAX = 3;

/**
 * #999: the reviewed allowlist for kineticist impulses, caster-class feats
 * (cleric/wizard/sorcerer/druid/witch/oracle/inventor/psychic) and
 * ancestry/skill/general feats, partitioned by audit group. A slug must
 * classify `parses` in its OWN group's fixture
 * (tests/fixtures/{kineticist,caster,ancestry-skill}-feat-audit.json,
 * tools/audit-archetype-feats.mjs), enforced by tests/feat-action-allowlist.test.mjs.
 * Empty today: the audit found no feat in these groups that parses through
 * #947's shapes (the same outcome #998 had). Spellshape feats and
 * kinetic-aura/gate impulses stay out until #1120.
 */
export const FEAT_ALLOWLIST = {
  // #1857: Elemental Transformation is a reviewed kineticist entry; #2167 adds Clear as Air and #2168 Walk Through the Conflagration and #2170 Fresh Produce, the reviewed impulses (every other impulse stays out).
  kineticist: new Set(["elemental-transformation", "clear-as-air", "fresh-produce", "walk-through-the-conflagration"]),
  // #1120: Dizzying Spell is an owner-approved spellshape; #1856 adds Reach Spell once the
  // extendRange executor shipped (every kinetic impulse stays out). Their reviewed
  // modifications are in FEAT_STATE_META.
  // #2162: Split Shot (sorcerer 4) and Split Hex (witch 18), hash-pinned in spellshape-state.mjs EXTRA_TARGETS_PINS.
  // #2163: Chaotic Spell (shared level 8), hash-pinned in spellshape-state.mjs CHAOTIC_SPELL_PIN_HASH.
  // #4038: Energy Ablation (wizard 2), hash-pinned in spellshape-state.mjs ENERGY_ABLATION_PIN_HASH.
  caster: new Set(["dizzying-spell", "reach-spell", "split-shot", "split-hex", "chaotic-spell", "energy-ablation"]),
  ancestrySkill: new Set([]),
  // #997/#3148: empty on purpose: none of the 88 audited feats classifies "parses"; every other feat's route and reason is in tests/fixtures/magus-gunslinger-review.json.
  // #3134: Arcane Cascade is NOT offered through this list: the stance is a self-effect action on the reviewed choice-effect list
  // (feat-effect-choices.mjs CHOICE_EFFECT_ALLOWLIST, damage type restricted to force), so it never needed an entry here.
  magusGunslinger: new Set([]),
};

/**
 * #1120: reviewed state metadata for the allowlisted kineticist impulses and
 * caster spellshapes, `{ [slug]: { requires?: [...kinetic predicates], modification?: {...} } }`.
 * Parallel to MYTHIC_FEAT_META: `requires` (kinetic-requires.mjs) is what an
 * impulse whose text mentions the aura/gate is gated on; `modification`
 * (spellshape-state.mjs) is what an allowlisted spellshape sets as the pending
 * record. A slug is only admitted to FEAT_ALLOWLIST with metadata after the owner
 * approves it from the audit's parses-with-state / parses-with-modification rows.
 * Today Dizzying Spell (owner decision on #1120), Reach Spell (#1856) and Elemental Transformation (#1857) are approved. Dizzying Spell: the next Cast a
 * Spell that needs a Will save and targets a single creature leaves a failed target
 * Stupefied 2 for 1 round (Stupefied 3 on a critical failure). Reach Spell: the next Cast a
 * Spell that has a range gains +30 feet of range, and a touch spell becomes 30 feet
 * (extendRange; the text pin is parseTargetedFeat re-classifying the live feat text
 * against this modification, so a reworded feat disables the entry). No kinetic impulse is
 * approved; the kinetic machinery is tested against fixture slugs only.
 */
export const FEAT_STATE_META = {
  // #1857: Elemental Transformation (pf2e 8.7.2): Requirements "Your kinetic gate is deactivated." and "You're
  // affected by an Elemental Form spell with the same trait as your kinetic element. You can heighten it to any
  // spell rank up to half your level rounded up." The effect is the system's own Spell Effect: Elemental Form
  // (its ChoiceSet flag is the element); the text pin is feat-action-shapes.mjs's classifyElementalTransformation.
  "elemental-transformation": {
    requires: [{ type: "gateDeactivated" }],
    spellEffectSelf: { effectUuid: "Compendium.pf2e.spell-effects.Item.Qp0dlhJaCzXIx73r", choiceFlag: "spellEffectElementalForm" },
  },
  // #2167: Clear as Air (pf2e 8.7.2, 2 actions, air/illusion/impulse). Impulse gating is the rules-implied one every impulse
  // carries (aura up, the impulse's own element); `conditionSelf.hash` is the descriptionHash pin of the reviewed text
  // (scripts/clear-as-air.mjs), so any change to the feat disables the entry. The effect is module-built (no system effect exists).
  "clear-as-air": {
    requires: [{ type: "auraActive" }, { type: "elementIs", element: "air" }],
    conditionSelf: { hash: "08e33095d4f6be" },
  },
  // #2170: Fresh Produce (pf2e 8.7.2, 1 action, wood/healing/vitality impulse). Impulse gating is the rules-implied one (aura up, the
  // impulse's own element); `producePlant.hash` is the descriptionHash pin of the reviewed text (scripts/fresh-produce.mjs), so any change
  // to the feat disables the entry. The produce is a module-built consumable; the system's Effect: Fresh Produce is applied when it is eaten.
  "fresh-produce": {
    requires: [{ type: "auraActive" }, { type: "elementIs", element: "wood" }],
    producePlant: { hash: "0dee31424e6acc" },
  },
  // #2168: Walk Through the Conflagration (pf2e 8.7.2, 2 actions, fire/impulse/overflow/teleportation). The impulse gating is the
  // rules-implied one every impulse carries (aura up, the impulse's own element); `conflagration.hash` is the descriptionHash pin of
  // the reviewed text (scripts/conflagration-walk.mjs), so any change to the feat disables the entry.
  "walk-through-the-conflagration": {
    requires: [{ type: "auraActive" }, { type: "elementIs", element: "fire" }],
    conflagration: { hash: "1f535871cc4696" },
  },
  "dizzying-spell": {
    modification: {
      kind: "addRider",
      appliesTo: { save: "will", singleTarget: true },
      onFailure: { slug: "stupefied", value: 2, durationRounds: 1 },
      onCriticalFailure: { slug: "stupefied", value: 3, durationRounds: 1 },
    },
  },
  // #1856: exactly what classifySpellshape reduces the pf2e 8.7.2 Reach Spell text to.
  "reach-spell": {
    modification: { kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } },
  },
  // #2162: Split Shot and Split Hex (pf2e 8.7.2); classifySpellshape returns exactly these for the pinned texts.
  "split-shot": { modification: { kind: "extraTargets", count: 1, mode: "singleRollHalf" } },
  "split-hex": { modification: { kind: "extraTargets", count: 1, mode: "lowerRank" } },
  // #2163: Chaotic Spell (pf2e 8.7.2): the d6 table of damage type and added effect (spellshape-pending.mjs CHAOTIC_SPELL_TABLE, the one table the validator accepts).
  "chaotic-spell": { modification: CHAOTIC_SPELL_MODIFICATION },
  // #4038: Energy Ablation (pf2e 8.7.2): one selfResistance entry carrying the eight energy types (spellshape-pending.mjs ENERGY_ABLATION_MODIFICATION).
  "energy-ablation": { modification: ENERGY_ABLATION_MODIFICATION },
};

/** The reviewed state metadata for `slug`, or null (not allowlisted, none, or
 * malformed -- an unreadable entry never half-applies). */
export function featStateMeta(slug) {
  if (!isInFeatAllowlist(slug)) return null;
  const meta = FEAT_STATE_META[slug];
  if (!meta || typeof meta !== "object") return null;
  if (meta.requires !== undefined && !validateKineticRequires(meta.requires)) return null;
  if (meta.modification !== undefined && !validateModification(meta.modification)) return null;
  if (meta.spellEffectSelf !== undefined && !(typeof meta.spellEffectSelf?.effectUuid === "string" && typeof meta.spellEffectSelf?.choiceFlag === "string" && meta.spellEffectSelf.effectUuid && meta.spellEffectSelf.choiceFlag)) return null;
  if (meta.producePlant !== undefined && !(typeof meta.producePlant?.hash === "string" && /^[0-9a-f]{14}$/.test(meta.producePlant.hash))) return null;
  if (meta.conditionSelf !== undefined && !(typeof meta.conditionSelf?.hash === "string" && /^[0-9a-f]{14}$/.test(meta.conditionSelf.hash))) return null;
  if (meta.conflagration !== undefined && !(typeof meta.conflagration?.hash === "string" && /^[0-9a-f]{14}$/.test(meta.conflagration.hash))) return null;
  if (meta.requires === undefined && meta.modification === undefined) return null;
  return meta;
}

/** True when a slug is in any FEAT_ALLOWLIST group. */
export function isInFeatAllowlist(slug) {
  return Object.values(FEAT_ALLOWLIST).some((set) => set.has(slug));
}

/** True when a feat's text spends Mythic Points ("Spend a Mythic Point",
 * "Spend 1 Mythic Point", ...). Matches the text, not the `mythic` trait --
 * a mythic feat that spends none stays eligible. */
export function spendsMythicPoints(description) {
  return /\bmythic points?\b/i.test(String(description ?? "").replace(/<[^>]*>/g, " "));
}

const BASE_SPEND_RE = /^spend (?:a|1) mythic point\.?$/i;
const EXTRA_SPEND_RE =
  /^you can spend one or more additional mythic points[,;:]? (?:each|for each additional point,?) (?:adds?|to add|to deal) (?:one |an )?extra (?:die|dice) of weapon damage\.?$/i;

/** True when a sentence is one of the closed Mythic-Point-spend phrases
 * (the base "Spend a Mythic Point." or the extra-spend sentence) -- the
 * sentences a point-spending feat's shape need not consume. */
export function isMythicSpendSentence(sentence) {
  const t = String(sentence ?? "").trim();
  return BASE_SPEND_RE.test(t) || EXTRA_SPEND_RE.test(t);
}

/**
 * #1117: the closed-phrase parse of a feat's Mythic Point spend: `{ mythicCost,
 * extraSpend? }`, or null. The base phrase ("Spend a Mythic Point." / "Spend 1
 * Mythic Point.") must appear exactly once as its own sentence, and EVERY
 * other sentence mentioning Mythic Points must be the closed extra-spend
 * sentence ("You can spend one or more additional Mythic Points, each adds one
 * extra die of weapon damage."): any other reference (a regain, a "no Mythic
 * Points remaining" rider, a spend folded into a longer sentence) leaves the
 * feat unparsed. `extraSpend.max` is the pool cap minus the base cost.
 */
export function parseMythicSpend(description) {
  const text = String(description ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z(])/).map((x) => x.trim()).filter(Boolean);
  let base = 0;
  let extra = 0;
  for (const sentence of sentences) {
    if (!/\bmythic points?\b/i.test(sentence)) continue;
    if (BASE_SPEND_RE.test(sentence)) base++;
    else if (EXTRA_SPEND_RE.test(sentence)) extra++;
    else return null;
  }
  if (base !== 1 || extra > 1) return null;
  return extra ? { mythicCost: 1, extraSpend: { max: MYTHIC_POOL_MAX - 1, per: "weaponDamageDie" } } : { mythicCost: 1 };
}

/**
 * One spend level per affordable total `k`, from `mythicCost` to
 * `min(points, mythicCost + extraSpend.max)`; `[]` when unaffordable or
 * without meta. `extraAllowed: false` keeps only the base cost (a shape that
 * cannot apply the extra effect).
 */
export function mythicSpendLevels({ meta, points, extraAllowed = true }) {
  const cost = meta?.mythicCost;
  if (!Number.isInteger(cost) || cost < 1 || !Number.isFinite(points) || points < cost) return [];
  const extra = extraAllowed && meta.extraSpend ? Math.max(0, Math.floor(meta.extraSpend.max ?? 0)) : 0;
  const top = Math.min(Math.floor(points), cost + extra);
  const levels = [];
  for (let k = cost; k <= top; k++) levels.push(k);
  return levels;
}

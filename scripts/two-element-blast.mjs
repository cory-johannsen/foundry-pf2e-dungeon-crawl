/**
 * #2169: Two-Element Infusion as an AI action: the vocabulary entries (the free action and the combined blast, pure over the live
 * actor) and the executors. The pinned text and the pure rules (combine, split) are in two-element-infusion.mjs; the system's own
 * `game.pf2e.ElementalBlast` does the attack and the base damage roll as for a single-element blast (elemental-blast.mjs, #2494).
 *
 * FAIL-CLOSED: an unreadable or not-ready config, a changed feat text, a throwing factory or a missing aura offers nothing and never
 * throws into the turn. Never imports dungeon-combat.mjs (the defeat and own-event steps arrive through `deps`).
 */
import { kineticState } from "./kinetic-state.mjs";
import { featGatingTraits } from "./combat-leaves.mjs";
import { vocabularyCap } from "./vocabulary-caps.mjs"; // #3082
import { blastEntries, readyConfigs, dtValue, damageTypeStanding, rankBlasts, defaultMakeBlast } from "./elemental-blast.mjs";
import { combineConfigs, isReviewedTwoElementInfusion, TWO_ELEMENT_INFUSION_SLUG } from "./two-element-infusion.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #2169:`;

// AI tuning or reading, dispatcher to accept: the pair-blast vocabulary cap (not rules text), as ELEMENTAL_BLAST_VOCABULARY_CAP.
export const TWO_ELEMENT_BLAST_CAP = 8;

// AI tuning or reading, dispatcher to accept: the pair ordering (not rules text). The pair's standing is the better of its two
// damage types (weak, neutral, resisted, immune), then the larger die, then ranged before melee unless adjacent (rankBlasts); among
// otherwise equal variants the odd-total choice goes to the element whose type the target stands worst against.
const STANDING_ORDER = ["weak", "neutral", "resisted", "immune"];
const standingIndex = (s) => { const i = STANDING_ORDER.indexOf(s); return i < 0 ? 1 : i; };

const slugOf = (i) => i?.slug ?? i?.system?.slug;

/** The actor's Two-Element Infusion item when its text is the reviewed one, else null. Reads the live `system.description.value`. */
function reviewedInfusionItem(actor) {
  const items = [...(actor?.itemTypes?.feat ?? []), ...(actor?.itemTypes?.action ?? [])];
  const item = items.find((i) => slugOf(i) === TWO_ELEMENT_INFUSION_SLUG);
  return item && isReviewedTwoElementInfusion(item.system?.description?.value) ? item : null;
}

/** Every pair-blast variant for `actor` (no pending check; the caller decides). Never throws. */
function pairVariants(actor, opponents, turnState, gridDistanceFt, deps) {
  if (!actor || actor.type !== "character") return [];
  const state = kineticState(actor);
  if (!state.auraActive || !reviewedInfusionItem(actor)) return [];
  const remaining = Number(turnState?.actionsRemaining) || 0;
  if (remaining < 1) return [];
  const blast = (deps.makeBlast ?? defaultMakeBlast)(actor);
  const item = blast?.item;
  if (!item) return [];
  const configs = readyConfigs(blast).filter((c) => state.elements.includes(c.element));
  if (configs.length < 2) return [];
  const costs = [1, 2].filter((c) => c <= remaining);
  const reach = Number(gridDistanceFt) > 0 ? Number(gridDistanceFt) : 5;
  const typesOf = (c) => (Array.isArray(c.damageTypes) ? c.damageTypes : []).map(dtValue).filter(Boolean);
  const traits = featGatingTraits(item);
  const variants = [];
  for (const opp of opponents ?? []) {
    if (!opp?.id || opp.hasLineOfSight === false) continue;
    const adjacent = Number.isFinite(opp.distanceSquares) && opp.distanceSquares <= 1;
    const dist = Number.isFinite(opp.distanceFeet) ? opp.distanceFeet : null;
    for (let i = 0; i < configs.length; i++) {
      for (let j = i + 1; j < configs.length; j++) {
        const a = configs[i];
        const b = configs[j];
        if (a.element === b.element) continue;
        const combined = combineConfigs(a, b);
        for (const ta of typesOf(a)) {
          for (const tb of typesOf(b)) {
            const sa = damageTypeStanding(opp.actor, ta);
            const sb = damageTypeStanding(opp.actor, tb);
            const standing = standingIndex(sa) <= standingIndex(sb) ? sa : sb;
            for (const melee of [false, true]) {
              if (melee ? !adjacent : !(dist !== null && combined.rangeMax !== null && dist <= combined.rangeMax)) continue;
              for (const cost of costs) {
                // Two parts of one type: which element is higher changes nothing, so one variant.
                for (const oddHigher of ta === tb ? [0] : [0, 1]) {
                  variants.push({
                    element: a.element, melee, cost, dieFaces: combined.dieFaces, standing, adjacent, targetId: opp.id,
                    pair: { item, traits, elements: [a.element, b.element], damageTypes: [ta, tb], oddHigher, rangeFeet: melee ? reach : combined.rangeMax, standings: [sa, sb] },
                  });
                }
              }
            }
          }
        }
      }
    }
  }
  return variants;
}

/**
 * The combined-blast entries: one per enemy x element pair x damage type of each element x melee/ranged x affordable cost x odd-total
 * choice, best first, capped at TWO_ELEMENT_BLAST_CAP, `preferred` on the first. Never throws. UNVERIFIED LIVE (no real two-element
 * blast has run): the configs are the system class's, as for the single-element blast.
 */
export function pairBlastEntries(actor, opponents, turnState, gridDistanceFt, deps = {}) {
  try {
    const variants = pairVariants(actor, opponents, turnState, gridDistanceFt, deps);
    if (!variants.length) return [];
    const higherStanding = (v) => standingIndex(v.pair.standings[v.pair.oddHigher]);
    const ordered = variants.map((v, i) => ({ v, i })).sort((p, q) => higherStanding(p.v) - higherStanding(q.v) || p.i - q.i).map((p) => p.v);
    return rankBlasts(ordered, { actionsRemaining: Number(turnState?.actionsRemaining) || 0 }).slice(0, vocabularyCap(TWO_ELEMENT_BLAST_CAP)).map((v, i) => {
      const { item, traits, elements, damageTypes, oddHigher, rangeFeet } = v.pair;
      const word = v.standing === "weak" ? ", target is weak to one of them" : v.standing === "resisted" ? ", target resists both" : v.standing === "immune" ? ", target is immune to both" : "";
      return {
        itemId: item.id, slug: `two-element-blast-${elements.join("-")}-${damageTypes.join("-")}-${v.melee ? "melee" : "ranged"}-${v.cost}-h${oddHigher}`, baseSlug: "two-element-blast",
        name: "Elemental Blast", cost: v.cost, targetId: v.targetId, traits: [...new Set([...traits, ...elements])], elements, damageTypes, oddHigher,
        melee: v.melee, rangeFeet, dieFaces: v.dieFaces, preferred: i === 0,
        effectSummary: `Two-Element Infusion: ${elements.join(" + ")} (${damageTypes.join(" + ")}), ${v.melee ? "melee" : "ranged"}, d${v.dieFaces}, ${v.cost} action${v.cost === 1 ? "" : "s"}, ${elements[oddHigher]}'s part the higher on an odd total${word}`,
      };
    });
  } catch (err) {
    console.warn(`${TAG} the pair-blast vocabulary failed; offering none:`, err?.message ?? err);
    return [];
  }
}

/**
 * The Two-Element Infusion entry (0 or 1): the free action. Offered only with the reviewed feat on a `character` with the aura up and
 * at least two kinetic elements, no infusion already pending, and at least one pair blast it could be followed by. Never throws.
 */
export function computeInfusionEntries(actor, opponents, turnState, gridDistanceFt, deps = {}) {
  try {
    if (turnState?.pendingInfusion) return [];
    const item = reviewedInfusionItem(actor);
    if (!item || kineticState(actor).elements.length < 2) return [];
    if (!pairBlastEntries(actor, opponents, turnState, gridDistanceFt, deps).length) return [];
    return [{
      itemId: item.id, slug: TWO_ELEMENT_INFUSION_SLUG, name: item.name, cost: 0, traits: featGatingTraits(item),
      effectSummary: "free action: your next action, if an Elemental Blast, combines two of your elements (highest range and die, the damage split into two types); any other action first wastes it",
    }];
  } catch (err) {
    console.warn(`${TAG} the infusion entry failed; offering none:`, err?.message ?? err);
    return [];
  }
}

/**
 * The three lists the candidate pipeline takes. With an infusion pending the single-element blasts are not offered (the infusion
 * applies to "the next action", so a plain blast would waste it) and the pair blasts are; otherwise the single blasts and, when
 * offered, the infusion. Never throws; fail-closed to empty lists.
 */
export function blastVocabulary(actor, opponents, turnState, gridDistanceFt, deps = {}) {
  const none = { elementalBlastEntries: [], twoElementBlastEntries: [], twoElementInfusionEntries: [] };
  try {
    if (turnState?.pendingInfusion) return { ...none, twoElementBlastEntries: pairBlastEntries(actor, opponents, turnState, gridDistanceFt, deps) };
    return {
      ...none,
      elementalBlastEntries: blastEntries(actor, opponents, turnState, gridDistanceFt, deps),
      twoElementInfusionEntries: computeInfusionEntries(actor, opponents, turnState, gridDistanceFt, deps),
    };
  } catch (err) {
    console.warn(`${TAG} the blast vocabulary failed; offering none:`, err?.message ?? err);
    return none;
  }
}

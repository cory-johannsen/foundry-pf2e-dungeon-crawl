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
import { blastEntries, readyConfigs, dtValue, damageTypeStanding, rankBlasts, defaultMakeBlast, liveDeps, combatantById, OUTCOME_TEXT } from "./elemental-blast.mjs";
import { combineConfigs, splitTotal, splitFormula, isReviewedTwoElementInfusion, TWO_ELEMENT_INFUSION_SLUG } from "./two-element-infusion.mjs";
import { withModuleRoll } from "./module-roll-marker.mjs";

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
      // #4075: `deps.hiddenOpponents` (light-hidden targets) join the single blast only: executeElementalBlast rolls the DC 11 flat check; the infusion and the pair blasts (no flat check) never see them
      elementalBlastEntries: blastEntries(actor, [...opponents, ...(Array.isArray(deps.hiddenOpponents) ? deps.hiddenOpponents : [])], turnState, gridDistanceFt, deps),
      twoElementInfusionEntries: computeInfusionEntries(actor, opponents, turnState, gridDistanceFt, deps),
    };
  } catch (err) {
    console.warn(`${TAG} the blast vocabulary failed; offering none:`, err?.message ?? err);
    return none;
  }
}

const OUTCOMES = new Set(["criticalSuccess", "success", "failure", "criticalFailure"]);

/** A multi-instance `DamageRoll` of `formula` (numeric parts, so evaluating is deterministic); the class is found by name in `CONFIG.Dice.rolls`, as bond-lifecycle.mjs does. */
async function defaultMakeRoll(formula) {
  const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
  if (!DamageRollClass) throw new Error("DamageRoll is unavailable");
  const roll = new DamageRollClass(formula);
  await roll.evaluate();
  return roll;
}

/** Posts the combined roll to chat (the instances and their types show on the card). Failing to post never fails the blast. */
async function defaultPostRoll(roll, flavor, combatant) {
  try {
    await roll.toMessage?.({ flavor, speaker: globalThis.ChatMessage?.getSpeaker?.({ actor: combatant?.actor, token: combatant?.token }) });
  } catch (err) {
    console.warn(`${TAG} posting the combined damage roll failed:`, err?.message ?? err);
  }
}

/**
 * The free action. The pending record itself is set by the turn-state transition (applyCandidateToTurnState); this verifies the
 * feat is still the reviewed one and the actor still has the aura and two elements (else `performed: false`, nothing recorded) and
 * returns the action line. Never throws.
 */
export async function executeTwoElementInfusion(combat, combatant, candidate, deps = {}) {
  const none = { performed: false, attacks: 0 };
  try {
    const actor = combatant?.actor;
    if (!actor || actor.type !== "character") return none;
    const item = reviewedInfusionItem(actor);
    const state = kineticState(actor);
    if (!item || !state.auraActive || state.elements.length < 2) return none;
    return { performed: true, attacks: 0, tone: "success", text: `${item.name}: ${combatant.name}'s next action, if an Elemental Blast, combines two of their elements.` };
  } catch (err) {
    console.warn(`${TAG} the infusion failed:`, err?.message ?? err);
    return none;
  }
}

/**
 * The combined blast. Rolls the attack and ONE base damage through the system's class (the larger-die element's config; the base amount,
 * outcome `success` always, since the system's critical roll is already doubled), splits that total into two parts (the odd-total
 * choice is `candidate.oddHigher`), doubles each part on a critical hit, and applies one multi-instance roll with a type per part
 * through the same damage seam as the single blast. Returns `{ performed, attacks, text, tone }`; `performed: false` (nothing rolled)
 * spends no action, so the pending infusion is kept. Never throws.
 * `deps` = executeElementalBlast's, plus `makeRoll(formula) -> evaluated roll` and `postRoll(roll, flavor, combatant)`.
 */
export async function executeTwoElementBlast(combat, combatant, candidate, deps = {}) {
  const none = { performed: false, attacks: 0 };
  try {
    const d = { makeRoll: defaultMakeRoll, postRoll: defaultPostRoll, ...liveDeps(deps), ...deps };
    const actor = combatant?.actor;
    if (!actor || actor.type !== "character" || !kineticState(actor).auraActive || !reviewedInfusionItem(actor)) return none;
    const [elA, elB] = Array.isArray(candidate?.elements) ? candidate.elements : [];
    const [tA, tB] = Array.isArray(candidate?.damageTypes) ? candidate.damageTypes : [];
    if (!elA || !elB || elA === elB || !tA || !tB) return none;
    const target = combatantById(combat, candidate?.targetId);
    const token = target?.token?.object ?? null;
    if (!target || !token) return none;
    const blast = d.makeBlast(actor);
    const configs = readyConfigs(blast);
    const has = (c, t) => (Array.isArray(c.damageTypes) ? c.damageTypes : []).map(dtValue).includes(t);
    const a = configs.find((c) => c.element === elA && has(c, tA));
    const b = configs.find((c) => c.element === elB && has(c, tB));
    if (!a || !b) return none;
    const combined = combineConfigs(a, b);
    const dist = Number(d.distanceFeet(combat, combatant, target));
    const reach = Number(combat?.scene?.grid?.distance) > 0 ? Number(combat.scene.grid.distance) : 5;
    if (!Number.isFinite(dist) || (candidate.melee ? dist > reach : !(combined.rangeMax !== null && dist <= combined.rangeMax))) return none;
    const melee = candidate.melee === true;
    const mapIncreases = Math.min(2, Math.max(0, Number(d.mapIncrement(combat, combatant)) || 0));
    // The attack and the base damage use the config with the larger die: "the highest range and damage die among the two elements".
    const usesA = combined.damageConfig === a;
    const base = { element: usesA ? elA : elB, damageType: usesA ? tA : tB, melee };
    const types = [tA, tB];
    return await withModuleRoll(async () => {
      const restore = await d.setUserTarget(token);
      try {
        let rolled;
        try {
          rolled = await d.suppressDialogs(() => blast.attack({ ...base, mapIncreases }));
        } catch (err) {
          console.warn(`${TAG} the combined blast attack failed:`, err?.message ?? err);
          return none;
        }
        if (rolled === null || rolled === undefined) return none;
        const rolledOutcome = d.outcomeOf(rolled);
        // #2919 (when merged, liveDeps carries it): the AC-bonus reactions after the roll, before damage. Never blocks the blast.
        let reacted = null;
        if (typeof d.reactToAttack === "function") {
          try { reacted = await d.reactToAttack({ combat, combatant, target, outcome: rolledOutcome, melee, damageType: base.damageType }); } catch (err) { console.warn(`${TAG} the blast's reaction check failed:`, err?.message ?? err); }
        }
        const outcome = OUTCOMES.has(reacted?.outcome) ? reacted.outcome : rolledOutcome;
        const turnedBy = outcome !== rolledOutcome ? (reacted?.turnedBy ?? "a reaction") : null;
        const hit = outcome === "success" || outcome === "criticalSuccess";
        const what = `${elA} + ${elB} blast (${tA} + ${tB}, ${candidate.cost} action${candidate.cost === 1 ? "" : "s"})`;
        let dealt = "";
        if (hit) {
          try {
            // The amounts are fixed before halving, doubling, resistances and weaknesses: the base amount (outcome `success`) is split,
            // then each part is doubled on a critical hit, then the damage seam applies resistances per instance.
            const damageArgs = { ...base, outcome: "success", actionCost: candidate.cost };
            const baseRoll = await d.suppressDialogs(() => blast.damage(damageArgs));
            const total = Number(baseRoll?.total);
            if (!Number.isFinite(total)) {
              dealt = ", no damage rolled";
            } else {
              const parts = splitTotal(total, candidate.oddHigher === 1 ? 1 : 0).map((n) => (outcome === "criticalSuccess" ? n * 2 : n));
              const formula = splitFormula(parts, types);
              if (!formula) {
                dealt = ", no damage";
              } else {
                const roll = await d.makeRoll(formula);
                await d.postRoll(roll, `Two-Element Infusion: ${elA} + ${elB} blast${outcome === "criticalSuccess" ? " (critical hit, each part doubled)" : ""}`, combatant);
                await d.applyDamage({ combat, combatant, target, roll, outcome, melee }); // dmg-reaction: dep the blast's own seam already offers reactions
                const shown = parts.map((n, i) => (n > 0 ? `${n} ${types[i]}` : null)).filter(Boolean).join(" + ");
                dealt = `, ${shown} damage`;
              }
            }
          } catch (err) {
            console.error(`${TAG} the combined blast damage failed:`, err?.message ?? err);
            dealt = ", but the damage failed (see the console)";
          }
        }
        return { performed: true, attacks: 1, tone: hit ? "success" : "failure", text: `Elemental Blast (Two-Element Infusion): ${combatant.name} ${what} at ${target.name}: ${OUTCOME_TEXT[outcome] ?? outcome}${turnedBy ? ` (turned by ${turnedBy})` : ""}${dealt}.` };
      } finally {
        try { await restore?.(); } catch (err) { console.warn(`${TAG} restoring the user's targets failed:`, err?.message ?? err); }
      }
    });
  } catch (err) {
    console.warn(`${TAG} the combined blast failed:`, err?.message ?? err);
    return none;
  }
}

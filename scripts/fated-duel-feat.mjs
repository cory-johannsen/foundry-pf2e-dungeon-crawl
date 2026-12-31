/**
 * #2175: the AI's Fated Duel (see fated-duel.mjs for the rule text): the offer (one vocabulary entry per opponent within 30 feet), the opponent's accept
 * decision through the Cover Fire duck plumbing (#1878), and the executor: a Mythic Point is spent and the weekly use recorded, then the opponent decides;
 * an acceptance writes the duel record on the combat, a refusal (or a timeout, no connected owner, a closed card or a service failure) returns the point
 * and Demoralizes the opponent with an Intimidation check at mythic proficiency.
 *
 * Never imports dungeon-combat.mjs (#2388): the core builds `deps` (opponents, resolveOpponent, demoralize) and wires `fatedDuelEntries` and
 * `executeFatedDuel` into the feat vocabulary and executor dispatch.
 *
 * `deps`: opponents(combat, combatant) -> combatants it can choose; resolveOpponent(combat, combatant, id) -> combatant | null; demoralize(combat, duelist,
 * opponent, { modifiers }) -> { status: "rolled" | "immune" | "noResult", outcome?, text? }; now() -> world time; post(html); randomId(); pwol() ->
 * proficiency without level; makeModifier({ slug, label, modifier, type }) -> a pf2e Modifier; reactionDeps (resolveReactions' injected decision seams).
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { FATED_DUEL, FATED_DUEL_SLUG, FATED_DUEL_ACCEPT_DEF, DUEL_RANGE_FEET, WEEKLY_FLAG, MODULE_ID, isFatedDuel, weeklyAvailable, makeDuel, duelOf, fatedDuelOption, readDuels, writeDuels } from "./fated-duel.mjs";
import { canSpendMythic, spendMythic, gainMythic } from "./mythic-points.mjs";
import { featActionCost } from "./combat-primitives.mjs";
import { pf2eDistanceFeet } from "./combat-leaves.mjs";
import { resolveReactions } from "./combat-leaves-3.mjs";

export const TAG = `${MODULE_ID} | #2175:`;

const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const itemsOf = (actor) => Array.from(actor?.items ?? []);
const worldNow = (deps) => (deps.now ?? (() => globalThis.game?.time?.worldTime ?? 0))();
const post = (deps, html) => (deps.post ?? ((h) => globalThis.ChatMessage?.create?.({ content: h })))(html);

/** The pinned Fated Duel feat on `actor`, or null (another feat, a drifted text or none). */
export function findFatedDuel(actor) {
  return itemsOf(actor).find((i) => i?.type === "feat" && isFatedDuel(i)) ?? null;
}

/** The mythic proficiency modifier: 10 + level, or 10 under proficiency without level (the figure pf2e's own mythic-point reroll uses, pf2e.mjs rerollFromMessage). */
export function mythicProficiencyValue(actor, pwol) {
  return 10 + (pwol ? 0 : Number(actor?.level) || 0);
}

function gridOf(combat) {
  return { size: combat?.scene?.grid?.size ?? 100, distance: combat?.scene?.grid?.distance ?? 5 };
}

const feetBetween = (combat, a, b) => {
  const grid = gridOf(combat);
  return nearestSquares(a, b, grid.size, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, grid.distance)); // #4441
};

/**
 * What `combatant` can do with Fated Duel now: `{ ok: true, item, cost, opponents }` or `{ ok: false, reason }`. Gates: a character with the pinned feat
 * (an NPC has no Mythic Point pool here), a Mythic Point, the weekly use, neither creature in a duel, and an opponent within 30 feet.
 */
export function fatedDuelOffer(combat, combatant, deps = {}) {
  const actor = combatant?.actor;
  if (actor?.type !== "character" || !combatant?.token) return { ok: false, reason: "not-character" };
  const item = findFatedDuel(actor);
  if (!item) return { ok: false, reason: "no-feat" };
  const cost = featActionCost(item);
  if (cost === null) return { ok: false, reason: "no-cost" };
  if (!canSpendMythic(actor, 1)) return { ok: false, reason: "no-point" };
  if (!weeklyAvailable(actor, worldNow(deps))) return { ok: false, reason: "weekly-spent" };
  const duels = readDuels(combat);
  if (duelOf(duels, combatant.id)) return { ok: false, reason: "in-duel" };
  const opponents = (deps.opponents?.(combat, combatant) ?? []).filter(
    (o) => o && o.id !== combatant.id && o.actor && o.token && !o.isDefeated && !duelOf(duels, o.id) && feetBetween(combat, combatant, o) <= DUEL_RANGE_FEET,
  );
  if (!opponents.length) return { ok: false, reason: "no-opponent" };
  return { ok: true, item, cost, opponents };
}

/** The vocabulary entries (one per opponent within 30 feet) while `actionsRemaining` covers the cost. Never throws. */
export function fatedDuelEntries(combat, combatant, actionsRemaining, deps = {}) {
  try {
    const offer = fatedDuelOffer(combat, combatant, deps);
    if (!offer.ok || offer.cost > actionsRemaining) return [];
    const traits = Array.from(offer.item.system?.traits?.value ?? []);
    return offer.opponents.map((o) => ({
      itemId: offer.item.id, slug: FATED_DUEL_SLUG, name: FATED_DUEL.name, cost: offer.cost, traits, targetId: o.id,
      summary: `declare a Fated Duel on ${o.name ?? o.id} (a Mythic Point; once accepted neither can move more than 30 ft from the other or harm/be harmed by anyone else; Doomed after 1 minute; refused: the point returns and you Demoralize)`,
    }));
  } catch (err) {
    console.error(`${TAG} building the Fated Duel offer failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * The opponent's decision, through the reaction decision plumbing (an NPC by the hybrid decision, a player character by the Use/Decline card). Every
 * fallback refuses: a timeout, no answer, a closed card, no connected owner or a service failure. Never throws. `{ accepted, source }`, `source` being the
 * decision's own (`model`, `player`, `timeout`, `declined`, `fallback`) or `"none"`.
 */
export async function askFatedDuelAccept(combat, duelist, opponent, { deps = {} } = {}) {
  if (!opponent || opponent.isDefeated || !opponent.token) return { accepted: false, source: "none" };
  let source = "none";
  try {
    const ran = await resolveReactions(
      combat,
      { trigger: "fatedDuel", mover: duelist, subject: opponent, options: [fatedDuelOption({ duelist, opponent })] },
      async () => ({ performed: true }),
      { ...deps, onDecision: (decision) => { source = decision?.source ?? "none"; } },
    );
    return { accepted: ran.length > 0, source };
  } catch (err) {
    console.warn(`${TAG} the Fated Duel acceptance decision failed; refused:`, err?.message ?? err);
    return { accepted: false, source };
  }
}

const refundPoint = async (actor, useId) => {
  try {
    return await gainMythic(actor, 1, { reason: "Fated Duel refused", useId });
  } catch (err) {
    console.error(`${TAG} returning the Mythic Point failed:`, err?.message ?? err);
    return null;
  }
};

/** The refusal's Demoralize: an Intimidation check at mythic proficiency (a Modifier of the proficiency type replaces the actor's own proficiency by stacking). */
async function demoralizeOnRefusal(combat, duelist, opponent, deps) {
  if (typeof deps.makeModifier !== "function" || typeof deps.demoralize !== "function") {
    return { text: "the Demoralize could not be rolled at mythic proficiency", gmNote: `Fated Duel refused: roll ${duelist.name}'s Intimidation to Demoralize ${opponent.name} at mythic proficiency by hand (10 + level, or 10 with proficiency without level).` };
  }
  const modifier = deps.makeModifier({ slug: "mythic-proficiency", label: "Mythic", modifier: mythicProficiencyValue(duelist.actor, deps.pwol?.() === true), type: "proficiency" });
  let res;
  try {
    res = await deps.demoralize(combat, duelist, opponent, { modifiers: [modifier] });
  } catch (err) {
    console.error(`${TAG} the refusal's Demoralize failed:`, err?.message ?? err);
    res = { status: "noResult" };
  }
  if (res?.status === "immune") return { text: `${opponent.name} is immune to Demoralize` };
  if (res?.status === "noResult") return { text: "no Demoralize result arrived", gmNote: `Fated Duel refused: no Demoralize result arrived for ${opponent.name}; resolve it by hand.` };
  return { text: `Demoralize at mythic proficiency: ${res?.outcome ?? "rolled"}${res?.text ? ` (${res.text})` : ""}` };
}

/**
 * Executes a chosen Fated Duel. Everything is re-read now (feat text, point, weekly use, duels, the opponent and the 30 feet); a stale pick spends nothing
 * (`{ performed: false }`). The point is spent and the weekly use recorded BEFORE the opponent is asked (a refusal still spends the use); a failing spend
 * or weekly write performs nothing. Returns `{ performed, attacks: 0, text, tone, gmNote? }`.
 */
export async function executeFatedDuel(combat, combatant, candidate, deps = {}) {
  const noop = { performed: false };
  try {
    const actor = combatant?.actor;
    const opponent = deps.resolveOpponent?.(combat, combatant, candidate?.targetId) ?? null;
    if (!opponent?.actor || !opponent.token || opponent.isDefeated) return noop;
    const offer = fatedDuelOffer(combat, combatant, { ...deps, opponents: () => [opponent] });
    if (!offer.ok) return noop;
    const now = worldNow(deps);
    const useId = `${combatant.id}-${now}`;
    try {
      if (!(await spendMythic(actor, 1, { reason: "Fated Duel" }))) return noop;
    } catch (err) {
      console.error(`${TAG} spending the Mythic Point failed:`, err?.message ?? err);
      return noop;
    }
    try {
      await actor.setFlag(MODULE_ID, WEEKLY_FLAG, now);
    } catch (err) {
      console.error(`${TAG} recording the weekly use failed; the point is returned:`, err?.message ?? err);
      await refundPoint(actor, useId);
      return noop;
    }
    await post(deps, `<p><strong>Fated Duel:</strong> ${esc(combatant.name)} challenges ${esc(opponent.name)} to a Fated Duel.</p>`);
    const answer = await askFatedDuelAccept(combat, combatant, opponent, { deps: deps.reactionDeps ?? {} });
    if (answer.accepted) {
      const duels = readDuels(combat);
      if (duelOf(duels, combatant.id) || duelOf(duels, opponent.id)) {
        await refundPoint(actor, useId);
        await post(deps, `<p><strong>Fated Duel:</strong> ${esc(opponent.name)} accepted, but one of the two is already in a duel; no duel begins and the Mythic Point is returned.</p>`);
        return { performed: true, attacks: 0, text: `${FATED_DUEL.name}: ${opponent.name} accepted but a duel is already running; no duel begins`, tone: "failure" };
      }
      const duel = makeDuel({ a: { id: combatant.id, actorId: actor.id }, b: { id: opponent.id, actorId: opponent.actor.id }, now, id: deps.duelId?.(combatant, now) ?? useId });
      await writeDuels(combat, [...duels, duel]);
      await post(deps, `<p><strong>Fated Duel:</strong> ${esc(opponent.name)} accepts. ${esc(combatant.name)} and ${esc(opponent.name)} are locked in mystical combat: neither can move more than 30 feet from the other, neither can be harmed by anyone else or harm anyone else, and both become Doomed 1 if neither has defeated the other after 1 minute.</p>`);
      return { performed: true, attacks: 0, text: `${FATED_DUEL.name}: ${opponent.name} accepts the duel`, tone: "success" };
    }
    await refundPoint(actor, useId);
    await post(deps, `<p><strong>Fated Duel:</strong> ${esc(opponent.name)} refuses the challenge. ${esc(combatant.name)} regains the Mythic Point and attempts to Demoralize.</p>`);
    const dem = await demoralizeOnRefusal(combat, combatant, opponent, deps);
    return { performed: true, attacks: 0, text: `${FATED_DUEL.name}: ${opponent.name} refuses (${answer.source}); ${dem.text}`, tone: "failure", ...(dem.gmNote ? { gmNote: dem.gmNote } : {}) };
  } catch (err) {
    console.error(`${TAG} Fated Duel failed:`, err?.message ?? err);
    return noop;
  }
}

// #4188: a GM-only, scratch-only test hook that forces a decision-row reaction (Icy Protection #2149 and every other `decision: true` row) to accepted or declined
// without the agent service. Rules live in memory, keyed by combat id; `resolveReactions` (combat-leaves-3.mjs) asks `forcedRequesterFor` at the one line where it picks the
// requester and passes the answer through `decideReaction` untouched; `mark` then stamps the decision `source: "forced"`. A leaf: it imports the two scratch helpers only,
// reads `game` inside calls (never at load), and never touches settings, the agent service or a player's prompt.
import { isScratchScene } from "./scratch-dungeon.mjs";
import { noRewardsScene, isRealPlayScene } from "./scratch-rewards.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const MAX_FORCED_USES = 5;
const RATIONALE = "test hook";

/** combatId -> { sceneId, rules: [{ defId, reactorId, accept, uses }], log: [{ defId, reactorId, round, outcome }] } */
const store = new Map();

const assertGM = () => {
  if (!globalThis.game?.user?.isGM) throw new Error("module.api.testing is for the GM only");
};
const sceneOf = (combat) => combat?.scene ?? globalThis.game?.scenes?.get?.(combat?.sceneId) ?? null;

/** A #4177 scratch scene (flag AND `zz-scratch` name), or a `noRewards` scene that is not real play. */
export function isForcedScratchScene(scene) {
  if (!scene) return false;
  return isScratchScene(scene) || (noRewardsScene(scene) && !isRealPlayScene(scene));
}

const candidateOf = (candidates, defId, reactorId) => {
  const base = `reaction:${defId}:${reactorId}`;
  return (candidates ?? []).find((c) => c?.id === base || String(c?.id ?? "").startsWith(`${base}:`))?.id ?? null;
};

/**
 * The forced requester for one reactor's group of offered options, or null (the normal path runs): no rule for this combat, the reactor is a player's, the scene is no longer
 * scratch, or no rule matches (`defId` among the group's def ids; `reactorId`, when given, equals the reactor's id). Consumes one use when it returns non-null.
 * `request({ candidates })` is the `requestDecision` shape; `mark(decision)` stamps a decision that is the forced outcome `source: "forced"` and logs it.
 */
export function forcedRequesterFor({ combat, reactor, group, isPlayerReactor = false } = {}) {
  const entry = store.get(combat?.id);
  if (!entry || isPlayerReactor || !reactor) return null;
  if (typeof reactor.getFlag === "function" && !reactor.getFlag(MODULE_ID, "agentControlled")) return null;
  if (!isForcedScratchScene(sceneOf(combat))) return null;
  const offered = new Set((group ?? []).map((o) => o?.def?.id));
  const rule = entry.rules.find((r) => offered.has(r.defId) && (r.reactorId === undefined || r.reactorId === reactor.id));
  if (!rule) return null;
  rule.uses -= 1;
  if (rule.uses <= 0) entry.rules.splice(entry.rules.indexOf(rule), 1);
  const { defId, accept } = rule;
  return {
    request: async ({ candidates } = {}) => {
      if (!accept) return { candidateId: "decline", rationale: RATIONALE };
      const id = candidateOf(candidates, defId, reactor.id);
      return id ? { candidateId: id, rationale: RATIONALE } : null; // not among the candidates: the normal fallback
    },
    mark: (decision) => {
      const ok = accept ? decision?.choice?.def?.id === defId : decision?.choice == null && decision?.source === "declined";
      if (!ok) return decision;
      entry.log.push({ defId, reactorId: reactor.id, round: combat.round, outcome: accept ? "accepted" : "declined" });
      return { ...decision, source: "forced", rationale: RATIONALE };
    },
  };
}

export function clearForcedDecisions(combatId) {
  store.delete(combatId);
}

export function clearForcedDecisionsOnScene(sceneId) {
  for (const [id, entry] of [...store]) if (entry.sceneId === sceneId) store.delete(id);
}

/** The three `module.api.testing` functions. `deps.getCombat(id)` defaults to `game.combats.get`. */
export function createForcedDecisionApi(deps = {}) {
  const getCombat = deps.getCombat ?? ((id) => globalThis.game?.combats?.get?.(id));
  return {
    forceReactionDecision(combatId, spec = {}) {
      assertGM();
      const combat = getCombat(combatId);
      if (!combat) throw new Error(`${String(combatId)} is not a combat`);
      const scene = sceneOf(combat);
      if (!isForcedScratchScene(scene)) throw new Error("the combat is not on a scratch scene (a zz-scratch scene or a noRewards scene that is not real play): nothing was armed");
      const { defId, reactorId, accept = true } = spec ?? {};
      const uses = spec?.uses ?? 1;
      if (typeof defId !== "string" || !defId) throw new Error("defId must be a non-empty string");
      if (reactorId !== undefined && typeof reactorId !== "string") throw new Error("reactorId must be a string when given");
      if (typeof accept !== "boolean") throw new Error("accept must be true or false");
      if (!Number.isInteger(uses) || uses < 1 || uses > MAX_FORCED_USES) throw new Error(`uses must be a whole number from 1 to ${MAX_FORCED_USES} (got ${String(spec?.uses)})`);
      const entry = store.get(combat.id) ?? { sceneId: scene.id, rules: [], log: [] };
      entry.sceneId = scene.id;
      entry.rules.push({ defId, reactorId, accept, uses });
      store.set(combat.id, entry);
      return { combatId: combat.id, defId, uses };
    },
    clearForcedDecisions(combatId) {
      assertGM();
      clearForcedDecisions(combatId);
    },
    forcedDecisions(combatId) {
      assertGM();
      return (store.get(combatId)?.log ?? []).map((row) => ({ ...row }));
    },
  };
}

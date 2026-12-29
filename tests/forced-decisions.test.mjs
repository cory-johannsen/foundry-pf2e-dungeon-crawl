import { describe, it, expect, beforeEach } from "vitest";
import { createForcedDecisionApi, forcedRequesterFor, clearForcedDecisions, clearForcedDecisionsOnScene, isForcedScratchScene, MAX_FORCED_USES } from "../scripts/forced-decisions.mjs";

// #4188: fake names only. Live shapes: a Scene reads flags through getFlag(MODULE, key) AND scene.flags[MODULE][key]; a combat has `round`, `id`, `scene`; a combatant has `id`, `token`, `getFlag`.
const MODULE = "pf2e-dungeon-crawl";
const scene = (over = {}) => {
  const flags = over.flags ?? {};
  return { id: over.id ?? "sc1", name: over.name ?? "plain", flags: { [MODULE]: flags }, getFlag: (_m, k) => flags[k] };
};
const scratch = (over = {}) => scene({ id: "sc1", name: "zz-scratch run", flags: { scratch: { runId: "r1" } }, ...over });
const noRewards = (over = {}) => scene({ name: "arena", flags: { noRewards: true }, ...over });
const combatOn = (sc, id = "c1") => ({ id, round: 2, scene: sc, sceneId: sc.id });
const reactor = (id = "r-ai", ai = true) => ({ id, token: {}, getFlag: (_m, k) => (k === "agentControlled" ? ai : undefined) });
const opt = (defId, r) => ({ reactor: r, def: { id: defId, decision: true } });
const cands = (defIds, reactorId) => [...defIds.map((d) => ({ id: `reaction:${d}:${reactorId}` })), { id: "decline" }];

let combats, api;
beforeEach(() => {
  clearForcedDecisions("c1"); clearForcedDecisions("c2");
  combats = new Map();
  globalThis.game = { user: { isGM: true }, combats: { get: (id) => combats.get(id) }, scenes: { get: () => null } };
  api = createForcedDecisionApi();
});
const arm = (sc, spec, id = "c1") => { combats.set(id, combatOn(sc, id)); return api.forceReactionDecision(id, spec); };

describe("arming", () => {
  it("stores a rule on a scratch scene; the log starts empty and comes back as a copy", () => {
    expect(arm(scratch(), { defId: "fake-ward" })).toEqual({ combatId: "c1", defId: "fake-ward", uses: 1 });
    const log = api.forcedDecisions("c1");
    expect(log).toEqual([]);
    log.push({ x: 1 });
    expect(api.forcedDecisions("c1")).toEqual([]);
  });
  it("throws and arms nothing for a non-GM, an unknown combat, real play, a plain scene and bad specs", () => {
    globalThis.game.user.isGM = false;
    combats.set("c1", combatOn(scratch()));
    expect(() => api.forceReactionDecision("c1", { defId: "fake-ward" })).toThrow(/GM only/);
    globalThis.game.user.isGM = true;
    expect(() => api.forceReactionDecision("nope", { defId: "fake-ward" })).toThrow(/not a combat/);
    for (const sc of [scene({ flags: { encounterScene: true } }), scene({}), scene({ flags: { noRewards: true, encounterScene: true } }), scene({ flags: { scratch: { runId: "r1" } } })]) {
      expect(() => arm(sc, { defId: "fake-ward" })).toThrow(/not on a scratch scene/);
    }
    for (const spec of [{ defId: "fake-ward", uses: 0 }, { defId: "fake-ward", uses: MAX_FORCED_USES + 1 }, { defId: "fake-ward", uses: 1.5 }, { defId: 7 }, { defId: "" }, { defId: "fake-ward", reactorId: 3 }, { defId: "fake-ward", accept: "yes" }]) {
      expect(() => arm(scratch(), spec), JSON.stringify(spec)).toThrow();
    }
    expect(forcedRequesterFor({ combat: combats.get("c1"), reactor: reactor(), group: [opt("fake-ward", reactor())] })).toBeNull();
  });
  it("a noRewards scene counts, a noRewards scene that is real play does not, a zz-scratch scene counts", () => {
    expect(isForcedScratchScene(noRewards())).toBe(true);
    expect(isForcedScratchScene(scene({ flags: { noRewards: true, encounterScene: true } }))).toBe(false);
    expect(isForcedScratchScene(scratch())).toBe(true);
    expect(isForcedScratchScene(null)).toBe(false);
  });
});

describe("forcedRequesterFor", () => {
  const go = (sc, spec, { r = reactor(), group, combatId = "c1" } = {}) => {
    arm(sc, spec, combatId);
    return { combat: combats.get(combatId), r, group: group ?? [opt(spec.defId, r)] };
  };
  const ask = ({ combat, r, group }, extra = {}) => forcedRequesterFor({ combat, reactor: r, group, isPlayerReactor: false, ...extra });

  it("accept picks the named option; decline picks decline; both carry the test-hook rationale", async () => {
    const a = go(scratch(), { defId: "fake-ward" });
    expect(await ask(a).request({ candidates: cands(["fake-ward", "fake-other"], "r-ai") })).toEqual({ candidateId: "reaction:fake-ward:r-ai", rationale: "test hook" });
    const d = go(scratch(), { defId: "fake-ward", accept: false });
    expect(await ask(d).request({ candidates: cands(["fake-ward"], "r-ai") })).toEqual({ candidateId: "decline", rationale: "test hook" });
  });
  it("with several options offered only the named one is picked (an optionKey suffix still matches)", async () => {
    const g = go(scratch(), { defId: "fake-ward" });
    const r = ask(g);
    expect((await r.request({ candidates: [{ id: "reaction:fake-other:r-ai" }, { id: "reaction:fake-ward:r-ai:left" }, { id: "decline" }] })).candidateId).toBe("reaction:fake-ward:r-ai:left");
  });
  it("a def that is not offered, or a different reactorId, returns null and consumes nothing", () => {
    const g = go(scratch(), { defId: "fake-ward", reactorId: "someone-else" });
    expect(ask(g)).toBeNull();
    expect(forcedRequesterFor({ combat: g.combat, reactor: reactor("someone-else"), group: [opt("fake-other", reactor("someone-else"))] })).toBeNull();
    expect(forcedRequesterFor({ combat: g.combat, reactor: reactor("someone-else"), group: [opt("fake-ward", reactor("someone-else"))] })).not.toBeNull();
  });
  it("a player reactor keeps the prompt path", () => {
    const g = go(scratch(), { defId: "fake-ward" });
    expect(forcedRequesterFor({ combat: g.combat, reactor: reactor("p", false), group: g.group })).toBeNull();
    expect(ask(g, { isPlayerReactor: true })).toBeNull();
    expect(ask(g)).not.toBeNull(); // the use was not consumed
  });
  it("the scene is re-checked at decision time: a scene that lost its flag returns null and keeps the use", () => {
    const sc = scratch();
    const g = go(sc, { defId: "fake-ward" });
    sc.flags[MODULE].scratch = undefined;
    sc.getFlag = () => undefined;
    expect(ask(g)).toBeNull();
    sc.flags[MODULE].scratch = { runId: "r1" };
    sc.getFlag = (_m, k) => sc.flags[MODULE][k];
    expect(ask(g)).not.toBeNull();
  });
  it("uses run out; two reactors with one rule and no reactorId: the second gets null", () => {
    const a = go(scratch(), { defId: "fake-ward", uses: 2 });
    expect(ask(a)).not.toBeNull();
    expect(ask(a)).not.toBeNull();
    expect(ask(a)).toBeNull();
    const b = go(scratch(), { defId: "fake-ward" }, { combatId: "c2" });
    expect(ask(b)).not.toBeNull();
    const r2 = reactor("r-ai-2");
    expect(forcedRequesterFor({ combat: b.combat, reactor: r2, group: [opt("fake-ward", r2)] })).toBeNull();
  });
  it("mark stamps source forced and logs; a decision that is not the forced outcome is returned unchanged", () => {
    const g = go(scratch(), { defId: "fake-ward", uses: 2 });
    const first = ask(g);
    const decision = { choice: { def: { id: "fake-ward" } }, source: "model", rationale: "test hook" };
    expect(first.mark(decision)).toMatchObject({ source: "forced", rationale: "test hook" });
    expect(api.forcedDecisions("c1")).toEqual([{ defId: "fake-ward", reactorId: "r-ai", round: 2, outcome: "accepted" }]);
    const second = ask(g);
    const other = { choice: { def: { id: "fake-other" } }, source: "fallback", rationale: null };
    expect(second.mark(other)).toBe(other);
    expect(api.forcedDecisions("c1")).toHaveLength(1);
    const d = go(scratch(), { defId: "fake-ward", accept: false }, { combatId: "c2" });
    expect(ask(d).mark({ choice: null, source: "declined", rationale: "test hook" })).toMatchObject({ source: "forced" });
    expect(api.forcedDecisions("c2")).toEqual([{ defId: "fake-ward", reactorId: "r-ai", round: 2, outcome: "declined" }]);
    expect(ask(go(scratch(), { defId: "fake-ward", accept: false }, { combatId: "c2" })).mark({ choice: { def: { id: "fake-ward" } }, source: "model" })).toMatchObject({ source: "model" });
  });
  it("clearing by combat or by scene drops the rules and the log", () => {
    const a = go(scratch(), { defId: "fake-ward" });
    clearForcedDecisions("c1");
    expect(ask(a)).toBeNull();
    const b = go(scratch({ id: "scX" }), { defId: "fake-ward" }, { combatId: "c2" });
    clearForcedDecisionsOnScene("scX");
    expect(ask(b)).toBeNull();
    expect(api.forcedDecisions("c2")).toEqual([]);
    api.clearForcedDecisions("c1");
  });
});

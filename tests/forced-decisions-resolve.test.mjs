import { describe, it, expect, vi, beforeEach } from "vitest";

// #4188: the real resolveReactions with a forced decision armed. The agent-service requester (`requestDecisionFor`) is a spy that must never run for a forced decision.
const logged = vi.hoisted(() => []);
vi.mock("../scripts/offered-options-log.mjs", async (orig) => ({ ...(await orig()), logOfferedOptions: vi.fn(async (args) => { logged.push(args.decision); }) }));

const { resolveReactions } = await import("../scripts/combat-leaves-3.mjs");
const { createForcedDecisionApi, clearForcedDecisions } = await import("../scripts/forced-decisions.mjs");

const MODULE = "pf2e-dungeon-crawl";
const mkDef = (id, over = {}) => ({ id, label: id, priority: 1, decision: true, triggers: [], policy: () => false, ...over });
const reactorOf = (id, ai = true) => ({ id, name: id, isDefeated: false, token: { id: `${id}-t` }, getFlag: (_m, k) => (k === "agentControlled" ? ai : undefined) });
const combatOn = (flags) => ({ id: "c1", round: 3, turn: 0, scene: { id: "sc1", name: "zz-scratch run", flags: { [MODULE]: { scratch: { runId: "r1" } } }, getFlag: (_m, k) => ({ scratch: { runId: "r1" } })[k] }, sceneId: "sc1", combatants: [], getFlag: () => undefined, ...flags });
let combat, api, service;
beforeEach(() => {
  logged.length = 0;
  clearForcedDecisions("c1");
  combat = combatOn();
  globalThis.game = { user: { isGM: true }, combats: { get: () => combat }, scenes: { get: () => null }, settings: { get: () => undefined } };
  api = createForcedDecisionApi();
  service = vi.fn(() => async () => null); // the agent-service requester factory
});
const run = (options, execute, extra = {}) => resolveReactions(combat, { trigger: "t", options }, execute, { requestDecisionFor: service, ...extra });
const ward = (r) => ({ reactor: r, def: mkDef("fake-ward"), ctx: {} });

describe("resolveReactions with a forced decision", () => {
  it("an armed accept on a decision row alone executes it, source forced, and the agent service is never asked", async () => {
    api.forceReactionDecision("c1", { defId: "fake-ward" });
    const r = reactorOf("r1");
    const seen = [];
    const execute = vi.fn(async () => ({}));
    const ran = await run([ward(r)], execute, { onDecision: (d) => seen.push(d) });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(ran[0].decision.source).toBe("forced");
    expect(service).not.toHaveBeenCalled();
    expect(seen[0].source).toBe("forced");
    expect(logged[0].source).toBe("forced");
    expect(api.forcedDecisions("c1")).toEqual([{ defId: "fake-ward", reactorId: "r1", round: 3, outcome: "accepted" }]);
  });
  it("an armed decline: execute is not called, the decision is forced with no choice", async () => {
    api.forceReactionDecision("c1", { defId: "fake-ward", accept: false });
    const execute = vi.fn();
    const seen = [];
    await run([ward(reactorOf("r1"))], execute, { onDecision: (d) => seen.push(d) });
    expect(execute).not.toHaveBeenCalled();
    expect(seen[0]).toMatchObject({ choice: null, source: "forced" });
    expect(service).not.toHaveBeenCalled();
    expect(api.forcedDecisions("c1")[0].outcome).toBe("declined");
  });
  it("no rule: the existing behaviour (the service requester is asked; a decision row with no answer declines through the fallback)", async () => {
    const seen = [];
    const execute = vi.fn();
    await run([ward(reactorOf("r1"))], execute, { onDecision: (d) => seen.push(d) });
    expect(service).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect(seen[0].source).toBe("fallback");
  });
  it("two options, one rule: the named option executes", async () => {
    api.forceReactionDecision("c1", { defId: "fake-ward" });
    const r = reactorOf("r1");
    const other = { reactor: r, def: mkDef("fake-other", { priority: 9 }), ctx: {} };
    const execute = vi.fn(async () => ({}));
    await run([other, ward(r)], execute);
    expect(execute.mock.calls[0][0].def.id).toBe("fake-ward");
  });
  it("a player reactor with a rule keeps the prompt path", async () => {
    api.forceReactionDecision("c1", { defId: "fake-ward" });
    const prompt = vi.fn(async () => ({ choiceId: null }));
    const execute = vi.fn();
    await run([ward(reactorOf("p1", false))], execute, { requestPlayerDecisionFor: prompt, ownersFor: () => [{ id: "u1" }] });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
  });
  it("a single non-decision option is never forced and the rule keeps its use", async () => {
    api.forceReactionDecision("c1", { defId: "fake-plain" });
    const r = reactorOf("r1");
    const execute = vi.fn(async () => ({}));
    await run([{ reactor: r, def: mkDef("fake-plain", { decision: false, policy: () => true }), ctx: {} }], execute);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(logged[0].source).toBe("policy");
    expect(api.forcedDecisions("c1")).toEqual([]);
    const ward1 = vi.fn(async () => ({}));
    await run([{ reactor: r, def: mkDef("fake-plain"), ctx: {} }], ward1); // the same rule still forces a decision row later
    expect(ward1).toHaveBeenCalledTimes(1);
  });
});

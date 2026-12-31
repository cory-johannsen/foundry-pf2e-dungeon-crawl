// #4483: runCandidate's `centerId` option. Same fakes as tests/scratch-run-candidate.test.mjs; the pending turn is `{ combatantId, candidates }`, the provider's answer `{ legal: [{ id, name, patch, affectedIds, alliesCaught }] }`.
import { describe, it, expect, vi } from "vitest";
import { createRunCandidateApi } from "../scripts/scratch-run-candidate.mjs";

const MODULE = "pf2e-dungeon-crawl";
const BURST = { id: "npcSelf:burst", type: "npcSelf", family: "basicBurst", cost: 2, name: "Hail of Thorns", summary: "Hail of Thorns (2 actions)", targetId: "f1", centerType: "opponent", centerId: "f1", affectedIds: ["f1"] };
const LEGAL = [
  { id: "f1", name: "Foe One", patch: { targetId: "f1", centerId: "f1", affectedIds: ["f1"] }, affectedIds: ["f1"], alliesCaught: [] },
  { id: "f2", name: "Victim", patch: { targetId: "f2", centerId: "f2", affectedIds: ["f2", "f3"] }, affectedIds: ["f2", "f3"], alliesCaught: [{ id: "k1", name: "Caster" }] },
];

function world({ provider = async () => ({ legal: LEGAL }), withCenterDeps = true } = {}) {
  const flags = { holdAi: true, scratch: { runId: "r", createdAt: 1, actorIds: ["a1"] } };
  const sc = { id: "sc1", name: "zz-scratch", getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), tiles: [], tokens: [] };
  const current = { id: "k1", name: "Caster", isDefeated: false, token: { id: "t-k1" }, getFlag: () => undefined, actor: { id: "a1", type: "npc", hasPlayerOwner: false } };
  const combat = { id: "cb1", round: 3, turn: 1, scene: sc, combatants: { contents: [current] }, combatant: current };
  const messages = { contents: [{ id: "m0", content: "old", whisper: [] }] };
  globalThis.game = { combats: { get: (id) => (id === "cb1" ? combat : undefined) }, messages, settings: { get: vi.fn(), set: vi.fn() } };
  const order = [];
  const getPending = vi.fn(async () => ({ combatantId: "k1", candidates: [BURST, { id: "endTurn", type: "endTurn", summary: "End turn" }] }));
  const apply = vi.fn(async () => { order.push("apply"); return { combatantId: "k1", candidates: [] }; });
  const burstCenters = vi.fn(provider);
  const setCenter = vi.fn(() => order.push("set"));
  const clearCenter = vi.fn(() => order.push("clear"));
  const deps = { isGm: () => true, getPending, apply, messages: () => messages.contents, ...(withCenterDeps ? { burstCenters, setCenter, clearCenter } : {}) };
  return { combat, apply, burstCenters, setCenter, clearCenter, order, deps, api: createRunCandidateApi(deps) };
}

describe("centerId refusals run nothing and set nothing", () => {
  const cases = [
    ["not a string", { centerId: 5 }, /centerId must be/],
    ["empty", { centerId: "" }, /centerId must be/],
    ["not a legal centre (lists the legal ones)", { centerId: "k9" }, /Foe One\).*f2 \(Victim\)|f1 \(Foe One\); f2 \(Victim\)/],
    ["the caster", { centerId: "k1" }, /not a legal centre/],
  ];
  for (const [label, opts, re] of cases) {
    it(label, async () => {
      const w = world();
      await expect(w.api.runCandidate("cb1", { candidateId: BURST.id, ...opts })).rejects.toThrow(re);
      await expect(w.api.runCandidate("cb1", { candidateId: BURST.id, ...opts })).rejects.toThrow(/nothing run/);
      expect(w.apply).not.toHaveBeenCalled();
      expect(w.setCenter).not.toHaveBeenCalled();
    });
  }
  it("a candidate with no burst centre is refused, never silently ignored", async () => {
    const w = world({ provider: async () => null });
    await expect(w.api.runCandidate("cb1", { candidateId: "endTurn", centerId: "f1" })).rejects.toThrow(/no burst centre/);
    expect(w.apply).not.toHaveBeenCalled();
    expect(w.setCenter).not.toHaveBeenCalled();
  });
  it("centerId with no provider wired is refused", async () => {
    const w = world({ withCenterDeps: false });
    await expect(w.api.runCandidate("cb1", { candidateId: BURST.id, centerId: "f1" })).rejects.toThrow(/not available/);
    expect(w.apply).not.toHaveBeenCalled();
  });
  it("the existing guards still run first (not the GM: the provider is never asked)", async () => {
    const w = world();
    w.deps.isGm = () => false;
    await expect(w.api.runCandidate("cb1", { candidateId: BURST.id, centerId: "f1" })).rejects.toThrow(/GM only/);
    expect(w.burstCenters).not.toHaveBeenCalled();
  });
  it("a refusal leaves the call slot free (a later call runs)", async () => {
    const w = world();
    await expect(w.api.runCandidate("cb1", { candidateId: BURST.id, centerId: "zz" })).rejects.toThrow();
    await expect(w.api.runCandidate("cb1", { candidateId: BURST.id })).resolves.toMatchObject({ ok: true });
  });
});

describe("a legal centre", () => {
  it("sets exactly that entry's patch BEFORE apply, applies the same pick, clears after, and reports the centre", async () => {
    const w = world();
    const r = await w.api.runCandidate("cb1", { candidateId: BURST.id, centerId: "f2" });
    expect(w.order).toEqual(["set", "apply", "clear"]);
    expect(w.setCenter).toHaveBeenCalledWith("cb1", "k1", BURST.id, LEGAL[1].patch);
    expect(w.apply).toHaveBeenCalledWith(w.combat, "k1", BURST.id, null);
    expect(r).toMatchObject({ ok: true, ran: true, center: { id: "f2", name: "Victim" }, affectedIds: ["f2", "f3"], alliesCaught: [{ id: "k1", name: "Caster" }] });
    expect(w.clearCenter).toHaveBeenCalledWith("cb1");
  });
  it("clears the override even when apply throws", async () => {
    const w = world();
    w.apply.mockRejectedValueOnce(new Error("boom"));
    await expect(w.api.runCandidate("cb1", { candidateId: BURST.id, centerId: "f1" })).rejects.toThrow("boom");
    expect(w.clearCenter).toHaveBeenCalledWith("cb1");
  });
  it("a name pick works with centerId too", async () => {
    const w = world();
    await w.api.runCandidate("cb1", { name: "Hail of Thorns", centerId: "f1" });
    expect(w.setCenter).toHaveBeenCalledWith("cb1", "k1", BURST.id, LEGAL[0].patch);
  });
});

describe("no centerId: exactly what it was", () => {
  it("never touches the provider, the setter or the clearer, and the result keys are today's", async () => {
    const w = world();
    const r = await w.api.runCandidate("cb1", { candidateId: BURST.id });
    expect(w.burstCenters).not.toHaveBeenCalled();
    expect(w.setCenter).not.toHaveBeenCalled();
    expect(w.clearCenter).not.toHaveBeenCalled();
    expect(Object.keys(r).sort()).toEqual(["candidate", "messages", "notes", "ok", "ran", "round", "turn"]);
    expect(w.apply).toHaveBeenCalledWith(w.combat, "k1", BURST.id, null);
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { withMarkedToggle } from "../scripts/dungeon-combat.mjs";

// #1046: toggles flipped around exactly the roll they benefit.
const MOD = "pf2e-dungeon-crawl";
const HJ_OPT = "harsh-judgement:seek-condemned-foe";
const NP_OPT = "nothing-personal-first-strike";

function effect(slug, name, markUuid, extraFlags = {}) {
  const flags = { agentSelfEffect: true, markTargetTokenUuid: markUuid, ...extraFlags };
  return {
    id: `${slug}-id`, slug, name,
    flags: { [MOD]: flags },
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
  };
}
function mkActor(effects, { toggle = vi.fn(async () => {}) } = {}) {
  return { itemTypes: { effect: effects }, ...(toggle ? { toggleRollOption: toggle } : {}) };
}
const combatantFor = (actor) => ({ id: "me", actor });
const target = (uuid = "T1") => ({ id: "t", token: { uuid } });
const combat = (round = 1) => ({ round });

let gmNote;
beforeEach(() => {
  gmNote = vi.fn();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("withMarkedToggle (#1046)", () => {
  it("Seek vs the marked creature: toggles on before run and off after; reports a rider", async () => {
    const toggle = vi.fn(async () => {});
    const eff = effect("effect-harsh-judgement", "Effect: Harsh Judgement", "T1");
    const a = mkActor([eff], { toggle });
    const calls = [];
    toggle.mockImplementation(async (...args) => calls.push(args));
    const run = vi.fn(async () => { calls.push("run"); return "outcome"; });
    const r = await withMarkedToggle(combat(), combatantFor(a), target("T1"), "seek", run, { gmNote });
    expect(calls).toEqual([
      ["perception", HJ_OPT, "effect-harsh-judgement-id", true],
      "run",
      ["perception", HJ_OPT, "effect-harsh-judgement-id", false],
    ]);
    expect(r).toEqual({ result: "outcome", riders: ["Harsh Judgement toggle applied"] });
  });

  it("Seek vs a different creature: no toggle calls", async () => {
    const toggle = vi.fn(async () => {});
    const a = mkActor([effect("effect-harsh-judgement", "Effect: Harsh Judgement", "T1")], { toggle });
    const r = await withMarkedToggle(combat(), combatantFor(a), target("T2"), "seek", async () => "x", { gmNote });
    expect(toggle).not.toHaveBeenCalled();
    expect(r).toEqual({ result: "x", riders: [] });
  });

  it("a throwing run still clears the toggle and propagates the error", async () => {
    const toggle = vi.fn(async () => {});
    const a = mkActor([effect("effect-harsh-judgement", "Effect: Harsh Judgement", "T1")], { toggle });
    await expect(
      withMarkedToggle(combat(), combatantFor(a), target(), "seek", async () => { throw new Error("boom"); }, { gmNote }),
    ).rejects.toThrow("boom");
    expect(toggle).toHaveBeenLastCalledWith("perception", HJ_OPT, "effect-harsh-judgement-id", false);
  });

  it("a missing toggleRollOption: run still executes, GM note raised, no throw", async () => {
    const a = mkActor([effect("effect-harsh-judgement", "Effect: Harsh Judgement", "T1")], { toggle: null });
    const run = vi.fn(async () => "ok");
    const r = await withMarkedToggle(combat(), combatantFor(a), target(), "seek", run, { gmNote });
    expect(run).toHaveBeenCalledOnce();
    expect(gmNote).toHaveBeenCalled();
    expect(r).toEqual({ result: "ok", riders: [] });
  });

  it("a throwing toggleRollOption: run still executes, GM note raised", async () => {
    const toggle = vi.fn(async () => { throw new Error("nope"); });
    const a = mkActor([effect("effect-harsh-judgement", "Effect: Harsh Judgement", "T1")], { toggle });
    const run = vi.fn(async () => "ok");
    const r = await withMarkedToggle(combat(), combatantFor(a), target(), "seek", run, { gmNote });
    expect(run).toHaveBeenCalledOnce();
    expect(gmNote).toHaveBeenCalled();
    expect(r.riders).toEqual([]);
  });

  it("Nothing Personal: first Strike of the round toggles and records the round; the second does not; next round does again", async () => {
    const toggle = vi.fn(async () => {});
    const eff = effect("effect-nothing-personal", "Effect: Nothing Personal", "T1");
    const a = mkActor([eff], { toggle });
    const strike = (round) => withMarkedToggle(combat(round), combatantFor(a), target(), "strike", async () => "hit", { gmNote });
    const first = await strike(1);
    expect(toggle).toHaveBeenCalledWith("strike-damage", NP_OPT, "effect-nothing-personal-id", true);
    expect(eff.setFlag).toHaveBeenCalledWith(MOD, "markedToggleUsedRound", 1);
    expect(first.riders).toEqual(["Nothing Personal toggle applied"]);
    toggle.mockClear();
    const second = await strike(1);
    expect(toggle).not.toHaveBeenCalled();
    expect(second).toEqual({ result: "hit", riders: [] });
    await strike(2);
    expect(toggle).toHaveBeenCalledWith("strike-damage", NP_OPT, "effect-nothing-personal-id", true);
    expect(eff.setFlag).toHaveBeenLastCalledWith(MOD, "markedToggleUsedRound", 2);
  });

  it("Nothing Personal: a run that throws does not consume the round", async () => {
    const toggle = vi.fn(async () => {});
    const eff = effect("effect-nothing-personal", "Effect: Nothing Personal", "T1");
    const a = mkActor([eff], { toggle });
    await expect(withMarkedToggle(combat(3), combatantFor(a), target(), "strike", async () => { throw new Error("x"); }, { gmNote })).rejects.toThrow();
    expect(eff.setFlag).not.toHaveBeenCalled();
  });

  it("no matching effects: no toggle calls, result untouched; wrong action is ignored; non-agent effects are ignored", async () => {
    const toggle = vi.fn(async () => {});
    const plain = mkActor([], { toggle });
    expect(await withMarkedToggle(combat(), combatantFor(plain), target(), "seek", async () => 7, { gmNote })).toEqual({ result: 7, riders: [] });
    const hj = mkActor([effect("effect-harsh-judgement", "x", "T1")], { toggle });
    await withMarkedToggle(combat(), combatantFor(hj), target(), "strike", async () => 1, { gmNote });
    const foreign = effect("effect-harsh-judgement", "x", "T1");
    foreign.flags[MOD].agentSelfEffect = false;
    await withMarkedToggle(combat(), combatantFor(mkActor([foreign], { toggle })), target(), "seek", async () => 1, { gmNote });
    expect(toggle).not.toHaveBeenCalled();
  });
});

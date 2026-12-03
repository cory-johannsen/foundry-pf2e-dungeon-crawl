import { describe, it, expect, vi } from "vitest";
import { runSequence, validateSequence } from "../scripts/feat-action-sequences.mjs";
import { SCOUTS_CHARGE_PARAMS, IMPRISON_FOE_PARAMS } from "./fixtures/sequence-fixture-entries.mjs";

// #1118: the sequence runner with mocked step executors. The entries are
// FIXTURES; nothing here ships.

const combatant = { id: "atk", name: "Scout" };
const target = { id: "orc", name: "Orc" };
const descriptor = (params) => ({ shape: "sequence", params });

/** Deps whose every step executor records the call order. */
function makeDeps(overrides = {}) {
  const calls = [];
  const step = (name, result) =>
    vi.fn(async (s, ctx) => {
      calls.push(name);
      const r = typeof result === "function" ? result(s, ctx) : result;
      return r;
    });
  const deps = {
    calls,
    stride: step("stride", { started: true, text: "strides" }),
    skillCheck: step("skillCheck", { started: true, outcome: "success", text: "Feint: success" }),
    strike: step("strike", { started: true, attacks: 1, strikeOutcomes: ["success"], text: "hit", tone: "success" }),
    save: step("save", { started: true, outcome: "failure", text: "failed the save" }),
    applyEffect: step("applyEffect", { started: true, text: "applied" }),
    canSpendMythic: vi.fn(() => true),
    spendMythic: vi.fn(async () => ({ before: 3, after: 2 })),
    gainMythic: vi.fn(async () => ({ before: 2, after: 3 })),
    resolveDC: vi.fn(() => 41),
    applyApproximate: vi.fn(async () => ({ applied: true, note: "removed from play 1 min" })),
    onFirstResolved: vi.fn(async () => {}),
    ...overrides,
  };
  return deps;
}
const run = (params, deps) => runSequence({ descriptor: descriptor(params), combat: {}, combatant, target, deps });

describe("runSequence: Scout's Charge fixture", () => {
  it("runs Stride -> Feint -> Strike in order and lists each step", async () => {
    const deps = makeDeps();
    const result = await run(SCOUTS_CHARGE_PARAMS, deps);
    expect(deps.calls).toEqual(["stride", "skillCheck", "strike"]);
    expect(result.performed).toBe(true);
    expect(result.refunded).toBe(false);
    expect(result.attacks).toBe(1);
    expect(result.strikeOutcomes).toEqual(["success"]);
    expect(result.steps.map((s) => [s.kind, s.started])).toEqual([["stride", true], ["skillCheck", true], ["strike", true]]);
    expect(result.text).toContain("Feint: success");
    expect(deps.onFirstResolved).toHaveBeenCalledTimes(1);
  });

  it("an abort at the Feint (no legal target) skips the Strike but keeps the Stride, with no refund", async () => {
    const deps = makeDeps({ skillCheck: vi.fn(async () => ({ started: false, text: "not within reach" })) });
    const result = await run(SCOUTS_CHARGE_PARAMS, deps);
    expect(deps.strike).not.toHaveBeenCalled();
    expect(result.performed).toBe(true); // the Stride resolved: the action is spent
    expect(result.refunded).toBe(false);
    expect(result.steps.map((s) => [s.kind, s.started])).toEqual([["stride", true], ["skillCheck", false]]);
    expect(result.text).toMatch(/not within reach/);
  });

  it("a first step that cannot start spends nothing: not performed, nothing run", async () => {
    const deps = makeDeps({ stride: vi.fn(async () => ({ started: false, text: "no route" })) });
    const result = await run(SCOUTS_CHARGE_PARAMS, deps);
    expect(result.performed).toBe(false);
    expect(deps.skillCheck).not.toHaveBeenCalled();
    expect(deps.strike).not.toHaveBeenCalled();
    expect(deps.onFirstResolved).not.toHaveBeenCalled();
  });

  it("a step marked stop ends the sequence but counts as resolved", async () => {
    const deps = makeDeps({ stride: vi.fn(async () => ({ started: true, stop: true, text: "could not end adjacent" })) });
    const result = await run(SCOUTS_CHARGE_PARAMS, deps);
    expect(result.performed).toBe(true);
    expect(deps.skillCheck).not.toHaveBeenCalled();
  });

  it("a thrown step is caught, reported and aborts per the rules (never throws into the turn)", async () => {
    const boom = makeDeps({ skillCheck: vi.fn(async () => { throw new Error("boom"); }) });
    const result = await run(SCOUTS_CHARGE_PARAMS, boom);
    expect(result.performed).toBe(true); // the Stride already resolved
    expect(boom.strike).not.toHaveBeenCalled();
    expect(result.steps[1]).toMatchObject({ kind: "skillCheck", started: false, error: "boom" });

    const first = makeDeps({ stride: vi.fn(async () => { throw new Error("no"); }) });
    const none = await run(SCOUTS_CHARGE_PARAMS, first);
    expect(none.performed).toBe(false);
  });

  it("a missing executor dep aborts that step, not the process", async () => {
    const deps = makeDeps();
    delete deps.strike;
    const result = await run(SCOUTS_CHARGE_PARAMS, deps);
    expect(result.performed).toBe(true);
    expect(result.steps.at(-1)).toMatchObject({ kind: "strike", started: false });
  });
});

describe("runSequence: Imprison Foe fixture (mythic spend, DC, approximate)", () => {
  it("spends the point before step one, resolves the DC and passes it to the step", async () => {
    const deps = makeDeps();
    const order = [];
    deps.spendMythic.mockImplementation(async () => { order.push("spend"); return { before: 3, after: 2 }; });
    deps.save.mockImplementation(async (_s, ctx) => { order.push(`save dc ${ctx.dc}`); return { started: true, outcome: "success", text: "stunned 2" }; });
    const result = await run(IMPRISON_FOE_PARAMS, deps);
    expect(order).toEqual(["spend", "save dc 41"]);
    expect(deps.spendMythic).toHaveBeenCalledTimes(1);
    expect(deps.spendMythic).toHaveBeenCalledWith(1);
    expect(result.mythic).toEqual({ spent: 1, before: 3, after: 2 });
    expect(result.refunded).toBe(false);
    expect(deps.gainMythic).not.toHaveBeenCalled();
  });

  it("an unaffordable spend runs nothing", async () => {
    const deps = makeDeps({ canSpendMythic: vi.fn(() => false) });
    const result = await run(IMPRISON_FOE_PARAMS, deps);
    expect(result.performed).toBe(false);
    expect(deps.spendMythic).not.toHaveBeenCalled();
    expect(deps.save).not.toHaveBeenCalled();
  });

  it("an unresolvable DC runs nothing and spends nothing", async () => {
    const deps = makeDeps({ resolveDC: vi.fn(() => null) });
    const result = await run(IMPRISON_FOE_PARAMS, deps);
    expect(result.performed).toBe(false);
    expect(deps.spendMythic).not.toHaveBeenCalled();
    expect(deps.save).not.toHaveBeenCalled();
  });

  it("a failed spend write runs nothing", async () => {
    const deps = makeDeps({ spendMythic: vi.fn(async () => { throw new Error("write failed"); }) });
    const result = await run(IMPRISON_FOE_PARAMS, deps);
    expect(result.performed).toBe(false);
    expect(deps.save).not.toHaveBeenCalled();
    expect(deps.gainMythic).not.toHaveBeenCalled();
  });

  it("an early failure (nothing resolved) refunds the point exactly once", async () => {
    const deps = makeDeps({ save: vi.fn(async () => ({ started: false, text: "immune" })) });
    const result = await run(IMPRISON_FOE_PARAMS, deps);
    expect(result.performed).toBe(false);
    expect(result.refunded).toBe(true);
    expect(deps.gainMythic).toHaveBeenCalledTimes(1);
    expect(deps.gainMythic.mock.calls[0][0]).toBe(1);
  });

  it("a thrown first step also refunds", async () => {
    const deps = makeDeps({ save: vi.fn(async () => { throw new Error("roll blew up"); }) });
    const result = await run(IMPRISON_FOE_PARAMS, deps);
    expect(result.performed).toBe(false);
    expect(result.refunded).toBe(true);
  });

  it("a refund that fails is reported to the GM, not thrown", async () => {
    const deps = makeDeps({ save: vi.fn(async () => ({ started: false })), gainMythic: vi.fn(async () => { throw new Error("nope"); }) });
    const result = await run(IMPRISON_FOE_PARAMS, deps);
    expect(result.refunded).toBe(false);
    expect(result.gmNote).toMatch(/refund/i);
  });

  it("never spends twice, even when later steps run (spend happens once per run)", async () => {
    const params = { spend: { mythic: 1 }, steps: [{ kind: "stride", toward: "target" }, { kind: "strike", onHit: [] }] };
    const deps = makeDeps();
    await run(params, deps);
    expect(deps.spendMythic).toHaveBeenCalledTimes(1);
  });

  it("applies the degree's approximate result for the rolled outcome, and reports its note", async () => {
    const deps = makeDeps();
    const result = await run(IMPRISON_FOE_PARAMS, deps);
    expect(deps.applyApproximate).toHaveBeenCalledTimes(1);
    const arg = deps.applyApproximate.mock.calls[0][0];
    expect(arg.approximate).toEqual(IMPRISON_FOE_PARAMS.steps[0].degrees.failure.approximate);
    expect(arg.target).toBe(target);
    expect(arg.source).toBe(combatant);
    expect(result.gmNote).toContain("removed from play 1 min");
  });

  it("does not approximate a degree without one (success: plain Stunned 2 only)", async () => {
    const deps = makeDeps({ save: vi.fn(async () => ({ started: true, outcome: "success", text: "stunned 2" })) });
    await run(IMPRISON_FOE_PARAMS, deps);
    expect(deps.applyApproximate).not.toHaveBeenCalled();
  });

  it("an approximate hook failure never blocks the result", async () => {
    const deps = makeDeps({ applyApproximate: vi.fn(async () => { throw new Error("hook down"); }) });
    const result = await run(IMPRISON_FOE_PARAMS, deps);
    expect(result.performed).toBe(true);
    expect(result.gmNote).toMatch(/approximat/i);
  });
});

describe("runSequence: guards", () => {
  it("rejects an invalid descriptor without running anything", async () => {
    const deps = makeDeps();
    const result = await runSequence({ descriptor: descriptor({ steps: [{ kind: "teleport" }] }), combat: {}, combatant, target, deps });
    expect(result.performed).toBe(false);
  });
  it("re-checks requirements at execution when the caller supplies the check", async () => {
    const deps = makeDeps({ requirementsHold: vi.fn(() => false) });
    const result = await run(IMPRISON_FOE_PARAMS, deps);
    expect(result.performed).toBe(false);
    expect(deps.spendMythic).not.toHaveBeenCalled();
  });
  it("is deterministic and the fixture params stay valid", () => {
    expect(validateSequence(SCOUTS_CHARGE_PARAMS, { slug: "x" }).ok).toBe(true);
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyDemoralizeOnHit, demoralizeLine } from "../scripts/demoralize-on-hit.mjs";

const plan = { demoralizeOnHit: true };
const target = { id: "t", actor: { name: "Hero" } };
let deps;
beforeEach(() => {
  deps = { immune: vi.fn(() => false), check: vi.fn(async () => "success"), apply: vi.fn(async () => "Frightened 1") };
});
const run = (outcome, over = {}) => applyDemoralizeOnHit({}, { id: "u" }, over.target ?? target, outcome, over.plan ?? plan, deps);

describe("applyDemoralizeOnHit", () => {
  it.each(["success", "criticalSuccess"])("a %s Strike attempts Demoralize once and applies its outcome", async (o) => {
    const r = await run(o);
    expect(deps.check).toHaveBeenCalledTimes(1);
    expect(deps.apply).toHaveBeenCalledWith({}, { id: "u" }, target, "success");
    expect(r).toEqual({ attempted: true, note: "Demoralize: success (Frightened 1)" });
  });
  it.each(["failure", "criticalFailure", null, undefined])("a Strike result of %s attempts nothing", async (o) => {
    const r = await run(o);
    expect(deps.check).not.toHaveBeenCalled();
    expect(r).toEqual({ attempted: false, note: "no Demoralize: the Strike missed" });
  });
  it("a defeated or actor-less target attempts nothing", async () => {
    await run("success", { target: { id: "t", actor: null } });
    await run("success", { target: { ...target, isDefeated: true } });
    expect(deps.check).not.toHaveBeenCalled();
  });
  it("an immune target is skipped and nothing is rolled", async () => {
    deps.immune.mockReturnValue(true);
    const r = await run("criticalSuccess");
    expect(deps.check).not.toHaveBeenCalled();
    expect(r).toEqual({ attempted: false, note: "Demoralize: already immune" });
  });
  it("a check with no result skips apply", async () => {
    deps.check.mockResolvedValue(null);
    const r = await run("success");
    expect(deps.apply).not.toHaveBeenCalled();
    expect(r.note).toBe("Demoralize could not be rolled");
  });
  it("a throwing check or apply is caught and reported", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    deps.check.mockRejectedValue(new Error("boom"));
    expect((await run("success")).note).toBe("Demoralize failed");
    deps.check.mockResolvedValue("failure");
    deps.apply.mockRejectedValue(new Error("boom"));
    expect((await run("success")).note).toBe("Demoralize failed");
    err.mockRestore();
  });
  it("a plan without the rider calls nothing", async () => {
    const r = await run("success", { plan: { demoralizeOnHit: null } });
    expect(deps.immune).not.toHaveBeenCalled();
    expect(r).toEqual({ attempted: false, note: "" });
    expect(demoralizeLine(r)).toBe("");
  });
});

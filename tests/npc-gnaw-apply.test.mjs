import { describe, it, expect, vi } from "vitest";
import { applyGnaw } from "../scripts/npc-gnaw-apply.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";

// #2730 Task 2: the Gnaw executor (piercing, then cold, as two rolls; Clumsy 1 until healed only when the cold dealt damage).
const ENTRY = {
  key: "grab-save|gnaw-x", ability: "gnaw", name: "Gnaw", requires: "heldGrabbedByLimb", limb: "jaws",
  damage: [{ formula: "1d10", type: "piercing" }, { formula: "1d6", type: "cold" }], untilHealed: { conditionSlug: "clumsy", value: 1, whenDamageType: "cold" },
};
const ctx = (over = {}) => ({ combatant: { id: "c1", name: "Bergworm", actor: { id: "berg" } }, item: { name: "Gnaw" }, entry: ENTRY, target: { id: "v1", name: "Hero", actor: { id: "hero" } }, ...over });
function deps({ dealt = { piercing: 6, cold: 3 }, until = "applied", throwOn = null } = {}) {
  const calls = [];
  return {
    calls,
    rollDamage: vi.fn(async (formula, type) => { calls.push(["roll", type, formula]); return { type }; }),
    applyDamage: vi.fn(async (roll, target, opts) => {
      calls.push(["apply", roll.type, opts]);
      if (throwOn === roll.type) throw new Error("boom");
      const d = dealt[roll.type];
      return d === undefined ? {} : { dealt: d };
    }),
    applyUntilHealed: vi.fn(async (target, value, slug) => { calls.push(["until", value, slug]); if (until instanceof Error) throw until; return until; }),
  };
}

describe("applyGnaw", () => {
  it("piercing first, then cold, each as its own roll with no multiplier change; Clumsy 1 until healed when the cold dealt 3", async () => {
    const d = deps();
    const r = await applyGnaw(ctx(), d);
    expect(d.calls).toEqual([["roll", "piercing", "1d10"], ["apply", "piercing", { multiplier: 1 }], ["roll", "cold", "1d6"], ["apply", "cold", { multiplier: 1 }], ["until", 1, "clumsy"]]);
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "v1", name: "Hero" } });
    expect(r.text).toMatch(/Hero takes 1d10 piercing damage.*1d6 cold damage.*Clumsy 1 until healed/);
    expect(r.gmNote).toBeUndefined();
  });
  it.each([[0], [undefined]])("no Clumsy when the cold dealt %s (resisted or immune; an unreadable amount adds a GM note)", async (cold) => {
    const d = deps({ dealt: { piercing: 6, cold } });
    const r = await applyGnaw(ctx(), d);
    expect(d.applyUntilHealed).not.toHaveBeenCalled();
    expect(r.performed).toBe(true);
    expect(r.text).not.toMatch(/Clumsy 1 until healed/);
    if (cold === undefined) expect(r.gmNote).toMatch(/cold damage.*could not be read/);
  });
  it("piercing fully resisted but cold dealt: Clumsy still applies (only the cold part matters)", async () => {
    const d = deps({ dealt: { piercing: 0, cold: 2 } });
    await applyGnaw(ctx(), d);
    expect(d.applyUntilHealed).toHaveBeenCalledWith(expect.anything(), 1, "clumsy");
  });
  it("a second Gnaw: 'present' says it was not raised and the damage still landed", async () => {
    const d = deps({ until: "present" });
    const r = await applyGnaw(ctx(), d);
    expect(d.applyDamage).toHaveBeenCalledTimes(2);
    expect(r.text).toMatch(/already Clumsy from Bergworm \(not raised\)/);
  });
  it("a failing applyUntilHealed (returned or thrown) is a GM note and the damage stands", async () => {
    for (const until of ["failed", new Error("x")]) {
      const d = deps({ until });
      const r = await applyGnaw(ctx(), d);
      expect(r.performed).toBe(true);
      expect(r.gmNote).toMatch(/Clumsy 1 until healed could not be applied/);
    }
  });
  it("a throwing damage step leaves the earlier part standing and gives a GM note", async () => {
    const d = deps({ throwOn: "cold" });
    const r = await applyGnaw(ctx(), d);
    expect(d.applyDamage).toHaveBeenCalledTimes(2);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/cold damage could not be applied/);
    expect(d.applyUntilHealed).not.toHaveBeenCalled();
    const d2 = deps({ throwOn: "piercing" });
    const r2 = await applyGnaw(ctx(), d2);
    expect(d2.applyDamage).toHaveBeenCalledTimes(2); // the cold part is still rolled
    expect(r2.gmNote).toMatch(/piercing damage could not be applied/);
    expect(d2.applyUntilHealed).toHaveBeenCalled();
  });
  it("never throws, even when the deps are unusable", async () => {
    await expect(applyGnaw(ctx(), {})).resolves.toMatchObject({ performed: expect.any(Boolean) });
  });
  it("is reached through applyGrabSave (the executor family)", async () => {
    const d = deps();
    const r = await applyGrabSave(ctx(), d);
    expect(r.performed).toBe(true);
    expect(d.applyUntilHealed).toHaveBeenCalledTimes(1);
  });
});

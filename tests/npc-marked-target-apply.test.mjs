import { describe, it, expect, vi } from "vitest";
import { applyMarkedTarget } from "../scripts/npc-marked-target-apply.mjs";

// #1760 Task 2: the pure half of executing a marked-target ability. Every Foundry-touching step is injected.
const entry = (over = {}) => ({ abilitySlug: "hunt-prey", name: "Hunt Prey", cost: 1, ...over });
const ctx = (over = {}) => ({ combatant: { id: "c1", name: "Wolf" }, item: { name: "Hunt Prey" }, entry: entry(), foe: { id: "f1", name: "Goblin" }, ...over });
const deps = (over = {}) => ({
  createMark: vi.fn(async () => ({ id: "new" })),
  priorMarkIds: vi.fn(() => ["old"]),
  removeEffects: vi.fn(async () => {}),
  demoralize: vi.fn(async () => ({ status: "done", text: "Goblin is frightened 1" })),
  ...over,
});

describe("applyMarkedTarget (#1760)", () => {
  it("creates the new mark first, then removes the prior ones, and reports the foe", async () => {
    const order = [];
    const d = deps({ createMark: vi.fn(async () => { order.push("create"); return { id: "new" }; }), removeEffects: vi.fn(async (ids) => { order.push(`remove ${ids}`); }) });
    const r = await applyMarkedTarget(ctx(), d);
    expect(order).toEqual(["create", "remove old"]);
    expect(d.priorMarkIds).toHaveBeenCalledWith(["new"]);
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "f1", name: "Goblin" } });
    expect(r.text).toMatch(/Goblin/);
    expect(d.demoralize).not.toHaveBeenCalled();
  });
  it("a refused creation spends nothing and removes nothing", async () => {
    const d = deps({ createMark: vi.fn(async () => null) });
    expect(await applyMarkedTarget(ctx(), d)).toEqual({ performed: false });
    expect(d.removeEffects).not.toHaveBeenCalled();
  });
  it("a failed removal of the old mark still performs, with a GM note", async () => {
    const d = deps({ removeEffects: vi.fn(async () => { throw new Error("boom"); }) });
    const r = await applyMarkedTarget(ctx(), d);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/previous/i);
  });
  it("no prior mark removes nothing", async () => {
    const d = deps({ priorMarkIds: vi.fn(() => []) });
    await applyMarkedTarget(ctx(), d);
    expect(d.removeEffects).not.toHaveBeenCalled();
  });
  it("a selfGains:false entry with no ally creates nothing and spends nothing", async () => {
    const d = deps({ createAllyMark: vi.fn() });
    const r = await applyMarkedTarget(ctx({ entry: entry({ selfGains: false, abilitySlug: "davai" }), allies: [] }), d);
    expect(r).toEqual({ performed: false });
    expect(d.createMark).not.toHaveBeenCalled();
  });
  it("a selfGains:false entry marks allies only; the caster gets nothing", async () => {
    const d = deps({ createAllyMark: vi.fn(async (a) => ({ id: `m-${a.id}` })) });
    const r = await applyMarkedTarget(ctx({ entry: entry({ selfGains: false, abilitySlug: "davai" }), allies: [{ id: "a1", name: "Ann" }, { id: "a2", name: "Bo" }] }), d);
    expect(r.performed).toBe(true);
    expect(d.createMark).not.toHaveBeenCalled();
    expect(d.priorMarkIds).toHaveBeenCalledWith(["m-a1", "m-a2"]);
    expect(r.text).toMatch(/Ann, Bo/);
  });
  it("one ally failing (null or throw) never stops the rest and adds a GM note; all failing on a selfGains:false entry spends nothing", async () => {
    const d = deps({ createAllyMark: vi.fn(async (a) => { if (a.id === "a1") return null; if (a.id === "a2") throw new Error("x"); return { id: "ok" }; }) });
    const r = await applyMarkedTarget(ctx({ allies: [{ id: "a1", name: "Ann" }, { id: "a2", name: "Bo" }, { id: "a3", name: "Cy" }] }), d);
    expect(r.performed).toBe(true);
    expect(d.createAllyMark).toHaveBeenCalledTimes(3);
    expect(r.gmNote).toMatch(/Ann, Bo/);
    expect(r.gmNote).not.toMatch(/Cy/);
    const allFail = deps({ createAllyMark: vi.fn(async () => null) });
    const r2 = await applyMarkedTarget(ctx({ entry: entry({ selfGains: false }), allies: [{ id: "a1", name: "Ann" }] }), allFail);
    expect(r2.performed).toBe(false);
    expect(allFail.removeEffects).not.toHaveBeenCalled();
  });
  it("the demoralize rider runs after the mark and its text joins the report", async () => {
    const d = deps();
    const r = await applyMarkedTarget(ctx({ entry: entry({ abilitySlug: "challenge-foe", riders: ["demoralize"] }) }), d);
    expect(d.demoralize).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/frightened 1/);
    expect(r.gmNote).toMatch(/devotion spells/i);
  });
  it("an immune foe or a missing demoralize result still performs the mark, with a GM note", async () => {
    for (const result of [{ status: "immune" }, null, { status: "none" }]) {
      const d = deps({ demoralize: vi.fn(async () => result) });
      const r = await applyMarkedTarget(ctx({ entry: entry({ abilitySlug: "challenge-foe", riders: ["demoralize"] }) }), d);
      expect(r.performed, JSON.stringify(result)).toBe(true);
      expect(r.gmNote, JSON.stringify(result)).toMatch(/Demoralize/);
    }
  });
  it("a demoralize that throws still performs the mark", async () => {
    const d = deps({ demoralize: vi.fn(async () => { throw new Error("x"); }) });
    const r = await applyMarkedTarget(ctx({ entry: entry({ abilitySlug: "challenge-foe", riders: ["demoralize"] }) }), d);
    expect(r.performed).toBe(true);
  });
});

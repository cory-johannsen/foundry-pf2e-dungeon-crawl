import { describe, it, expect, vi, beforeEach } from "vitest";

// #2863: the probe explains the pre-Strike light flat check and, with run: true, runs the real lightFlatCheckMisses.
const lm = vi.hoisted(() => ({ vis: "hidden" }));
vi.mock("../scripts/light-adapter.mjs", () => ({
  lightVisibilityEnabled: () => true,
  readLightSources: () => [{ kind: "baseline", darkness: 1 }],
  tokenPoint: () => ({ x: 50, y: 50 }),
  lightAtPoint: () => ({ level: "dark", magical: false, rank: null }),
  visibilityBetween: () => lm.vis,
}));
const misses = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../scripts/combat-leaves.mjs", () => ({ lightFlatCheckMisses: misses, combatantOpponents: (c, a) => c.combatants.filter((x) => x.id !== a.id) }));
vi.mock("../scripts/roll-for-actor.mjs", () => ({ physicalRollUserFor: (actor) => (actor.owned ? { name: "Fighter" } : null) }));
import { probeLightFlatCheck } from "../scripts/flat-check-probe.mjs";

const mk = (id, owned = false) => ({ id, name: id, token: { id }, actor: { name: id, owned, system: { perception: { senses: [] } } } });
let combat;
beforeEach(() => {
  misses.mockClear();
  lm.vis = "hidden";
  const a = mk("a", true), b = mk("b");
  combat = { id: "c1", scene: { id: "s1", environment: { darknessLevel: 1 } }, combatants: [a, b], combatant: a };
  globalThis.game = { combats: { get: () => combat }, combat };
});

describe("probeLightFlatCheck", () => {
  it("explains a hidden target (DC 11), who rolls, and runs nothing by default", async () => {
    const r = await probeLightFlatCheck({});
    expect(r).toMatchObject({ settingOn: true, visibility: "hidden", dc: 11, rollsFor: "Fighter", attacker: { id: "a" }, target: { id: "b" } });
    expect(r.scene.darknessLevel).toBe(1);
    expect(r.targetLight.level).toBe("dark");
    expect(misses).not.toHaveBeenCalled();
  });
  it("run: true runs the real flat check once when a DC applies", async () => {
    const r = await probeLightFlatCheck({ run: true });
    expect(misses).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ ran: true, missed: true });
  });
  it("a clear target has no DC and run: true runs nothing", async () => {
    lm.vis = "clear";
    const r = await probeLightFlatCheck({ run: true });
    expect(r).toMatchObject({ visibility: "clear", dc: null, ran: false });
    expect(misses).not.toHaveBeenCalled();
  });
  it("unresolvable combatants return an error and no combat returns an error", async () => {
    expect(await probeLightFlatCheck({ targetName: "nobody" })).toMatchObject({ error: expect.stringMatching(/no target/) });
    globalThis.game = { combats: { get: () => null }, combat: null };
    expect(await probeLightFlatCheck({})).toMatchObject({ error: expect.stringMatching(/no combat/) });
  });
});

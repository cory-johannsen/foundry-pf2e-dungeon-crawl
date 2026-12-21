// #3495 Task 2: re-anchor a troop's combatant when its anchor segment token is deleted. Live shapes: token flag OBJECT, combatant flag id STRING.
import { describe, it, expect, vi } from "vitest";
import { reanchorTarget, reanchorTroopCombatant } from "../scripts/troop-combatants.mjs";

const collection = (arr) => ({ find: (f) => arr.find(f), filter: (f) => arr.filter(f), get: (id) => arr.find((x) => x.id === id), [Symbol.iterator]: () => arr[Symbol.iterator]() });
const tok = (id, troop, scene) => ({ id, flags: { pf2e: troop ? { troop } : {} }, parent: scene });
function world({ asArray = false, segs = ["s1", "s2", "s3", "s4"], troop = { id: "oprak-1" } } = {}) {
  const scene = { id: "sc" };
  const all = [...segs.map((id) => tok(id, troop, scene)), tok("g", null, scene)];
  scene.tokens = asArray ? all : collection(all);
  const update = vi.fn(async () => {});
  const troopC = { id: "c1", tokenId: "s1", sceneId: "sc", initiative: 21, flags: { pf2e: { troop: "oprak-1" } }, update };
  const gobC = { id: "c2", tokenId: "g", sceneId: "sc", initiative: 12, flags: {}, update: vi.fn() };
  const list = [troopC, gobC];
  const combat = { id: "k", scene, combatants: asArray ? list : collection(list) };
  return { scene, combat, troopC, gobC, update, all };
}
// pf2e/Foundry: in preDeleteToken the doc is still in scene.tokens; the survivor search must skip it.
const inScene = (w, id) => w.all.find((x) => x.id === id);

describe("reanchorTarget", () => {
  for (const asArray of [false, true]) {
    it(`anchor deleted, 3 left (${asArray ? "Array" : "Collection"}): first OTHER segment`, () => {
      const w = world({ asArray });
      const r = reanchorTarget(w.combat, inScene(w, "s1"));
      expect(r.combatant).toBe(w.troopC);
      expect(r.survivor.id).toBe("s2");
    });
  }
  it("non-anchor segment deleted: null", () => {
    const w = world();
    expect(reanchorTarget(w.combat, inScene(w, "s3"))).toBeNull();
  });
  it("last segment: null", () => {
    const w = world({ segs: ["s1"] });
    expect(reanchorTarget(w.combat, inScene(w, "s1"))).toBeNull();
  });
  it("non-troop token with its own combatant: null", () => {
    const w = world();
    expect(reanchorTarget(w.combat, inScene(w, "g"))).toBeNull();
  });
  it("a different troop id / linked key is not a survivor", () => {
    const w = world({ segs: ["s1"] });
    w.scene.tokens = collection([...w.all, tok("o2", { id: "oprak-2" }, w.scene), tok("l", { id: "oprak-1", linked: "L9" }, w.scene)]);
    expect(reanchorTarget(w.combat, inScene(w, "s1"))).toBeNull();
  });
  it("garbage input never throws", () => {
    expect(reanchorTarget(null, null)).toBeNull();
    expect(reanchorTarget({}, {})).toBeNull();
  });
});

describe("reanchorTroopCombatant", () => {
  const deps = (w, extra = {}) => ({ isActiveGm: () => true, combatOn: () => w.combat, ...extra });
  it("moves tokenId only; initiative and flags untouched", async () => {
    const w = world();
    const r = await reanchorTroopCombatant(inScene(w, "s1"), deps(w));
    expect(r).toEqual({ moved: true, combatantId: "c1" });
    expect(w.update).toHaveBeenCalledTimes(1);
    expect(w.update).toHaveBeenCalledWith({ tokenId: "s2" });
    expect(w.troopC.initiative).toBe(21);
  });
  it("non-anchor segment: no update", async () => {
    const w = world();
    expect(await reanchorTroopCombatant(inScene(w, "s2"), deps(w))).toEqual({ moved: false });
    expect(w.update).not.toHaveBeenCalled();
  });
  it("last segment: no update", async () => {
    const w = world({ segs: ["s1"] });
    expect(await reanchorTroopCombatant(inScene(w, "s1"), deps(w))).toEqual({ moved: false });
    expect(w.update).not.toHaveBeenCalled();
  });
  it("non-troop token: no update", async () => {
    const w = world();
    expect(await reanchorTroopCombatant(inScene(w, "g"), deps(w))).toEqual({ moved: false });
    expect(w.update).not.toHaveBeenCalled();
  });
  it("non-GM client: no update", async () => {
    const w = world();
    expect(await reanchorTroopCombatant(inScene(w, "s1"), deps(w, { isActiveGm: () => false }))).toEqual({ moved: false });
    expect(w.update).not.toHaveBeenCalled();
  });
  it("no combat on the scene: no update", async () => {
    const w = world();
    expect(await reanchorTroopCombatant(inScene(w, "s1"), deps(w, { combatOn: () => null }))).toEqual({ moved: false });
  });
  it("a throwing update is swallowed and logged", async () => {
    const w = world();
    w.troopC.update = vi.fn(async () => { throw new Error("boom"); });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await reanchorTroopCombatant(inScene(w, "s1"), deps(w))).toEqual({ moved: false });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it("uses globalThis.game defaults when no deps given (non-GM => no-op, never throws)", async () => {
    const w = world();
    expect(await reanchorTroopCombatant(inScene(w, "s1"))).toEqual({ moved: false });
  });
});

describe("module.mjs registration (source pin)", () => {
  it("registers preDeleteToken at top level, active-GM gated, not awaited", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/Hooks\.on\("preDeleteToken", \(tokenDoc\) => \{ reanchorTroopCombatant\(tokenDoc, \{ isActiveGm: isActiveGmClient, combatOn: moduleCombatOn \}\); \}\);/);
    expect(src).toMatch(/import \{ reanchorTroopCombatant \} from "\.\/troop-combatants\.mjs"/);
    expect(src).not.toMatch(/await reanchorTroopCombatant/);
  });
});

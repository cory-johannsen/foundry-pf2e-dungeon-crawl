import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { validatePleromaTable, setPleromaTable, placeSphere, spheresOf, sweepSpheres, removeCombatSpheres, explodeCreation, registerPleromaHooks } from "../scripts/pleroma-spheres.mjs";
import { sweepExpiredSpellRegions } from "../scripts/spell-region.mjs";
import { makeWorld, makeDeps, installDamageRoll, GRID, MODULE } from "./helpers/pleroma-world.mjs";

// #2981 Task 2: the sphere's lifetime (1 minute, 300 feet, regeneration, combat end) and the creation explosion. Real pf2e 8.7.2 items, live-shaped board.
const TABLE = validatePleromaTable(JSON.parse(readFileSync(new URL("../data/npc-pleroma-spheres.json", import.meta.url), "utf8"))).entries;
beforeEach(() => { setPleromaTable(TABLE); installDamageRoll(); });
afterEach(() => setPleromaTable(null));

const kinds = (scene) => spheresOf(scene).map((s) => s.flag.kind);
/** A pleroma with a PC 1 square from the sphere (inside 30 feet), one far away (outside), and a sphere of `kind` placed beside it. */
async function board(kind, extra = [], opts = {}) {
  const w = makeWorld({ creatures: [{ id: "near", gx: 14, gy: 10 }, { id: "far", gx: 30, gy: 10 }, ...extra], ...opts });
  const deps = makeDeps(w, opts.saves ? { saves: opts.saves } : {});
  await placeSphere(w.scene, w.pleroma, kind, deps);
  return { w, deps };
}

describe("a sphere vanishes after 1 minute", () => {
  it("not before its expiry, at it", async () => {
    const { w, deps } = await board("oblivion");
    expect(await sweepSpheres(w.scene, 1059, deps)).toBe(0);
    expect(kinds(w.scene)).toEqual(["oblivion"]);
    expect(await sweepSpheres(w.scene, 1060, deps)).toBe(1);
    expect(kinds(w.scene)).toEqual([]);
  });
  it("a sphere of oblivion winks out with no effect: no save, no condition, no message", async () => {
    const { w, deps } = await board("oblivion");
    await sweepSpheres(w.scene, 1060, deps);
    expect(deps.calls.saves).toEqual([]);
    expect(deps.calls.conditions).toEqual([]);
    expect(deps.postChat).not.toHaveBeenCalled();
  });
  it("the spell Region sweep never ends a sphere, and the sphere sweep never ends a spell Region", async () => {
    const { w, deps } = await board("creation");
    w.scene.regions.contents.push({ id: "spell", flags: { [MODULE]: { spellRegion: { castKey: "k", expiresAtWorldTime: 10, endsWithCombat: true } } }, shapes: [] });
    expect(await sweepExpiredSpellRegions(w.scene, 99999)).toBe(1);
    expect(kinds(w.scene)).toEqual(["creation"]);
    w.scene.regions.contents.push({ id: "spell2", flags: { [MODULE]: { spellRegion: { castKey: "k2", expiresAtWorldTime: 10 } } }, shapes: [] });
    await sweepSpheres(w.scene, 99999, deps);
    expect(w.scene.regions.contents.map((r) => r.id)).toContain("spell2");
  });
});

describe("a sphere beyond 300 feet from the pleroma vanishes", () => {
  it("when the owner's token moves away (checked on the move), not before", async () => {
    const { w, deps } = await board("oblivion");
    w.pleroma.token.x = 40 * GRID; // sphere at ~12, pleroma now 28 squares = 140 ft away: in range
    expect(await sweepSpheres(w.scene, 1001, deps, { ownerTokenId: "t-pleroma" })).toBe(0);
    w.pleroma.token.x = 80 * GRID; // 68+ squares = 340+ ft
    expect(await sweepSpheres(w.scene, 1001, deps, { ownerTokenId: "t-pleroma" })).toBe(1);
    expect(kinds(w.scene)).toEqual([]);
  });
  it("the check is exact at 300 feet: 60 squares is in range, 61 is not", async () => {
    const { w, deps } = await board("oblivion");
    const s = spheresOf(w.scene)[0].cell;
    w.scene.tokens.contents.find((t) => t.id === "t-pleroma").x = (s.gx + 60) * GRID; // gap of 60 squares from the sphere's square: 300 feet
    expect(await sweepSpheres(w.scene, 1001, deps)).toBe(0);
    w.scene.tokens.contents.find((t) => t.id === "t-pleroma").x = (s.gx + 61) * GRID; // 305 feet
    expect(await sweepSpheres(w.scene, 1001, deps)).toBe(1);
  });
  it("only the moved owner's own spheres are re-checked", async () => {
    const { w, deps } = await board("oblivion");
    w.pleroma.token.x = 200 * GRID;
    expect(await sweepSpheres(w.scene, 1001, deps, { ownerTokenId: "t-someone-else" })).toBe(0);
  });
});

describe("generating a sphere of that type again", () => {
  it("the older sphere of that kind vanishes (a creation sphere explodes), the other kind stays", async () => {
    const { w, deps } = await board("creation");
    await placeSphere(w.scene, w.pleroma, "oblivion", deps);
    expect(kinds(w.scene).sort()).toEqual(["creation", "oblivion"]);
    const again = await placeSphere(w.scene, w.pleroma, "creation", { ...deps, saves: undefined });
    expect(again).toMatchObject({ placed: true, replaced: true });
    expect(kinds(w.scene).sort()).toEqual(["creation", "oblivion"]);
    expect(deps.calls.saves.length).toBeGreaterThan(0); // the old creation sphere exploded
    const w2 = (await board("oblivion")).w;
    const d2 = makeDeps(w2);
    await placeSphere(w2.scene, w2.pleroma, "oblivion", d2);
    expect(d2.calls.saves).toEqual([]); // an oblivion sphere replaced winks out
  });
});

describe("the combat ends: removed without exploding", () => {
  it("both kinds are removed and nobody rolls", async () => {
    const { w, deps } = await board("creation");
    await placeSphere(w.scene, w.pleroma, "oblivion", deps);
    expect(await removeCombatSpheres(w.scene, deps)).toBe(2);
    expect(kinds(w.scene)).toEqual([]);
    expect(deps.calls.saves).toEqual([]);
    expect(deps.calls.conditions).toEqual([]);
  });
  it("a sphere not bound to the combat is left alone", async () => {
    const { w, deps } = await board("creation");
    spheresOf(w.scene)[0].region.flags[MODULE].pleromaSphere.endsWithCombat = false;
    expect(await removeCombatSpheres(w.scene, deps)).toBe(0);
  });
});

describe("a sphere of creation explodes in blinding light", () => {
  it("each creature within 30 feet rolls DC 43 Fortitude as a light effect; failure and critical failure are permanently Blinded, successes are spared, the far one never rolls", async () => {
    const { w, deps } = await board("creation", [{ id: "crit", gx: 14, gy: 12 }, { id: "ok", gx: 14, gy: 13 }, { id: "great", gx: 13, gy: 9 }], { saves: { near: "failure", crit: "criticalFailure", ok: "success", great: "criticalSuccess", pleroma: "success" } });
    await sweepSpheres(w.scene, 1060, deps);
    const rolled = deps.calls.saves.map((s) => s.target).sort();
    expect(rolled).toEqual(["crit", "great", "near", "ok", "pleroma"].sort()); // the pleroma itself is in the emanation; "far" is not
    for (const s of deps.calls.saves) {
      expect(s.by).toBe("pleroma");
      expect(s.item).toBe("Generate Sphere");
      expect(s.descriptor).toMatchObject({ save: "fortitude", dc: 43, traits: ["light"] });
    }
    const blinded = deps.calls.conditions.map((c) => c.target).sort();
    expect(blinded).toEqual(["crit", "near"]); // failure and critical failure only: a success and a critical success are spared
  });
  it("the pleroma and its allies are in the emanation (as the text says): a failing ally is Blinded too", async () => {
    const w = makeWorld({ creatures: [{ id: "ally", gx: 13, gy: 9, ally: true }, { id: "foe", gx: 14, gy: 10 }] });
    const deps = makeDeps(w, { saves: { ally: "failure", foe: "success", pleroma: "success" } });
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    await sweepSpheres(w.scene, 1060, deps);
    expect(deps.calls.conditions.map((c) => c.target)).toEqual(["ally"]);
    expect(deps.calls.conditions[0]).toMatchObject({ condition: { slug: "blinded", value: null }, opts: { source: { id: "pleroma" } } });
  });
  it("the Blinded condition is flagged permanent on the live condition item", async () => {
    const w = makeWorld({ creatures: [{ id: "foe", gx: 14, gy: 10 }] });
    const deps = makeDeps(w, { saves: { foe: "failure", pleroma: "success" } });
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    await sweepSpheres(w.scene, 1060, deps);
    const blinded = w.who("foe").actor.getCondition("blinded");
    expect(blinded.flags[MODULE].permanentBlind).toMatchObject({ sourceCombatantId: "pleroma", kind: "creation" });
    expect(blinded.setFlag).toHaveBeenCalledWith(MODULE, "permanentBlind", expect.any(Object));
  });
  it("a creature immune to light effects is spared without a roll; the immunity is read in the live shape (an array of objects with test()) and the compendium shape", async () => {
    const w = makeWorld({ creatures: [{ id: "live", gx: 14, gy: 10, immune: ["light"] }, { id: "foe", gx: 14, gy: 12 }] });
    w.who("foe").actor.attributes.immunities = [{ type: "light", exceptions: [] }]; // the compendium shape: a plain { type, exceptions } row
    const deps = makeDeps(w, { saves: { pleroma: "success" } });
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    await sweepSpheres(w.scene, 1060, deps);
    expect(deps.calls.saves.map((s) => s.target)).toEqual(["pleroma"]);
    expect(deps.calls.conditions).toEqual([]);
    expect(deps.postChat.mock.calls[0][0]).toMatch(/live is immune to light effects/);
  });
  it("a creature whose immunities cannot be read (null) is treated as immune, as the module reads every other effect immunity", async () => {
    const w = makeWorld({ creatures: [{ id: "odd", gx: 14, gy: 10 }] });
    w.who("odd").actor.attributes.immunities = null;
    const deps = makeDeps(w, { saves: { pleroma: "success" } });
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    await sweepSpheres(w.scene, 1060, deps);
    expect(deps.calls.saves.map((s) => s.target)).toEqual(["pleroma"]);
  });
  it("the emanation is measured from the sphere's square, not the pleroma, and a defeated creature is not in it", async () => {
    const w = makeWorld({ creatures: [{ id: "byPleroma", gx: 5, gy: 10 }, { id: "bySphere", gx: 17, gy: 9 }, { id: "dead", gx: 14, gy: 9, defeated: true }] });
    const deps = makeDeps(w, { saves: { bySphere: "failure" } });
    await placeSphere(w.scene, w.pleroma, "creation", deps); // lands at (9,9)..: toward byPleroma (west)
    const cell = spheresOf(w.scene)[0].cell;
    await sweepSpheres(w.scene, 1060, deps);
    const rolled = deps.calls.saves.map((s) => s.target);
    expect(rolled).toContain("byPleroma"); // 4-5 squares from the sphere
    expect(rolled).not.toContain("bySphere"); // 17 - cell.gx > 6 squares
    expect(rolled).not.toContain("dead");
    expect(cell.gx).toBeLessThan(11);
  });
  it("the card lists each creature blinded, and a creature a reaction protected is not blinded", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 10 }, { id: "b", gx: 14, gy: 12 }] });
    const deps = makeDeps(w, { saves: { a: "failure", b: "criticalFailure", pleroma: "success" } });
    deps.applyCondition = vi.fn(async (_c, target) => (target.id === "b" ? "negated" : (await target.actor.increaseCondition("blinded"), true)));
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    await sweepSpheres(w.scene, 1060, deps);
    const text = deps.postChat.mock.calls[0][0];
    expect(text).toContain("a fails the save and is permanently Blinded");
    expect(text).toContain("b critically fails the save but is not blinded");
    expect(text).toContain("Pleroma succeeds at the save");
  });
  it("a creature whose save did not roll is left to the GM and the other creatures still resolve", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 10 }, { id: "b", gx: 14, gy: 12 }] });
    const deps = makeDeps(w, { saves: { b: "failure", pleroma: "success" } });
    deps.rollSave = vi.fn(async (_c, target) => (target.id === "a" ? null : target.id === "b" ? "failure" : "success"));
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    await sweepSpheres(w.scene, 1060, deps);
    expect(deps.calls.conditions.map((c) => c.target)).toEqual(["b"]); // the creature with no result is left to the GM; the next one still resolves
    expect(deps.applyCondition).toHaveBeenCalledTimes(1);
    expect(deps.whisperGm.mock.calls[0][0]).toMatch(/a: no save result/);
  });
  it("two sweeps racing for one vanishing sphere explode it once", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 10 }] });
    const deps = makeDeps(w, { saves: { a: "failure", pleroma: "success" } });
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    const realDelete = w.scene.deleteEmbeddedDocuments;
    w.scene.deleteEmbeddedDocuments = async (...args) => { await new Promise((r) => setTimeout(r, 5)); return realDelete(...args); }; // the Region is still there while the delete is in flight
    await Promise.all([sweepSpheres(w.scene, 1060, deps), sweepSpheres(w.scene, 1060, deps)]);
    expect(deps.calls.saves.filter((s) => s.target === "a")).toHaveLength(1);
    expect(deps.calls.conditions).toHaveLength(1);
  });
  it("a Generate Sphere that is no longer a reviewed row leaves a GM note instead of rolling", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 10 }] });
    const deps = makeDeps(w);
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    setPleromaTable([]);
    await sweepSpheres(w.scene, 1060, deps);
    expect(deps.calls.saves).toEqual([]);
    expect(deps.whisperGm.mock.calls[0][0]).toMatch(/no longer reviewed/);
  });
  it("an owner that left the combat leaves a GM note and no roll", async () => {
    const flag = { ownerCombatantId: "gone", kind: "creation", emanationFeet: 30, dc: 43 };
    const out = await explodeCreation({ gx: 1, gy: 1 }, flag, { combatsOf: () => [] });
    expect(out.blinded).toEqual([]);
    expect(out.note).toMatch(/DC 43 Fortitude/);
  });
  it("a vanished sphere is removed even when the explosion fails", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 10 }] });
    const deps = makeDeps(w);
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    deps.creaturesInShapeAt = () => { throw new Error("no board"); };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await sweepSpheres(w.scene, 1060, deps)).toBe(0);
    expect(kinds(w.scene)).toEqual([]);
    warn.mockRestore();
  });
});

describe("the hooks", () => {
  const hooks = () => { const on = {}; return { on: (name, fn) => { (on[name] ??= []).push(fn); }, fire: async (name, ...args) => { for (const f of on[name] ?? []) await f(...args); }, names: () => Object.keys(on).sort() }; };
  it("registers the four hooks, acts only as the active GM, and each one does its job", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 10 }] });
    const deps = makeDeps(w);
    await placeSphere(w.scene, w.pleroma, "oblivion", deps);
    const h = hooks();
    registerPleromaHooks(h, { ...deps, isActiveGM: () => false });
    expect(h.names()).toEqual(["deleteCombat", "updateCombat", "updateToken", "updateWorldTime"]);
    await h.fire("updateWorldTime", 5000);
    expect(kinds(w.scene)).toEqual(["oblivion"]); // not the active GM
    const live = hooks();
    registerPleromaHooks(live, deps);
    await live.fire("updateCombat", w.combat);
    expect(kinds(w.scene)).toEqual(["oblivion"]); // 1000 < 1060
    await live.fire("updateToken", w.pleroma.token, { name: "x" }); // not a move
    await live.fire("updateWorldTime", 1060);
    expect(kinds(w.scene)).toEqual([]);
    await placeSphere(w.scene, w.pleroma, "oblivion", deps);
    await live.fire("deleteCombat", w.combat);
    expect(kinds(w.scene)).toEqual([]);
  });
  it("updateToken re-checks the owner's range on a position change (the v14 _movement shape too) and nothing else", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 10 }] });
    const deps = makeDeps(w);
    await placeSphere(w.scene, w.pleroma, "oblivion", deps);
    const live = hooks();
    registerPleromaHooks(live, deps);
    w.pleroma.token.x = 300 * GRID;
    await live.fire("updateToken", w.pleroma.token, { hidden: true });
    expect(kinds(w.scene)).toEqual(["oblivion"]);
    await live.fire("updateToken", { ...w.pleroma.token, id: "t-pleroma", parent: w.scene, x: 300 * GRID }, { _movement: { "t-pleroma": {} } });
    expect(kinds(w.scene)).toEqual([]);
  });
  it("a handler failure is warned, never thrown", async () => {
    const w = makeWorld();
    const deps = makeDeps(w);
    deps.scenesOf = () => { throw new Error("scenes"); };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const live = hooks();
    registerPleromaHooks(live, deps);
    await expect(live.fire("updateWorldTime", 5)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

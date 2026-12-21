import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { validatePleromaTable, setPleromaTable, placeSphere, spheresOf, sphereFlagOf, chooseSphereSquare, pleromaEntries, GENERATE_FAMILY, PROPEL_FAMILY } from "../scripts/pleroma-spheres.mjs";
import { sweepExpiredSpellRegions, removeCombatSpellRegions } from "../scripts/spell-region.mjs";
import { makeWorld, makeDeps, installDamageRoll, GRID, MODULE, Coll } from "./helpers/pleroma-world.mjs";

// #2981 Task 1: Generate Sphere. The REAL pf2e 8.7.2 Pleroma items; a live-shaped board (Collection regions, Immunity-like objects, derived attributes).
const TABLE = validatePleromaTable(JSON.parse(readFileSync(new URL("../data/npc-pleroma-spheres.json", import.meta.url), "utf8"))).entries;
beforeEach(() => { setPleromaTable(TABLE); installDamageRoll(); });
afterEach(() => setPleromaTable(null));

const cells = (scene) => spheresOf(scene).map((s) => ({ kind: s.flag.kind, ...s.cell }));

describe("placeSphere: one sphere Region per kind", () => {
  it("places a one-square white sphere of creation and a black sphere of oblivion, each flagged for its owner, in an open square beside the pleroma", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    const deps = makeDeps(w);
    const a = await placeSphere(w.scene, w.pleroma, "creation", deps);
    const b = await placeSphere(w.scene, w.pleroma, "oblivion", deps);
    expect(a).toMatchObject({ placed: true, replaced: false });
    expect(b).toMatchObject({ placed: true, replaced: false });
    const regions = w.scene.regions.contents;
    expect(regions).toHaveLength(2);
    const [creation, oblivion] = regions;
    expect(creation.name).toBe("Sphere of creation");
    expect(creation.color).toBe("#ffffff");
    expect(oblivion.name).toBe("Sphere of oblivion");
    expect(oblivion.color).toBe("#000000");
    expect(creation.shapes).toEqual([{ type: "rectangle", x: expect.any(Number), y: expect.any(Number), width: GRID, height: GRID, rotation: 0, hole: false }]);
    expect(creation.flags[MODULE].pleromaSphere).toEqual({
      ownerCombatantId: "pleroma", ownerTokenId: "t-pleroma", kind: "creation", createdWorldTime: 1000, expiresAtWorldTime: 1060, endsWithCombat: true,
      maxFeetFromOwner: 300, emanationFeet: 30, dc: 43,
    });
    // the pleroma is a 2x2 at (10,10); the PC is east at (14,10): the adjacent squares nearest it tie on distance (12,9), (12,10), (12,11) and row-major breaks the tie
    expect(cells(w.scene)).toEqual([{ kind: "creation", gx: 12, gy: 9 }, { kind: "oblivion", gx: 12, gy: 10 }]);
    expect(sphereFlagOf(oblivion).kind).toBe("oblivion");
  });
  it("is not a spell Region: the spell sweep and the combat spell cleanup never touch it", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    await placeSphere(w.scene, w.pleroma, "creation", makeDeps(w));
    expect(await sweepExpiredSpellRegions(w.scene, 99999)).toBe(0);
    expect(await removeCombatSpellRegions(w.scene)).toBe(0);
    expect(w.scene.regions.contents).toHaveLength(1);
  });
  it("skips squares taken by creatures or another sphere, and walls of sight", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }, { id: "blocker", gx: 12, gy: 10, ally: true }, { id: "blocker2", gx: 12, gy: 11, ally: true }] });
    const deps = makeDeps(w);
    expect(chooseSphereSquare(w.combat, w.pleroma, deps)).toEqual({ gx: 12, gy: 9 }); // the squares beside the allies are taken: (12,9) is the nearest free one to the PC
    deps.lineOfSight = (_c, _a, cell) => !(cell.x === 12 * GRID && cell.y === 9 * GRID);
    expect(chooseSphereSquare(w.combat, w.pleroma, deps)).toEqual({ gx: 12, gy: 12 });
  });
  it("toward the nearest enemy, row-major on a tie, and with no enemy the first open square", async () => {
    const w = makeWorld({ creatures: [{ id: "west", gx: 5, gy: 10 }] });
    expect(chooseSphereSquare(w.combat, w.pleroma, makeDeps(w))).toEqual({ gx: 9, gy: 9 }); // (9,9)..(9,12) tie on distance to the enemy: row-major
    const alone = makeWorld();
    expect(chooseSphereSquare(alone.combat, alone.pleroma, makeDeps(alone))).toEqual({ gx: 9, gy: 9 });
  });
  it("is not placed by a client that is not the active GM, for an unknown kind, or when no square is open", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    expect(await placeSphere(w.scene, w.pleroma, "creation", { ...makeDeps(w), isActiveGM: () => false })).toMatchObject({ placed: false, reason: "not the active GM" });
    expect(await placeSphere(w.scene, w.pleroma, "fire", makeDeps(w))).toMatchObject({ placed: false });
    const boxed = [];
    for (let gy = 9; gy <= 12; gy += 1) for (let gx = 9; gx <= 12; gx += 1) if (gx < 10 || gx > 11 || gy < 10 || gy > 11) boxed.push({ id: `b${gx}-${gy}`, gx, gy });
    const full = makeWorld({ creatures: boxed });
    expect(await placeSphere(full.scene, full.pleroma, "creation", makeDeps(full))).toMatchObject({ placed: false, reason: "no open square beside the pleroma" });
    expect(full.scene.regions.contents).toHaveLength(0);
  });
  it("never throws: a Foundry failure is a reason, not an exception", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    w.scene.createEmbeddedDocuments = async () => { throw new Error("boom"); };
    expect(await placeSphere(w.scene, w.pleroma, "creation", makeDeps(w))).toEqual({ placed: false, reason: "boom" });
  });
  it("two racing placements of one kind make one Region", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    const deps = makeDeps(w);
    const [a, b] = await Promise.all([placeSphere(w.scene, w.pleroma, "creation", deps), placeSphere(w.scene, w.pleroma, "creation", deps)]);
    expect([a.placed, b.placed].sort()).toEqual([false, true]);
    expect(w.scene.regions.contents).toHaveLength(1);
  });
  it("never puts a sphere outside the scene", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 6, gy: 0 }], pleroma: { gx: 0, gy: 0 } });
    const deps = makeDeps(w);
    const cell = chooseSphereSquare(w.combat, w.pleroma, deps);
    expect(cell.gx).toBeGreaterThanOrEqual(0);
    expect(cell.gy).toBeGreaterThanOrEqual(0);
    expect(cell).toEqual({ gx: 2, gy: 0 });
  });
  it("reads a plain array of Regions as it reads a Collection", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    await placeSphere(w.scene, w.pleroma, "oblivion", makeDeps(w));
    w.scene.regions = [...w.scene.regions.contents];
    expect(cells(w.scene)).toEqual([{ kind: "oblivion", gx: 12, gy: 9 }]);
    w.scene.regions = null;
    expect(spheresOf(w.scene)).toEqual([]);
    expect(spheresOf(null)).toEqual([]);
  });
  it("reads the live Region's flags through getFlag when no plain flags exist", () => {
    const region = { shapes: [{ x: 300, y: 400 }], getFlag: (m, k) => (m === MODULE && k === "pleromaSphere" ? { kind: "oblivion", ownerCombatantId: "pleroma" } : null) };
    const scene = { grid: { size: GRID }, regions: new Coll([region]) };
    expect(spheresOf(scene, "pleroma")).toEqual([{ region, flag: { kind: "oblivion", ownerCombatantId: "pleroma" }, cell: { gx: 3, gy: 4 } }]);
    expect(spheresOf(scene, "other")).toEqual([]);
  });
});

describe("the Generate Sphere offer", () => {
  const offer = (w, remaining = 3, deps = makeDeps(w)) => pleromaEntries(w.combat, w.pleroma, w.item("Generate Sphere"), remaining, deps);
  it("offers one candidate per kind, oblivion first, each naming its kind, cost 2 and the explosion", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    const entries = await offer(w);
    expect(entries.map((e) => [e.family, e.effect, e.cost, e.name])).toEqual([[GENERATE_FAMILY, "oblivion", 2, "Generate Sphere"], [GENERATE_FAMILY, "creation", 2, "Generate Sphere"]]);
    expect(entries[0].itemId).toBe(w.item("Generate Sphere").id);
    expect(entries[0].summary).toMatch(/sphere of oblivion/);
    expect(entries[1].summary).toMatch(/explodes.*DC 43 Fortitude.*permanently Blinded/);
  });
  it("does not offer a kind that is already active (the AI never regenerates), nor with fewer than 2 actions", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    await placeSphere(w.scene, w.pleroma, "creation", makeDeps(w));
    expect((await offer(w)).map((e) => e.effect)).toEqual(["oblivion"]);
    await placeSphere(w.scene, w.pleroma, "oblivion", makeDeps(w));
    expect(await offer(w)).toEqual([]);
    const fresh = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    expect(await offer(fresh, 1)).toEqual([]);
    expect(await offer(fresh, 2)).toHaveLength(2);
  });
  it("another pleroma's sphere does not block this one's", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    await placeSphere(w.scene, { ...w.pleroma, id: "other", token: { ...w.pleroma.token, id: "t-other", x: 20 * GRID, y: 20 * GRID } }, "creation", makeDeps(w));
    expect((await offer(w)).map((e) => e.effect)).toEqual(["oblivion", "creation"]);
  });
  it("is null for an item that is not a reviewed row, and the entry is dropped when the text changed or the table did not load", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    expect(await pleromaEntries(w.combat, w.pleroma, w.item("Reality Twist"), 3, makeDeps(w))).toBeNull();
    const g = w.item("Generate Sphere");
    g.system.description.value = g.system.description.value.replace("2-foot", "3-foot");
    expect(await offer(w)).toBeNull();
    setPleromaTable([]);
    const w2 = makeWorld();
    expect(await offer(w2)).toBeNull();
  });
  it("offers no sphere when no open square exists", async () => {
    const boxed = [];
    for (let gy = 9; gy <= 12; gy += 1) for (let gx = 9; gx <= 12; gx += 1) if (gx < 10 || gx > 11 || gy < 10 || gy > 11) boxed.push({ id: `b${gx}-${gy}`, gx, gy });
    const full = makeWorld({ creatures: boxed });
    expect(await offer(full)).toEqual([]);
  });
});

describe("the Propel Sphere offer needs an active sphere", () => {
  it("is not offered with no sphere", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    expect(await pleromaEntries(w.combat, w.pleroma, w.item("Propel Sphere"), 3, makeDeps(w))).toEqual([]);
  });
  it("is offered once a sphere exists, one entry per active sphere", async () => {
    const w = makeWorld({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    await placeSphere(w.scene, w.pleroma, "creation", makeDeps(w));
    const entries = await pleromaEntries(w.combat, w.pleroma, w.item("Propel Sphere"), 1, makeDeps(w));
    expect(entries.map((e) => [e.family, e.effect, e.cost])).toEqual([[PROPEL_FAMILY, "creation", 1]]);
    expect(await pleromaEntries(w.combat, w.pleroma, w.item("Propel Sphere"), 0, makeDeps(w))).toEqual([]);
  });
});

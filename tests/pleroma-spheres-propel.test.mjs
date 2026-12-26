import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { squareLabel, pathSquares, validatePleromaTable, setPleromaTable, spheresOf, buildSphereRegionData, pleromaEntries, executePropelSphere, flightPath, bestPropel, pushOutCell, PROPEL_FAMILY, DIRECTIONS, pleromaEntryFor, PROPEL_IMMUNITY_BYPASS } from "../scripts/pleroma-spheres.mjs";
import { makeWorld, makeDeps, installDamageRoll, GRID } from "./helpers/pleroma-world.mjs";

// #2981 Task 3: Propel Sphere. Real pf2e 8.7.2 items; a live-shaped board. STUBS (disclosed): dice (a DamageRoll totals 70, so a critical failure is 140), saves (a
// scripted degree per creature), the damage application (HP lowered by the roll's total, doubled on a critical failure: applyBasicSaveDamage's own scaling).
const TABLE = validatePleromaTable(JSON.parse(readFileSync(new URL("../data/npc-pleroma-spheres.json", import.meta.url), "utf8"))).entries;
const EAST = DIRECTIONS.findIndex((d) => d.name === "east");
const SE = DIRECTIONS.findIndex((d) => d.name === "southeast");
beforeEach(() => { setPleromaTable(TABLE); installDamageRoll(70); });
afterEach(() => setPleromaTable(null));

/** Puts a sphere of `kind` on (gx, gy) for the pleroma, as Generate Sphere would have. */
async function sphereAt(w, kind, gx, gy) {
  const [region] = await w.scene.createEmbeddedDocuments("Region", [buildSphereRegionData({ kind, cell: { gx, gy }, gridSize: GRID, worldTime: 1000, combatant: w.pleroma })]);
  return region;
}
const fly = (w, deps, kind = "creation", direction = EAST) => executePropelSphere(w.combat, w.pleroma, { effect: kind, direction, family: PROPEL_FAMILY }, w.item("Propel Sphere"), deps);
const cellOf = (w, kind) => spheresOf(w.scene).find((s) => s.flag.kind === kind)?.cell;
const hp = (w, id) => w.who(id).actor.system.attributes.hp.value;
const at = (w, id) => ({ gx: Math.round(w.who(id).token.x / GRID), gy: Math.round(w.who(id).token.y / GRID) });

describe("the flight", () => {
  it("moves the Region 10 feet in a straight line (2 squares east), ignoring terrain", async () => {
    const w = makeWorld();
    await sphereAt(w, "oblivion", 12, 9);
    const r = await fly(w, makeDeps(w), "oblivion");
    expect(r.performed).toBe(true);
    expect(cellOf(w, "oblivion")).toEqual({ gx: 14, gy: 9 });
    const region = spheresOf(w.scene)[0].region;
    expect(region.shapes).toEqual([{ type: "rectangle", x: 14 * GRID, y: 9 * GRID, width: GRID, height: GRID, rotation: 0, hole: false }]);
    expect(w.item("Propel Sphere").toMessage).toHaveBeenCalledTimes(1);
  });
  it("a diagonal flight covers one square (a second diagonal square would be 15 feet) and the path is at most 10 feet in every direction", () => {
    const scene = makeWorld().scene;
    const feet = (path, start) => { let dx = 0; let dy = 0; let cur = start; for (const c of path) { dx = Math.abs(c.gx - start.gx); dy = Math.abs(c.gy - start.gy); cur = c; } const diag = Math.min(dx, dy); return (Math.max(dx, dy) - diag + diag + Math.floor(diag / 2)) * 5 + (cur ? 0 : 0); };
    DIRECTIONS.forEach((d, i) => {
      const path = flightPath(scene, { gx: 20, gy: 20 }, i);
      expect(feet(path, { gx: 20, gy: 20 }), d.name).toBeLessThanOrEqual(10);
      expect(path.length, d.name).toBe(d.dx !== 0 && d.dy !== 0 ? 1 : 2);
    });
    expect(flightPath(scene, { gx: 0, gy: 0 }, DIRECTIONS.findIndex((d) => d.name === "west"))).toEqual([]); // the scene's edge
    expect(flightPath(scene, { gx: 0, gy: 5 }, DIRECTIONS.findIndex((d) => d.name === "west"))).toEqual([]);
    expect(flightPath(scene, { gx: 1, gy: 5 }, DIRECTIONS.findIndex((d) => d.name === "west"))).toEqual([{ gx: 0, gy: 5 }]);
  });
  it("is not performed (nothing spent) with no sphere of the kind, a changed text, or no direction to fly", async () => {
    const w = makeWorld();
    expect(await fly(w, makeDeps(w), "creation")).toEqual({ performed: false });
    await sphereAt(w, "creation", 12, 9);
    const p = w.item("Propel Sphere");
    p.system.description.value = p.system.description.value.replace("dc:43", "dc:44");
    expect(await fly(w, makeDeps(w))).toEqual({ performed: false });
    const w2 = makeWorld();
    await sphereAt(w2, "creation", 0, 0);
    expect(await fly(w2, makeDeps(w2), "creation", DIRECTIONS.findIndex((d) => d.name === "north"))).toEqual({ performed: false });
  });
  it("a Region that cannot be moved leaves a GM note and rolls nobody", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 13, gy: 9 }] });
    const region = await sphereAt(w, "creation", 12, 9);
    region.update = async () => { throw new Error("locked"); };
    const deps = makeDeps(w);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await fly(w, deps);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/could not be moved/);
    expect(deps.calls.saves).toEqual([]);
    err.mockRestore();
  });
});

describe("a creature the sphere enters", () => {
  it("rolls once, in the path or the end square; a creature elsewhere and the start square do not roll", async () => {
    const w = makeWorld({ creatures: [{ id: "mid", gx: 13, gy: 9 }, { id: "end", gx: 14, gy: 9 }, { id: "start", gx: 12, gy: 9, ally: true }, { id: "aside", gx: 13, gy: 10 }, { id: "past", gx: 15, gy: 9 }] });
    await sphereAt(w, "oblivion", 12, 9);
    // the start square is occupied by an ally in this scenario only to prove it is not entered
    const deps = makeDeps(w);
    await fly(w, deps, "oblivion");
    expect(deps.calls.saves.map((s) => s.target)).toEqual(["mid", "end"]);
    for (const s of deps.calls.saves) {
      expect(s.by).toBe("pleroma");
      expect(s.item).toBe("Propel Sphere");
      expect(s.descriptor).toMatchObject({ save: "fortitude", dc: 43 });
      expect(s.descriptor.traits).toEqual(["incapacitation", "death", "void"]); // the incapacitation shift is pf2e's, from the item and the origin
    }
  });
  it("a Large creature in two squares of the path rolls once", async () => {
    const w = makeWorld({ creatures: [{ id: "big", gx: 13, gy: 9, size: 2 }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w);
    await fly(w, deps);
    expect(deps.calls.saves.map((s) => s.target)).toEqual(["big"]);
  });
  it("a defeated creature is not entered", async () => {
    const w = makeWorld({ creatures: [{ id: "dead", gx: 13, gy: 9, defeated: true }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w);
    await fly(w, deps);
    expect(deps.calls.saves).toEqual([]);
  });
  it.each([["success"], ["criticalSuccess"]])("%s: no damage, pushed out to the nearest open square (a critical success is treated as a success)", async (degree) => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { a: degree } });
    const r = await fly(w, deps);
    expect(deps.calls.damage).toEqual([]);
    expect(hp(w, "a")).toBe(100);
    // the path is (13,9),(14,9): the creature leaves it; the nearest open squares by ring then row-major: (13,8) is ring 1 row-major first
    expect(at(w, "a")).toEqual({ gx: 13, gy: 8 });
    expect(r.text).toMatch(/a (succeeds at|critically succeeds at) the save, takes no damage, pushed to \(13,8\)/);
    expect(r.results[0]).toMatchObject({ targetId: "a", outcome: degree });
  });
  it("failure: 20d6 damage of the sphere's type, immunities bypassed through the wrapper's immunity-only key (#3329), then pushed; creation is vitality, oblivion void", async () => {
    for (const [kind, type] of [["creation", "vitality"], ["oblivion", "void"]]) {
      const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9, immune: [type] }] });
      await sphereAt(w, kind, 12, 9);
      const deps = makeDeps(w, { saves: { a: "failure" } });
      const r = await fly(w, deps, kind);
      expect(deps.calls.damage).toEqual([{ target: "a", outcome: "failure", total: 70, formula: `(20d6)[${type}]`, opts: { iwrBypass: PROPEL_IMMUNITY_BYPASS } }]);
      expect(hp(w, "a")).toBe(30);
      expect(at(w, "a")).not.toEqual({ gx: 14, gy: 9 });
      expect(r.text).toMatch(new RegExp(`a fails the save, takes ${type} damage, pushed to`));
      expect(w.who("a").actor.statuses.size).toBe(0);
    }
  });
  it("#3329: the bypass is immunities only: the exact adjustment, frozen, no skipIWR", async () => {
    expect(PROPEL_IMMUNITY_BYPASS).toEqual([{ source: "Propel Sphere", kind: "immunityIgnore", types: "all", appliesTo: "both" }]);
    expect(Object.isFrozen(PROPEL_IMMUNITY_BYPASS)).toBe(true);
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { a: "failure" } });
    await fly(w, deps, "creation");
    expect(deps.calls.damage[0].opts).toEqual({ iwrBypass: PROPEL_IMMUNITY_BYPASS });
    expect(deps.calls.damage[0].opts).not.toHaveProperty("skipIWR");
  });
  it("#3329: with the applyDamage wrapper absent it falls back to skipIWR and the GM note says resistances and weaknesses were ignored too", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9, immune: ["vitality"] }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { a: "failure" } });
    deps.wrapperInstalled = () => false;
    const r = await fly(w, deps, "creation");
    expect(deps.calls.damage[0].opts).toEqual({ skipIWR: true });
    expect(r.gmNote).toMatch(/resistances and weaknesses were ignored too/);
  });
  it("#3329: with the wrapper present the GM note does not claim the wider bypass", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
    await sphereAt(w, "creation", 12, 9);
    const r = await fly(w, makeDeps(w, { saves: { a: "failure" } }), "creation");
    expect(r.gmNote).not.toMatch(/resistances and weaknesses were ignored/);
  });
  it("#3329: the default wrapperInstalled reads the installer's record, not a marker on the outer function (libWrapper hides the marker)", async () => {
    const state = await import("../scripts/damage-wrapper-state.mjs");
    const saved = globalThis.CONFIG;
    try {
      // live shape: libWrapper's outer function, with no __pf2edcWrapped
      globalThis.CONFIG = { ...(saved ?? {}), Actor: { documentClass: { prototype: { applyDamage: () => {} } } } };
      state.resetDamageWrapperState();
      const w2 = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
      await sphereAt(w2, "creation", 12, 9);
      const deps2 = makeDeps(w2, { saves: { a: "failure" } });
      delete deps2.wrapperInstalled;
      await fly(w2, deps2, "creation");
      expect(deps2.calls.damage[0].opts).toEqual({ skipIWR: true }); // never installed: the fallback
      state.markDamageWrapperInstalled();
      const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
      await sphereAt(w, "creation", 12, 9);
      const deps = makeDeps(w, { saves: { a: "failure" } });
      delete deps.wrapperInstalled;
      deps.keysSeen = (() => { let n = 0; return () => n++; })(); // the wrapper saw the key
      const r = await fly(w, deps, "creation");
      expect(deps.calls.damage[0].opts).toEqual({ iwrBypass: PROPEL_IMMUNITY_BYPASS });
      expect(r.gmNote ?? "").not.toMatch(/did not receive/);
      // with nothing injected the REAL counter decides: the fake damage seam never reaches the real wrapper, so the key is not counted
      const w3 = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
      await sphereAt(w3, "creation", 12, 9);
      const deps3 = makeDeps(w3, { saves: { a: "failure" } });
      delete deps3.wrapperInstalled;
      expect((await fly(w3, deps3, "creation")).gmNote).toMatch(/did not receive the immunity bypass/);
    } finally {
      globalThis.CONFIG = saved;
      state.resetDamageWrapperState();
    }
  });
  it("#3329 (live): damage that was sent with the bypass but removed no Hit Points is flagged to the GM, never silent", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9, immune: ["void"] }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { a: "failure" } });
    deps.applyBasicSaveDamage = vi.fn(async (roll, outcome, target, attacker, opts) => { deps.calls.damage.push({ target: target.id, outcome, opts }); }); // the system dealt nothing
    const r = await fly(w, deps, "creation");
    expect(r.gmNote).toMatch(/lost no Hit Points/);
  });
  it("#3329: damage that lowers the pool carries no such note, and temporary Hit Points that absorbed it are not mistaken for none", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
    await sphereAt(w, "creation", 12, 9);
    const r = await fly(w, makeDeps(w, { saves: { a: "failure" } }), "creation");
    expect(r.gmNote ?? "").not.toMatch(/lost no Hit Points/);
    const w2 = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
    await sphereAt(w2, "creation", 12, 9);
    const deps2 = makeDeps(w2, { saves: { a: "failure" } });
    w2.who("a").actor.system.attributes.hp.temp = 50;
    deps2.applyBasicSaveDamage = vi.fn(async (roll, outcome, target) => { target.actor.system.attributes.hp.temp = 0; }); // the temporary pool took it
    expect((await fly(w2, deps2, "creation")).gmNote ?? "").not.toMatch(/lost no Hit Points/);
  });
  it("#3329: when the wrapper never counted the key the GM is told the bypass did not land", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { a: "failure" } });
    deps.keysSeen = () => 7; // unchanged across the call
    const r = await fly(w, deps, "creation");
    expect(r.gmNote).toMatch(/did not receive the immunity bypass/);
  });
  it("critical failure: double damage (the roll scaled by applyBasicSaveDamage's own critical-failure doubling), then pushed", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9, hp: 200 }] });
    await sphereAt(w, "oblivion", 12, 9);
    const deps = makeDeps(w, { saves: { a: "criticalFailure" } });
    const r = await fly(w, deps, "oblivion");
    expect(deps.calls.damage[0]).toMatchObject({ outcome: "criticalFailure", total: 140, opts: { iwrBypass: PROPEL_IMMUNITY_BYPASS } });
    expect(hp(w, "a")).toBe(60);
    expect(r.text).toMatch(/critically fails the save, takes double void damage, pushed to/);
  });
  it("a creature reduced to 0 HP is slain, not pushed: merged with new matter (creation) or completely destroyed (oblivion), with the Wish note, NPC or PC", async () => {
    for (const [kind, words, type] of [["creation", /merged with new matter/, "npc"], ["oblivion", /completely destroyed/, "character"]]) {
      const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9, hp: 50, type }] });
      await sphereAt(w, kind, 12, 9);
      const deps = makeDeps(w, { saves: { a: "failure" } });
      const r = await fly(w, deps, kind);
      expect(deps.calls.kills).toEqual(["a"]);
      expect(hp(w, "a")).toBe(0);
      expect(at(w, "a")).toEqual({ gx: 14, gy: 9 }); // slain instead of being pushed out
      expect(w.who("a").token.move).not.toHaveBeenCalled();
      expect(r.text).toMatch(words);
      expect(r.text).toMatch(/only a Wish ritual or similarly powerful effect restores it/);
      expect(r.slain).toBe(1);
    }
  });
  it("a creature immune to death effects at 0 HP is not slain: it is reduced to 0 HP by the normal rules and pushed", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9, hp: 50, immune: ["death"] }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { a: "failure" } });
    const r = await fly(w, deps);
    expect(deps.calls.kills).toEqual([]);
    expect(r.gmNote).toMatch(/immune to death effects/);
    expect(w.who("a").token.move).toHaveBeenCalled();
  });
  it("a creature that rolled no result is left to the GM (no damage, no push) and the next creature still resolves", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 13, gy: 9 }, { id: "b", gx: 14, gy: 9 }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { b: "failure" } });
    deps.rollSave = vi.fn(async (_c, target) => (target.id === "a" ? null : "failure"));
    const r = await fly(w, deps);
    expect(r.gmNote).toMatch(/a: no save result/);
    expect(hp(w, "a")).toBe(100);
    expect(hp(w, "b")).toBe(30);
  });
  it("damage that landed before the defeat seam threw still slays a creature at 0 HP (the Hit Points decide), with a GM note", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9, hp: 50 }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { a: "failure" } });
    const lower = deps.applyBasicSaveDamage.getMockImplementation();
    deps.applyBasicSaveDamage = vi.fn(async (...args) => { await lower(...args); throw new Error("defeat seam"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await fly(w, deps);
    expect(deps.calls.kills).toEqual(["a"]);
    expect(r.gmNote).toMatch(/applying the damage failed \(defeat seam\)/);
    err.mockRestore();
  });
  it("#3329: the wrapper-absent fallback note survives a failed damage application (both notes are kept)", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9, hp: 500 }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { a: "failure" } });
    deps.wrapperInstalled = () => false;
    deps.applyBasicSaveDamage = vi.fn(async () => { throw new Error("boom"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await fly(w, deps);
    expect(r.gmNote).toMatch(/resistances and weaknesses were ignored too/);
    expect(r.gmNote).toMatch(/applying the damage failed \(boom\)/);
    err.mockRestore();
  });
  it("one creature that throws does not stop the others", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 13, gy: 9 }, { id: "b", gx: 14, gy: 9 }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { b: "failure" } });
    deps.rollSave = vi.fn(async (_c, target) => { if (target.id === "a") throw new Error("boom"); return "failure"; });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await fly(w, deps);
    expect(hp(w, "b")).toBe(30);
    expect(r.gmNote).toMatch(/a: failed \(boom\)/);
    err.mockRestore();
  });
});

describe("the push", () => {
  it("goes to the nearest open square: nearest ring, then row-major; never onto another creature or the sphere's flight path", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }, { id: "n1", gx: 13, gy: 8, ally: true }, { id: "n2", gx: 14, gy: 8, ally: true }, { id: "n3", gx: 15, gy: 8, ally: true }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { a: "success" } });
    await fly(w, deps);
    // ring 1 around (14,9): (13,8),(14,8),(15,8) taken, (13,9),(14,9) are the path, so (15,9) is the first free square row-major
    expect(at(w, "a")).toEqual({ gx: 15, gy: 9 });
  });
  it("is the same on the same board (deterministic) and a Large creature is moved as a Large creature", async () => {
    const run = async () => {
      const w = makeWorld({ creatures: [{ id: "big", gx: 14, gy: 9, size: 2 }] });
      await sphereAt(w, "creation", 12, 9);
      await fly(w, makeDeps(w, { saves: { big: "success" } }));
      return at(w, "big");
    };
    const first = await run();
    expect(await run()).toEqual(first);
    expect(first).not.toEqual({ gx: 14, gy: 9 });
  });
  it("a creature with no open square within reach is left for the GM to move", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
    await sphereAt(w, "creation", 12, 9);
    const deps = makeDeps(w, { saves: { a: "success" } });
    deps.lineOfSight = () => false; // walled in
    const r = await fly(w, deps);
    expect(at(w, "a")).toEqual({ gx: 14, gy: 9 });
    expect(r.gmNote).toMatch(/a: no open square to be pushed to/);
  });
  it("pushOutCell reads a token whose move() is absent through update with a teleport", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
    delete w.who("a").token.move;
    const spot = await pushOutCell(w.combat, w.who("a"), [{ gx: 13, gy: 9 }, { gx: 14, gy: 9 }], makeDeps(w));
    expect(spot).toEqual({ gx: 13, gy: 8 });
    expect(w.who("a").token.update).toHaveBeenCalledWith({ x: 13 * GRID, y: 8 * GRID }, { pf2edcScripted: true });
  });
});

describe("the GM notes and the range limit", () => {
  it("a sphere of creation notes the matter it makes, a sphere of oblivion the objects it destroys; neither is modelled", async () => {
    for (const [kind, words] of [["creation", /creates new matter in its path/], ["oblivion", /destroys unattended objects it touches/]]) {
      const w = makeWorld();
      await sphereAt(w, kind, 12, 9);
      const r = await fly(w, makeDeps(w), kind);
      expect(r.gmNote).toMatch(words);
      expect(r.text).toMatch(/enters no creature's space/);
    }
  });
  // #3282, #3283: the note lists the squares crossed (live cells are { gx, gy } integers) and oblivion names the combat round
  it("squareLabel is the spreadsheet column letters of gx and the row gy + 1; the first square is A1, never A0", () => {
    expect(squareLabel({ gx: 0, gy: 0 })).toBe("A1");
    expect(squareLabel({ gx: 1, gy: 3 })).toBe("B4");
    expect(squareLabel({ gx: 25, gy: 0 })).toBe("Z1");
    expect(squareLabel({ gx: 26, gy: 0 })).toBe("AA1"); // a scene wider than 26 squares does not collide
    expect(squareLabel({ gx: 27, gy: 9 })).toBe("AB10");
    expect(squareLabel({ gx: 52, gy: 0 })).toBe("BA1");
    expect(squareLabel(null)).toBe("");
    expect(squareLabel({ gx: "x", gy: 1 })).toBe("");
    expect(squareLabel({ gx: -1, gy: 0 })).toBe("");
    expect(squareLabel({ gx: 0, gy: -1 })).toBe("");
  });
  it("pathSquares joins the labels in path order; an empty path is empty", () => {
    expect(pathSquares([{ gx: 1, gy: 3 }, { gx: 1, gy: 4 }, { gx: 1, gy: 5 }])).toBe("B4, B5, B6");
    expect(pathSquares([])).toBe("");
    expect(pathSquares(undefined)).toBe("");
  });
  it("the creation note lists the squares crossed, keeps the cube and the four terrain forms, and names no round", async () => {
    const w = makeWorld({ round: 3 });
    await sphereAt(w, "creation", 12, 9);
    const r = await fly(w, makeDeps(w), "creation");
    expect(r.gmNote).toContain("Squares crossed this Propel: N10, O10.");
    expect(r.gmNote).toMatch(/normal, difficult or greater difficult terrain, or a cube of solid matter/);
    expect(r.gmNote).not.toMatch(/round/i);
  });
  it("the oblivion note lists the squares and the combat round of contact", async () => {
    const w = makeWorld({ round: 3 });
    await sphereAt(w, "oblivion", 12, 9);
    const r = await fly(w, makeDeps(w), "oblivion");
    expect(r.gmNote).toContain("Squares crossed this Propel: N10, O10.");
    expect(r.gmNote).toContain("Round 3 of contact.");
    expect(r.gmNote).toMatch(/destroys unattended objects it touches/);
  });
  it("before the first round (combat.round 0) the oblivion note says round 0", async () => {
    const w = makeWorld({ round: 0 });
    await sphereAt(w, "oblivion", 12, 9);
    const r = await fly(w, makeDeps(w), "oblivion");
    expect(r.gmNote).toContain("Round 0 of contact.");
  });
  it("a flight crossing a creature still lists the squares, and the creature's note stays", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 9 }] });
    await sphereAt(w, "oblivion", 12, 9);
    const r = await fly(w, makeDeps(w, { saves: { a: "success" } }), "oblivion");
    expect(r.gmNote).toContain("Squares crossed this Propel: N10, O10.");
  });
  it("a sphere that ends more than 300 feet from the pleroma vanishes; a creation sphere explodes where it ended", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 71, gy: 9 }] });
    w.scene.width = 10000; // a 100-square board
    await sphereAt(w, "creation", 69, 9);
    w.pleroma.token.x = 8 * GRID; // the sphere is 59-60 squares away; flying 2 east ends 61 away
    const deps = makeDeps(w, { saves: { a: "failure" } });
    const r = await executePropelSphere(w.combat, w.pleroma, { effect: "creation", direction: EAST }, w.item("Propel Sphere"), deps);
    expect(spheresOf(w.scene)).toEqual([]);
    expect(r.text).toMatch(/vanishes: the sphere of creation explodes in blinding light/);
    expect(deps.calls.conditions.map((c) => c.target)).toContain("a");
  });
  it("a sphere still within 300 feet stays", async () => {
    const w = makeWorld();
    await sphereAt(w, "oblivion", 12, 9);
    await fly(w, makeDeps(w), "oblivion");
    expect(spheresOf(w.scene)).toHaveLength(1);
  });
});

describe("what the AI is offered", () => {
  const offer = (w, deps = makeDeps(w)) => pleromaEntries(w.combat, w.pleroma, w.item("Propel Sphere"), 3, deps);
  it("prefers the flight crossing the most enemies and no ally; the pleroma and allies are never crossed", async () => {
    const w = makeWorld({ creatures: [{ id: "e1", gx: 13, gy: 9 }, { id: "e2", gx: 14, gy: 9 }, { id: "e3", gx: 13, gy: 8 }, { id: "ally", gx: 12, gy: 11, ally: true }, { id: "far", gx: 20, gy: 9 }] });
    await sphereAt(w, "creation", 12, 9);
    const [entry] = await offer(w);
    expect(entry).toMatchObject({ family: PROPEL_FAMILY, effect: "creation", cost: 1, direction: EAST, affectedIds: ["e1", "e2"] });
    expect(entry.summary).toMatch(/crosses 2 enemies \(e1, e2\)/);
    expect(entry.summary).toMatch(/Fortitude save.*incapacitation/);
  });
  it("never flies through an ally; a path that crosses one is dropped even when it holds more enemies", async () => {
    const w = makeWorld({ creatures: [{ id: "e1", gx: 13, gy: 9 }, { id: "e2", gx: 14, gy: 9 }, { id: "ally", gx: 14, gy: 9, ally: true }, { id: "e3", gx: 12, gy: 10 }] });
    await sphereAt(w, "creation", 12, 9);
    const [entry] = await offer(w);
    expect(entry.direction).not.toBe(EAST);
  });
  it("offers oblivion's path before creation's when both are active", async () => {
    const w = makeWorld({ creatures: [{ id: "e1", gx: 14, gy: 9 }, { id: "e2", gx: 14, gy: 12 }] });
    await sphereAt(w, "creation", 12, 9);
    await sphereAt(w, "oblivion", 12, 12);
    const entries = await offer(w);
    expect(entries.map((e) => e.effect)).toEqual(["oblivion", "creation"]);
    expect(entries[0].summary).toMatch(/preferred over the sphere of creation's path/);
  });
  it("a flight that crosses nobody is offered only when it closes on an enemy", async () => {
    const w = makeWorld({ creatures: [{ id: "e", gx: 30, gy: 9 }] });
    await sphereAt(w, "oblivion", 12, 9);
    const [entry] = await offer(w);
    expect(entry).toMatchObject({ direction: EAST, affectedIds: [] });
    expect(entry.summary).toMatch(/crosses no creature and closes on the enemy/);
    const none = makeWorld();
    await sphereAt(none, "oblivion", 12, 9);
    expect(await offer(none)).toEqual([]); // no enemy to close on
  });
  it("is not offered when every flight would cross an ally and no enemy", async () => {
    const around = [];
    for (let gy = 7; gy <= 11; gy += 1) for (let gx = 10; gx <= 14; gx += 1) if (!(gx === 12 && gy === 9) && !(gx >= 10 && gx <= 11 && gy >= 10 && gy <= 11)) around.push({ id: `al${gx}-${gy}`, gx, gy, ally: true });
    const w = makeWorld({ creatures: [...around, { id: "e", gx: 30, gy: 9 }] });
    await sphereAt(w, "oblivion", 12, 9);
    expect(await offer(w)).toEqual([]);
  });
  it("bestPropel is deterministic and reads only the live board", async () => {
    const w = makeWorld({ creatures: [{ id: "e1", gx: 13, gy: 10 }, { id: "e2", gx: 14, gy: 11 }] });
    await sphereAt(w, "creation", 12, 9);
    const entry = pleromaEntryFor(w.actor, w.item("Propel Sphere"), TABLE);
    const sphere = spheresOf(w.scene)[0];
    const a = bestPropel(w.combat, w.pleroma, sphere, entry, makeDeps(w));
    const b = bestPropel(w.combat, w.pleroma, sphere, entry, makeDeps(w));
    expect(a.direction).toBe(b.direction);
    expect(a.direction).toBe(SE);
  });
});

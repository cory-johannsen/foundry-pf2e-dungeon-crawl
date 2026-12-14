import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { applyMoveStrikeDamage, finishMoveSave } from "../scripts/npc-move-save-execute.mjs";

// #2380 Task 3: Whilring Slice and Ravenous Void deal the damage of the creature's own Strike to every creature whose space the
// walk enters: ONE damage roll shared by all of them, then each creature's own basic Reflex save scales it (full, half, none,
// double), as Trample does. Entries are the real table's; the collaborators are injected.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const slash = entries.find((e) => e.name === "Whilring Slice");
const voidE = entries.find((e) => e.name === "Ravenous Void");
const G = 100;
const mk = (id, gx, gy, { size = "med", cells = 1, defeated = false } = {}) => ({
  id, name: `Name ${id}`, isDefeated: defeated,
  token: { x: gx * G, y: gy * G, width: cells, height: cells },
  actor: { name: id, system: { traits: { size: { value: size }, value: [] } } },
});
const row = (cells) => cells.map(([gx, gy]) => ({ gx, gy }));
const item = (name) => ({ id: "it1", name, system: { traits: { value: [] } } });

function deps({ outcomes = {}, damageRoll = "ok", strike = { slug: "blade" }, throwFor = [], noSave = [] } = {}) {
  const log = { damage: [], saves: [], applied: [], defeated: [], altered: [] };
  const base = { total: 20, alter: vi.fn(async function (m) { log.altered.push(m); return { total: 20 * m, alterOf: m }; }) };
  return {
    log,
    setOpts: { gridSize: G, gridDistanceFt: 5 },
    nameOf: (id) => `Name ${id}`,
    findStrike: vi.fn((limb) => (strike ? { ...strike, limb } : null)),
    rollDamage: vi.fn(async (s, target) => { log.damage.push({ s, target: target.id }); return damageRoll === "ok" ? base : null; }),
    rollBasicSave: vi.fn(async (_m, target, type, dc) => { log.saves.push({ id: target.id, type, dc }); if (throwFor.includes(target.id)) throw new Error("save blew up"); return noSave.includes(target.id) ? null : (outcomes[target.id] ?? "failure"); }),
    applyDamage: vi.fn(async (target, scaled, outcome) => { log.applied.push({ id: target.id, total: scaled.total, outcome }); }),
    applyDefeat: vi.fn(async (target) => { log.defeated.push(target.id); }),
    quiet: async (fn) => fn(),
  };
}
const run = (e, mover, others, path, d, it = item(e?.name ?? "x")) => applyMoveStrikeDamage({ combatants: [mover, ...others] }, mover, it, e, path, d);

describe("Whilring Slice", () => {
  const P = row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [3, 0], [2, 0]]);
  it("rolls the blade Strike's damage ONCE for everyone the walk enters, then each creature's basic Reflex DC 16 scales it", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0), b = mk("b", 3, 0), c = mk("c", 4, 0), off = mk("off", 3, 3);
    const d = deps({ outcomes: { a: "criticalSuccess", b: "success", c: "criticalFailure" } });
    const out = await run(slash, mover, [a, b, c, off], P, d);
    expect(d.findStrike).toHaveBeenCalledWith("blade");
    expect(d.log.damage).toHaveLength(1);
    expect(d.log.damage[0].target).toBe("a");
    expect(d.log.saves).toEqual([{ id: "a", type: "reflex", dc: 16 }, { id: "b", type: "reflex", dc: 16 }, { id: "c", type: "reflex", dc: 16 }]);
    // none, half and double; the creature crossed twice is rolled once
    expect(d.log.applied).toEqual([{ id: "b", total: 10, outcome: "success" }, { id: "c", total: 40, outcome: "criticalFailure" }]);
    expect(out.results).toEqual([
      { targetId: "a", outcome: "criticalSuccess", text: "no damage", amount: 0 },
      { targetId: "b", outcome: "success", text: "half damage", amount: 10 },
      { targetId: "c", outcome: "criticalFailure", text: "double damage", amount: 40 },
    ]);
    expect(out.riders).toEqual(["reflex save: Name a 0 damage (none, critical success), Name b 10 damage (half, success), Name c 40 damage (double, critical failure)"]);
  });
  it("a failure takes the full shared roll, unscaled", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0);
    const d = deps({ outcomes: { a: "failure" } });
    const out = await run(slash, mover, [a], P, d);
    expect(d.log.applied).toEqual([{ id: "a", total: 20, outcome: "failure" }]);
    expect(d.log.altered).toEqual([]);
    expect(out.results[0].amount).toBe(20);
    expect(d.log.defeated).toEqual(["a"]);
  });
  it("allies are damaged too (each creature whose space it enters), and a defeated creature or the mover never is", async () => {
    const mover = mk("mover", 0, 0), ally = mk("ally", 2, 0), dead = mk("dead", 3, 0, { defeated: true });
    const d = deps();
    await run(slash, mover, [ally, dead], P, d);
    expect(d.log.saves.map((s) => s.id)).toEqual(["ally"]);
  });
  it("no creature on the path: nothing is rolled and the card says so", async () => {
    const d = deps();
    const out = await run(slash, mk("mover", 0, 0), [mk("far", 9, 9)], P, d);
    expect(d.rollDamage).not.toHaveBeenCalled();
    expect(out).toMatchObject({ results: [], riders: ["no creature affected"] });
  });
  it("no ready blade Strike: nobody is rolled and the GM is told to resolve it by hand", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0);
    const d = deps({ strike: null });
    const out = await run(slash, mover, [a], P, d);
    expect(d.rollBasicSave).not.toHaveBeenCalled();
    expect(out.gmNote).toMatch(/blade Strike.*by hand.*Name a/s);
  });
  it("a damage roll that fails is a GM note naming the creatures, no saves", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0), b = mk("b", 3, 0);
    const d = deps({ damageRoll: null });
    const out = await run(slash, mover, [a, b], P, d);
    expect(d.rollBasicSave).not.toHaveBeenCalled();
    expect(out.gmNote).toMatch(/damage roll failed.*Name a, Name b/s);
    expect(out.riders[0]).toMatch(/damage not rolled/);
  });
  it("one creature's failure (a throw, no save) never stops the others", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0), b = mk("b", 3, 0), c = mk("c", 4, 0);
    const d = deps({ throwFor: ["a"], noSave: ["b"] });
    const out = await run(slash, mover, [a, b, c], P, d);
    expect(d.log.applied.map((x) => x.id)).toEqual(["c"]);
    expect(out.gmNote).toMatch(/Name a: failed \(save blew up\)/);
    expect(out.gmNote).toMatch(/Name b: no reflex save/);
  });
  it("shows the dialog-suppression wrapper once around all the saves", async () => {
    const d = deps();
    d.quiet = vi.fn(async (fn) => fn());
    await run(slash, mk("mover", 0, 0), [mk("a", 2, 0), mk("b", 3, 0)], P, d);
    expect(d.quiet).toHaveBeenCalledTimes(1);
  });
});

describe("Ravenous Void", () => {
  const P = row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]);
  it("jaws damage, basic Reflex DC 45, Huge and smaller only; a critical failure is a Swallowed Whole GM note naming it", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0), huge = mk("huge", 3, 0, { size: "huge", cells: 3 }), grg = mk("grg", 5, 0, { size: "grg", cells: 4 });
    const d = deps({ outcomes: { a: "criticalFailure", huge: "failure" } });
    const out = await run(voidE, mover, [a, huge, grg], P, d);
    expect(d.findStrike).toHaveBeenCalledWith("jaws");
    expect(d.log.saves.map((s) => [s.id, s.dc])).toEqual([["a", 45], ["huge", 45]]);
    expect(out.gmNote).toMatch(/Name a.*Swallowed Whole/s);
    expect(out.gmNote).not.toMatch(/Name huge.*Swallowed Whole/s);
  });
  it("without a critical failure there is no swallow note", async () => {
    const out = await run(voidE, mk("mover", 0, 0), [mk("a", 2, 0)], P, deps({ outcomes: { a: "success" } }));
    expect(out.gmNote).toBeNull();
  });
});

describe("finishMoveSave dispatches on the entry", () => {
  const planned = { walk: { start: { gx: 0, gy: 0 }, waypoint: { steps: row([[1, 0], [2, 0], [3, 0]]) } } };
  it("a strikeDamage entry goes through the shared-damage engine, a plain one through the per-creature save", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0);
    const d = { ...deps({ outcomes: { a: "failure" } }), getImmunityUntil: () => 0, worldTime: 0, applyDegree: vi.fn(), rollSave: vi.fn(async () => "failure") };
    const result = {};
    await finishMoveSave({ combatants: [mover, a] }, mover, item("Whilring Slice"), { moveSave: { entry: slash } }, planned, { disrupted: false }, result, { gx: 3, gy: 0 }, d);
    expect(d.rollDamage).toHaveBeenCalledTimes(1);
    expect(d.applyDegree).not.toHaveBeenCalled();
    expect(result.results[0]).toMatchObject({ targetId: "a", outcome: "failure", amount: 20 });
  });
});

describe("the slice carries the real texts", () => {
  it("Whilring Slice and Ravenous Void name the Strike limb and the save the rows use", () => {
    const text = (n) => slice.find((s) => s.name === n).item.system.description.value;
    expect(text("Whilring Slice")).toContain("blade Strike");
    expect(text("Ravenous Void")).toContain("jaws Strike");
  });
});

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { applyMoveSave, walkedPath, finishMoveSave } from "../scripts/npc-move-save-execute.mjs";

// #2380: the engine rolls each creature a move-through-save touches ONCE, skips an immune creature, applies the entry's own
// degree through #915's applier and never lets one creature's failure stop the others. Entries are the real table's; fixtures
// carry the live token shape (x/y pixels, width/height cells) and the slug size.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const entry = (name, holder) => entries.find((e) => e.name === name && (!holder || e.key.endsWith(holder)));
const G = 100;
const mk = (id, gx, gy, { size = "med", cells = 1, traits = [], defeated = false, immune = false } = {}) => ({
  id, name: id, isDefeated: defeated,
  token: { x: gx * G, y: gy * G, width: cells, height: cells },
  actor: { name: id, system: { traits: { size: { value: size }, value: traits } }, isImmuneTo: vi.fn(() => immune) },
});
const row = (cells) => cells.map(([gx, gy]) => ({ gx, gy }));
const item = (name = "Ability") => ({ id: "it1", name, system: { traits: { value: [] } } });

/** Deps with scripted save outcomes per creature id and a degree applier that echoes what it was given. */
function deps({ outcomes = {}, windows = {}, worldTime = 1000, setOpts = {}, throwFor = [], noResult = [] } = {}) {
  const rolled = [];
  const applied = [];
  return {
    rolled, applied,
    setOpts: { gridSize: G, gridDistanceFt: 5, ...setOpts },
    worldTime,
    nameOf: (id) => id,
    getImmunityUntil: (_c, _item, id) => windows[id] ?? 0,
    rollSave: vi.fn(async (_m, target, _item, descriptor) => {
      rolled.push({ id: target.id, descriptor });
      if (throwFor.includes(target.id)) throw new Error("roll blew up");
      return noResult.includes(target.id) ? null : (outcomes[target.id] ?? "failure");
    }),
    applyDegree: vi.fn(async (_c, _m, _item, target, degree) => {
      applied.push({ id: target.id, degree });
      return degree?.conditions?.length ? degree.conditions.map((c) => `${c.slug}${c.value ? ` ${c.value}` : ""}`).join(" and ") : "no effect";
    }),
  };
}
const run = (e, mover, others, path, d, it = item(e.name)) => applyMoveSave({ combatants: [mover, ...others] }, mover, it, e, path, d);

describe("path entries (Heavy Stride, Devour All)", () => {
  const heavy = entry("Heavy Stride");
  it("rolls each creature the path enters once, with the entry's save, DC and traits, and applies that degree", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0), b = mk("b", 4, 0), off = mk("off", 3, 3);
    const d = deps({ outcomes: { a: "failure", b: "success" } });
    const out = await run(heavy, mover, [a, b, off], row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]), d);
    expect(d.rolled.map((r) => r.id)).toEqual(["a", "b"]);
    expect(d.rolled[0].descriptor).toMatchObject({ save: "reflex", dc: 29, rollOptions: [] });
    expect(d.applied).toEqual([{ id: "a", degree: heavy.degrees.failure }, { id: "b", degree: heavy.degrees.success }]);
    expect(out.results).toEqual([{ targetId: "a", outcome: "failure", text: "failure (prone)" }, { targetId: "b", outcome: "success", text: "success" }]);
    expect(out.riders).toEqual(["reflex save: a failure (prone), b success"]);
  });
  it("a critical failure applies the critical failure degree (Prone as well)", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0);
    const d = deps({ outcomes: { a: "criticalFailure" } });
    await run(heavy, mover, [a], row([[0, 0], [1, 0], [2, 0]]), d);
    expect(d.applied[0].degree).toBe(heavy.degrees.criticalFailure);
  });
  it("a Large creature is not passed through (never rolled) and a creature crossed twice is rolled once", async () => {
    const mover = mk("mover", 0, 0), big = mk("big", 2, 0, { size: "lg", cells: 2 }), a = mk("a", 5, 0);
    const d = deps();
    await run(heavy, mover, [big, a], row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [4, 0], [5, 0]]), d);
    expect(d.rolled.map((r) => r.id)).toEqual(["a"]);
  });
  it("rolls allies too (each creature), and never a defeated creature or the mover", async () => {
    const mover = mk("mover", 0, 0), ally = mk("ally", 2, 0), dead = mk("dead", 3, 0, { defeated: true });
    const d = deps();
    await run(heavy, mover, [ally, dead], row([[0, 0], [1, 0], [2, 0], [3, 0]]), d);
    expect(d.rolled.map((r) => r.id)).toEqual(["ally"]);
  });
  it("Devour All carries the difficult-terrain note", async () => {
    const e = entry("Devour All", "damned-vescavor-swarm");
    const out = await run(e, mk("mover", 0, 0), [mk("a", 2, 0)], row([[0, 0], [1, 0], [2, 0]]), deps());
    expect(e.save.dc).toBe(23);
    expect(out.gmNote).toMatch(/difficult terrain/i);
  });
  it("no creature on the path: no save, and the card says so", async () => {
    const out = await run(heavy, mk("mover", 0, 0), [mk("far", 9, 9)], row([[0, 0], [1, 0]]), deps());
    expect(out.results).toEqual([]);
    expect(out.riders).toEqual(["no creature affected"]);
  });
});

describe("Choking Swoop: only a breathing creature is rolled; a critical failure is a failure", () => {
  const swoop = entry("Choking Swoop");
  it("skips a creature that does not breathe, immobilizes on failure and critical failure alike, and notes the cough", async () => {
    const mover = mk("mover", 0, 0), live = mk("live", 2, 0), crit = mk("crit", 3, 0), ooze = mk("ooze", 4, 0);
    const d = deps({ outcomes: { live: "failure", crit: "criticalFailure" }, setOpts: { doesNotBreathe: (actor) => actor.name === "ooze" } });
    const out = await run(swoop, mover, [live, crit, ooze], row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]), d);
    expect(d.rolled.map((r) => r.id)).toEqual(["live", "crit"]);
    expect(d.applied.map((a) => a.degree.conditions)).toEqual([[{ slug: "immobilized", durationSeconds: 60 }], [{ slug: "immobilized", durationSeconds: 60 }]]);
    expect(out.gmNote).toMatch(/cough/i);
  });
});

describe("Wailing Dive: the hour of immunity", () => {
  const dive = entry("Wailing Dive", "kongamato");
  it("passes every degree through (a critical success carries the immunity too) and skips a creature already in a window or immune to the item", async () => {
    const mover = mk("mover", 0, 0), fresh = mk("fresh", 2, 0), lucky = mk("lucky", 3, 0), windowed = mk("windowed", 4, 0), inherent = mk("inherent", 5, 0, { immune: true });
    const d = deps({ outcomes: { fresh: "failure", lucky: "criticalSuccess" }, windows: { windowed: 1000 + 600 } });
    const out = await run(dive, mover, [fresh, lucky, windowed, inherent], row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0]]), d);
    expect(d.rolled.map((r) => r.id)).toEqual(["fresh", "lucky"]);
    expect(d.applied[1].degree).toEqual({ none: true, immuneSeconds: 3600 });
    expect(out.results.filter((r) => r.text === "immune").map((r) => r.targetId)).toEqual(["windowed", "inherent"]);
  });
  it("an expired window rolls again (the window is strictly in the future)", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0);
    const d = deps({ windows: { a: 1000 } });
    await run(dive, mover, [a], row([[0, 0], [1, 0], [2, 0]]), d);
    expect(d.rolled.map((r) => r.id)).toEqual(["a"]);
  });
});

describe("adjacent entries (Burning Rush, Rainbow Flight)", () => {
  const rush = entry("Burning Rush");
  it("rolls a creature adjacent at any point once, and only a critical failure does anything", async () => {
    const mover = mk("mover", 0, 0), brush = mk("brush", 3, 1), far = mk("far", 3, 3);
    const d = deps({ outcomes: { brush: "criticalFailure" } });
    const out = await run(rush, mover, [brush, far], row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]), d);
    expect(d.rolled.map((r) => r.id)).toEqual(["brush"]);
    expect(d.rolled[0].descriptor.dc).toBe(24);
    expect(d.applied[0].degree.conditions).toEqual([{ slug: "prone" }]);
    expect(out.results[0].text).toBe("criticalFailure (prone)");
  });
  it("a success is a basic-save no-op and still says no effect", async () => {
    const d = deps({ outcomes: { brush: "success" } });
    const out = await run(rush, mk("mover", 0, 0), [mk("brush", 1, 1)], row([[0, 0], [1, 0]]), d);
    expect(out.results[0]).toEqual({ targetId: "brush", outcome: "success", text: "success" });
  });
  it("Rainbow Flight applies its degree set", async () => {
    const flight = entry("Rainbow Flight");
    const d = deps({ outcomes: { a: "criticalFailure" } });
    await run(flight, mk("mover", 0, 0), [mk("a", 1, 1)], row([[0, 0], [1, 0]]), d);
    expect(d.applied[0].degree.conditions).toEqual([{ slug: "dazzled", durationSeconds: 60 }, { slug: "slowed", value: 2, durationSeconds: 60 }]);
  });
});

describe("seen entries (Awful Approach)", () => {
  const awful = entry("Awful Approach", "the-mistake");
  it("rolls a living creature that sees the move from any cell and not an undead one", async () => {
    const mover = mk("mover", 0, 0), person = mk("person", 6, 0), skel = mk("skel", 7, 0, { traits: ["undead"] });
    const d = deps({ setOpts: { hasLineOfSight: () => true, isLiving: (actor) => !actor.system.traits.value.includes("undead") } });
    const out = await run(awful, mover, [person, skel], row([[0, 0], [1, 0], [2, 0]]), d);
    expect(d.rolled.map((r) => r.id)).toEqual(["person"]);
    expect(d.rolled[0].descriptor.traits).toEqual(expect.arrayContaining(["mental", "visual"]));
    expect(out.results).toHaveLength(1);
  });
});

describe("near entries (Captivating Dance)", () => {
  const dance = entry("Captivating Dance", "baobhan-sith");
  it("rolls every creature within 30 ft of the END only, passes the incapacitation trait, and applies each degree", async () => {
    const mover = mk("mover", 0, 0), start = mk("startOnly", 1, 0), near = mk("near", 12, 0), far = mk("far", 20, 0);
    const d = deps({ outcomes: { near: "success" } });
    await run(dance, mover, [start, near, far], row([[0, 0], [3, 0], [6, 0], [9, 0]]), d);
    expect(d.rolled.map((r) => r.id)).toEqual(["near"]);
    expect(d.rolled[0].descriptor.traits).toEqual(expect.arrayContaining(["incapacitation", "mental", "visual"]));
    expect(d.applied[0].degree).toBe(dance.degrees.success);
  });
});

describe("a disrupted move and failures", () => {
  const heavy = entry("Heavy Stride");
  it("walkedPath cuts a disrupted walk at the token's live cell, and returns the whole walk otherwise", () => {
    const start = { gx: 0, gy: 0 }, steps = row([[1, 0], [2, 0], [3, 0], [4, 0]]);
    expect(walkedPath(start, steps, false, { gx: 9, gy: 9 })).toEqual([start, ...steps]);
    expect(walkedPath(start, steps, true, { gx: 2, gy: 0 })).toEqual(row([[0, 0], [1, 0], [2, 0]]));
    expect(walkedPath(start, steps, true, { gx: 7, gy: 7 })).toEqual([start]);
  });
  it("a disrupted move saves only for the cells actually walked", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 4, 0), z = mk("z", 6, 0);
    const walked = walkedPath({ gx: 0, gy: 0 }, row([[1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0]]), true, { gx: 4, gy: 0 });
    const d = deps();
    await run(heavy, mover, [a, z], walked, d);
    expect(d.rolled.map((r) => r.id)).toEqual(["a"]);
  });
  it("one creature's failure never stops the others, and is a GM note", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0), b = mk("b", 3, 0), c = mk("c", 4, 0);
    const d = deps({ throwFor: ["a"], noResult: ["b"] });
    const out = await run(heavy, mover, [a, b, c], row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]), d);
    expect(out.results.map((r) => [r.targetId, r.text])).toEqual([["a", "not resolved"], ["b", "no save result"], ["c", "failure (prone)"]]);
    expect(out.gmNote).toMatch(/a: failed \(roll blew up\)/);
    expect(out.gmNote).toMatch(/b: no save result/);
  });
  it("a degree that fails to apply is a GM note, not a throw", async () => {
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0);
    const d = deps();
    d.applyDegree = vi.fn(async () => { throw new Error("no condition path"); });
    const out = await run(heavy, mover, [a], row([[0, 0], [2, 0]]), d);
    expect(out.results[0].text).toBe("not resolved");
    expect(out.gmNote).toMatch(/no condition path/);
  });
  it("a trample entry and an unknown or missing entry do nothing here", async () => {
    const d = deps();
    const mover = mk("mover", 0, 0), a = mk("a", 2, 0);
    expect((await run(entry("Keelhaul"), mover, [a], row([[0, 0], [2, 0]]), d)).results).toEqual([]);
    expect((await run(null, mover, [a], row([[0, 0], [2, 0]]), d, item())).results).toEqual([]);
    expect(d.rolled).toHaveLength(0);
  });
});

describe("finishMoveSave: the move executor's rider", () => {
  const heavy = entry("Heavy Stride");
  const plan = { moveSave: { entry: heavy } };
  const planned = { walk: { start: { gx: 0, gy: 0 }, waypoint: { steps: row([[1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]) } } };
  const fixture = () => ({ mover: mk("mover", 0, 0), a: mk("a", 2, 0), b: mk("b", 5, 0) });

  it("rolls the whole walk and puts results, riders and the GM note on the result, keeping what was there", async () => {
    const { mover, a, b } = fixture();
    const d = deps();
    const result = { riders: ["earlier"], gmNote: "before" };
    const out = await finishMoveSave({ combatants: [mover, a, b] }, mover, item("Heavy Stride"), plan, planned, { disrupted: false }, result, { gx: 5, gy: 0 }, d);
    expect(out).toBe(result);
    expect(d.rolled.map((r) => r.id)).toEqual(["a", "b"]);
    expect(result.results).toHaveLength(2);
    expect(result.riders).toEqual(["earlier", "reflex save: a failure (prone), b failure (prone)"]);
  });
  it("a disrupted walk rolls only the cells up to the token's live cell", async () => {
    const { mover, a, b } = fixture();
    const d = deps();
    const result = {};
    await finishMoveSave({ combatants: [mover, a, b] }, mover, item("Heavy Stride"), plan, planned, { disrupted: true }, result, { gx: 3, gy: 0 }, d);
    expect(d.rolled.map((r) => r.id)).toEqual(["a"]);
  });
  it("a defeated mover, or a plan with no move-save, changes nothing and rolls nothing", async () => {
    const { mover, a, b } = fixture();
    const d = deps();
    const result = { riders: ["x"] };
    mover.isDefeated = true;
    await finishMoveSave({ combatants: [mover, a, b] }, mover, item(), plan, planned, { disrupted: false }, result, { gx: 5, gy: 0 }, d);
    mover.isDefeated = false;
    await finishMoveSave({ combatants: [mover, a, b] }, mover, item(), {}, planned, { disrupted: false }, result, { gx: 5, gy: 0 }, d);
    expect(d.rolled).toHaveLength(0);
    expect(result).toEqual({ riders: ["x"] });
  });
  it("the GM note joins an earlier one", async () => {
    const e = entry("Devour All", "damned-vescavor-swarm");
    const { mover, a } = fixture();
    const result = { gmNote: "before" };
    await finishMoveSave({ combatants: [mover, a] }, mover, item(), { moveSave: { entry: e } }, planned, { disrupted: false }, result, { gx: 5, gy: 0 }, deps());
    expect(result.gmNote).toMatch(/^before\n.*difficult terrain/s);
  });
});

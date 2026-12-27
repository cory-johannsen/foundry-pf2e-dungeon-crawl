import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { pickGoblinoid, setGeneratedFormFlags } from "../scripts/generated-form-flags.mjs";
import { validateProseTable } from "../scripts/npc-prose-table.mjs";
import { expandForms } from "../scripts/form-strikes.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2181: a generated Barghest / Greater Barghest gets the changeShapeGoblinoid flag once, at random. Fixtures are the real
// pf2e 8.7.2 actors (their own Change Shape items), as unlinked tokens with a synthetic actor over a Collection-shaped scene.tokens.
const data = checkPf2eDataDir();
const MODULE = "pf2e-dungeon-crawl";
const VALUES = ["goblin", "hobgoblin", "bugbear"];
const TABLE = validateProseTable(JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"))).entries;
const pack = (rel) => JSON.parse(readFileSync(`${data.packsDir}/${rel}`, "utf8"));

class Items extends Map { get contents() { return [...this.values()]; } [Symbol.iterator]() { return this.values(); } }
function actorFrom(json, flags = {}) {
  const items = new Items(json.items.map((i) => [i._id, { id: i._id, name: i.name, type: i.type, system: i.system }]));
  const a = { name: json.name, type: "npc", isToken: true, items, flags: { ...flags } };
  a.getFlag = (m, k) => (m === MODULE ? a.flags[k] : undefined);
  a.setFlag = vi.fn(async (m, k, v) => { a.flags[k] = v; });
  return a;
}
const tokenOf = (id, actor) => ({ id, name: actor.name, actorLink: false, actor });
function sceneOf(tokens) {
  const m = new Map(tokens.map((t) => [t.id, t]));
  return { id: "s", tokens: { get: (id) => m.get(id) ?? null, contents: tokens, [Symbol.iterator]: () => m.values() } };
}
const rows = (tokens) => tokens.map((t) => ({ name: t.actor.name, actorId: `a-${t.id}`, tokenId: t.id }));

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe("pickGoblinoid (#2181)", () => {
  it("is pure and deterministic: the same seed and key give the same value, always one of the three", () => {
    for (let i = 0; i < 40; i++) {
      const v = pickGoblinoid(`seed-${i}`, "Barghest#0");
      expect(VALUES).toContain(v);
      expect(pickGoblinoid(`seed-${i}`, "Barghest#0")).toBe(v);
    }
  });
  it("over many seeds all three values occur, roughly evenly, and Math.random is never read", () => {
    const rnd = vi.spyOn(Math, "random");
    const counts = { goblin: 0, hobgoblin: 0, bugbear: 0 };
    for (let i = 0; i < 600; i++) counts[pickGoblinoid(`s${i}`, "Barghest#0")]++;
    for (const v of VALUES) expect(counts[v]).toBeGreaterThan(120);
    expect(rnd).not.toHaveBeenCalled();
  });
  it("the key matters: different keys under one seed are not all the same", () => {
    const set = new Set(Array.from({ length: 30 }, (_, i) => pickGoblinoid("one-seed", `Barghest#${i}`)));
    expect(set.size).toBeGreaterThan(1);
  });
});

describe.skipIf(data.missing || !data.ok)("setGeneratedFormFlags (#2181)", () => {
  const barghest = () => pack("pathfinder-bestiary/barghest.json");
  const greater = () => pack("pathfinder-bestiary/greater-barghest.json");

  it("a Barghest and a Greater Barghest each get exactly one of the three values on the token's own actor, once", async () => {
    const t1 = tokenOf("t1", actorFrom(barghest()));
    const t2 = tokenOf("t2", actorFrom(greater()));
    const post = vi.fn(async () => {});
    const res = await setGeneratedFormFlags(sceneOf([t1, t2]), rows([t1, t2]), { seed: "enc-1", table: TABLE, post });
    for (const t of [t1, t2]) {
      expect(t.actor.setFlag).toHaveBeenCalledTimes(1);
      expect(t.actor.setFlag.mock.calls[0].slice(0, 2)).toEqual([MODULE, "changeShapeGoblinoid"]);
      expect(VALUES).toContain(t.actor.flags.changeShapeGoblinoid);
    }
    expect(t1.actor.flags.changeShapeGoblinoid).toBe(pickGoblinoid("enc-1", "Barghest#0"));
    expect(res.set.map((s) => s.actorId)).toEqual(["a-t1", "a-t2"]);
    expect(post).toHaveBeenCalledWith(`<p>Barghest&#39;s goblinoid form is ${t1.actor.flags.changeShapeGoblinoid}.</p>`);
    expect(post).toHaveBeenCalledWith(`<p>Greater Barghest&#39;s goblinoid form is ${t2.actor.flags.changeShapeGoblinoid}.</p>`);
  });

  it("the same seed repeats its value; over many seeds all three occur", async () => {
    const seen = new Set();
    for (let i = 0; i < 40; i++) {
      const run = async () => {
        const t = tokenOf("t", actorFrom(barghest()));
        await setGeneratedFormFlags(sceneOf([t]), rows([t]), { seed: `enc-${i}`, table: TABLE, post: async () => {} });
        return t.actor.flags.changeShapeGoblinoid;
      };
      const a = await run();
      expect(await run()).toBe(a);
      seen.add(a);
    }
    expect([...seen].sort()).toEqual([...VALUES].sort());
  });

  it("two barghests in one roster are keyed by name and ordinal, not by token id", async () => {
    const a = tokenOf("zzz", actorFrom(barghest()));
    const b = tokenOf("aaa", actorFrom(barghest()));
    await setGeneratedFormFlags(sceneOf([a, b]), rows([a, b]), { seed: "enc-2", table: TABLE, post: async () => {} });
    expect(a.actor.flags.changeShapeGoblinoid).toBe(pickGoblinoid("enc-2", "Barghest#0"));
    expect(b.actor.flags.changeShapeGoblinoid).toBe(pickGoblinoid("enc-2", "Barghest#1"));
  });

  it("a second spawn of the same actor keeps its value (set once), and says nothing", async () => {
    const t = tokenOf("t", actorFrom(barghest()));
    const post = vi.fn(async () => {});
    await setGeneratedFormFlags(sceneOf([t]), rows([t]), { seed: "first", table: TABLE, post });
    const first = t.actor.flags.changeShapeGoblinoid;
    post.mockClear();
    const res = await setGeneratedFormFlags(sceneOf([t]), rows([t]), { seed: "a-very-different-seed", table: TABLE, post });
    expect(t.actor.flags.changeShapeGoblinoid).toBe(first);
    expect(t.actor.setFlag).toHaveBeenCalledTimes(1);
    expect(res.set).toEqual([]);
    expect(post).not.toHaveBeenCalled();
  });

  it("a flag the GM already set is untouched", async () => {
    const t = tokenOf("t", actorFrom(greater(), { changeShapeGoblinoid: "bugbear" }));
    await setGeneratedFormFlags(sceneOf([t]), rows([t]), { seed: "x", table: TABLE, post: async () => {} });
    expect(t.actor.flags.changeShapeGoblinoid).toBe("bugbear");
    expect(t.actor.setFlag).not.toHaveBeenCalled();
  });

  it("a Monster Core barghest (different Change Shape text), an edited text and a non-barghest are untouched", async () => {
    const core = tokenOf("c", actorFrom(pack("pathfinder-monster-core/barghest.json")));
    const edited = actorFrom(barghest());
    for (const i of edited.items.values()) if (i.name === "Change Shape") i.system = { ...i.system, description: { ...i.system.description, value: `${i.system.description.value} Extra.` } };
    const ed = tokenOf("e", edited);
    const other = tokenOf("o", actorFrom(pack("pathfinder-monster-core/goblin-warrior.json")));
    const post = vi.fn(async () => {});
    const res = await setGeneratedFormFlags(sceneOf([core, ed, other]), rows([core, ed, other]), { seed: "x", table: TABLE, post });
    for (const t of [core, ed, other]) expect(t.actor.setFlag).not.toHaveBeenCalled();
    expect(res.set).toEqual([]);
    expect(post).not.toHaveBeenCalled();
  });

  it("with the generated flag set, the goblinoid form (and the wolf) is offered for that actor", async () => {
    const entry = TABLE.find((e) => e.key === "change-shape|greater-barghest");
    const t = tokenOf("t", actorFrom(greater()));
    await setGeneratedFormFlags(sceneOf([t]), rows([t]), { seed: "enc-offer", table: TABLE, post: async () => {} });
    const v = t.actor.flags.changeShapeGoblinoid;
    expect(expandForms(entry.steps[0], t.actor).map((f) => f.slug)).toEqual([v, "wolf"]);
  });

  it("one throwing setFlag does not stop the next creature, and nothing throws", async () => {
    const bad = tokenOf("b", actorFrom(barghest()));
    bad.actor.setFlag = vi.fn(async () => { throw new Error("boom"); });
    const good = tokenOf("g", actorFrom(greater()));
    const res = await setGeneratedFormFlags(sceneOf([bad, good]), rows([bad, good]), { seed: "x", table: TABLE, post: async () => {} });
    expect(VALUES).toContain(good.actor.flags.changeShapeGoblinoid);
    expect(res.set.map((s) => s.actorId)).toEqual(["a-g"]);
  });

  it("a failing chat post still leaves the flag set; bad input and a missing table never throw", async () => {
    const t = tokenOf("t", actorFrom(barghest()));
    await setGeneratedFormFlags(sceneOf([t]), rows([t]), { seed: "x", table: TABLE, post: async () => { throw new Error("chat"); } });
    expect(VALUES).toContain(t.actor.flags.changeShapeGoblinoid);
    await expect(setGeneratedFormFlags(null, null, {})).resolves.toEqual({ set: [], notes: [] });
    await expect(setGeneratedFormFlags(sceneOf([]), [{ name: "Barghest", tokenId: "nope" }], { table: TABLE })).resolves.toEqual({ set: [], notes: [] });
    const t2 = tokenOf("t2", actorFrom(barghest()));
    await expect(setGeneratedFormFlags(sceneOf([t2]), rows([t2]), { table: [] })).resolves.toEqual({ set: [], notes: [] });
    expect(t2.actor.setFlag).not.toHaveBeenCalled();
  });
});

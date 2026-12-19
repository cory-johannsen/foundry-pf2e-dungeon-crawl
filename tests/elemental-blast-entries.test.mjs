// #2494: the Elemental Blast vocabulary entries (blastEntries). Fixtures: tests/helpers/elemental-blast-fixture.mjs
// (what is verified live and what is "unverified live" is stated there). A throwing or missing system class, a not-ready
// config, a missing aura: the vocabulary is FAIL-CLOSED (nothing offered, nothing thrown into the turn).
import { describe, it, expect, vi, afterEach } from "vitest";
import { blastEntries, ELEMENTAL_BLAST_VOCABULARY_CAP } from "../scripts/elemental-blast.mjs";
import { kineticist, liveAirConfig, liveConfig, schemaConfig, dts, foe, liveIwr, turn, fakeFactory, blastItem } from "./helpers/elemental-blast-fixture.mjs";

afterEach(() => { vi.restoreAllMocks(); delete globalThis.game; });
const run = (configs, { actor = kineticist(), opponents = [foe()], ts = turn(), ...deps } = {}) => blastEntries(actor, opponents, ts, 5, { makeBlast: fakeFactory(configs), ...deps });
const keys = (l) => l.map((e) => `${e.element}/${e.damageType}/${e.melee ? "melee" : "ranged"}/${e.cost}`);

describe("blastEntries: what is offered", () => {
  for (const live of [false, true]) {
    it(`a ranged enemy in range gets the 1- and 2-action ranged blast (live-shaped config; actor ${live ? "Collection" : "Array"} items)`, () => {
      const out = run([liveConfig()], { actor: kineticist({ live }) });
      expect(keys(out)).toEqual(["fire/fire/ranged/1", "fire/fire/ranged/2"]);
      expect(out[0]).toMatchObject({ itemId: "eb1", baseSlug: "elemental-blast", name: "Elemental Blast", targetId: "foe", rangeFeet: 60, preferred: true });
      expect(out[1].preferred).toBe(false);
      expect(out[0].effectSummary).toMatch(/fire/);
    });
  }
  it("an adjacent enemy also gets the melee blast (not offered at range)", () => {
    expect(keys(run([liveConfig()], { opponents: [foe({ distanceSquares: 1, distanceFeet: 5 })] }))).toEqual(expect.arrayContaining(["fire/fire/melee/1", "fire/fire/melee/2", "fire/fire/ranged/1"]));
    expect(keys(run([liveConfig()]))).not.toContain("fire/fire/melee/1");
  });
  it("the ready air config exactly as read live by the ops-verifier (not re-read by me): electricity and slashing, 60 ft", () => {
    const out = run([liveAirConfig()]);
    expect(out.filter((e) => e.cost === 1).map((e) => e.damageType).sort()).toEqual(["electricity", "slashing"]);
    expect(out[0]).toMatchObject({ element: "air", rangeFeet: 60 });
  });
  it("the schema/compendium shape (damageTypes strings, range an integer) is read too, one entry per damage type", () => {
    const out = run([schemaConfig()]);
    expect(out.filter((e) => e.cost === 1).map((e) => e.damageType).sort()).toEqual(["electricity", "slashing"]);
    expect(out[0].rangeFeet).toBe(60);
  });
  it("one entry per element x damage type x melee/ranged x cost, per enemy", () => {
    const out = run([liveConfig({ damageTypes: dts("fire", "cold") }), liveConfig({ element: "water", dieFaces: 8, range: { increment: null, max: 30, label: "" }, damageTypes: dts("cold") })], { opponents: [foe({ id: "a" }), foe({ id: "b" })] });
    expect(out.length).toBe(8); // 3 blasts x 2 costs x 2 enemies = 12, capped at 8 best-first
    expect(new Set(out.map((e) => `${e.slug}|${e.targetId}`)).size).toBe(8);
    const one = run([liveConfig({ damageTypes: dts("fire", "cold") })], { opponents: [foe({ id: "a" }), foe({ id: "b" })], ts: turn(1) });
    expect(one.length).toBe(4); // 2 blasts x 2 enemies at 1 action; the slug names the variant, the targetId the enemy
    expect(new Set(one.map((e) => e.slug)).size).toBe(2);
  });
});

describe("blastEntries: what is not offered (fail-closed)", () => {
  it("no entry with the aura down, for an NPC, for a not-ready config, with 0 actions", () => {
    expect(run([liveConfig()], { actor: kineticist({ aura: false }) })).toEqual([]);
    expect(run([liveConfig()], { actor: kineticist({ type: "npc" }) })).toEqual([]);
    expect(run([liveConfig({ ready: false })])).toEqual([]);
    expect(run([liveConfig()], { ts: turn(0) })).toEqual([]);
    expect(run([liveConfig()], { actor: null })).toEqual([]);
  });
  it("a not-ready config in the live shape the world returned for a level-1 kineticist (verified live) offers nothing", () => {
    expect(run([{ element: "fire", ready: false, dieFaces: 6, range: { increment: null, max: 30, label: "" }, actionCost: 1, damageTypes: [{ value: "fire", label: "", icon: "", selected: true }] }])).toEqual([]);
  });
  it("no 2-action entry with 1 action left", () => {
    expect(keys(run([liveConfig()], { ts: turn(1) }))).toEqual(["fire/fire/ranged/1"]);
  });
  it("a ranged entry beyond range.max is absent; an enemy without line of sight gets none", () => {
    expect(run([liveConfig()], { opponents: [foe({ distanceFeet: 65, distanceSquares: 13 })] })).toEqual([]);
    expect(run([liveConfig()], { opponents: [foe({ hasLineOfSight: false })] })).toEqual([]);
    expect(run([liveConfig()], { opponents: [foe({ distanceFeet: 60 })] }).length).toBe(2); // exactly at max is in range
    expect(run([liveConfig()], { opponents: [foe({ distanceFeet: NaN })] })).toEqual([]); // an unreadable distance offers nothing
  });
  it("a throwing factory, a null blast, a blast without an item, a configs that is not an Array, and a missing handle all return [] without throwing", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const o = [foe()];
    expect(blastEntries(kineticist(), o, turn(), 5, { makeBlast: () => { throw new Error("Must construct with a PC"); } })).toEqual([]);
    expect(blastEntries(kineticist(), o, turn(), 5, { makeBlast: () => null })).toEqual([]);
    expect(blastEntries(kineticist(), o, turn(), 5, { makeBlast: () => ({ item: null, configs: [liveConfig()] }) })).toEqual([]);
    expect(blastEntries(kineticist(), o, turn(), 5, { makeBlast: () => ({ item: blastItem(), configs: "nope" }) })).toEqual([]);
    expect(blastEntries(kineticist(), o, turn(), 5, { makeBlast: () => ({ item: blastItem(), configs: [liveConfig({ damageTypes: null, range: null })] }) })).toEqual([]);
    globalThis.game = { pf2e: {} }; // no ElementalBlast handle
    expect(blastEntries(kineticist(), o, turn(), 5)).toEqual([]);
    delete globalThis.game;
    expect(blastEntries(kineticist(), o, turn(), 5)).toEqual([]);
  });
  it("the default factory is `new game.pf2e.ElementalBlast(actor)` (unverified live: handle verified live as a function)", () => {
    const seen = [];
    globalThis.game = { pf2e: { ElementalBlast: class { constructor(a) { seen.push(a); this.item = blastItem(); this.configs = [liveConfig()]; } } } };
    const actor = kineticist();
    expect(blastEntries(actor, [foe()], turn(), 5).length).toBe(2);
    expect(seen).toEqual([actor]);
  });
});

describe("blastEntries: ranking and the cap", () => {
  it("a weak damage type is first and preferred; an immune one is last", () => {
    const actor = { attributes: { weaknesses: [liveIwr("cold", 5)], resistances: [], immunities: [liveIwr("fire")] } }; // live shape: Arrays of objects
    const out = run([liveConfig({ damageTypes: dts("fire", "cold") })], { opponents: [foe({ actor })], ts: turn(3) });
    expect(out[0]).toMatchObject({ damageType: "cold", preferred: true });
    expect(out.at(-1).damageType).toBe("fire");
    expect(out.filter((e) => e.preferred).length).toBe(1);
  });
  it("the 2-action blast ranks first only with exactly 2 actions left", () => {
    expect(run([liveConfig()], { ts: turn(2) })[0].cost).toBe(2);
    expect(run([liveConfig()], { ts: turn(3) })[0].cost).toBe(1);
  });
  it("the vocabulary is capped best-first", () => {
    const many = ["fire", "air", "earth", "metal", "water", "wood"].map((element) => liveConfig({ element, damageTypes: dts("fire", "cold") }));
    const out = run(many, { opponents: [foe({ distanceSquares: 1, distanceFeet: 5 })] });
    expect(ELEMENTAL_BLAST_VOCABULARY_CAP).toBe(8);
    expect(out.length).toBe(8);
    expect(out[0].preferred).toBe(true);
  });
  it("traits come from the item through the flourish/stance/finisher gate list", () => {
    const f = vi.fn(() => ({ item: blastItem(["attack", "flourish"]), configs: [liveConfig()], attack: vi.fn(), damage: vi.fn() }));
    expect(blastEntries(kineticist(), [foe()], turn(), 5, { makeBlast: f })[0].traits).toEqual(["flourish"]);
    expect(run([liveConfig()])[0].traits).toEqual([]);
  });
});

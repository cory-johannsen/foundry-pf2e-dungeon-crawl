import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { resolveDrainBloodRider, drainBloodRiderHandled, hasPersistentDamage } from "../scripts/drain-blood-rider.mjs";
import { HASHES, realDrainBlood } from "./helpers/drain-variants-pack.mjs";

// #2369 Task 3: the Anophilex rider module with every Foundry step injected. Written BEFORE the implementation.
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const anophilexItem = () => ({ type: "action", name: "Drain Blood", slug: "drain-blood", system: structuredClone(realDrainBlood(HASHES.anophilex).item.system) });

const bleeding = (...types) => ({ conditions: types.map((damageType) => ({ slug: "persistent-damage", system: { persistent: { damageType } } })) });
const mkTarget = (types = ["bleed"]) => ({ id: "t", name: "Hero", actor: bleeding(...types) });
const mkUser = (items = [anophilexItem()]) => ({ id: "u", name: "Anophilex", actor: { items, id: "ua" } });
const jaws = (o = {}) => ({ slug: "jaws", item: { slug: "jaws", system: { attackEffects: { value: ["drain-blood"] } } }, ...o });
const combat = { round: 3 };

function makeDeps({ save = "failure", table = TABLE, applyResult = true } = {}) {
  const calls = { conditions: [], effects: [], whispers: [], saves: [] };
  return {
    calls,
    table,
    rollSave: vi.fn(async (target, dc) => { calls.saves.push(dc); return save === null ? null : save; }),
    applyCondition: vi.fn(async (target, slug, value) => { calls.conditions.push([slug, value]); return applyResult; }),
    createEffect: vi.fn(async (actor, source) => { calls.effects.push(source); }),
    whisper: vi.fn(async (text) => { calls.whispers.push(text); }),
  };
}
const run = (over = {}, { user = mkUser(), target = mkTarget(), strike = jaws(), outcome = "success" } = {}) => {
  const deps = makeDeps(over);
  return resolveDrainBloodRider(combat, user, target, strike, outcome, deps).then((r) => ({ r, deps }));
};

describe("hasPersistentDamage reads the live shape", () => {
  it("true for a bleed condition in an Array or a Collection-like iterable, false for poison or no conditions or an unreadable actor", () => {
    expect(hasPersistentDamage(bleeding("bleed"), "bleed")).toBe(true);
    const collection = { conditions: { [Symbol.iterator]: () => bleeding("fire", "bleed").conditions[Symbol.iterator]() } };
    expect(hasPersistentDamage(collection, "bleed")).toBe(true);
    expect(hasPersistentDamage(bleeding("poison"), "bleed")).toBe(false);
    expect(hasPersistentDamage(bleeding(), "bleed")).toBe(false);
    expect(hasPersistentDamage({}, "bleed")).toBe(false);
    expect(hasPersistentDamage(null, "bleed")).toBe(false);
    expect(hasPersistentDamage({ conditions: [{ slug: "persistent-damage" }] }, "bleed")).toBe(false);
  });
});

describe("resolveDrainBloodRider", () => {
  it.each([
    ["failure", ["enfeebled", 1]], ["criticalFailure", ["enfeebled", 2]],
  ])("a %s: Enfeebled by degree, DC 30, restricted Quickened for round + 1", async (save, cond) => {
    const { r, deps } = await run({ save });
    expect(r).toEqual({ applied: true });
    expect(deps.calls.saves).toEqual([30]);
    expect(deps.calls.conditions).toEqual([cond]);
    expect(deps.calls.effects).toHaveLength(1);
    expect(deps.calls.effects[0].flags["pf2e-dungeon-crawl"].restrictedQuickened).toEqual({ restrictTo: ["strike", "stride"], round: 4 });
  });
  it.each(["success", "criticalSuccess"])("a %s: no Enfeebled, still Quickened", async (save) => {
    const { r, deps } = await run({ save });
    expect(r).toEqual({ applied: true });
    expect(deps.calls.conditions).toEqual([]);
    expect(deps.calls.effects).toHaveLength(1);
  });
  it.each(["failure", "criticalFailure", null, "bogus"])("a Strike outcome of %s does nothing (a hit only)", async (outcome) => {
    const { r, deps } = await run({}, { outcome });
    expect(r).toBeNull();
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(deps.createEffect).not.toHaveBeenCalled();
  });
  it("a criticalSuccess Strike counts as a hit", async () => {
    const { r } = await run({}, { outcome: "criticalSuccess" });
    expect(r).toEqual({ applied: true });
  });
  it.each([
    ["poison only", { target: mkTarget(["poison"]) }],
    ["no persistent", { target: mkTarget([]) }],
    ["a strike with no effects", { strike: jaws({ item: { slug: "jaws", system: { attackEffects: { value: [] } } } }) }],
    ["a strike with no item", { strike: { slug: "jaws" } }],
    ["another attack effect only", { strike: jaws({ item: { slug: "jaws", system: { attackEffects: { value: ["grab"] } } } }) }],
    ["a claw carrying drain-blood", { strike: jaws({ slug: "claw", item: { slug: "claw", system: { attackEffects: { value: ["drain-blood"] } } } }) }],
    ["a user with no Drain Blood item", { user: mkUser([]) }],
    ["a user whose Drain Blood text changed", { user: mkUser([{ ...anophilexItem(), system: { description: { value: "<p>other</p>" } } }]) }],
    ["a user with unreadable items", { user: { id: "u", name: "x", actor: {} } }],
  ])("%s: nothing", async (_n, args) => {
    const { r, deps } = await run({}, args);
    expect(r).toBeNull();
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(deps.createEffect).not.toHaveBeenCalled();
  });
  it("an empty or missing table is nothing", async () => {
    const { r } = await run({ table: [] });
    expect(r).toBeNull();
  });
  it("an unrollable save: a GM whisper, no Enfeebled, and no Quickened is invented", async () => {
    const { r, deps } = await run({ save: null });
    expect(r).toEqual({ applied: false });
    expect(deps.calls.whispers.join()).toMatch(/Fortitude/);
    expect(deps.createEffect).not.toHaveBeenCalled();
  });
  it("a failing Enfeebled application is a GM whisper and the earlier steps stand: Quickened is still created", async () => {
    const deps = makeDeps();
    deps.applyCondition = vi.fn(async () => { throw new Error("boom"); });
    const r = await resolveDrainBloodRider(combat, mkUser(), mkTarget(), jaws(), "success", deps);
    expect(r).toEqual({ applied: true });
    expect(deps.calls.whispers.join()).toMatch(/Enfeebled 1/);
    expect(deps.calls.effects).toHaveLength(1);
  });
  it("a failing Quickened effect is a GM whisper and the Enfeebled stands", async () => {
    const deps = makeDeps();
    deps.createEffect = vi.fn(async () => { throw new Error("boom"); });
    await resolveDrainBloodRider(combat, mkUser(), mkTarget(), jaws(), "success", deps);
    expect(deps.calls.conditions).toEqual([["enfeebled", 1]]);
    expect(deps.calls.whispers.join()).toMatch(/Quickened/);
  });
  it("a negated Enfeebled is reported, Quickened still created (the drink happened)", async () => {
    const { deps } = await run({ applyResult: "negated" });
    expect(deps.calls.effects).toHaveLength(1);
  });
  it("a whisper report names the result: save degree, Enfeebled, Quickened", async () => {
    const { deps } = await run({ save: "criticalFailure" });
    expect(deps.calls.whispers.join(" ")).toMatch(/Enfeebled 2/);
    expect(deps.calls.whispers.join(" ")).toMatch(/Quickened/);
  });
});

describe("drainBloodRiderHandled (the reminder suppression)", () => {
  it("true only for the item the Anophilex entry matches", () => {
    expect(drainBloodRiderHandled(anophilexItem(), TABLE)).toBe(true);
    expect(drainBloodRiderHandled({ ...anophilexItem(), system: { description: { value: "<p>x</p>" } } }, TABLE)).toBe(false);
    expect(drainBloodRiderHandled(null, TABLE)).toBe(false);
    expect(drainBloodRiderHandled(anophilexItem(), [])).toBe(false);
    // another Drain Blood ability of the family is not a rider entry
    for (const h of [HASHES.sabosan, HASHES.drainberry, HASHES.strangleroot, HASHES.fulthrethu]) {
      const it = { type: "action", name: "Drain Blood", system: structuredClone(realDrainBlood(h).item.system) };
      expect(drainBloodRiderHandled(it, TABLE), h).toBe(false);
    }
  });
});

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateGatedTable, gateFactsFromItems, consumptionPlan } from "../scripts/npc-gated-self.mjs";
import { applyGatedSelf } from "../scripts/npc-gated-self-apply.mjs";

// #1744 Task 2: the pure half of the item and coin gates: what the actor's own items say (facts), what a use
// consumes (the plan), and the order of the steps (nothing is consumed unless every earlier step holds).
const TABLE = validateGatedTable(JSON.parse(readFileSync(new URL("../data/npc-gated-self-abilities.json", import.meta.url), "utf8"))).entries;
const swig = TABLE.find((e) => e.key === "gated-self|swig-dockhand");
const silver = TABLE.find((e) => e.key === "gated-self|silver-sustenance");

const doc = (id, name, type, quantity, { slug = null, stackGroup = null } = {}) => ({ id, name, type, slug, system: { quantity, slug, stackGroup } });
const whiskey = (q = 1, id = "w1") => doc(id, "Whiskey", "consumable", q, { slug: "alcohol" });
const silverPieces = (q, id = "s1") => doc(id, "Silver Pieces", "treasure", q, { slug: "silver-pieces", stackGroup: "coins" });
const gold = (q) => doc("g1", "Gold Pieces", "treasure", q, { slug: "gold-pieces", stackGroup: "coins" });

describe("gateFactsFromItems", () => {
  it("reads items by name, slug, type and quantity, and silver pieces as coinsSp (silver stacks only)", () => {
    const f = gateFactsFromItems([whiskey(2), silverPieces(7, "s1"), silverPieces(5, "s2"), gold(3), doc("b", "Empty Bottle", "equipment", 3)]);
    expect(f.items).toContainEqual({ name: "Whiskey", slug: "alcohol", type: "consumable", quantity: 2 });
    expect(f.items).toContainEqual({ name: "Empty Bottle", slug: null, type: "equipment", quantity: 3 });
    expect(f.coinsSp).toBe(12);
  });
  it("no items is readable (no coins, no bottle); an unreadable item list is null for both", () => {
    expect(gateFactsFromItems([])).toEqual({ items: [], coinsSp: 0 });
    expect(gateFactsFromItems(null)).toEqual({ items: null, coinsSp: null });
  });
  it("a slug on the document or its system data both count; a non-numeric quantity counts as 0", () => {
    expect(gateFactsFromItems([{ id: "a", name: "x", type: "consumable", system: { slug: "alcohol", quantity: 1 } }]).items[0].slug).toBe("alcohol");
    expect(gateFactsFromItems([{ id: "a", name: "x", slug: "alcohol", type: "consumable", system: { quantity: "many" } }]).items[0].quantity).toBe(0);
  });
});

describe("consumptionPlan", () => {
  it("item gate: one bottle from a stack of 2 is a quantity update, the last one is a delete; none is null", () => {
    expect(consumptionPlan(swig, [whiskey(2)])).toEqual([{ id: "w1", quantity: 1 }]);
    expect(consumptionPlan(swig, [whiskey(1)])).toEqual([{ id: "w1", delete: true }]);
    expect(consumptionPlan(swig, [doc("e", "Empty Bottle", "equipment", 3)])).toBeNull();
    expect(consumptionPlan(swig, [])).toBeNull();
    expect(consumptionPlan(swig, null)).toBeNull();
  });
  it("coin gate: exactly 10 sp deletes the stack, a larger stack keeps the rest, several stacks are drained in order, 9 is null", () => {
    expect(consumptionPlan(silver, [silverPieces(10)])).toEqual([{ id: "s1", delete: true }]);
    expect(consumptionPlan(silver, [silverPieces(37)])).toEqual([{ id: "s1", quantity: 27 }]);
    expect(consumptionPlan(silver, [silverPieces(4, "a"), silverPieces(30, "b")])).toEqual([{ id: "a", delete: true }, { id: "b", quantity: 24 }]);
    expect(consumptionPlan(silver, [silverPieces(9)])).toBeNull();
    expect(consumptionPlan(silver, [gold(50)])).toBeNull();
  });
  it("an entry without a consuming item or coin gate has no plan", () => {
    expect(consumptionPlan(TABLE.find((e) => e.key === "gated-self|rebuild"), [whiskey()])).toBeNull();
    expect(consumptionPlan(null, [whiskey()])).toBeNull();
  });
});

describe("applyGatedSelf", () => {
  const make = (over = {}) => ({
    readFacts: vi.fn(() => gateFactsFromItems([whiskey()])),
    prepareEffect: vi.fn(async () => ({ source: true })),
    consume: vi.fn(async () => true),
    removeStale: vi.fn(async () => {}),
    createEffect: vi.fn(async () => true),
    heal: vi.fn(async () => ({ performed: true, healed: 4 })),
    ...over,
  });
  const ctx = (entry) => ({ item: { name: entry.name }, entry });

  it("Swig: re-checks the gate, prepares the effect, consumes, then creates it (that order)", async () => {
    const d = make();
    const order = [];
    for (const k of ["readFacts", "prepareEffect", "consume", "removeStale", "createEffect"]) {
      const fn = d[k];
      d[k] = vi.fn(async (...a) => { order.push(k); return fn(...a); });
    }
    const r = await applyGatedSelf(ctx(swig), d);
    expect(order).toEqual(["readFacts", "prepareEffect", "consume", "removeStale", "createEffect"]);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(r.text).toMatch(/alcohol/);
    expect(d.heal).not.toHaveBeenCalled();
  });
  it("a gate that no longer holds consumes and spends nothing", async () => {
    const d = make({ readFacts: vi.fn(() => gateFactsFromItems([])) });
    expect(await applyGatedSelf(ctx(swig), d)).toEqual({ performed: false });
    expect(d.consume).not.toHaveBeenCalled();
    expect(d.createEffect).not.toHaveBeenCalled();
  });
  it("an unreadable fact reader or one that throws is a refusal, not a throw", async () => {
    expect(await applyGatedSelf(ctx(swig), make({ readFacts: vi.fn(() => { throw new Error("x"); }) }))).toEqual({ performed: false });
    expect(await applyGatedSelf(ctx(swig), make({ readFacts: vi.fn(() => null) }))).toEqual({ performed: false });
  });
  it("an effect that will not resolve consumes nothing", async () => {
    const d = make({ prepareEffect: vi.fn(async () => null) });
    expect(await applyGatedSelf(ctx(swig), d)).toEqual({ performed: false });
    expect(d.consume).not.toHaveBeenCalled();
  });
  it("a consumption that fails (the bottle just went) creates nothing", async () => {
    const d = make({ consume: vi.fn(async () => false) });
    expect(await applyGatedSelf(ctx(swig), d)).toEqual({ performed: false });
    expect(d.createEffect).not.toHaveBeenCalled();
  });
  it("an effect creation that fails after the bottle is spent still reports performed (the action is spent) with a GM note", async () => {
    const r = await applyGatedSelf(ctx(swig), make({ createEffect: vi.fn(async () => false) }));
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/Swig/);
  });
  it("Silver Sustenance: consumes 10 sp and heals 1d6; the heal text reports what was regained", async () => {
    const d = make({ readFacts: vi.fn(() => gateFactsFromItems([silverPieces(10)])) });
    const r = await applyGatedSelf(ctx(silver), d);
    expect(d.heal).toHaveBeenCalledWith("1d6");
    expect(d.prepareEffect).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, healed: 4 });
    expect(r.text).toMatch(/10 sp/);
    expect(r.text).toMatch(/regains 4 HP/);
  });
  it("Silver Sustenance with 9 sp: refused, nothing consumed, no heal", async () => {
    const d = make({ readFacts: vi.fn(() => gateFactsFromItems([silverPieces(9)])) });
    expect(await applyGatedSelf(ctx(silver), d)).toEqual({ performed: false });
    expect(d.consume).not.toHaveBeenCalled();
    expect(d.heal).not.toHaveBeenCalled();
  });
  it("an entry with an unknown gate kind is refused outright", async () => {
    const odd = { ...TABLE.find((e) => e.key === "gated-self|rebuild"), gate: { kind: "moonlight" } };
    const d = make({ readFacts: vi.fn(() => ({ items: [], coinsSp: 0, terrainKinds: new Set(["rubble"]), roomTags: [] })) });
    expect(await applyGatedSelf(ctx(odd), d)).toEqual({ performed: false });
    expect(d.heal).not.toHaveBeenCalled();
  });
});

describe("applyGatedSelf: Task 3 entries (terrain, amounts, immunity)", () => {
  const rebuild = TABLE.find((e) => e.key === "gated-self|rebuild");
  const wallow = TABLE.find((e) => e.key === "gated-self|wallow");
  const jury = TABLE.find((e) => e.key === "gated-self|jury-rig");
  const make = (over = {}) => ({
    readFacts: vi.fn(() => ({ items: [], coinsSp: 0, terrainKinds: new Set(), roomTags: [], immune: false })),
    prepareEffect: vi.fn(async () => ({ system: { rules: [{ key: "TempHP", value: 10 }] } })),
    consume: vi.fn(async () => true), removeStale: vi.fn(async () => {}), createEffect: vi.fn(async () => true),
    heal: vi.fn(async () => ({ performed: true, healed: 20 })),
    rollTotal: vi.fn(async () => 6), grantTempHp: vi.fn(async () => {}),
    recoverPersistent: vi.fn(async () => ({ text: "flat check 15 vs DC 14: recovers" })), recordImmunity: vi.fn(async () => {}),
    ...over,
  });
  const ctx = (entry) => ({ item: { name: entry.name }, entry });
  it("Rebuild: refused without a rubble or stone kind (or with unreadable terrain), heals 8d6 with one", async () => {
    for (const terrainKinds of [new Set(["water"]), null]) {
      const d = make({ readFacts: vi.fn(() => ({ terrainKinds })) });
      expect(await applyGatedSelf(ctx(rebuild), d)).toEqual({ performed: false });
      expect(d.heal).not.toHaveBeenCalled();
    }
    const d = make({ readFacts: vi.fn(() => ({ terrainKinds: new Set(["stone"]) })) });
    expect(await applyGatedSelf(ctx(rebuild), d)).toMatchObject({ performed: true, healed: 20 });
    expect(d.heal).toHaveBeenCalledWith("8d6");
    expect(d.prepareEffect).not.toHaveBeenCalled();
  });
  it("Wallow: rolls the tier's dice, creates the effect with the total, grants the temp HP, runs the flat check with the reduction", async () => {
    const d = make({ readFacts: vi.fn(() => ({ terrainKinds: new Set(["water"]), roomTags: [] })) });
    const r = await applyGatedSelf(ctx(wallow), d);
    expect(d.rollTotal).toHaveBeenCalledWith("2d8");
    expect(d.createEffect).toHaveBeenCalledWith(expect.anything(), { badgeTotal: 6 });
    expect(d.grantTempHp).toHaveBeenCalledWith(6);
    expect(d.recoverPersistent).toHaveBeenCalledWith({ types: ["acid", "fire", "mental"], count: 1, dcReduction: 1 });
    expect(r.text).toMatch(/6 temporary HP/);
    expect(r.text).toMatch(/recovers/);
    expect(d.recordImmunity).not.toHaveBeenCalled();
  });
  it("Wallow on dry ground: 1d8 and no DC reduction; a roll that cannot be made refuses with nothing created", async () => {
    const d = make();
    await applyGatedSelf(ctx(wallow), d);
    expect(d.rollTotal).toHaveBeenCalledWith("1d8");
    expect(d.recoverPersistent.mock.calls[0][0].dcReduction).toBe(0);
    const bad = make({ rollTotal: vi.fn(async () => { throw new Error("x"); }) });
    expect(await applyGatedSelf(ctx(wallow), bad)).toEqual({ performed: false });
    expect(bad.createEffect).not.toHaveBeenCalled();
  });
  it("Wallow: an effect that failed to land grants no temp HP and no flat-check text hides the failure", async () => {
    const d = make({ createEffect: vi.fn(async () => false) });
    const r = await applyGatedSelf(ctx(wallow), d);
    expect(d.grantTempHp).not.toHaveBeenCalled();
    expect(r.gmNote).toMatch(/Wallow/);
  });
  it("Jury-Rig: the effect's own TempHP 10 is granted and the 1 hour window recorded; inside the window it is refused", async () => {
    const d = make();
    const r = await applyGatedSelf(ctx(jury), d);
    expect(r.performed).toBe(true);
    expect(d.grantTempHp).toHaveBeenCalledWith(10);
    expect(d.recordImmunity).toHaveBeenCalledWith(3600);
    const busy = make({ readFacts: vi.fn(() => ({ immune: true })) });
    expect(await applyGatedSelf(ctx(jury), busy)).toEqual({ performed: false });
    expect(busy.createEffect).not.toHaveBeenCalled();
    expect(busy.recordImmunity).not.toHaveBeenCalled();
  });
  it("Jury-Rig with a missing effect records nothing", async () => {
    const d = make({ prepareEffect: vi.fn(async () => null) });
    expect(await applyGatedSelf(ctx(jury), d)).toEqual({ performed: false });
    expect(d.recordImmunity).not.toHaveBeenCalled();
  });
});

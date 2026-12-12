import { describe, it, expect } from "vitest";
import { normalizeLoot, isEmptyLoot, addLootItem, lootSectionHtml, readLootFromForm, payoutFromLoot, lootRowFromDrop } from "../scripts/encounter-loot.mjs";

const sword = { name: "Longsword", type: "weapon", uuid: "Item.a", _id: "x1", system: { quantity: 1 } };
const potion = { name: "Healing Potion", type: "consumable", uuid: "Item.b", system: { quantity: 1 } };

describe("normalizeLoot (#1562)", () => {
  it("clamps quantities to an integer >= 1", () => {
    const l = normalizeLoot({ items: [0, -3, 2.7, "x", undefined].map((q) => ({ source: sword, quantity: q })) });
    expect(l.items.map((r) => r.quantity)).toEqual([1, 1, 2, 1, 1]);
  });
  it("drops rows with no source; junk reads as empty", () => {
    expect(normalizeLoot({ items: [{ quantity: 2 }, null, { source: "x" }] }).items).toEqual([]);
    expect(normalizeLoot(null)).toEqual({ items: [], coins: { pp: 0, gp: 0, sp: 0, cp: 0 }, includeNpcGear: false });
  });
  it("coerces coins to non-negative integers", () => {
    expect(normalizeLoot({ coins: { gp: "abc", sp: -5, cp: "7", pp: 2.9 } }).coins).toEqual({ pp: 2, gp: 0, sp: 0, cp: 7 });
  });
  it("includeNpcGear is true only for true", () => {
    expect(normalizeLoot({ includeNpcGear: "yes" }).includeNpcGear).toBe(false);
    expect(normalizeLoot({ includeNpcGear: true }).includeNpcGear).toBe(true);
  });
});

describe("isEmptyLoot", () => {
  it("is true with no items and zero coins, even with the checkbox on", () => {
    expect(isEmptyLoot({ includeNpcGear: true })).toBe(true);
    expect(isEmptyLoot(null)).toBe(true);
  });
  it("is false with an item or a coin", () => {
    expect(isEmptyLoot({ items: [{ source: sword }] })).toBe(false);
    expect(isEmptyLoot({ coins: { gp: 1 } })).toBe(false);
  });
});

describe("addLootItem", () => {
  it("merges the same item and keeps different ones apart, without mutating", () => {
    const empty = normalizeLoot();
    const once = addLootItem(empty, sword);
    const twice = addLootItem(once, sword, 2);
    expect(twice.items).toHaveLength(1);
    expect(twice.items[0].quantity).toBe(3);
    expect(once.items[0].quantity).toBe(1);
    expect(addLootItem(twice, potion).items).toHaveLength(2);
    expect(empty.items).toEqual([]);
  });
  it("keys on name and type when there is no uuid", () => {
    const a = { name: "Rope", type: "equipment" };
    expect(addLootItem(addLootItem(null, a), { ...a }).items).toHaveLength(1);
  });
});

describe("payoutFromLoot", () => {
  it("strips _id, sets the quantity, omits zero coins and does not mutate", () => {
    const loot = normalizeLoot({ items: [{ source: sword, quantity: 3 }], coins: { gp: 5 } });
    const out = payoutFromLoot(loot);
    expect(out.itemDataList).toHaveLength(1);
    expect(out.itemDataList[0]).not.toHaveProperty("_id");
    expect(out.itemDataList[0].system.quantity).toBe(3);
    expect(out.totals).toEqual({ gp: 5 });
    expect(sword._id).toBe("x1");
    expect(sword.system.quantity).toBe(1);
  });
  it("drops coin items and non-lootable types", () => {
    const coin = { name: "Gold", type: "treasure", system: { category: "coin" } };
    const coin2 = { name: "Gold", type: "treasure", system: { stackGroup: "coins" } };
    const feat = { name: "Feat", type: "feat" };
    expect(payoutFromLoot({ items: [coin, coin2, feat].map((source) => ({ source })) }).itemDataList).toEqual([]);
  });
});

describe("lootSectionHtml", () => {
  it("escapes item names and renders rows, coin inputs and the checkbox", () => {
    const html = lootSectionHtml({ loot: normalizeLoot({ items: [{ source: { ...sword, name: "<script>x</script>" }, quantity: 2 }], coins: { gp: 4 }, includeNpcGear: true }) });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('name="lootQty0" value="2"');
    expect(html).toContain('name="lootGp"');
    expect(html).toContain('name="lootIncludeGear" checked');
  });
});

describe("readLootFromForm", () => {
  const root = (vals, checked = false) => ({ querySelector: (sel) => {
    const m = sel.match(/name="([^"]+)"/);
    if (!m) return null;
    if (m[1] === "lootIncludeGear") return { checked };
    return m[1] in vals ? { value: vals[m[1]] } : null;
  } });
  it("reads coins, the checkbox and edited quantities", () => {
    const l = readLootFromForm(root({ lootGp: "12", lootSp: "abc", lootQty0: "4" }, true), [{ source: sword, quantity: 1 }]);
    expect(l.coins).toEqual({ pp: 0, gp: 12, sp: 0, cp: 0 });
    expect(l.includeNpcGear).toBe(true);
    expect(l.items[0].quantity).toBe(4);
  });
  it("keeps a row's own quantity when its input is absent", () => {
    expect(readLootFromForm(root({}), [{ source: sword, quantity: 3 }]).items[0].quantity).toBe(3);
  });
});

describe("lootRowFromDrop", () => {
  const resolveTo = (doc) => async () => doc;
  it("returns a row for a lootable Item drop, with the uuid kept and _id removed", async () => {
    const row = await lootRowFromDrop({ type: "Item", uuid: "Item.a" }, resolveTo({ toObject: () => ({ ...sword }) }));
    expect(row.quantity).toBe(1);
    expect(row.source.uuid).toBe("Item.a");
    expect(row.source).not.toHaveProperty("_id");
  });
  it("returns null, never throwing, for an Actor, a missing uuid, a coin, a non-lootable type, no document or a rejecting resolve", async () => {
    expect(await lootRowFromDrop({ type: "Actor", uuid: "Actor.a" }, resolveTo(sword))).toBeNull();
    expect(await lootRowFromDrop({ type: "Item" }, resolveTo(sword))).toBeNull();
    expect(await lootRowFromDrop(null, resolveTo(sword))).toBeNull();
    expect(await lootRowFromDrop({ type: "Item", uuid: "Item.c" }, resolveTo({ name: "Gold", type: "treasure", system: { category: "coin" } }))).toBeNull();
    expect(await lootRowFromDrop({ type: "Item", uuid: "Item.d" }, resolveTo({ name: "F", type: "feat" }))).toBeNull();
    expect(await lootRowFromDrop({ type: "Item", uuid: "Item.e" }, resolveTo(null))).toBeNull();
    expect(await lootRowFromDrop({ type: "Item", uuid: "Item.f" }, async () => { throw new Error("nope"); })).toBeNull();
  });
});

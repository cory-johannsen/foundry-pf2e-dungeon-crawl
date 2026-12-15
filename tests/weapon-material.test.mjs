import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { snapshotItem, resolveEquipmentTargets, unattendedCandidates } from "../scripts/equipment-damage.mjs";
import { isMetalItem } from "../scripts/metal-items.mjs";
import { weaponBackfill, IRON_STEEL_THIN_ROW, OTHER_METAL_MATERIAL_ROW } from "../scripts/weapon-material.mjs";
import { packWeapon, PACK_WEAPONS } from "./helpers-pack-weapon.mjs";

// #2829: pf2e 8.7.2 pack weapons carry system.hp 0/0 and hardness 0. A metal
// weapon gets the GM Core "thin iron or steel" row (Hardness 5, HP 20,
// Broken Threshold 10; Table 11-4, pg. 252) at USE time. Fixtures are the REAL
// pack items in the live (owned, prepared) shape.
const data = checkPf2eDataDir();
const available = data.ok === true;

describe.skipIf(!available)("weapon material back-fill (#2829)", () => {
  it("the real pack weapons really are 0/0 with Hardness 0 (premise)", () => {
    for (const file of Object.values(PACK_WEAPONS)) {
      const w = packWeapon(file);
      expect(w.system.hp).toMatchObject({ value: 0, max: 0 });
      expect(w.system.hardness).toBe(0);
      expect(snapshotItem({ ...w, type: "armor" })).toBeNull(); // armor/other with no HP stays rejected
    }
  });

  it("the table row is the GM Core thin iron/steel row 5 / 20 / 10", () => {
    expect(IRON_STEEL_THIN_ROW).toEqual({ hardness: 5, hp: 20, brokenThreshold: 10 });
    expect(OTHER_METAL_MATERIAL_ROW).toEqual(IRON_STEEL_THIN_ROW);
  });

  it("a held longsword and a dagger snapshot as Hardness 5, HP 20/20, BT 10", () => {
    for (const file of [PACK_WEAPONS.longsword, PACK_WEAPONS.dagger]) {
      const snap = snapshotItem(packWeapon(file));
      expect(snap).toMatchObject({ hp: 20, max: 20, hardness: 5, brokenThreshold: 10, broken: false, destroyed: false });
      expect(snap.backfill).toEqual({ max: 20, hardness: 5 });
    }
  });

  it("the pack's silver dagger uses the same row (RECORDED ASSUMPTION)", () => {
    const w = packWeapon(PACK_WEAPONS.silverDagger);
    expect(w.system.material.type).toBe("silver");
    expect(snapshotItem(w)).toMatchObject({ hp: 20, max: 20, hardness: 5, brokenThreshold: 10 });
  });

  it("a club and a whip (wood / leather) are not snapshotted", () => {
    expect(snapshotItem(packWeapon(PACK_WEAPONS.club))).toBeNull();
    expect(snapshotItem(packWeapon(PACK_WEAPONS.whip))).toBeNull();
  });

  // GM Core Material Statistics: "If an object consists of more than one
  // material, the GM typically uses the statistics for the strongest material
  // involved" -- a metal head makes a spear, halberd or maul a metal weapon.
  it("composite weapons with a metal head take the 5 / 20 / 10 row by the strongest-material default", () => {
    for (const file of ["halberd", "spear", "maul", "javelin", "trident", "glaive"]) {
      expect(snapshotItem(packWeapon(file)), file).toMatchObject({ hp: 20, max: 20, hardness: 5, brokenThreshold: 10 });
    }
  });

  it("wood, leather and string weapons stay non-targets", () => {
    for (const file of ["club", "whip", "shortbow", "longbow", "staff", "sling", "greatclub"]) {
      expect(snapshotItem(packWeapon(file)), file).toBeNull();
    }
  });

  it("an unknown material is not a target (fail closed)", () => {
    const mystery = packWeapon("club", { name: "Mystery", material: { type: "mystery-ore", grade: "low" } });
    mystery.system.baseItem = "no-such-weapon";
    expect(snapshotItem(mystery)).toBeNull();
    const nothing = packWeapon("club");
    nothing.system.baseItem = null;
    expect(snapshotItem(nothing)).toBeNull();
  });

  it("a wooden material on an unlisted base item is not a target", () => {
    const w = packWeapon("club", { material: { type: "duskwood", grade: "standard" } });
    w.system.baseItem = "no-such-weapon";
    expect(snapshotItem(w)).toBeNull();
  });

  it("Shoddy halves HP and Broken Threshold (Player Core: 20 / 10 -> 10 / 5)", () => {
    const snap = snapshotItem(packWeapon(PACK_WEAPONS.longsword, { shoddy: true }));
    expect(snap).toMatchObject({ hp: 10, max: 10, brokenThreshold: 5, hardness: 5 });
    expect(snap.backfill).toEqual({ max: 10, hardness: 5 });
  });

  it("runes change nothing", () => {
    const w = packWeapon(PACK_WEAPONS.longsword);
    w.system.runes = { potency: 3, striking: 3, property: ["flaming", "keen"] };
    expect(snapshotItem(w)).toMatchObject({ hp: 20, max: 20, hardness: 5, brokenThreshold: 10 });
  });

  it("a weapon that already has real HP keeps it (no back-fill)", () => {
    const w = packWeapon(PACK_WEAPONS.longsword);
    w.system.hp = { value: 7, max: 30, brokenThreshold: 15 };
    w.system.hardness = 9;
    const snap = snapshotItem(w);
    expect(snap).toMatchObject({ hp: 7, max: 30, hardness: 9, brokenThreshold: 15 });
    expect(snap.backfill).toBeUndefined();
  });

  it("a back-filled weapon that was persisted (max 20) is then read as plain real HP", async () => {
    const w = packWeapon(PACK_WEAPONS.longsword);
    await w.update({ "system.hp.value": 13, "system.hp.max": 20, "system.hardness": 5 });
    const snap = snapshotItem(w);
    expect(snap).toMatchObject({ hp: 13, max: 20, hardness: 5, brokenThreshold: 10 });
    expect(snap.backfill).toBeUndefined();
  });

  it("weaponBackfill rejects non-weapons", () => {
    const armor = packWeapon(PACK_WEAPONS.longsword);
    armor.type = "armor";
    expect(weaponBackfill(armor)).toBeNull();
    expect(weaponBackfill(null)).toBeNull();
  });
});

describe.skipIf(!available)("back-filled weapons in targeting (#2829)", () => {
  it("a held longsword is a weapon candidate; a stowed or carried one is not", () => {
    const held = packWeapon("longsword", { name: "Held" });
    const stowed = packWeapon("dagger", { carryType: "stowed", handsHeld: 0, name: "Stowed" });
    const carried = packWeapon("dagger", { carryType: "worn", handsHeld: 0, name: "Worn" });
    const out = resolveEquipmentTargets({ items: [held, stowed] });
    expect(out.map((c) => [c.role, c.snapshot.live.name])).toEqual([["weapon", "Held"]]);
    // a worn metal weapon (a sheathed blade worn on the belt) is "other", not stowed
    expect(resolveEquipmentTargets({ items: [carried] }).map((c) => c.role)).toEqual(["other"]);
  });

  it("an unattended metal weapon on a loot actor is a candidate; a club is not", () => {
    const sword = packWeapon("longsword", { carryType: "carried", handsHeld: 0, name: "Loot Sword" });
    const club = packWeapon("club", { carryType: "carried", handsHeld: 0, name: "Loot Club" });
    const out = unattendedCandidates([{ type: "loot", items: [sword, club] }], { isMetal: isMetalItem });
    expect(out.map((c) => c.snapshot.live.name)).toEqual(["Loot Sword"]);
    expect(out[0].snapshot).toMatchObject({ hp: 20, hardness: 5 });
  });
});

// Every weapon base item in the pinned pf2e pack must be classified in the
// reviewed fixture, so a new weapon fails loudly instead of silently being a
// non-target (or a target).
describe.skipIf(!available)("every pack weapon base item is classified (#2829)", () => {
  const review = JSON.parse(readFileSync(new URL("./fixtures/metal-base-items-review.json", import.meta.url), "utf8"));
  const rows = new Map(review.rows.filter((r) => r.type === "weapon").map((r) => [r.slug, r]));
  const packBases = new Set();
  const dir = join(data.packsDir, "equipment");
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    const json = JSON.parse(readFileSync(join(dir, f), "utf8"));
    if (json?.type === "weapon" && json.system?.baseItem) packBases.add(json.system.baseItem);
  }
  it("finds a plausible number of weapon base items", () => {
    expect(packBases.size).toBeGreaterThan(250);
  });
  it("each has a review row, and the module agrees with it", () => {
    const unclassified = [...packBases].filter((b) => !rows.has(b));
    expect(unclassified).toEqual([]);
    for (const base of packBases) {
      const w = { type: "weapon", system: { baseItem: base, hp: { value: 0, max: 0 }, material: { type: null }, traits: { otherTags: [] } } };
      expect(Boolean(weaponBackfill(w)), base).toBe(rows.get(base).metal);
    }
  });
});

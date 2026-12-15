import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { isMetalItem, METAL_BASE_ITEMS } from "../scripts/metal-items.mjs";

const item = (baseItem, type = null) => ({ system: { baseItem, material: { type } } });

describe("isMetalItem (#979)", () => {
  it("recognizes metal armor by its base item even with no material set (baseItem checked first)", () => {
    expect(isMetalItem(item("chain-mail"))).toBe(true);
    expect(isMetalItem(item("full-plate"))).toBe(true);
    expect(isMetalItem(item("steel-shield"))).toBe(true);
  });
  it("recognizes non-metal armor and shields by base item", () => {
    for (const base of ["leather-armor", "padded-armor", "hide-armor", "wooden-shield", "explorers-clothing"]) {
      expect(isMetalItem(item(base))).toBe(false);
    }
  });
  it("lets a listed metal base item win over a contradicting material (order: baseItem, then material)", () => {
    expect(isMetalItem(item("chain-mail", "duskwood"))).toBe(true);
  });
  it("falls back to an explicit material.type when the base item is unlisted", () => {
    expect(isMetalItem(item("custom-garb", "steel"))).toBe(true);
    expect(isMetalItem(item("custom-garb", "cold-iron"))).toBe(true);
    expect(isMetalItem(item("custom-garb", "adamantine"))).toBe(true);
    expect(isMetalItem(item("custom-garb", "duskwood"))).toBe(false);
    expect(isMetalItem(item("custom-garb", "dragonhide"))).toBe(false);
  });
  it("treats a specific item with no base item and no material as not metal", () => {
    expect(isMetalItem({ system: { baseItem: null, material: { type: null } } })).toBe(false);
    expect(isMetalItem(null)).toBe(false);
  });
  it("classifies every reviewed base item as metal", () => {
    for (const base of METAL_BASE_ITEMS) expect(isMetalItem(item(base))).toBe(true);
  });
});

describe("metal base-item review fixture (#1051)", () => {
  const review = JSON.parse(readFileSync(new URL("./fixtures/metal-base-items-review.json", import.meta.url), "utf8"));
  it("every table entry has a metal:true review row", () => {
    const metalRows = new Set(review.rows.filter((r) => r.metal).map((r) => r.slug));
    for (const base of METAL_BASE_ITEMS) expect(metalRows.has(base), base).toBe(true);
  });
  it("every metal:false review row is absent from the table", () => {
    for (const r of review.rows.filter((r) => !r.metal)) expect(METAL_BASE_ITEMS.has(r.slug), r.slug).toBe(false);
  });
  it("every metal:true row is in the table and has a reason", () => {
    for (const r of review.rows.filter((r) => r.metal)) {
      expect(METAL_BASE_ITEMS.has(r.slug), r.slug).toBe(true);
      expect(r.reason.length).toBeGreaterThan(0);
    }
  });
  it("classifies weapons: blades and metal-headed arms (incl. spears and polearms, #2829) metal; bows, staves, clubs not", () => {
    for (const b of ["longsword", "dagger", "battle-axe", "warhammer", "mace", "gauntlet", "spear", "halberd", "maul", "javelin", "trident"]) expect(isMetalItem(item(b)), b).toBe(true);
    for (const b of ["longbow", "club", "staff", "sling", "whip", "greatclub", "flintlock-pistol"]) expect(isMetalItem(item(b)), b).toBe(false);
  });
  // Written after the code (#2829 strongest-material review): every weapon row cites its source.
  it("every weapon row cites the pack description; new metal rows name the strongest-material rule; unknowns fail closed", () => {
    expect(review.reviewedAgainst).toContain("8.7.2");
    for (const r of review.rows.filter((r) => r.type === "weapon")) {
      if (/^(E|F): pack description/.test(r.reason)) {
        expect(r.metal, r.slug).toBe(true);
        expect(r.reason, r.slug).toContain("strongest-material");
      }
      if (r.reason.startsWith("unknown:")) expect(r.metal, r.slug).toBe(false);
    }
  });
  // Table-wide guard (#2829, written after the code): the weapons that were metal before the
  // strongest-material review are frozen here; every weapon row that flipped to metal since must
  // cite 'E:' (the 8.7.2 pack text names the metal part) or 'F:' (a family variant of a cited
  // parent), and an 'F:' row must name a `parent` slug whose own row is metal and whose chain ends
  // at an 'E:' row or at a pre-review metal weapon, so no row can slip in without a cited source.
  const PRE_2829_METAL_WEAPONS = new Set(["adze","aldori-dueling-sword","asp-coil","bastard-sword","battle-axe","bladed-gauntlet","bladesweeper","boarding-axe","butchering-axe","butterfly-sword","buugeng","chain-sword","chakram","clan-dagger","claw-blade","corset-knife","dagger","dandpatta","dogslicer","dwarven-war-axe","earthbreaker","elven-curve-blade","falcata","falchion","flail","flyssa","gauntlet","gladius","gnome-hooked-hammer","greataxe","greatpick","greatsword","hand-adze","hatchet","hook-sword","jiu-huan-dao","kalis","kama","karambit","katana","katar","khopesh","knuckle-duster","kris","kukri","kusarigama","light-hammer","light-mace","light-pick","lion-scythe","liuyedao","long-hammer","longsword","mace","machete","main-gauche","mambele","morningstar","nodachi","orc-knuckle-dagger","orc-necksplitter","orc-skewermaul","palstave","panabas","pick","piranha-kiss","rapier","rhoka-sword","sai","sawtooth-saber","scimitar","scizore","shears","shield-boss","shield-spikes","shortsword","shuriken","sickle","sickle-saber","spiked-chain","spiked-gauntlet","spiral-rapier","starknife","talwar","tekko-kagi","temple-sword","tengu-gale-blade","throwing-knife","tri-bladed-katar","visap","wakizashi","war-flail","war-razor","warhammer","zulfikar"]);
  it("every weapon row that flipped to metal cites E: or F:, and every F: row chains to a cited metal parent", () => {
    const rows = review.rows.filter((r) => r.type === "weapon");
    const bySlug = new Map(rows.map((r) => [r.slug, r]));
    const resolves = (slug, seen = new Set()) => {
      if (seen.has(slug)) return false;
      seen.add(slug);
      const row = bySlug.get(slug);
      if (!row || row.metal !== true) return false;
      if (PRE_2829_METAL_WEAPONS.has(slug) || row.reason.startsWith("E:")) return true;
      return row.reason.startsWith("F:") && !!row.parent && resolves(row.parent, seen);
    };
    for (const r of rows) {
      const flipped = r.metal === true && !PRE_2829_METAL_WEAPONS.has(r.slug);
      if (flipped) expect(r.reason, r.slug).toMatch(/^(E|F): /);
      if (/^(E|F): /.test(r.reason)) expect(flipped && r.metal, r.slug).toBe(true);
      if (r.reason.startsWith("F:")) {
        expect(r.parent, r.slug + " names a parent").toBeTruthy();
        expect(resolves(r.parent), r.slug + " parent " + r.parent + " chains to an E: or pre-review metal row").toBe(true);
      } else {
        expect(r.parent, r.slug + " is not an F: row").toBeUndefined();
      }
    }
    expect(rows.filter((r) => r.reason.startsWith("E:")).length + rows.filter((r) => r.reason.startsWith("F:")).length).toBe(80);
  });
});

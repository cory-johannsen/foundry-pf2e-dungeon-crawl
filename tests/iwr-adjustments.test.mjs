import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { describe, it, expect, vi } from "vitest";
import {
  adjustmentsFor,
  summarize,
  getTimedAdjustments,
  addTimedAdjustment,
  pruneTimedAdjustments,
  AURA_ADJUSTMENT_SOURCES,
  parseErosionAura,
  gapSquares,
} from "../scripts/iwr-adjustments.mjs";
import * as riders from "../scripts/strike-equipment-riders.mjs";

const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const packAura = (rel) => JSON.parse(readFileSync(`${data.packsDir}/${rel}.json`, "utf8")).items.find((i) => i.name === "Erosion Aura").system.description.value;
const YIG_HTML = packAura("vaultlines-bestiary/chapter-9-rotten-to-the-core/avatar-of-yig");

// Real Monster Core text (Guthallath's Erosion Aura).
const HTML =
  "<p>120 feet.</p>\n<p>The guthallath erodes away the physical integrity of all around it. Creatures and objects in the emanation other than the guthallath have their Hardness and resistances reduced by 10.</p>\n<p>At the start of their turn, a creature in the erosion aura's area takes @Damage[6d6[bludgeoning]] damage with a @Check[fortitude|dc:39|basic] save.</p>";

const tokenAt = (x, y = 0) => ({ x, y, width: 1, height: 1 });
const combatOf = (combatants) => ({ scene: { grid: { size: 100, distance: 5 } }, combatants });
const bearer = (x, { id = "guth", defeated = false, html = HTML } = {}) => ({
  id,
  isDefeated: defeated,
  token: tokenAt(x),
  actor: { itemTypes: { action: [{ name: "Erosion Aura", system: { description: { value: html } } }] } },
});
const target = (x) => ({ id: "pc", token: { ...tokenAt(x), id: "tok-pc" }, actor: { id: "act-pc" } });

describe("adjustmentsFor aura sources (#1052)", () => {
  it("applies inside the radius and not one square beyond", () => {
    expect(summarize(adjustmentsFor(combatOf([bearer(0)]), target(24 * 100)), "resistanceReduction")).toBe(10);
    expect(adjustmentsFor(combatOf([bearer(0)]), target(25 * 100))).toEqual([]);
  });
  it("excludes the bearer from its own aura", () => {
    const b = bearer(0);
    expect(adjustmentsFor(combatOf([b]), b)).toEqual([]);
  });
  it("gives nothing for a defeated bearer", () => {
    expect(adjustmentsFor(combatOf([bearer(0, { defeated: true })]), target(100))).toEqual([]);
  });
  it("counts two Erosion Auras once but sums different stack keys", () => {
    const combat = combatOf([bearer(0), bearer(200, { id: "guth2" })]);
    expect(summarize(adjustmentsFor(combat, target(100)), "resistanceReduction")).toBe(10);
    expect(summarize(adjustmentsFor(combat, target(100)), "hardnessReduction")).toBe(10);
    const timed = [{ targetTokenId: "tok-pc", expiresAtWorldTime: 500, adjustment: { source: "Curse", stackKey: "curse", kind: "resistanceReduction", amount: 5, types: "all" } }];
    expect(summarize(adjustmentsFor(combat, target(100), { timed, worldTime: 0 }), "resistanceReduction")).toBe(15);
  });
  it("drops an expired timed adjustment and matches by actor id too", () => {
    const adj = { source: "Curse", stackKey: "curse", kind: "resistanceReduction", amount: 5, types: "all" };
    const timed = [
      { targetTokenId: "tok-pc", expiresAtWorldTime: 100, adjustment: adj },
      { targetActorId: "act-pc", expiresAtWorldTime: 900, adjustment: { ...adj, stackKey: "b" } },
    ];
    expect(adjustmentsFor(combatOf([]), target(0), { timed, worldTime: 100 })).toHaveLength(1);
    expect(adjustmentsFor(combatOf([]), target(0), { timed, worldTime: 50 })).toHaveLength(2);
  });
  it("#3636: the reduction is the aura text's own number: Guthallath 10, Avatar of Yig 15 (real pack texts), resistance and Hardness alike", () => {
    const guth = adjustmentsFor(combatOf([bearer(0)]), target(100));
    expect([summarize(guth, "resistanceReduction"), summarize(guth, "hardnessReduction")]).toEqual([10, 10]);
    const yig = adjustmentsFor(combatOf([bearer(0, { id: "yig", html: YIG_HTML })]), target(100));
    expect([summarize(yig, "resistanceReduction"), summarize(yig, "hardnessReduction")]).toEqual([15, 15]);
  });
  it("#3636: no hard-coded Erosion reduction constant is exported any more (nothing can default to 10)", async () => {
    const mod = await import("../scripts/iwr-adjustments.mjs");
    const riders = await import("../scripts/strike-equipment-riders.mjs");
    for (const m of [mod, riders]) expect(Object.keys(m).filter((k) => /^EROSION_AURA_.*REDUCTION$/.test(k))).toEqual([]);
  });
  it("#3636: an aura text with no readable `reduced by N` applies NO reduction (never a default of 10)", () => {
    for (const html of [HTML.replace("reduced by 10", "reduced"), HTML.replace("reduced by 10", "reduced by ten"), HTML.replace("reduced by 10", "reduced by 10 and reduced by 5"), HTML.replace("Hardness and resistances reduced by 10", "Hardness reduced by 10")]) {
      expect(adjustmentsFor(combatOf([bearer(0, { html })]), target(100)), html.slice(160, 260)).toEqual([]);
    }
  });
  it("gives no adjustments for an unparseable Erosion Aura", () => {
    expect(adjustmentsFor(combatOf([bearer(0, { html: "<p>120 feet.</p><p>Other.</p>" })]), target(100))).toEqual([]);
    expect(AURA_ADJUSTMENT_SOURCES["Erosion Aura"]({ system: { description: { value: "" } } })).toBeNull();
  });
});

describe("summarize (#1052)", () => {
  const fire = { source: "A", stackKey: "a", kind: "resistanceReduction", amount: 4, types: ["fire"] };
  const cold = { source: "B", stackKey: "b", kind: "resistanceReduction", amount: 6, types: ["cold"] };
  const all = { source: "C", stackKey: "c", kind: "resistanceReduction", amount: 1, types: "all", appliesTo: "objects" };
  it("filters by type", () => {
    expect(summarize([fire, cold], "resistanceReduction", { type: "fire" })).toBe(4);
    expect(summarize([fire, cold], "resistanceReduction", { type: "acid" })).toBe(0);
    expect(summarize([fire, cold, all], "resistanceReduction", { type: "cold" })).toBe(7);
  });
  it("filters by target kind", () => {
    expect(summarize([all], "resistanceReduction", { targetKind: "creatures" })).toBe(0);
    expect(summarize([all], "resistanceReduction", { targetKind: "objects" })).toBe(1);
  });
});

describe("timed adjustment flag (#1052)", () => {
  it("adds and prunes through the combat flag", async () => {
    const store = {};
    const combat = {
      getFlag: (m, k) => store[`${m}.${k}`],
      setFlag: vi.fn(async (m, k, v) => (store[`${m}.${k}`] = v)),
    };
    expect(getTimedAdjustments(combat)).toEqual([]);
    await addTimedAdjustment(combat, { expiresAtWorldTime: 10, adjustment: {} });
    await addTimedAdjustment(combat, { expiresAtWorldTime: 99, adjustment: {} });
    await pruneTimedAdjustments(combat, 50);
    expect(getTimedAdjustments(combat)).toHaveLength(1);
  });
});

describe("re-exports (#1052)", () => {
  it("strike-equipment-riders still exports the moved functions", () => {
    expect(riders.parseErosionAura).toBe(parseErosionAura);
    expect(riders.EROSION_AURA).toBe("Erosion Aura");
    expect(gapSquares(tokenAt(0), tokenAt(300), 100)).toBe(3);
  });
});

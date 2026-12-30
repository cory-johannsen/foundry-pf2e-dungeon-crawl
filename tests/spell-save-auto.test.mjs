// #4259: the pure rules: the stamp a player's save-spell card gets, who the acting client rolls for, and the area descriptor. Live shapes: spell.system.defense.save = { statistic, basic }, combatants with actor.saves.
import { describe, it, expect } from "vitest";
import { buildSpellSaveStamp, aiSaveTargets, areaFor } from "../scripts/spell-save-auto.mjs";

const spell = (over = {}) => ({ name: "Made-Up Frost", system: { defense: { save: { statistic: "fortitude", basic: true } }, ...over }, spellcasting: { statistic: { dc: { value: 22 } } } });
const combat = { id: "cmb", round: 3, scene: { grid: { size: 100 } } };
const caster = { id: "cc" };
const tgt = (id, over = {}) => ({ id, isDefeated: false, actor: { saves: { fortitude: {}, reflex: {}, will: {} } }, ...over });

describe("buildSpellSaveStamp", () => {
  it("a Frostbite-shaped fixture: combat, caster, round, targets, dc, save, basic", () => {
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1"), tgt("t2")], spell: spell(), dc: 22 })).toEqual({ combatId: "cmb", casterId: "cc", round: 3, targetIds: ["t1", "t2"], dc: 22, save: "fortitude", basic: true, areaShape: null });
  });
  it("an area spell carries its shape; a non-basic save says so", () => {
    const s = spell({ area: { type: "cone", value: 15 }, defense: { save: { statistic: "reflex" } } });
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1")], spell: s, dc: 20 })).toMatchObject({ areaShape: "cone", save: "reflex", basic: false });
  });
  it("null with no save, with no targets, with a non-number DC, with an unknown save slug", () => {
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1")], spell: { system: {} }, dc: 20 })).toBeNull();
    expect(buildSpellSaveStamp({ combat, caster, targets: [], spell: spell(), dc: 20 })).toBeNull();
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1")], spell: spell(), dc: NaN })).toBeNull();
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1")], spell: spell({ defense: { save: { statistic: "luck" } } }), dc: 20 })).toBeNull();
    expect(buildSpellSaveStamp({})).toBeNull();
  });
  it("a repeated target is listed once", () => {
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1"), tgt("t1")], spell: spell(), dc: 20 }).targetIds).toEqual(["t1"]);
  });
});

describe("aiSaveTargets", () => {
  const stamp = { casterId: "cc", targetIds: ["ai", "pc", "dead", "cc", "done", "nosave", "gone"], save: "fortitude" };
  const members = [tgt("ai"), tgt("pc"), tgt("dead", { isDefeated: true }), tgt("cc"), tgt("done"), tgt("nosave", { actor: { saves: {} } })];
  const isAi = (c) => c.id !== "pc";
  it("keeps only living, non-caster, AI, rolling-capable, not-yet-rolled targets that exist", () => {
    expect(aiSaveTargets({ combatants: members }, stamp, { isAi, alreadyRolled: ["done"] }).map((c) => c.id)).toEqual(["ai"]);
  });
  it("reads a Collection-like combatants.contents too", () => {
    expect(aiSaveTargets({ combatants: { contents: members } }, stamp, { isAi, alreadyRolled: [] }).map((c) => c.id)).toEqual(["ai", "done"]);
  });
  it("no stamp or no isAi gives nothing", () => {
    expect(aiSaveTargets({ combatants: members }, null, { isAi })).toEqual([]);
    expect(aiSaveTargets({ combatants: members }, stamp, {})).toEqual([]);
  });
});

describe("areaFor", () => {
  const c = { token: { x: 300, y: 200 } };
  it("a cone, line or emanation starts at the caster's cell", () => {
    for (const shape of ["cone", "line", "emanation"]) expect(areaFor(combat, c, shape)).toEqual({ origin: { gx: 3, gy: 2 }, shape });
  });
  it("a burst (centre unknown), an unknown shape or no token position gives undefined", () => {
    expect(areaFor(combat, c, "burst")).toBeUndefined();
    expect(areaFor(combat, c, "wall")).toBeUndefined();
    expect(areaFor(combat, { token: {} }, "cone")).toBeUndefined();
    expect(areaFor(combat, null, "cone")).toBeUndefined();
  });
});

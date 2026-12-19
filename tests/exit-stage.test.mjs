import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { EXIT_STAGE_PIN, isExitStageItem, chooseBrokenMask, executeExitStage } from "../scripts/exit-stage.mjs";
import { MASK_NAMES } from "../scripts/change-characters-logic.mjs";

// #2458: the pinned item, the mask rule and the executor (collaborators injected).
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/exit-stage-slice.json", import.meta.url), "utf8"));
const real = () => structuredClone(SLICE.item);
const [BEAST, GENERAL, GRANDMOTHER, HERMIT] = MASK_NAMES;
const rec = (o = {}) => ({ worn: null, wornThisCycle: [], broken: [], uses: {}, slots: {}, ...o });

describe("isExitStageItem", () => {
  it("accepts the real pack item (hash pin)", () => {
    expect(EXIT_STAGE_PIN.descriptionHash).toBe("1f0d8cb8e4e01f");
    expect(isExitStageItem(real())).toBe(true);
  });
  it("rejects a changed text, a wrong type and a non-reaction", () => {
    const changed = real(); changed.system.description.value += "<p>Also heals.</p>";
    expect(isExitStageItem(changed)).toBe(false);
    const passive = real(); passive.system.actionType.value = "passive";
    expect(isExitStageItem(passive)).toBe(false);
    const spell = real(); spell.type = "spell";
    expect(isExitStageItem(spell)).toBe(false);
    expect(isExitStageItem(null)).toBe(false);
  });
});

describe("chooseBrokenMask: the owner-approved order", () => {
  const held = [BEAST, GENERAL, GRANDMOTHER, HERMIT];
  it("1: an unbroken mask removed this cycle (not the worn one) comes first", () => {
    expect(chooseBrokenMask(rec({ worn: BEAST, wornThisCycle: [HERMIT, GENERAL] }), held)).toBe(GENERAL); // MASK_NAMES order breaks the tie
  });
  it("a removed-this-cycle mask that is already broken is skipped", () => {
    expect(chooseBrokenMask(rec({ worn: BEAST, wornThisCycle: [GENERAL, HERMIT], broken: [GENERAL] }), held)).toBe(HERMIT);
  });
  it("2: with none removed, another unbroken held mask it is not wearing", () => {
    expect(chooseBrokenMask(rec({ worn: BEAST }), held)).toBe(GENERAL);
    expect(chooseBrokenMask(rec({ worn: GENERAL, broken: [BEAST] }), held)).toBe(GRANDMOTHER);
  });
  it("3: the worn mask only when nothing else is left", () => {
    expect(chooseBrokenMask(rec({ worn: BEAST, broken: [GENERAL, GRANDMOTHER, HERMIT] }), held)).toBe(BEAST);
  });
  it("never the worn mask while another is available (mutation: worn first)", () => {
    expect(chooseBrokenMask(rec({ worn: GENERAL, wornThisCycle: [] }), [GENERAL, BEAST])).toBe(BEAST);
  });
  it("null when every mask it holds is broken, and for the plain Taljjae holding none", () => {
    expect(chooseBrokenMask(rec({ worn: BEAST, broken: held }), held)).toBeNull();
    expect(chooseBrokenMask(rec(), [])).toBeNull();
  });
  it("the plain Taljjae (no worn mask) breaks an unbroken mask it holds", () => {
    expect(chooseBrokenMask(rec(), [GRANDMOTHER, HERMIT])).toBe(GRANDMOTHER);
  });
  it("ignores names that are not masks", () => {
    expect(chooseBrokenMask(rec({ worn: BEAST }), ["Cloak", GENERAL])).toBe(GENERAL);
  });
});

function setup({ record = rec({ worn: BEAST }), masks = [BEAST, GENERAL], dest = { gx: 7, gy: 2 }, moved = true } = {}) {
  const actor = { update: vi.fn(async () => {}), increaseCondition: vi.fn(async () => {}), name: "Taljjae", items: masks.map((name) => ({ type: "equipment", name })) };
  const reactor = { id: "t", name: "Taljjae", actor, token: { x: 0, y: 0 } };
  const core = {
    planDestination: vi.fn(() => dest),
    teleport: vi.fn(async () => moved),
    readRecord: vi.fn(() => record),
    markMaskBroken: vi.fn(async () => {}),
    postCard: vi.fn(async () => {}),
    gmNote: vi.fn(async () => {}),
  };
  return { actor, reactor, core, combat: { round: 1 } };
}

describe("executeExitStage", () => {
  it("keeps 1 HP with no Wounded, teleports to the planned cell, breaks one mask once, and cancels the defeat", async () => {
    const s = setup();
    const out = await executeExitStage(s.combat, s.reactor, real(), s.core);
    expect(out).toEqual({ cancelled: true });
    expect(s.actor.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 1 });
    expect(s.actor.increaseCondition).not.toHaveBeenCalled();
    expect(s.core.planDestination).toHaveBeenCalledWith(s.combat, s.reactor, 6);
    expect(s.core.teleport).toHaveBeenCalledWith(s.combat, s.reactor, { gx: 7, gy: 2 });
    expect(s.core.markMaskBroken).toHaveBeenCalledTimes(1);
    expect(s.core.markMaskBroken).toHaveBeenCalledWith(s.actor, GENERAL);
    expect(s.core.postCard).toHaveBeenCalledTimes(1);
    expect(s.core.postCard.mock.calls[0][0]).toContain("Taljjae's Mask (The General)");
    expect(s.core.gmNote).not.toHaveBeenCalled();
  });
  it("no free square: still 1 HP and the mask breaks, with one GM note that it could not move", async () => {
    const s = setup({ dest: null });
    const out = await executeExitStage(s.combat, s.reactor, real(), s.core);
    expect(out).toEqual({ cancelled: true });
    expect(s.core.teleport).not.toHaveBeenCalled();
    expect(s.actor.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 1 });
    expect(s.core.markMaskBroken).toHaveBeenCalledWith(s.actor, GENERAL);
    expect(s.core.gmNote).toHaveBeenCalledTimes(1);
  });
  it("a teleport that fails to arrive is a GM note too", async () => {
    const s = setup({ moved: false });
    await executeExitStage(s.combat, s.reactor, real(), s.core);
    expect(s.core.gmNote).toHaveBeenCalledTimes(1);
    expect(s.core.markMaskBroken).toHaveBeenCalledTimes(1);
  });
  it("neither a square nor a mask: two GM notes, still 1 HP", async () => {
    const s = setup({ dest: null, masks: [], record: rec() });
    await executeExitStage(s.combat, s.reactor, real(), s.core);
    expect(s.core.gmNote).toHaveBeenCalledTimes(2);
    expect(s.actor.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 1 });
  });
  it("every mask already broken: HP and teleport only, plus a GM note", async () => {
    const s = setup({ record: rec({ worn: BEAST, broken: [BEAST, GENERAL] }) });
    await executeExitStage(s.combat, s.reactor, real(), s.core);
    expect(s.core.markMaskBroken).not.toHaveBeenCalled();
    expect(s.core.teleport).toHaveBeenCalledTimes(1);
    expect(s.core.gmNote).toHaveBeenCalledTimes(1);
  });
  it("the plain Taljjae holding no mask: nothing breaks, a GM note", async () => {
    const s = setup({ record: rec(), masks: [] });
    await executeExitStage(s.combat, s.reactor, real(), s.core);
    expect(s.core.markMaskBroken).not.toHaveBeenCalled();
    expect(s.core.gmNote).toHaveBeenCalledTimes(1);
  });
});

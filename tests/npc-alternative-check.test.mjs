import { describe, it, expect, vi, beforeEach } from "vitest";
import { pickAlternativeCheck } from "../scripts/npc-ability-parse.mjs";
import { rollNpcAbilitySaveDetailed, rollNpcAbilitySave } from "../scripts/dungeon-combat.mjs";

// #1608: a creature rolls the better of its Reflex save and Acrobatics check.

describe("pickAlternativeCheck", () => {
  it("picks the higher modifier", () => {
    expect(pickAlternativeCheck({ reflexMod: 7, skillMod: 9 })).toBe("skill");
    expect(pickAlternativeCheck({ reflexMod: 9, skillMod: 7 })).toBe("reflex");
  });
  it("a tie goes to Reflex", () => {
    expect(pickAlternativeCheck({ reflexMod: 8, skillMod: 8 })).toBe("reflex");
  });
  it("non-finite modifiers fall back to Reflex", () => {
    expect(pickAlternativeCheck({ reflexMod: NaN, skillMod: 9 })).toBe("reflex");
    expect(pickAlternativeCheck({ reflexMod: 5, skillMod: undefined })).toBe("reflex");
    expect(pickAlternativeCheck({})).toBe("reflex");
  });
});

const stat = (mod, degreeOfSuccess = 2) => ({ mod, roll: vi.fn(async () => ({ degreeOfSuccess, total: 20 })) });
const target = (reflex, acrobatics) => ({
  id: "t",
  name: "Target",
  actor: { saves: reflex ? { reflex } : {}, skills: acrobatics ? { acrobatics } : {} },
});
const combatant = { id: "d", actor: { id: "dragon" }, combat: null };
const descriptor = (extra = {}) => ({
  save: "reflex",
  dc: 15,
  traits: [],
  rollOptions: [],
  alternativeCheck: { save: "reflex", skill: "acrobatics", dc: 15 },
  ...extra,
});
const item = { id: "i", name: "Shape Ice" };

beforeEach(() => {
  globalThis.CONFIG = { PF2E: { actionTraits: {} } };
  globalThis.game = { messages: { contents: [] }, time: { worldTime: 0 } };
});

describe("rollNpcAbilitySaveDetailed with alternativeCheck", () => {
  it("rolls Acrobatics when its modifier is higher", async () => {
    const reflex = stat(7);
    const acro = stat(9);
    const r = await rollNpcAbilitySaveDetailed(combatant, target(reflex, acro), item, descriptor());
    expect(acro.roll).toHaveBeenCalledTimes(1);
    expect(reflex.roll).not.toHaveBeenCalled();
    const args = acro.roll.mock.calls[0][0];
    expect(args.dc).toEqual({ value: 15 });
    expect(args.origin).toBe(combatant.actor);
    expect(args.item).toBe(item);
    expect(r).toMatchObject({ outcome: "success", rolled: "acrobatics", reflexMod: 7, skillMod: 9 });
  });
  it("rolls Reflex when higher, and on a tie", async () => {
    for (const acroMod of [5, 7]) {
      const reflex = stat(7);
      const acro = stat(acroMod);
      const r = await rollNpcAbilitySaveDetailed(combatant, target(reflex, acro), item, descriptor());
      expect(reflex.roll).toHaveBeenCalledTimes(1);
      expect(acro.roll).not.toHaveBeenCalled();
      expect(r.rolled).toBe("reflex");
    }
  });
  it("rolls Reflex when the target has no Acrobatics statistic", async () => {
    const reflex = stat(7);
    const r = await rollNpcAbilitySaveDetailed(combatant, target(reflex, null), item, descriptor());
    expect(reflex.roll).toHaveBeenCalledTimes(1);
    expect(r.rolled).toBe("reflex");
  });
  it("returns null when the target has neither statistic", async () => {
    expect(await rollNpcAbilitySaveDetailed(combatant, target(null, null), item, descriptor())).toBeNull();
  });
  it("rollNpcAbilitySave still returns the plain outcome string", async () => {
    expect(await rollNpcAbilitySave(combatant, target(stat(7, 0), stat(9, 0)), item, descriptor())).toBe("criticalFailure");
  });
  it("a descriptor without alternativeCheck rolls only the save and reports no `rolled`", async () => {
    const reflex = stat(1);
    const acro = stat(99);
    const r = await rollNpcAbilitySaveDetailed(combatant, target(reflex, acro), item, descriptor({ alternativeCheck: undefined }));
    expect(reflex.roll).toHaveBeenCalledTimes(1);
    expect(acro.roll).not.toHaveBeenCalled();
    expect(r).toEqual({ outcome: "success" });
  });
  it("a roll that never settles times out as null", async () => {
    vi.useFakeTimers();
    try {
      const acro = { mod: 9, roll: vi.fn(() => new Promise(() => {})) };
      const p = rollNpcAbilitySaveDetailed(combatant, target(stat(1), acro), item, descriptor());
      await vi.advanceTimersByTimeAsync(31000);
      expect(await p).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it("area cover wraps the Reflex branch only", async () => {
    const area = { origin: { x: 0, y: 0 }, shape: "burst" };
    // withSaveCover reads the combat's scene; with no combat it just runs the roll.
    const reflex = stat(9);
    const acro = stat(5);
    await rollNpcAbilitySaveDetailed(combatant, target(reflex, acro), item, descriptor({ area }));
    expect(reflex.roll.mock.calls[0][0].extraRollOptions).toContain("area-effect");
    const reflex2 = stat(5);
    const acro2 = stat(9);
    await rollNpcAbilitySaveDetailed(combatant, target(reflex2, acro2), item, descriptor({ area }));
    expect(acro2.roll.mock.calls[0][0].extraRollOptions).not.toContain("area-effect");
  });
});

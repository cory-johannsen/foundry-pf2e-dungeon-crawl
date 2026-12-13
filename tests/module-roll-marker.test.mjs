// #2543: the module-roll marker. A chat message created while the module itself is rolling carries
// flags["pf2e-dungeon-crawl"].moduleRolled, so the human-combat-sound hook leaves it to the module's own sound call.
// preCreateChatMessage hands the handler the ChatMessage document (updateSource available) as its first argument
// (Foundry 14: Hooks.callAll("preCreateChatMessage", document, data, options, userId)).
import { describe, it, expect } from "vitest";
import { MODULE_ROLLED_FLAG, isModuleRolling, withModuleRoll, markModuleRolledMessage } from "../scripts/module-roll-marker.mjs";

const doc = () => {
  const calls = [];
  return { calls, updateSource: (d) => calls.push(d) };
};

describe("module-roll marker (#2543)", () => {
  it("the flag name is moduleRolled", () => expect(MODULE_ROLLED_FLAG).toBe("moduleRolled"));

  it("is off outside withModuleRoll and on inside", async () => {
    expect(isModuleRolling()).toBe(false);
    await withModuleRoll(async () => {
      await Promise.resolve();
      expect(isModuleRolling()).toBe(true);
    });
    expect(isModuleRolling()).toBe(false);
  });

  it("returns the callback's value", async () => {
    expect(await withModuleRoll(async () => 42)).toBe(42);
    expect(await withModuleRoll(() => "sync")).toBe("sync");
  });

  it("always decrements, also when the callback throws", async () => {
    await expect(withModuleRoll(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(isModuleRolling()).toBe(false);
    await expect(withModuleRoll(() => { throw new Error("sync"); })).rejects.toThrow("sync");
    expect(isModuleRolling()).toBe(false);
  });

  it("nests: still on after an inner call ends", async () => {
    await withModuleRoll(async () => {
      await withModuleRoll(async () => {});
      expect(isModuleRolling()).toBe(true);
    });
    expect(isModuleRolling()).toBe(false);
  });

  it("marks a message created inside withModuleRoll, as a nested flag object (live updateSource shape)", async () => {
    const d = doc();
    await withModuleRoll(async () => markModuleRolledMessage(d));
    expect(d.calls).toEqual([{ flags: { "pf2e-dungeon-crawl": { moduleRolled: true } } }]);
  });

  it("does not mark a message created outside it", () => {
    const d = doc();
    markModuleRolledMessage(d);
    expect(d.calls).toEqual([]);
  });

  it("never throws on a document without updateSource", async () => {
    await withModuleRoll(async () => expect(() => markModuleRolledMessage({})).not.toThrow());
    await withModuleRoll(async () => expect(() => markModuleRolledMessage(null)).not.toThrow());
  });
});

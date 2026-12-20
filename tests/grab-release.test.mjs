// #1917 Task 1: one release helper (`endHold`) and the condition each grab entry records.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { endHold, recordGrab, releaseGrab, grabEntriesOf } from "../scripts/dungeon-strike-riders.mjs";
import { liveCombat, liveCombatant, liveActor, heldBy, slugsOf } from "./helpers/live-grab-combat.mjs";

beforeEach(() => {
  globalThis.game = { messages: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };
});

const entry = (targetId, extra = {}) => ({ targetId, targetActorUuid: `Actor.${targetId}`, limb: "jaws", round: 1, ...extra });
const seedOf = (grabs) => Object.fromEntries(Object.entries(grabs).map(([g, targets]) => [g, { targets }]));

describe("endHold (#1917)", () => {
  it("ends one entry: the record goes, the Grabbed it applied goes, the other captive keeps both", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const b = liveCombatant("b", { conditions: ["grabbed"] });
    const combat = liveCombat([snake, a, b], seedOf({ snake: [entry("a", { condition: "grabbed" }), entry("b", { limb: "tail", condition: "grabbed" })] }));
    expect(await endHold(combat, "snake", grabEntriesOf(combat, "snake")[0])).toBe(true);
    expect(heldBy(combat, "snake")).toEqual(["b"]);
    expect(slugsOf(a.actor)).toEqual([]);
    expect(slugsOf(b.actor)).toEqual(["grabbed"]);
  });

  it("the last entry removes the grabber's key from the stored store (a merge needs the -= marker)", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const combat = liveCombat([snake, a], seedOf({ snake: [entry("a", { condition: "grabbed" })] }));
    await endHold(combat, "snake", grabEntriesOf(combat, "snake")[0]);
    expect(combat.getFlag("pf2e-dungeon-crawl", "grabs")).toEqual({});
  });

  it("a captive another grabber still holds keeps its condition; this grabber's entry still goes", async () => {
    const snake = liveCombatant("snake");
    const ogre = liveCombatant("ogre");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const combat = liveCombat([snake, ogre, a], seedOf({ snake: [entry("a", { condition: "grabbed" })], ogre: [entry("a", { limb: null, condition: "grabbed" })] }));
    await endHold(combat, "snake", grabEntriesOf(combat, "snake")[0]);
    expect(heldBy(combat, "snake")).toEqual([]);
    expect(heldBy(combat, "ogre")).toEqual(["a"]);
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
    expect(a.actor.decreaseCondition).not.toHaveBeenCalled();
  });

  it("a Restrained entry removes Restrained, and a Grabbed from another source stays", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["restrained", "grabbed"] });
    const combat = liveCombat([snake, a], seedOf({ snake: [entry("a", { condition: "restrained" })] }));
    await endHold(combat, "snake", grabEntriesOf(combat, "snake")[0]);
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
  });

  it("a legacy entry with no condition removes both slugs, as releaseGrab does today", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["restrained", "grabbed"] });
    const combat = liveCombat([snake, a], seedOf({ snake: [entry("a")] }));
    await endHold(combat, "snake", grabEntriesOf(combat, "snake")[0]);
    expect(slugsOf(a.actor)).toEqual([]);
  });

  it("removeCondition false drops the record only", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const combat = liveCombat([snake, a], seedOf({ snake: [entry("a", { condition: "grabbed" })] }));
    await endHold(combat, "snake", grabEntriesOf(combat, "snake")[0], { removeCondition: false });
    expect(heldBy(combat, "snake")).toEqual([]);
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
  });

  it("settles the carry block once: the captive's elevation is restored; restoreCaptive false leaves it", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const b = liveCombatant("b", { conditions: ["grabbed"] });
    a.token.elevation = 10; b.token.elevation = 10;
    const carry = { restoreElevation: 0 };
    const combat = liveCombat([snake, a, b], seedOf({ snake: [entry("a", { condition: "grabbed", carry }), entry("b", { limb: "tail", condition: "grabbed", carry })] }));
    await endHold(combat, "snake", grabEntriesOf(combat, "snake")[0]);
    await endHold(combat, "snake", grabEntriesOf(combat, "snake")[0], { restoreCaptive: false });
    expect(a.token.update).toHaveBeenCalledTimes(1);
    expect(b.token.update).not.toHaveBeenCalled();
  });

  it("never throws: a condition removal that fails is logged and the record still goes", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    a.actor.decreaseCondition = vi.fn(async () => { throw new Error("boom"); });
    const combat = liveCombat([snake, a], seedOf({ snake: [entry("a", { condition: "grabbed" })] }));
    await expect(endHold(combat, "snake", grabEntriesOf(combat, "snake")[0])).resolves.toBeTypeOf("boolean");
    expect(heldBy(combat, "snake")).toEqual([]);
    err.mockRestore();
  });

  it("a null actor or a combatant missing from the combat does not throw", async () => {
    const snake = liveCombatant("snake");
    const combat = liveCombat([snake], seedOf({ snake: [entry("ghost", { condition: "grabbed" })] }));
    await expect(endHold(combat, "snake", grabEntriesOf(combat, "snake")[0])).resolves.toBe(true);
    await expect(endHold(null, "snake", entry("x"))).resolves.toBe(false);
  });
});

describe("recordGrab writes the condition the grab applied (#1917)", () => {
  it("stores condition on the entry", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a");
    const combat = liveCombat([snake, a]);
    await recordGrab(combat, snake, a, { limb: "jaws", condition: "restrained" });
    expect(grabEntriesOf(combat, "snake")[0]).toMatchObject({ targetId: "a", condition: "restrained" });
  });
  it("a re-record without a condition keeps the stored one", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a");
    const combat = liveCombat([snake, a]);
    await recordGrab(combat, snake, a, { limb: "jaws", condition: "grabbed" });
    await recordGrab(combat, snake, a, { limb: "jaws" });
    expect(grabEntriesOf(combat, "snake")[0].condition).toBe("grabbed");
  });
});

describe("releaseGrab goes through endHold (#1917)", () => {
  it("a second grabber's captive keeps its condition when the first grabber releases it", async () => {
    const snake = liveCombatant("snake");
    const ogre = liveCombatant("ogre");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const combat = liveCombat([snake, ogre, a], seedOf({ snake: [entry("a", { condition: "grabbed" })], ogre: [entry("a", { limb: null, condition: "grabbed" })] }));
    expect(await releaseGrab(combat, snake)).toBe(true);
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
  });
  it("a lone grabber's release still removes Grabbed and Restrained", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed", "restrained"] });
    const combat = liveCombat([snake, a], seedOf({ snake: [entry("a")] }));
    expect(await releaseGrab(combat, snake)).toBe(true);
    expect(slugsOf(a.actor)).toEqual([]);
    expect(heldBy(combat, "snake")).toEqual([]);
  });
});

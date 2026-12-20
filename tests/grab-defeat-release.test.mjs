// #1917 Task 3: release on defeat. Real clearGrabsInvolving / handleGrabConditionRemoved on a live-shaped Combat.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { clearGrabsInvolving, handleGrabConditionRemoved, grabEntriesOf } from "../scripts/dungeon-strike-riders.mjs";
import { liveCombat, liveCombatant, heldBy, slugsOf } from "./helpers/live-grab-combat.mjs";

beforeEach(() => {
  globalThis.game = { messages: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };
});

const entry = (targetId, extra = {}) => ({ targetId, targetActorUuid: `Actor.${targetId}`, limb: "jaws", round: 1, condition: "grabbed", ...extra });
const seedOf = (grabs) => Object.fromEntries(Object.entries(grabs).map(([g, targets]) => [g, { targets }]));

describe("a defeated grabber releases every captive (#1917)", () => {
  it("both captives lose Grabbed and the record goes", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const b = liveCombatant("b", { conditions: ["restrained"] });
    const combat = liveCombat([snake, a, b], seedOf({ snake: [entry("a"), entry("b", { limb: "tail", condition: "restrained" })] }));
    await clearGrabsInvolving(combat, "snake");
    expect(combat.getFlag("pf2e-dungeon-crawl", "grabs")).toEqual({});
    expect(slugsOf(a.actor)).toEqual([]);
    expect(slugsOf(b.actor)).toEqual([]);
  });
  it("a captive another grabber still holds keeps its condition", async () => {
    const snake = liveCombatant("snake");
    const ogre = liveCombatant("ogre");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const b = liveCombatant("b", { conditions: ["grabbed"] });
    const combat = liveCombat([snake, ogre, a, b], seedOf({ snake: [entry("a"), entry("b", { limb: "tail" })], ogre: [entry("a", { limb: null })] }));
    await clearGrabsInvolving(combat, "snake");
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
    expect(slugsOf(b.actor)).toEqual([]);
    expect(heldBy(combat, "ogre")).toEqual(["a"]);
  });
  it("a carried captive's block is settled and its elevation restored", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    a.token.elevation = 10;
    const combat = liveCombat([snake, a], seedOf({ snake: [entry("a", { carry: { restoreElevation: 0 } })] }));
    await clearGrabsInvolving(combat, "snake");
    expect(a.token.elevation).toBe(0);
  });
  it("returns the released holds (the seam #2805 reads for its release lines)", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const combat = liveCombat([snake, a], seedOf({ snake: [entry("a")] }));
    const out = await clearGrabsInvolving(combat, "snake");
    expect(out).toEqual([expect.objectContaining({ grabberId: "snake", entry: expect.objectContaining({ targetId: "a" }) })]);
  });
});

describe("a defeated captive only drops its own entry (#1917)", () => {
  it("no condition removal, the grabber's other captive stays held", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const b = liveCombatant("b", { conditions: ["grabbed"] });
    const combat = liveCombat([snake, a, b], seedOf({ snake: [entry("a"), entry("b", { limb: "tail" })] }));
    await clearGrabsInvolving(combat, "a");
    expect(heldBy(combat, "snake")).toEqual(["b"]);
    expect(a.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(slugsOf(b.actor)).toEqual(["grabbed"]);
  });
  it("a combatant that is neither grabber nor captive changes nothing", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const combat = liveCombat([snake, a], seedOf({ snake: [entry("a")] }));
    combat.setFlag.mockClear();
    await clearGrabsInvolving(combat, "bystander");
    expect(combat.setFlag).not.toHaveBeenCalled();
  });
});

describe("a condition removed externally clears the record only (#1917)", () => {
  it("the entry for that actor goes, no condition call, the other captive stays", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a");
    const b = liveCombatant("b", { conditions: ["grabbed"] });
    const combat = liveCombat([snake, a, b], seedOf({ snake: [entry("a"), entry("b", { limb: "tail" })] }));
    await handleGrabConditionRemoved({ type: "condition", slug: "grabbed", actor: a.actor }, { combats: [combat], isGm: true });
    expect(heldBy(combat, "snake")).toEqual(["b"]);
    expect(a.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(grabEntriesOf(combat, "snake")).toHaveLength(1);
  });
});

import { describe, it, expect, vi } from "vitest";
import { recordGrab, clearGrab } from "../scripts/dungeon-strike-riders.mjs";
import { forcesWriteValue } from "../scripts/force-hostility.mjs";
import { mergingFlagStore } from "./helpers/merging-flag-store.mjs";

// #2137: the flag sites that were already safe (they go through forcesWriteValue) still remove dropped keys on a merging flag store.
const M = "pf2e-dungeon-crawl";
function combatOn(store, combatants) {
  return { round: 1, combatants, getFlag: (m, k) => store.getFlag(m, k), setFlag: vi.fn((m, k, v) => store.setFlag(m, k, v)) };
}
const cmb = (id) => ({ id, name: id, isDefeated: false, actor: { uuid: `Actor.${id}`, conditions: [] }, token: { elevation: 0 } });

describe("clearGrab on a merging flag store", () => {
  it("removes the grabber's key from the stored grabs", async () => {
    const store = mergingFlagStore({});
    const roc = cmb("roc"), pc = cmb("pc");
    const combat = combatOn(store, [roc, pc]);
    await recordGrab(combat, roc, pc, { limb: "Talon" });
    const key = Object.keys(store.flags[M]).find((k) => JSON.stringify(store.flags[M][k]).includes("pc"));
    expect(Object.keys(store.flags[M][key])).toContain("roc");
    await clearGrab(combat, "roc");
    expect(Object.keys(store.flags[M][key] ?? {})).not.toContain("roc");
  });
});

describe("forcesWriteValue sites (applied conditions, attach, forces table) on a merging flag store", () => {
  it("a dropped key and a nested dropped key are removed from the stored value", async () => {
    const store = mergingFlagStore({ [M]: { appliedConditions: { a: { slug: "x", actorId: "1" }, b: { slug: "y", actorId: "2" } } } });
    const prev = store.getFlag(M, "appliedConditions");
    await store.setFlag(M, "appliedConditions", forcesWriteValue(prev, { a: { slug: "x" } }));
    expect(store.getFlag(M, "appliedConditions")).toEqual({ a: { slug: "x" } });
  });
});

import { describe, it, expect, vi } from "vitest";
import { readBond, bondedWithHost, bondedOrAdjacentToWard, bondTargetToken } from "../scripts/bond.mjs";

// #1673: the bond record (flags.pf2e-dungeon-crawl.bond = { hostTokenId, state }) and its two predicates, pure:
// the scene and the adjacency test are injected.
const MODULE_ID = "pf2e-dungeon-crawl";
const flush = () => new Promise((r) => setTimeout(r, 0));

const tokenAt = (id, extra = {}) => ({ id, actor: { statuses: new Set() }, combatant: { isDefeated: false }, x: 0, y: 0, width: 1, height: 1, ...extra });
const sceneOf = (...tokens) => ({ tokens: { get: (id) => tokens.find((t) => t.id === id) ?? undefined, contents: tokens } });
function guardian(record, { throws = false } = {}) {
  const actor = {
    getFlag: vi.fn((m, k) => {
      if (throws) throw new Error("unreadable");
      return m === MODULE_ID && k === "bond" ? record : undefined;
    }),
    unsetFlag: vi.fn(async () => {}),
  };
  return actor;
}
const adjacent = (a, b) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;

describe("readBond", () => {
  it("reads a valid record whose host token is on the scene", () => {
    const g = guardian({ hostTokenId: "h", state: "bonded" });
    expect(readBond(g, sceneOf(tokenAt("h")))).toEqual({ hostTokenId: "h", state: "bonded" });
    expect(readBond(guardian({ hostTokenId: "h", state: "free" }), sceneOf(tokenAt("h")))).toEqual({ hostTokenId: "h", state: "free" });
    expect(g.unsetFlag).not.toHaveBeenCalled();
  });
  it("reads no record as no bond and does not clean anything", () => {
    const g = guardian(undefined);
    expect(readBond(g, sceneOf(tokenAt("h")))).toBeNull();
    expect(g.unsetFlag).not.toHaveBeenCalled();
  });
  it.each([
    ["a string", "bonded"],
    ["an array", ["h", "bonded"]],
    ["a missing host", { state: "bonded" }],
    ["an empty host", { hostTokenId: "", state: "bonded" }],
    ["a numeric host", { hostTokenId: 3, state: "bonded" }],
    ["an unknown state", { hostTokenId: "h", state: "tethered" }],
    ["a missing state", { hostTokenId: "h" }],
  ])("reads %s as no bond and cleans the flag", async (_n, record) => {
    const g = guardian(record);
    expect(readBond(g, sceneOf(tokenAt("h")))).toBeNull();
    await flush();
    expect(g.unsetFlag).toHaveBeenCalledWith(MODULE_ID, "bond");
  });
  it("reads a host token that is gone (deleted, or on another scene) as no bond and cleans the flag", async () => {
    const g = guardian({ hostTokenId: "gone", state: "bonded" });
    expect(readBond(g, sceneOf(tokenAt("other")))).toBeNull();
    await flush();
    expect(g.unsetFlag).toHaveBeenCalledWith(MODULE_ID, "bond");
  });
  it("never throws: an unreadable flag, a missing scene or actor, and a failing or throwing unsetFlag are all no bond", async () => {
    expect(readBond(guardian(null, { throws: true }), sceneOf())).toBeNull();
    expect(readBond(null, sceneOf())).toBeNull();
    expect(readBond(guardian({ hostTokenId: "h", state: "bonded" }), null)).toBeNull();
    const rejecting = guardian({ hostTokenId: "x", state: "bonded" });
    rejecting.unsetFlag = vi.fn(async () => { throw new Error("denied"); });
    expect(readBond(rejecting, sceneOf())).toBeNull();
    const throwing = guardian({ hostTokenId: "x", state: "bonded" });
    throwing.unsetFlag = vi.fn(() => { throw new Error("sync"); });
    expect(readBond(throwing, sceneOf())).toBeNull();
    const noUnset = { getFlag: () => ({ hostTokenId: "x", state: "bonded" }) };
    expect(readBond(noUnset, sceneOf())).toBeNull();
    await flush();
  });
  it("accepts a scene whose tokens are a plain list", () => {
    const g = guardian({ hostTokenId: "h", state: "bonded" });
    expect(readBond(g, { tokens: [tokenAt("h")] })).toEqual({ hostTokenId: "h", state: "bonded" });
  });
});

describe("bondTargetToken", () => {
  it("is the host token while it is live", () => {
    const host = tokenAt("h");
    expect(bondTargetToken(guardian({ hostTokenId: "h", state: "bonded" }), sceneOf(host))).toBe(host);
    expect(bondTargetToken(guardian({ hostTokenId: "h", state: "free" }), sceneOf(host))).toBe(host);
  });
  it("is null with no record, a gone host or a defeated host (and a defeated host keeps its record)", async () => {
    expect(bondTargetToken(guardian(undefined), sceneOf(tokenAt("h")))).toBeNull();
    expect(bondTargetToken(guardian({ hostTokenId: "gone", state: "bonded" }), sceneOf())).toBeNull();
    for (const host of [
      tokenAt("h", { combatant: { isDefeated: true } }),
      tokenAt("h", { actor: { statuses: new Set(["dead"]) } }),
      tokenAt("h", { actor: null }),
    ]) {
      const g = guardian({ hostTokenId: "h", state: "bonded" });
      expect(bondTargetToken(g, sceneOf(host))).toBeNull();
      await flush();
      expect(g.unsetFlag).not.toHaveBeenCalled();
    }
  });
});

describe("bondedWithHost", () => {
  it("is true only for the bonded state with a live host", () => {
    const host = tokenAt("h");
    expect(bondedWithHost(guardian({ hostTokenId: "h", state: "bonded" }), sceneOf(host))).toBe(true);
    expect(bondedWithHost(guardian({ hostTokenId: "h", state: "free" }), sceneOf(host))).toBe(false);
    expect(bondedWithHost(guardian(undefined), sceneOf(host))).toBe(false);
    expect(bondedWithHost(guardian({ hostTokenId: "h", state: "bonded" }), sceneOf(tokenAt("h", { combatant: { isDefeated: true } })))).toBe(false);
  });
});

describe("bondedOrAdjacentToWard", () => {
  const self = tokenAt("g", { x: 5, y: 5 });
  const run = (record, ward, opts = {}) => bondedOrAdjacentToWard(guardian(record), sceneOf(ward, self), { isAdjacent: adjacent, selfToken: self, ...opts });
  it("is true when bonded, even far away", () => {
    expect(run({ hostTokenId: "w", state: "bonded" }, tokenAt("w", { x: 20, y: 20 }))).toBe(true);
  });
  it("is true when free and the ward is adjacent, false when free and two squares away", () => {
    expect(run({ hostTokenId: "w", state: "free" }, tokenAt("w", { x: 6, y: 5 }))).toBe(true);
    expect(run({ hostTokenId: "w", state: "free" }, tokenAt("w", { x: 7, y: 5 }))).toBe(false);
  });
  it("is false with no record, a gone or defeated ward, or no way to test adjacency", () => {
    expect(run(undefined, tokenAt("w", { x: 6, y: 5 }))).toBe(false);
    expect(run({ hostTokenId: "gone", state: "free" }, tokenAt("w", { x: 6, y: 5 }))).toBe(false);
    expect(run({ hostTokenId: "w", state: "free" }, tokenAt("w", { x: 6, y: 5, combatant: { isDefeated: true } }))).toBe(false);
    expect(run({ hostTokenId: "w", state: "free" }, tokenAt("w", { x: 6, y: 5 }), { isAdjacent: undefined })).toBe(false);
    expect(run({ hostTokenId: "w", state: "free" }, tokenAt("w", { x: 6, y: 5 }), { selfToken: null })).toBe(false);
  });
  it("is false when the injected test throws", () => {
    expect(run({ hostTokenId: "w", state: "free" }, tokenAt("w", { x: 6, y: 5 }), { isAdjacent: () => { throw new Error("x"); } })).toBe(false);
  });
});

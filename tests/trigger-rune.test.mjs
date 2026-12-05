import { describe, it, expect } from "vitest";
import { decideTrigger, runeAdjacent, armedRune, holdRune, leaveRune } from "../scripts/trigger-rune.mjs";

const rune = (over = {}) => ({ ...armedRune({ dc: 34, sourceTokenId: "dragon", insideAtCreation: ["inside"] }), ...over });

describe("armedRune / holdRune / leaveRune (#1611)", () => {
  it("builds an armed rune", () => {
    expect(armedRune({ dc: 41, sourceTokenId: "d", insideAtCreation: ["a"] })).toEqual({
      state: "armed", holdingTokenId: null, dc: 41, sourceTokenId: "d", insideAtCreation: ["a"],
    });
    expect(armedRune({ dc: 41, sourceTokenId: "d" }).insideAtCreation).toEqual([]);
  });
  it("holdRune records the token and flips state without mutating", () => {
    const r = rune();
    const held = holdRune(r, "pc1");
    expect(held).toMatchObject({ state: "holding", holdingTokenId: "pc1", dc: 34 });
    expect(r.state).toBe("armed");
    expect(r.holdingTokenId).toBeNull();
  });
  it("leaveRune drops a token from insideAtCreation without mutating", () => {
    const r = rune();
    expect(leaveRune(r, "inside").insideAtCreation).toEqual([]);
    expect(r.insideAtCreation).toEqual(["inside"]);
    expect(leaveRune(r, "other")).toEqual(r);
  });
});

describe("decideTrigger (#1611)", () => {
  it("an armed rune triggers on enter and turnEnd of another creature", () => {
    expect(decideTrigger({ rune: rune(), event: "enter", tokenId: "pc" })).toBe("trigger");
    expect(decideTrigger({ rune: rune(), event: "turnEnd", tokenId: "pc" })).toBe("trigger");
  });
  it("the dragon never triggers its own rune", () => {
    expect(decideTrigger({ rune: rune(), event: "enter", tokenId: "dragon" })).toBe("ignore");
    expect(decideTrigger({ rune: rune(), event: "turnEnd", tokenId: "dragon" })).toBe("ignore");
  });
  it("a holding rune ignores everyone (a single creature at a time)", () => {
    const held = holdRune(rune(), "pc1");
    expect(decideTrigger({ rune: held, event: "enter", tokenId: "pc2" })).toBe("ignore");
    expect(decideTrigger({ rune: held, event: "turnEnd", tokenId: "pc2" })).toBe("ignore");
  });
  it("a creature inside at creation is not triggered by entering, only by ending a turn", () => {
    expect(decideTrigger({ rune: rune(), event: "enter", tokenId: "inside" })).toBe("ignore");
    expect(decideTrigger({ rune: rune(), event: "turnEnd", tokenId: "inside" })).toBe("trigger");
  });
  it("after leaving, re-entering triggers", () => {
    const left = leaveRune(rune(), "inside");
    expect(decideTrigger({ rune: left, event: "enter", tokenId: "inside" })).toBe("trigger");
  });
  it("an exit event never triggers", () => {
    expect(decideTrigger({ rune: rune(), event: "exit", tokenId: "pc" })).toBe("ignore");
  });
  it("a malformed rune or missing token is ignored", () => {
    expect(decideTrigger({ rune: null, event: "enter", tokenId: "pc" })).toBe("ignore");
    expect(decideTrigger({ rune: {}, event: "enter", tokenId: "pc" })).toBe("ignore");
    expect(decideTrigger({ rune: { state: "armed" }, event: "enter", tokenId: "pc" })).toBe("ignore");
    expect(decideTrigger({ rune: rune(), event: "enter", tokenId: "" })).toBe("ignore");
    expect(decideTrigger({ rune: rune(), event: "bogus", tokenId: "pc" })).toBe("ignore");
  });
});

describe("runeAdjacent (#1611)", () => {
  const base = { runeCenter: { x: 1000, y: 1000 }, runeRadiusPx: 200, gridSizePx: 100, tokenSizePx: 100 };
  // a token whose top-left is (x,y); center is x+50,y+50
  const at = (x, y, extra = {}) => runeAdjacent({ ...base, tokenCenter: { x: x + 50, y: y + 50 }, ...extra });
  it("true inside the circle", () => expect(at(950, 950)).toBe(true));
  it("true one square outside the circle edge", () => {
    // edge at x=1200; token left edge at 1300 -> one square away
    expect(at(1300, 950)).toBe(true);
  });
  it("true touching the edge", () => expect(at(1200, 950)).toBe(true));
  it("false two squares out", () => expect(at(1400, 950)).toBe(false));
  it("a Large token (200px) reaches one square from its nearer edge", () => {
    // circle edge x=1200; center 1400 -> left edge 1300 (one square out); center 1500 -> two out
    expect(at(0, 0, { tokenSizePx: 200, tokenCenter: { x: 1400, y: 1000 } })).toBe(true);
    expect(at(0, 0, { tokenSizePx: 200, tokenCenter: { x: 1500, y: 1000 } })).toBe(false);
  });
  it("non-finite input is false", () => {
    expect(runeAdjacent({ ...base, tokenCenter: { x: NaN, y: 0 } })).toBe(false);
    expect(runeAdjacent({ ...base, tokenCenter: { x: 1000, y: 1000 }, gridSizePx: undefined })).toBe(false);
    expect(runeAdjacent({})).toBe(false);
  });
});

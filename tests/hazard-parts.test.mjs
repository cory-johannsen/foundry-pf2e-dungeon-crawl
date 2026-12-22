import { describe, it, expect } from "vitest";
import { PART_DISABLED_FLAG, bindParts, isPartLive, liveParts, actionBudget, variantFor } from "../scripts/hazard-parts.mjs";
import { mannequins, partToken, roomTile } from "./helpers/hazard-parts-fixture.mjs";
import { liveHazard } from "./helpers/hazard-pack.mjs";

// #3451 Task 1: binding and counting a hazard's parts, on live-shaped unlinked tokens of the real Malevolent Mannequins actor.
const ids = (parts) => parts.map((t) => t.id);

describe("bindParts", () => {
  it("binds the three tokens of the actor in the anchor's room: the anchor first, the rest by token id", () => {
    const { scene, anchor } = mannequins();
    expect(ids(bindParts(scene, anchor, { count: 3 }))).toEqual(["t-b", "t-a", "t-c"]);
  });
  it("is stable across calls and does not depend on the scene's token order", () => {
    const { scene, anchor } = mannequins();
    const first = ids(bindParts(scene, anchor, { count: 3 }));
    scene.tokens = { contents: [...scene.tokens.contents].reverse() };
    expect(ids(bindParts(scene, anchor, { count: 3 }))).toEqual(first);
  });
  it("whole-or-nothing: two tokens for count 3 is null", () => {
    const { scene, anchor } = mannequins({ n: 2 });
    expect(bindParts(scene, anchor, { count: 3 })).toBeNull();
  });
  it("whole-or-nothing the other way: four tokens for count 3 is null (which three would be a guess)", () => {
    const { scene, anchor } = mannequins({ n: 4 });
    expect(bindParts(scene, anchor, { count: 3 })).toBeNull();
  });
  it("a token of a different actor in the room is not a part", () => {
    const other = partToken(liveHazard("steam-jet-5-6"), "t-other", 700, 100);
    const { scene, anchor } = mannequins({ n: 2, extraTokens: [other] });
    expect(bindParts(scene, anchor, { count: 3 })).toBeNull();
    expect(ids(bindParts(scene, anchor, { count: 2 }))).toEqual(["t-b", "t-a"]);
  });
  it("a token of the same actor in ANOTHER room is not a part", () => {
    const { base, scene, anchor } = mannequins({ n: 2, tiles: [roomTile("r1", 0, 0, 1000, 1000), roomTile("r2", 2000, 0)] });
    scene.tokens = { contents: [...scene.tokens.contents, partToken(base, "t-far", 2100, 100)] };
    expect(bindParts(scene, anchor, { count: 3 })).toBeNull();
  });
  it("is null with no module room at the anchor", () => {
    const { scene, anchor } = mannequins({ tiles: [] });
    expect(bindParts(scene, anchor, { count: 3 })).toBeNull();
  });
  it("a token that is another hazard's own combatant is not a part", () => {
    const { scene, anchor, tokens } = mannequins();
    const combatants = [{ id: "c2", tokenId: tokens[1].id, token: tokens[1], getFlag: (m, k) => (k === "hazardCombatant" ? true : undefined) }];
    expect(bindParts(scene, anchor, { count: 3, combatants })).toBeNull();
  });
  it("is null when a part's Hit Points cannot be read", () => {
    const { scene, anchor, tokens } = mannequins();
    tokens[2].actor.system.attributes.hp.value = undefined;
    expect(bindParts(scene, anchor, { count: 3 })).toBeNull();
  });
  it("a count below 1 or not an integer is null", () => {
    const { scene, anchor } = mannequins();
    for (const count of [0, -1, 2.5, "3", undefined]) expect(bindParts(scene, anchor, { count }), String(count)).toBeNull();
  });
});

describe("live parts and the action budget", () => {
  it("three live parts: a budget of 9; PART_DISABLED_FLAG is the module-owned token flag", () => {
    const { scene, anchor } = mannequins();
    const parts = bindParts(scene, anchor, { count: 3 });
    expect(PART_DISABLED_FLAG).toBe("hazardPartDisabled");
    expect(liveParts(parts)).toHaveLength(3);
    expect(actionBudget(parts)).toBe(9);
  });
  it("a part at 0 HP costs 3 actions (the HP is the token's own synthetic actor's, not the base actor's)", () => {
    const { scene, anchor, base } = mannequins({ hps: [70, 0, 70] });
    const parts = bindParts(scene, anchor, { count: 3 });
    expect(base.system.attributes.hp.value).toBe(70);
    expect(actionBudget(parts)).toBe(6);
    expect(isPartLive(parts.find((t) => t.id === "t-a"))).toBe(false);
  });
  it("a part flagged hazardPartDisabled costs 3 actions", () => {
    const { scene, anchor } = mannequins({ flags: [{}, {}, { hazardPartDisabled: true }] });
    expect(actionBudget(bindParts(scene, anchor, { count: 3 }))).toBe(6);
  });
  it("one destroyed and one disabled: 3 actions; all lost: 0", () => {
    const { scene, anchor } = mannequins({ hps: [70, 0, 70], flags: [{}, {}, { hazardPartDisabled: true }] });
    expect(actionBudget(bindParts(scene, anchor, { count: 3 }))).toBe(3);
    const none = mannequins({ hps: [0, 0, 0] });
    expect(actionBudget(bindParts(none.scene, none.anchor, { count: 3 }))).toBe(0);
  });
  it("a token with a false flag is live; the flag is read with getFlag only (a bare flags object is ignored)", () => {
    const t = partToken(liveHazard("malevolent-mannequins"), "t-x", 0, 0, { flags: { hazardPartDisabled: false } });
    expect(isPartLive(t)).toBe(true);
    t.flags = { [ "pf2e-dungeon-crawl" ]: { hazardPartDisabled: true } };
    expect(isPartLive(t)).toBe(true);
  });
  it("liveParts keeps the bound order", () => {
    const { scene, anchor } = mannequins({ hps: [70, 0, 70] });
    expect(ids(liveParts(bindParts(scene, anchor, { count: 3 })))).toEqual(["t-b", "t-c"]);
  });
});

describe("variantFor", () => {
  it("is 0 for a part's first Strike, then 1, then 2 (the multiple attack penalty stops at the third variant)", () => {
    expect([1, 2, 3, 4].map(variantFor)).toEqual([0, 1, 2, 2]);
    expect(() => variantFor(0)).toThrow();
    expect(() => variantFor(1.5)).toThrow();
  });
});

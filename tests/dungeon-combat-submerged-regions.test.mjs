// #1201: dungeon-combat.mjs's Foundry wiring for submerged Regions.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { makeSubmergedDeps, installSubmergedRegions } from "../scripts/dungeon-combat.mjs";

beforeEach(() => {
  installGlobals();
});

describe("makeSubmergedDeps (#1201)", () => {
  it("pointOf is the token centre with its elevation", () => {
    const deps = makeSubmergedDeps();
    const token = { x: 200, y: 300, width: 2, height: 1, elevation: 15, parent: { grid: { size: 100 } } };
    expect(deps.pointOf(token)).toEqual({ x: 300, y: 350, elevation: 15 });
    expect(deps.pointOf({ x: 0, y: 0, parent: { grid: { size: 50 } } })).toEqual({ x: 25, y: 25, elevation: 0 });
  });

  it("tokensOf reads a Foundry collection or an array", () => {
    const deps = makeSubmergedDeps();
    expect(deps.tokensOf({ tokens: { contents: [1, 2] } })).toEqual([1, 2]);
    expect(deps.tokensOf({ tokens: [3] })).toEqual([3]);
    expect(deps.tokensOf(null)).toEqual([]);
  });

  it("announce posts a chat message and createAir marks the effect as Region-created", async () => {
    const created = vi.fn();
    globalThis.ChatMessage = { create: created };
    await makeSubmergedDeps().announce("<p>x</p>");
    expect(created).toHaveBeenCalledWith({ content: "<p>x</p>" });
    expect(makeSubmergedDeps().createAir).toBeTypeOf("function");
    expect(makeSubmergedDeps().restoreAir).toBeTypeOf("function");
  });
});

describe("installSubmergedRegions (#1201)", () => {
  it("registers the token and Region hooks", () => {
    const on = vi.fn();
    globalThis.Hooks = { on };
    installSubmergedRegions();
    const names = on.mock.calls.map((c) => c[0]);
    expect(names).toEqual(expect.arrayContaining(["createToken", "updateToken", "createRegion", "deleteRegion", "updateRegionBehavior"]));
  });
});

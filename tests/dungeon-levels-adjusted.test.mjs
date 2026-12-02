import { describe, it, expect, vi } from "vitest";

vi.mock("../scripts/foundry-api.mjs", async (orig) => ({
  ...(await orig()),
  makeFoundryApi: vi.fn(() => ({ partyLevel: vi.fn(async () => 9) })),
}));

const { levelAdjustedPartyLevel } = await import("../scripts/dungeon-scene.mjs");

describe("levelAdjustedPartyLevel (#95)", () => {
  it("uses captured level + index, whatever the live level", async () => {
    const state = { levels: { levelIndex: 1, levelCount: 3, partyLevel: 4 } };
    expect(await levelAdjustedPartyLevel(state)).toBe(5);
  });
  it("returns the live level with no levels block", async () => {
    expect(await levelAdjustedPartyLevel({})).toBe(9);
    expect(await levelAdjustedPartyLevel(null)).toBe(9);
  });
});

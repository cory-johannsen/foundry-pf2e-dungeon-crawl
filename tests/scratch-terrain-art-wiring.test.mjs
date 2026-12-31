// #4373: module.api.testing.explainTerrainArt: GM only, zz scenes only, read-only; module.mjs wires it into extraApi.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createTerrainArtApi } from "../scripts/scratch-terrain-art-api.mjs";

const mk = (over = {}) => {
  const explain = vi.fn(async (s) => ({ sceneId: s.id }));
  const scenes = { a: { id: "a", name: "zz opsv ta2" }, b: { id: "b", name: "Real Scene" } };
  return { explain, api: createTerrainArtApi({ explain, getScene: (id) => scenes[id], isGM: () => true, ...over }) };
};
describe("explainTerrainArt", () => {
  it("explains a zz scene", async () => {
    const { api, explain } = mk();
    await expect(api.explainTerrainArt("a")).resolves.toEqual({ sceneId: "a" });
    expect(explain).toHaveBeenCalledTimes(1);
  });
  it("refuses a non-GM, a missing scene and a scene that is not zz, running nothing", async () => {
    for (const [over, id, re] of [[{ isGM: () => false }, "a", /GM only/], [{}, "nope", /no scene/], [{}, "b", /not a zz scratch scene/]]) {
      const { api, explain } = mk(over);
      await expect(api.explainTerrainArt(id)).rejects.toThrow(re);
      expect(explain).not.toHaveBeenCalled();
    }
  });
  it("module.mjs spreads it into the testing extraApi", () => {
    const src = readFileSync("scripts/module.mjs", "utf8");
    expect(src).toMatch(/extraApi: \{[^\n]*\.\.\.createTerrainArtApi\(\{ explain: explainSceneTerrainArt/);
  });
});

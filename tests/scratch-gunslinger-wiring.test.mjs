// #4474: module.mjs wiring of the gunslinger builder: imported and spread into extraApi with the other scratch class builders; the afterDelete chain keeps the one shared cleanup.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
describe("scratch gunslinger wiring (#4474)", () => {
  it("imports createScratchGunslingerApi from its module and spreads it into extraApi after the magus api", () => {
    expect(src).toMatch(/import \{ createScratchGunslingerApi \} from "\.\/scratch-gunslinger\.mjs"/);
    expect(src).toMatch(/\.\.\.createScratchMagusApi\(\), \.\.\.createScratchGunslingerApi\(\)/);
  });
  it("the afterDelete chain still names the shared cleanup once and no per-class cleanup", () => {
    const chain = /afterDelete: chainCleanups\(([^)]*)\)/.exec(src)?.[1] ?? "";
    expect(chain.match(/removeScratchClassActorsOnScene/g)).toHaveLength(1);
    expect(chain).not.toMatch(/Gunslinger/);
  });
});

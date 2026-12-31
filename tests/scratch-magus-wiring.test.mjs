// #4473: module.mjs wiring of the scratch class builders: buildScratchMagus is spread into the testing api next to the kineticist's, and the afterDelete chain lists the one shared cleanup (once), not a per-class one.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
describe("scratch class builder wiring (#4473)", () => {
  it("imports the magus api and the shared cleanup from their modules, and the kineticist api from its own", () => {
    expect(src).toMatch(/import \{ createScratchMagusApi \} from "\.\/scratch-magus\.mjs"/);
    expect(src).toMatch(/import \{ removeScratchClassActorsOnScene \} from "\.\/scratch-class-builder\.mjs"/);
    expect(src).toMatch(/import \{ createScratchKineticistApi \} from "\.\/scratch-kineticist\.mjs"/);
  });
  it("spreads both class apis into extraApi", () => {
    expect(src).toMatch(/\.\.\.createScratchKineticistApi\(\), \.\.\.createScratchMagusApi\(\)/);
  });
  it("the afterDelete chain names the shared cleanup once and no per-class cleanup", () => {
    const chain = /afterDelete: chainCleanups\(([^)]*)\)/.exec(src)?.[1] ?? "";
    expect(chain.match(/removeScratchClassActorsOnScene/g)).toHaveLength(1);
    expect(chain).not.toMatch(/removeScratchKineticistsOnScene|removeScratchMagus/);
  });
});

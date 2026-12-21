import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// #3492: module.mjs guards the tracker's movement hook once the world is ready (the tracker registers at load, before ready).
const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");

describe("module.mjs wiring (#3492)", () => {
  it("imports guardTrackerMoveHooks from tracker-scripted-moves.mjs", () => {
    expect(src).toMatch(/import \{ guardTrackerMoveHooks \} from "\.\/tracker-scripted-moves\.mjs"/);
  });
  it("calls it in a ready hook with the Hooks object", () => {
    expect(src).toMatch(/Hooks\.once\("ready", \(\) => \{ const n = guardTrackerMoveHooks\(Hooks\);/);
  });
});

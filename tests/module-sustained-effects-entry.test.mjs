import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

describe("#1624 #1625 module.mjs wiring", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("registers the sustained effects entry in the combat tracker context menu", () => {
    expect(src).toMatch(/import \{[^}]*sustainedEffectsMenuItem[^}]*\} from "\.\/sustained-effects-dialog\.mjs"/);
    expect(src).toMatch(/items\.push\(sustainedEffectsMenuItem\(\{[^)]*getDeps/);
    expect(src).toMatch(/gmSustainedDeps/);
  });
});

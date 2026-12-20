import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

describe("#2208 module.mjs wiring", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("registers the Set loot entry in the combat tracker context menu beside the force hostility entry", () => {
    expect(src).toMatch(/import \{[^}]*setLootMenuItem[^}]*\} from "\.\/set-loot-dialog\.mjs"/);
    expect(src).toMatch(/items\.push\(setLootMenuItem\(\)\)/);
    expect(src.indexOf("items.push(setLootMenuItem())")).toBeGreaterThan(src.indexOf("items.push(forceHostilityMenuItem("));
    expect(src.indexOf("items.push(setLootMenuItem())") - src.indexOf("items.push(forceHostilityMenuItem(")).toBeLessThan(400);
  });
  it("imports the module once", () => {
    expect(src.match(/from "\.\/set-loot-dialog\.mjs"/g)).toHaveLength(1);
  });
});

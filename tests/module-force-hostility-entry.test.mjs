import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

describe("#1224 module.mjs wiring", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("registers the force hostility entry in the combat tracker context menu", () => {
    expect(src).toMatch(/import \{[^}]*forceHostilityMenuItem[^}]*\} from "\.\/force-hostility-dialog\.mjs"/);
    expect(src).toMatch(/menuItems\.push\(forceHostilityMenuItem\(\{[^)]*onResolved: onCombatAutoResolved/);
  });
});

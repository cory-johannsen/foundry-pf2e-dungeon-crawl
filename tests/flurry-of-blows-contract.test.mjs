import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";

// Contract guard (#1718): the installed pf2e-auto-action-tracker must still
// ship a `flurry-of-blows` library entry (two Strikes with combineDamage),
// because the module relies on the tracker to charge the action and does no
// corrective log edit. Skipped when the tracker is not installed locally.
const CANDIDATES = [
  process.env.PF2E_TRACKER_MAIN,
  "/srv/foundry/data/Data/modules/pf2e-auto-action-tracker/main.js",
].filter(Boolean);
const path = CANDIDATES.find((p) => existsSync(p));

describe.skipIf(!path)("tracker Flurry of Blows contract", () => {
  const src = path ? readFileSync(path, "utf8") : "";
  const at = src.indexOf("flurry-of-blows");

  it("has a flurry-of-blows library entry", () => {
    expect(at).toBeGreaterThan(-1);
  });

  it("whose Strike child combines damage and can occur twice", () => {
    const window = src.slice(at, at + 1500);
    expect(window).toMatch(/subtype: "strike"/);
    expect(window).toMatch(/maxOccurrences: 2/);
    expect(window).toMatch(/modifiers: \[[^\]]*"combineDamage"/);
  });
});

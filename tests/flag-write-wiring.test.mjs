import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// #2137: the sites that rewrite a merged flag record go through the shared helper.
const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
describe("flag-write wiring", () => {
  it("the husk write passes previous and next through withRemovalMarkers", () => {
    const s = src("inhabit-body.mjs");
    expect(s).toMatch(/from "\.\/flag-write\.mjs"/);
    expect(s).toMatch(/setFlag\(MODULE_ID, "corpse", withRemovalMarkers\(record, huskRecord\(record\)\)\)/);
  });
  it("writeMarker passes the stored record and the new one through withRemovalMarkers", () => {
    const s = src("afflictions.mjs");
    expect(s).toMatch(/from "\.\/flag-write\.mjs"/);
    expect(s).toMatch(/affliction`\]: withRemovalMarkers\(recordOf\(marker\), record\)/);
  });
  it("forcesWriteValue delegates to the shared helper", () => {
    const s = src("force-hostility.mjs");
    expect(s).toMatch(/from "\.\/flag-write\.mjs"/);
    expect(s).toMatch(/forcesWriteValue\(prev, next\) \{\s*return withRemovalMarkers\(prev, next\)/);
  });
});

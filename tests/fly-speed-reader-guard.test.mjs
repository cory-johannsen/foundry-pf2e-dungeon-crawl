// #3775: scripts/fly-speed.mjs is the ONE reader of a creature's fly Speed (#3696). A file that reads `speeds.fly` or `otherSpeeds` itself is a private copy
// that will drift (the landing, the carry rule and Called Shot each had one). Allow-list: files that WRITE or DESCRIBE Speeds rather than ask "can it fly".
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));
const PATTERN = /\bspeeds\??\.fly\b|\botherSpeeds\b/;
const ALLOWED = {
  "fly-speed.mjs": "the shared reader itself",
  "mount.mjs": "writes the mount's BaseSpeed fly rule from its stat block (stats.speeds.fly), reads no actor",
  "npc-summon.mjs": "writes a summoned actor's source Speeds (otherSpeeds) from its stat block",
  "form-strikes.mjs": "actorSpeedsOf reads ALL of a creature's Speeds (land, fly, swim, ...) for the form's per-mode Speeds (#1972), not a fly question",
};

describe("one reader of a creature's fly Speed (#3775)", () => {
  it("no scripts/*.mjs file outside the allow-list reads speeds.fly or otherSpeeds itself", () => {
    const hits = [];
    for (const file of readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs") && !(f in ALLOWED))) {
      const lines = readFileSync(join(SCRIPTS, file), "utf8").split("\n");
      lines.forEach((l, i) => { if (PATTERN.test(l)) hits.push(`${file}:${i + 1}: ${l.trim().slice(0, 100)}`); });
    }
    expect(hits, "ask scripts/fly-speed.mjs (hasFlySpeed / flySpeedOf) instead of reading the Speed here").toEqual([]);
  });
  it("every allow-list entry names a file that exists and still matches the pattern (a stale entry fails)", () => {
    for (const file of Object.keys(ALLOWED)) {
      expect(PATTERN.test(readFileSync(join(SCRIPTS, file), "utf8")), `${file} no longer matches: drop it from the allow-list`).toBe(true);
    }
  });
  it("the pattern really matches a private copy (guard against a vacuous test)", () => {
    expect(PATTERN.test("const hasFly = (a) => Number(a?.system?.movement?.speeds?.fly?.value ?? 0) > 0;")).toBe(true);
    expect(PATTERN.test("a._source.system.attributes.speed.otherSpeeds.some((s) => s.type === 'fly')")).toBe(true);
    expect(PATTERN.test("const ok = hasFlySpeed(actor);")).toBe(false);
  });
  it("combat-leaves.mjs, npc-carry.mjs and called-shot.mjs import the shared reader", () => {
    for (const f of ["combat-leaves.mjs", "npc-carry.mjs", "called-shot.mjs"]) expect(readFileSync(join(SCRIPTS, f), "utf8"), f).toMatch(/from "\.\/fly-speed\.mjs"/);
  });
});

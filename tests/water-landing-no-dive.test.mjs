import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { softLandingReduction, WATER_SOFT_LANDING_FEET } from "../scripts/carry-landing.mjs";

// #4238: Player Core "Falling" takes 20 ft off a fall into water, 30 if the creature intentionally dove. The module has no voluntary descent, so there is no dive path:
// the reduction is 20 or 0 and nothing passes a dive argument. A new fall path needs a spec before it changes that.
const SCRIPTS = new URL("../scripts/", import.meta.url);
const files = readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs"));
const codeLines = (text) => text.split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).map((l) => l.replace(/\/\/.*$/, ""));
const CALLERS = ["combat-base-reactions.mjs", "dungeon-strike-riders.mjs", "flyer-fall.mjs"]; // the forced-move drop-off (#4243), the carried-creature release and the flyer that loses flight

describe("water landing has no intentional-dive path (#4238)", () => {
  it("is 20 ft and takes one argument", () => {
    expect(WATER_SOFT_LANDING_FEET).toBe(20);
    expect(softLandingReduction.length).toBe(1);
  });
  it("returns exactly 20 for water (Set live, Array) and 0 otherwise, never anything else", () => {
    expect(softLandingReduction(new Set(["water"]))).toBe(20);
    expect(softLandingReduction(["water"])).toBe(20);
    for (const v of [new Set(), new Set(["rubble"]), ["rubble"], null, undefined, "water", 5, {}]) expect([0, 20]).toContain(softLandingReduction(v));
    for (const v of [new Set(), ["rubble"], null, "water"]) expect(softLandingReduction(v)).toBe(0);
  });
  it("only the three known fall paths call it, each with one landing-kinds argument", () => {
    const hit = [];
    const bad = [];
    for (const f of files) {
      if (f === "carry-landing.mjs") continue;
      const text = codeLines(readFileSync(new URL(f, SCRIPTS), "utf8")).join("\n");
      const calls = [...text.matchAll(/softLandingReduction\(/g)];
      if (!calls.length) continue;
      hit.push(f);
      for (const m of calls) {
        const open = m.index + m[0].length - 1;
        let depth = 0, j = open;
        for (; j < text.length; j++) { if (text[j] === "(") depth++; else if (text[j] === ")" && --depth === 0) break; }
        const call = text.slice(m.index, j + 1);
        if (!/^softLandingReduction\((landingKinds\([^,]*(,[^,]*){2}\)|landingKindsAtCell\([^,]*,[^,]*,.*\))\)$/.test(call.replace(/\s+/g, " "))) bad.push(`${f}: ${call}`);
      }
    }
    const why = "a new fall path needs a spec: is it a voluntary descent (30 ft if the creature dove) or a forced fall (20 ft)? (#4238)";
    expect(hit.sort(), why).toEqual([...CALLERS].sort());
    expect(bad, why).toEqual([]);
  });
  it("no code identifier for a dive in scripts/", () => {
    const found = [];
    for (const f of files) codeLines(readFileSync(new URL(f, SCRIPTS), "utf8")).forEach((l, i) => { if (/\b(dove|dived|intentionalDive|intentionallyDove)\b/.test(l)) found.push(`${f}:${i + 1}`); });
    expect(found).toEqual([]);
  });
  it("the scan bites: a second argument or a dive identifier fails", () => {
    const re = /^softLandingReduction\(landingKinds\([^,]*(,[^,]*){2}\)\)$/;
    expect(re.test("softLandingReduction(landingKinds(scene, token, 0))")).toBe(true);
    expect(re.test("softLandingReduction(landingKinds(scene, token, 0), true)")).toBe(false);
  });
});

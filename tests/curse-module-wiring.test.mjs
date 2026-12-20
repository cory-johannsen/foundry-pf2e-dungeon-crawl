import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// #2763: module.mjs must register the curse hooks (all clients' halving wrapper, the GM-only hooks and Opkherab's grab observer).
const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");

describe("module.mjs registers the Death Grip / Devour Life machinery (#2763)", () => {
  it("registers the curse hooks through safeRegister at top level", () => {
    expect(src).toMatch(/safeRegister\("registerCurseHooks", \(\) => registerCurseHooks\(Hooks,/);
  });
  it("installs the cursed-healing applyDamage wrapper at ready, on every client (no isGM gate on the line)", () => {
    const line = src.split("\n").find((l) => l.includes("installCursedHealingWrapper({"));
    expect(line).toMatch(/Hooks\.once\("ready"/);
    expect(line).not.toMatch(/isGM/);
  });
  it("loads the curse passive table and registers Opkherab's grab observer after it", () => {
    const load = src.indexOf("await loadCursePassives()");
    const reg = src.indexOf('safeRegister("registerOpkherabGrab"');
    expect(load).toBeGreaterThan(-1);
    expect(reg).toBeGreaterThan(load);
  });
  it("builds Opkherab's deps from the reaction-aware save and condition appliers", () => {
    expect(src).toMatch(/rollSaveWithReactions\(combat, grabber, victim, "fortitude", dc\)/);
    expect(src).toMatch(/applyConditionWithReactions\(combat, victim,/);
  });
});

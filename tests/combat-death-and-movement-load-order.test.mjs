import { describe, it, expect, vi } from "vitest";

// #2728 PR 7: the load-order half of tests/combat-death-and-movement-moved.test.mjs (its own file: the seam registry is a module-level
// singleton, so a file that imports the core a second time would see every seam registered twice).
const SEAMS = ["applyDefeatIfReducedToZero", "strideByPosture", "executeAllyProtectionBody", "executeAttackTriggeredReaction", "interceptSpellCasting", "armAgentTimeout", "computeNpcSelfEntries", "executeNpcSelfCandidate"];
const INJECTIONS = ["registerTurnStartFeatDeps", "setTrapSaveCover", "installInstantBackup", "installAllyReactions"];

const log = vi.hoisted(() => []);
vi.mock("../scripts/combat-seams.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, registerSeam: (name, fn) => (log.push(`seam:${name}`), real.registerSeam(name, fn)) };
});
vi.mock("../scripts/turn-start-feat-trigger.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, registerTurnStartFeatDeps: (...a) => (log.push("inject:registerTurnStartFeatDeps"), real.registerTurnStartFeatDeps(...a)) };
});
vi.mock("../scripts/trap-combat.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, setTrapSaveCover: (...a) => (log.push("inject:setTrapSaveCover"), real.setTrapSaveCover(...a)) };
});
vi.mock("../scripts/instant-backup.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, installInstantBackup: (...a) => (log.push("inject:installInstantBackup"), real.installInstantBackup(...a)) };
});
vi.mock("../scripts/gunslinger-ally-reactions.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, installAllyReactions: (...a) => (log.push("inject:installAllyReactions"), real.installAllyReactions(...a)) };
});

describe("registration order with the new module loaded (#2728 PR 7)", () => {
  it("all eight seams are registered before any of the four injections while the core loads", async () => {
    log.length = 0;
    vi.resetModules();
    await import("../scripts/dungeon-combat.mjs");
    const seams = log.filter((e) => e.startsWith("seam:")).map((e) => e.slice(5));
    expect([...seams].sort()).toEqual([...SEAMS].sort());
    const inj = log.filter((e) => e.startsWith("inject:")).map((e) => e.slice(7));
    expect([...inj].sort()).toEqual([...INJECTIONS].sort());
    expect(Math.max(...log.map((e, i) => (e.startsWith("seam:") ? i : -1)))).toBeLessThan(log.findIndex((e) => e.startsWith("inject:")));
  });

  it("loading the module alone registers nothing (no seam, no injection)", async () => {
    log.length = 0;
    vi.resetModules();
    await import("../scripts/combat-death-and-movement.mjs");
    expect(log).toEqual([]);
  });
});

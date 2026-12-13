// #2234: a live trap that fires plays one trapTrigger sound, before the announcement and the damage.
// Flags are read as the live code reads them: hazardActor.getFlag(MODULE_ID, key) -> boolean (module flags on the
// hazard actor); trapHazard/trapSpent are flags on the hazard token document.
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));

const { handleTrapTokenMove, attemptTrapDisableForScene } = await import("../scripts/trap-combat.mjs");

const MODULE_ID = "pf2e-dungeon-crawl";
const priorGame = globalThis.game;

function flagged(initial = {}) {
  const flags = { ...initial };
  return {
    flags,
    getFlag: (m, k) => (m === MODULE_ID ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => {
      flags[k] = v;
    }),
  };
}
function makeHazard({ actorFlags = {} } = {}) {
  const actor = Object.assign(flagged(actorFlags), { id: "haz1", name: "Spiked Pit" });
  const tok = Object.assign(flagged({ trapHazard: true }), { x: 100, y: 100, width: 1, height: 1, hidden: false, actor, update: vi.fn(async () => {}) });
  return tok;
}
function makeMover(hazard, extra = {}) {
  const hazards = [hazard];
  const scene = { grid: { size: 100, distance: 5 }, tokens: hazards };
  return { x: 100, y: 100, width: 1, height: 1, elevation: 0, parent: scene, name: "Valeros", actor: { id: "pc1", name: "Valeros" }, object: { id: "o" }, ...extra };
}

let order, deps, playTrapSound;
beforeEach(() => {
  order = [];
  playTrapSound = vi.fn(() => order.push("sound"));
  deps = {
    isGM: () => true,
    isPartyActor: () => true,
    isCombatActive: () => false,
    whisperGM: vi.fn(async () => {}),
    announce: vi.fn(async () => order.push("announce")),
    triggerTrap: vi.fn(async () => order.push("trigger")),
    rollTrapDetection: vi.fn(async () => ({ detected: false })),
    playTrapSound,
  };
});

describe("handleTrapTokenMove trap sound (#2234)", () => {
  it("a live trap stepped on plays once, before the announcement and the damage", async () => {
    const h = makeHazard();
    await handleTrapTokenMove(makeMover(h), { x: 100 }, deps);
    expect(playTrapSound).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["sound", "announce", "trigger"]);
  });
  it("a disabled trap is silent but still marked triggered and spent", async () => {
    const h = makeHazard({ actorFlags: { trapDisabled: true } });
    await handleTrapTokenMove(makeMover(h), { x: 100 }, deps);
    expect(playTrapSound).not.toHaveBeenCalled();
    expect(h.actor.flags.trapTriggered).toBe(true);
    expect(h.flags.trapSpent).toBe(true);
  });
  it("an already triggered trap is silent", async () => {
    const h = makeHazard({ actorFlags: { trapTriggered: true } });
    await handleTrapTokenMove(makeMover(h), { x: 100 }, deps);
    expect(playTrapSound).not.toHaveBeenCalled();
  });
  it("a detection-only move is silent", async () => {
    const h = makeHazard();
    const mover = makeMover(h, { x: 400, y: 100 }); // beside, not on the trap
    mover.actor.perception = { rank: 3 };
    await handleTrapTokenMove(mover, { x: 400 }, { ...deps, rollTrapDetection: vi.fn(async () => ({ detected: true })) });
    expect(playTrapSound).not.toHaveBeenCalled();
  });
  it("a token flying over a pressure plate is silent", async () => {
    const h = makeHazard();
    await handleTrapTokenMove(makeMover(h, { elevation: 10 }), { x: 100 }, deps);
    expect(playTrapSound).not.toHaveBeenCalled();
  });
  it("a throwing sound dep does not stop the announcement, damage or spent mark, and logs once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    deps.playTrapSound = vi.fn(() => {
      throw new Error("boom");
    });
    const h = makeHazard();
    await handleTrapTokenMove(makeMover(h), { x: 100 }, deps);
    expect(order).toEqual(["announce", "trigger"]);
    expect(h.flags.trapSpent).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("attemptTrapDisableForScene trap sound (#2234)", () => {
  let hazard, scene;
  beforeEach(() => {
    hazard = makeHazard();
    const attempter = { id: "a1", name: "Seelah" };
    scene = { tokens: { find: (fn) => [hazard, { actor: attempter, object: { id: "o2" }, getFlag: () => undefined }].find(fn) } };
    globalThis.game = { scenes: { get: () => scene }, actors: { get: () => attempter } };
  });
  const run = (outcome) =>
    attemptTrapDisableForScene("s1", "a1", "thievery", { ...deps, rollTrapDisableAttempt: async () => ({ outcome, disabled: outcome === "success" }) });

  it("a critically failed attempt plays once, before the announcement", async () => {
    await run("criticalFailure");
    expect(playTrapSound).toHaveBeenCalledTimes(1);
    expect(order.slice(0, 2)).toEqual(["sound", "announce"]);
    expect(order).toContain("trigger");
  });
  it.each(["failure", "success"])("a %s is silent", async (o) => {
    await run(o);
    expect(playTrapSound).not.toHaveBeenCalled();
  });
  it("a throwing sound dep does not stop the trap resolving, and logs once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    deps.playTrapSound = vi.fn(() => {
      throw new Error("boom");
    });
    await run("criticalFailure");
    expect(order).toEqual(["announce", "trigger"]);
    expect(hazard.flags.trapSpent).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    globalThis.game = priorGame;
  });
});

import { describe, it, expect, beforeEach, vi } from "vitest";
import { unevenZoneFor, balanceConsequence, walkStepsBalanced } from "../scripts/terrain-balance.mjs";
import { strideByPosture } from "../scripts/dungeon-combat.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #973 Task 5a (#984 amendment): Balance on uneven ground.

const c = (gx) => ({ gx, gy: 0 });
const steps = [c(1), c(2), c(3), c(4), c(5)];

function deps({ uneven = [2, 3], outcome = "success", offGuard = false } = {}) {
  const log = [];
  let off = offGuard;
  return {
    log,
    unevenAt: (cell) => (uneven.includes(cell.gx) ? { kind: "uneven", balanceDC: 18 } : null),
    walk: vi.fn(async (cells) => { log.push(`walk ${cells.map((x) => x.gx).join(",")}`); }),
    rollBalance: vi.fn(async (dc) => { log.push(`balance dc${dc}`); return outcome; }),
    hasOffGuard: () => off,
    addOffGuard: vi.fn(async () => { off = true; log.push("off-guard on"); }),
    removeOffGuard: vi.fn(async () => { off = false; log.push("off-guard off"); }),
    fallProne: vi.fn(async () => { log.push("prone"); }),
    note: vi.fn(async () => {}),
  };
}

describe("unevenZoneFor / balanceConsequence", () => {
  it("honors appliesToModes and the zone's own excluded source", () => {
    const terrain = { zones: [{ kind: "uneven", balanceDC: 18, appliesToModes: ["fly"] }] };
    expect(unevenZoneFor(terrain, { mode: "land" })).toBeNull();
    expect(unevenZoneFor({ zones: [{ kind: "uneven", excludeSourceTokenId: "src" }] }, { tokenId: "src" })).toBeNull();
    expect(unevenZoneFor({ zones: [{ kind: "uneven", balanceDC: 5 }] })).toEqual({ kind: "uneven", balanceDC: 5 });
    expect(unevenZoneFor({ zones: [{ kind: "water" }] })).toBeNull();
  });
  it("maps outcomes per the real Balance table", () => {
    expect(balanceConsequence("criticalSuccess")).toEqual({ proceed: true, prone: false });
    expect(balanceConsequence("success")).toEqual({ proceed: true, prone: false });
    expect(balanceConsequence("failure")).toEqual({ proceed: false, prone: false });
    expect(balanceConsequence("criticalFailure")).toEqual({ proceed: false, prone: true });
  });
});

describe("walkStepsBalanced (#984)", () => {
  it("applies Off-Guard from the first uneven square whatever the outcome, and removes it after leaving (Review Focus)", async () => {
    for (const outcome of ["criticalSuccess", "success"]) {
      const d = deps({ outcome });
      const result = await walkStepsBalanced(steps, d);
      expect(result.stopped).toBe(false);
      expect(d.log).toEqual(["walk 1", "off-guard on", "balance dc18", "walk 2", "balance dc18", "walk 3", "walk 4,5", "off-guard off"]);
    }
  });

  it("does not stay Off-Guard when the move ends on uneven ground", async () => {
    const d = deps({ uneven: [4, 5] });
    await walkStepsBalanced(steps, d);
    expect(d.removeOffGuard).not.toHaveBeenCalled();
  });

  it("failure: the step is not taken and the rest of the path is abandoned", async () => {
    const d = deps({ outcome: "failure" });
    const result = await walkStepsBalanced(steps, d);
    expect(result.stopped).toBe(true);
    expect(d.log).toEqual(["walk 1", "off-guard on", "balance dc18", "off-guard off"]);
    expect(d.fallProne).not.toHaveBeenCalled();
  });

  it("critical failure: falls prone and the remaining movement ends", async () => {
    const d = deps({ outcome: "criticalFailure" });
    const result = await walkStepsBalanced(steps, d);
    expect(result.stopped).toBe(true);
    expect(d.fallProne).toHaveBeenCalledOnce();
    expect(d.log.filter((l) => l.startsWith("walk"))).toEqual(["walk 1"]);
  });

  it("a mover that starts on uneven ground keeps its Off-Guard when a Balance fails", async () => {
    const d = deps({ outcome: "failure", offGuard: true });
    await walkStepsBalanced(steps, d, { startUneven: true });
    expect(d.addOffGuard).not.toHaveBeenCalled();
    expect(d.removeOffGuard).not.toHaveBeenCalled();
  });

  it("a path with no uneven square is a single walk and never rolls", async () => {
    const d = deps({ uneven: [] });
    await walkStepsBalanced(steps, d);
    expect(d.rollBalance).not.toHaveBeenCalled();
    expect(d.log).toEqual(["walk 1,2,3,4,5"]);
  });
});

describe("Balance through a real Stride (#984)", () => {
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  });
  function scene(outcomeDegree) {
    const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, speed: 30 });
    const target = makeCombatant({ id: "gob", gx: 12, gy: 1, disposition: 1 });
    mover.actor.skills = { acrobatics: { roll: vi.fn(async () => ({ degreeOfSuccess: outcomeDegree })) } };
    const combat = makeCombat(mover, [target], { picks: [], width: 20 });
    combat.scene.regions = [{
      behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "uneven", balanceDC: 18 } }],
      getFlag: () => undefined,
      testPoint: ({ x }) => Math.floor(x / G) >= 2 && Math.floor(x / G) <= 3,
    }];
    globalThis.game.user.update = vi.fn(async () => {});
    return { mover, target, combat };
  }

  it("success: crosses the uneven ground at double cost and ends Off-Guard-free", async () => {
    const { mover, target, combat } = scene(2);
    expect(await strideByPosture(combat, mover, "approach", target)).toBe("moved");
    // 6 squares of Speed: 1 + 2 + 2 (two uneven squares, double) + 1 = 6 -> column 4
    expect(mover.token.x).toBe(4 * G);
    expect(mover.actor.skills.acrobatics.roll).toHaveBeenCalledTimes(2);
    expect(mover.actor.increaseCondition).toHaveBeenCalledWith("off-guard");
  });

  it("failure: stops on the square before the uneven ground and is not reported moved-to-destination", async () => {
    const { mover, target, combat } = scene(1);
    await strideByPosture(combat, mover, "approach", target);
    expect(mover.token.x).toBe(1 * G);
  });

  it("critical failure: falls Prone", async () => {
    const { mover, target, combat } = scene(0);
    await strideByPosture(combat, mover, "approach", target);
    expect(mover.actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(mover.token.x).toBe(1 * G);
  });
});

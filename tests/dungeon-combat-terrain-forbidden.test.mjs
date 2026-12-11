import { describe, it, expect, beforeEach, vi } from "vitest";
import { strideByPosture } from "../scripts/dungeon-combat.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #1843: a Region with the Terrain behavior, kind "forbidden", is never entered by AI movement.

/** A rectangular Region over grid columns [gx0, gx1] and rows [gy0, gy1] with the forbidden Terrain behavior. */
function zone(id, gx0, gx1, gy0 = -50, gy1 = 50) {
  return {
    id,
    behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "forbidden" } }],
    getFlag: () => undefined,
    testPoint: ({ x, y }) => {
      const gx = Math.floor(x / G);
      const gy = Math.floor(y / G);
      return gx >= gx0 && gx <= gx1 && gy >= gy0 && gy <= gy1;
    },
  };
}

function setup({ regions, moverAt = [0, 1], goblinAt = 10, land = 60 }) {
  const mover = makeCombatant({ id: "npc", gx: moverAt[0], gy: moverAt[1], disposition: -1, speed: land });
  mover.actor.system.movement.speeds.land = { value: land };
  const gob = makeCombatant({ id: "gob", gx: goblinAt, gy: 1, disposition: 1 });
  const combat = makeCombat(mover, [gob], { picks: [], width: 20, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, gob];
  combat.scene.regions = regions;
  return { mover, combat, gob };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class { async evaluate() { this.total = 2; return this; } };
});

const approach = (s) => strideByPosture(s.combat, s.mover, "approach", s.gob);

describe("AI movement and forbidden zones (#1843)", () => {
  it("a target behind a forbidden strip with no way around reports a forbidden-zone block and does not move", async () => {
    const s = setup({ regions: [zone("A", 5, 5)] });
    expect(await approach(s)).toBe("blocked-by-forbidden-zone");
    expect(s.mover.token.x).toBe(0);
  });

  it("a mover standing in a zone walks out of it (toward a target outside)", async () => {
    const s = setup({ regions: [zone("A", 0, 1)], moverAt: [0, 1], goblinAt: 8 });
    expect(await approach(s)).toBe("moved");
    expect(s.mover.token.x).toBeGreaterThan(G);
  });

  it("a mover in one zone cannot enter a different zone beside it", async () => {
    const s = setup({ regions: [zone("A", 0, 1), zone("B", 2, 3)], goblinAt: 8 });
    expect(await approach(s)).toBe("blocked-by-forbidden-zone");
    expect(s.mover.token.x).toBe(0);
  });

  it("takes a route around a short zone when one exists", async () => {
    const s = setup({ regions: [zone("A", 5, 5, 0, 1)] });
    expect(await approach(s)).toBe("moved");
    expect(s.mover.token.x).toBe(9 * G);
  });

  it("a scene with only a non-forbidden terrain Region is unaffected", async () => {
    const s = setup({ regions: [{ ...zone("A", 5, 5), behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "rubble" } }] }] });
    expect(await approach(s)).toBe("moved");
  });
});

import { describe, it, expect, beforeEach, vi } from "vitest";
import { strideByPosture } from "../scripts/dungeon-combat.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #1972: a form with `shareSpaces` (Cloud of Giggles: "occupy the same space as other creatures") lets the
// dragon's OWN movement skip creature squares. Walls and living cover still block it; other creatures' movement
// is unchanged, except that one standing inside the cloud can leave it.

/** The actor is in a form recorded like Cloud of Giggles' (live shape: plain flag object, effect found by id in `actor.items`). */
function intoForm(actor, over = {}) {
  const store = { form: { slug: "cloud-of-giggles", name: "Cloud of Giggles", entryKey: "k", effectUuid: `${actor.uuid}.Item.fx1`, dismissCost: 1, restricts: [], ...over } };
  actor.items = Object.assign([], { get: (id) => (id === "fx1" ? { id } : undefined) });
  actor.getFlag = (_n, k) => store[k];
  actor.setFlag = vi.fn(async (_n, k, v) => { store[k] = v; });
  actor.unsetFlag = vi.fn(async (_n, k) => { delete store[k]; });
}

const size = (c, n) => { c.token.width = n; c.token.height = n; };

/**
 * A three-row corridor 40 squares long. The mover starts at column 0 and approaches `far`, 30 squares along.
 * `blockers` are [gx, gy, disposition] standing creatures in its way.
 */
function setup({ form = { shareSpaces: true, onlyFly: true }, flySpeed = 80, blockers = [], walls = [], cover = [], moverSquares = 1, moverAt = [0, 0] } = {}) {
  const mover = makeCombatant({ id: "dragon", gx: moverAt[0], gy: moverAt[1], disposition: -1, speed: flySpeed });
  mover.actor.system.movement.speeds.fly = { value: flySpeed };
  size(mover, moverSquares);
  if (form) intoForm(mover.actor, form);
  const far = makeCombatant({ id: "far", gx: 30, gy: 0, disposition: 1 });
  const others = blockers.map(([gx, gy, disposition], i) => makeCombatant({ id: `b${i}`, gx, gy, disposition }));
  const combat = makeCombat(mover, [far, ...others], { picks: [], width: 40, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, far, ...others];
  combat.scene.walls = { contents: walls.map(([x1, y1, x2, y2]) => ({ c: [x1 * G, y1 * G, x2 * G, y2 * G], move: 20, door: 0, ds: 0 })) };
  combat.scene.tokens = cover.map(([gx, gy]) => ({ x: gx * G, y: gy * G, width: 1, height: 1, getFlag: (_m, k) => (k === "coverItem" ? true : undefined), actor: { system: { attributes: { hp: { value: 10 } } } } }));
  return { mover, combat, far, others };
}

const approach = (s, who = s.mover) => strideByPosture(s.combat, who, "approach", s.far);
const cellX = (c) => Math.round(c.token.x / G);

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class { async evaluate() { this.total = 2; return this; } };
});

describe("the dragon's own movement shares creature squares (#1972)", () => {
  // 80 ft = 16 squares: the Stride would end at column 16.
  it("ends its move on a square holding an ally", async () => {
    const s = setup({ blockers: [[16, 0, -1], [16, 1, -1], [16, 2, -1]] });
    await approach(s);
    expect(cellX(s.mover)).toBe(16);
  });

  it("ends its move on a square holding an enemy", async () => {
    const s = setup({ blockers: [[16, 0, 1], [16, 1, 1], [16, 2, 1]] });
    await approach(s);
    expect(cellX(s.mover)).toBe(16);
  });

  it("walks through a line of enemies that fills the corridor", async () => {
    const s = setup({ blockers: [[8, 0, 1], [8, 1, 1], [8, 2, 1]] });
    expect(await approach(s)).toBe("moved");
    expect(cellX(s.mover)).toBe(16);
  });

  it("a 3 by 3 cloud (the live token size after the form) passes through the line too and ends sharing an ally's square", async () => {
    const s = setup({ moverSquares: 3, blockers: [[8, 0, 1], [8, 1, 1], [8, 2, 1], [16, 1, -1]] });
    expect(await approach(s)).toBe("moved");
    expect(cellX(s.mover)).toBe(16);
  });

  it("is still stopped by a wall across the corridor", async () => {
    const s = setup({ walls: [[8, 0, 8, 3]] });
    await approach(s);
    expect(cellX(s.mover)).toBeLessThan(8);
  });

  it("is still stopped by a living cover item", async () => {
    const s = setup({ cover: [[8, 0], [8, 1], [8, 2]] });
    await approach(s);
    expect(cellX(s.mover)).toBeLessThan(8);
  });

  it("does not whisper the overlap diagnostic when it ends sharing a square", async () => {
    const s = setup({ blockers: [[16, 0, 1], [16, 1, 1], [16, 2, 1]] });
    await approach(s);
    expect(cellX(s.mover)).toBe(16);
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });
});

describe("everyone else is unchanged (#1972)", () => {
  it("the same dragon out of the form is blocked by the enemy line and lands short of an ally", async () => {
    const line = setup({ form: null, blockers: [[8, 0, 1], [8, 1, 1], [8, 2, 1]] });
    await approach(line);
    expect(cellX(line.mover)).toBeLessThan(8);
    const ally = setup({ form: null, blockers: [[16, 0, -1], [16, 1, -1], [16, 2, -1]] });
    await approach(ally);
    expect(cellX(ally.mover)).toBe(15);
  });

  it("a form record without shareSpaces (an older record, or Sand Form) is unchanged", async () => {
    const s = setup({ form: { shareSpaces: undefined, onlyFly: true }, blockers: [[8, 0, 1], [8, 1, 1], [8, 2, 1]] });
    await approach(s);
    expect(cellX(s.mover)).toBeLessThan(8);
  });

  it("a goblin cannot walk through the 3 by 3 cloud blocking the corridor, nor through another goblin", async () => {
    const s = setup({ moverSquares: 3, moverAt: [8, 0], form: { shareSpaces: true, onlyFly: true } });
    const goblin = makeCombatant({ id: "gob", gx: 0, gy: 1, disposition: 1, speed: 120 });
    goblin.actor.system.movement.speeds.land = { value: 120 };
    s.combat.combatants.push(goblin);
    s.combat.turns.push(goblin);
    // the goblin is on the dragon's side (hostile to the dragon); the cloud fills the whole corridor at columns 8-10
    s.far.token.x = 20 * G;
    await strideByPosture(s.combat, goblin, "approach", s.far);
    expect(cellX(goblin)).toBeLessThan(8);
  });

  it("a creature standing inside the cloud can walk out of it", async () => {
    const s = setup({ moverSquares: 3, moverAt: [8, 0] });
    const goblin = makeCombatant({ id: "gob", gx: 9, gy: 1, disposition: 1, speed: 120 });
    goblin.actor.system.movement.speeds.land = { value: 120 };
    s.combat.combatants.push(goblin);
    s.combat.turns.push(goblin);
    s.far.token.x = 30 * G;
    expect(await strideByPosture(s.combat, goblin, "approach", s.far)).toBe("moved");
    expect(cellX(goblin)).toBeGreaterThan(10);
  });
});

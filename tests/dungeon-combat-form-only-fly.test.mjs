import { describe, it, expect, beforeEach, vi } from "vitest";
import { strideByPosture, stepToward, computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { effectiveMoveMode, effectiveMoveModes } from "../scripts/form-state.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1972: while a form's `onlyFly` record flag is set (Cloud of Giggles: "They can only use their fly Speed"),
// every move is planned in fly mode and no land, swim, burrow or climb move is offered.

const GALLOP = "<p>The riding horse Strides twice. It has a +10-foot circumstance bonus to its Speed during these Strides.</p>";
const SWOOP = "<p>The giant dragonfly Flies up to its Speed and makes one mandible Strike at any point during that movement.</p>";

function ability({ id, name, description, cost = 1 }) {
  return {
    id, name, slug: null, type: "action",
    system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: [] }, frequency: null, description: { value: description } },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

/** Puts the actor in a form recorded like Cloud of Giggles' (live shape: plain object flag, effect item found by id in `actor.items`). */
function intoForm(actor, over = {}) {
  const store = { form: { slug: "cloud-of-giggles", name: "Cloud of Giggles", entryKey: "k", effectUuid: `${actor.uuid}.Item.fx1`, dismissCost: 1, restricts: [], ...over } };
  const items = Object.assign([], { get: (id) => (id === "fx1" ? { id } : undefined) });
  actor.items = items;
  actor.getFlag = (_n, k) => store[k];
  actor.setFlag = vi.fn(async (_n, k, v) => { store[k] = v; });
  actor.unsetFlag = vi.fn(async (_n, k) => { delete store[k]; });
  return store;
}

function setup({ land = 60, fly = 160, goblinAt = 30, form = { onlyFly: true }, abilities = [], strikes = [], width = 40 } = {}) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, speed: land, action: abilities, actions: strikes });
  mover.actor.system.movement.speeds.land = { value: land };
  mover.actor.system.movement.speeds.fly = fly == null ? null : { value: fly };
  if (form) intoForm(mover.actor, form);
  const gob = makeCombatant({ id: "gob", gx: goblinAt, gy: 1, disposition: 1 });
  const combat = makeCombat(mover, [gob], { picks: [], width, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, gob];
  return { mover, gob, combat };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class { async evaluate() { this.total = 2; return this; } };
});

describe("effectiveMoveModes / effectiveMoveMode (#1972)", () => {
  it("passes every mode through unless the form is onlyFly, then keeps fly alone", () => {
    const { mover } = setup({ form: null });
    expect(effectiveMoveModes(mover.actor, ["land", "fly", "swim"])).toEqual(["land", "fly", "swim"]);
    expect(effectiveMoveMode(mover.actor, "land")).toBe("land");
    const { mover: cloud } = setup({ form: { onlyFly: true } });
    expect(effectiveMoveModes(cloud.actor, ["land", "fly", "swim", "burrow", "climb"])).toEqual(["fly"]);
    expect(effectiveMoveModes(cloud.actor, ["land", "swim"])).toEqual([]);
    for (const mode of ["land", "swim", "burrow", "climb", "fly"]) expect(effectiveMoveMode(cloud.actor, mode)).toBe("fly");
  });
});

describe("strideByPosture in an onlyFly form (#1972)", () => {
  it("plans in fly mode: the dragon (land 60, fly 160) covers its fly Speed, not its land Speed", async () => {
    const s = setup();
    expect(await strideByPosture(s.combat, s.mover, "approach", s.gob)).toBe("moved");
    expect(s.mover.token.x).toBe(29 * G); // 160 ft = 32 squares, stops adjacent to the target
  });

  it("out of the form the same dragon walks its land Speed", async () => {
    const s = setup({ form: null });
    await strideByPosture(s.combat, s.mover, "approach", s.gob);
    expect(s.mover.token.x).toBe(12 * G); // 60 ft = 12 squares
  });

  it("a form record without onlyFly (an older record, or Sand Form) is unchanged", async () => {
    const s = setup({ form: { onlyFly: undefined } });
    await strideByPosture(s.combat, s.mover, "approach", s.gob);
    expect(s.mover.token.x).toBe(12 * G);
  });

  it("an explicit land, swim, burrow or climb mode is still planned in fly mode", async () => {
    for (const mode of ["land", "swim", "burrow", "climb"]) {
      const s = setup();
      s.mover.actor.system.movement.speeds.swim = { value: 20 };
      await strideByPosture(s.combat, s.mover, "approach", s.gob, { mode });
      expect(s.mover.token.x, mode).toBe(29 * G);
    }
  });

  it("a dragon with no fly Speed in the form plans no move", async () => {
    for (const fly of [null, 0]) {
      const s = setup({ fly });
      expect(await strideByPosture(s.combat, s.mover, "approach", s.gob), String(fly)).toBe("no-speed");
      expect(s.mover.token.x).toBe(0);
    }
  });
});

describe("stepToward in an onlyFly form (#1972)", () => {
  it("steps at the fly Speed, and with no fly Speed reports no-speed", async () => {
    const s = setup();
    expect(await stepToward(s.combat, s.mover, s.gob, 30)).toBe("moved");
    expect(s.mover.token.x).toBe(29 * G);
    const none = setup({ fly: null });
    expect(await stepToward(none.combat, none.mover, none.gob, 30)).toBe("no-speed");
  });

  it("out of the form it steps at the land Speed", async () => {
    const s = setup({ form: null });
    await stepToward(s.combat, s.mover, s.gob, 30);
    expect(s.mover.token.x).toBe(12 * G);
  });
});

describe("NPC move abilities in an onlyFly form (#1972)", () => {
  const mandible = () => [makeStrike(makeWeapon({ id: "w1", slug: "mandible" }))];
  const abilities = () => [ability({ id: "g1", name: "Gallop", description: GALLOP, cost: 2 }), ability({ id: "s1", name: "Swoop", description: SWOOP, cost: 2 })];
  const offered = (s) => [...new Set(computeNpcMoveEntries(s.combat, s.mover, [s.gob], 3).map((e) => e.itemId))].sort();

  it("offers the land move (Gallop) and the fly move (Swoop) out of the form", () => {
    expect(offered(setup({ form: null, abilities: abilities(), strikes: mandible(), goblinAt: 5 }))).toEqual(["g1", "s1"]);
  });

  it("offers only the fly move in the form", () => {
    expect(offered(setup({ abilities: abilities(), strikes: mandible(), goblinAt: 5 }))).toEqual(["s1"]);
  });
});

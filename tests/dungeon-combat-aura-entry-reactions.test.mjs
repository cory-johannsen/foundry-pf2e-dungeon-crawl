import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  ownAuraRadiusFeet,
  enteredAura,
  resolveAuraEntryReactions,
  strideByPosture,
  stepToward,
} from "../scripts/dungeon-combat.mjs";
import { installStubs, creature, makeCombat, GRID } from "./helpers/reaction-wiring-stubs.mjs";

// #1888 Task 3 gate (step 1): the seam. Both Stride-end seams hold the walk's first cell and its squares and
// already pass them to `resolveDarknessAfterWalk(combat, combatant, start, steps, gridSize)`:
//   stepToward (dungeon-combat.mjs, after offerReactiveStrikesAgainst): `start` = `tokenCell(me, gridSize)` from
//     planStrideToward, `waypoint.steps`;
//   strideByPosture: `plan.start`, `plan.waypoint.steps`.
// REAL SHAPES: `start` is a grid cell `{ gx, gy }` (tokenCell, dungeon-combat.mjs:12101); `steps` is an array of
// the same `{ gx, gy }` cells in walk order (the findPath waypoint); `gridSize` is the scene's pixel grid
// (`combat.scene.grid.size`), feet per square `combat.scene.grid.distance`. Both are in scope at both seams,
// so the aura trigger is wired at both. Items: the REAL pf2e 8.7.2 Gimmerling / Werendegar ability items in
// tests/fixtures/trip-up-items.json. An action item's `system.traits.value` is an Array on a live item
// (LaxArrayField, pf2e.mjs:122635); a Set is exercised too.

const items = JSON.parse(readFileSync(new URL("./fixtures/trip-up-items.json", import.meta.url), "utf8"));
const real = (creatureName, name) => {
  const row = items.find((r) => r.creature === creatureName && r.name === name);
  if (!row) throw new Error(`no fixture ${creatureName}: ${name}`);
  return { id: `${creatureName}-${name}`, name: row.name, type: row.type, slug: row.name.toLowerCase().replace(/\s+/g, "-"), system: structuredClone(row.system) };
};

const cell = (gx, gy) => ({ gx, gy });
const row = (y, from, to) => Array.from({ length: Math.abs(to - from) }, (_, i) => cell(from + Math.sign(to - from) * (i + 1), y));

describe("#1888 ownAuraRadiusFeet (reads the aura from the reactor's own item)", () => {
  const actorOf = (...its) => ({ items: its });
  it("Gimmerling and Werendegar: 15", () => {
    expect(ownAuraRadiusFeet(actorOf(real("Gimmerling", "Treacherous Aura"), real("Gimmerling", "Trip Up")))).toBe(15);
    expect(ownAuraRadiusFeet(actorOf(real("Werendegar", "Thorny Aura"), real("Werendegar", "Trip Up")))).toBe(15);
  });
  it("live shape: the item's Aura rule element carries the radius (pf2e Aura rule, system.rules[].radius); it wins over, and stands in for, the text", () => {
    const aura = real("Gimmerling", "Treacherous Aura");
    expect(aura.system.rules).toEqual([expect.objectContaining({ key: "Aura", radius: 15 })]);
    aura.system.description.value = "<p>An aura of tangled roots.</p>"; // text unreadable, the rule still says 15
    expect(ownAuraRadiusFeet(actorOf(aura))).toBe(15);
    const wider = real("Gimmerling", "Treacherous Aura");
    wider.system.rules[0].radius = 20; // rule and text disagree: the rule is the system's own value
    expect(ownAuraRadiusFeet(actorOf(wider))).toBe(20);
    const compendiumOnly = real("Gimmerling", "Treacherous Aura");
    compendiumOnly.system.rules = []; // text-only shape
    expect(ownAuraRadiusFeet(actorOf(compendiumOnly))).toBe(15);
  });
  it("a Set-typed traits collection reads the same as the live Array", () => {
    const aura = real("Gimmerling", "Treacherous Aura");
    aura.system.traits.value = new Set(aura.system.traits.value);
    expect(ownAuraRadiusFeet(actorOf(aura))).toBe(15);
  });
  it("null with no aura item, an unreadable aura, or two different radii", () => {
    expect(ownAuraRadiusFeet(actorOf(real("Gimmerling", "Trip Up")))).toBeNull();
    const vague = real("Gimmerling", "Treacherous Aura");
    vague.system.rules = [];
    vague.system.description.value = "<p>An aura of tangled roots.</p>";
    expect(ownAuraRadiusFeet(actorOf(vague))).toBeNull();
    const other = real("Werendegar", "Thorny Aura");
    other.system.description.value = other.system.description.value.replace("15 feet", "30 feet");
    other.system.rules = [];
    expect(ownAuraRadiusFeet(actorOf(real("Gimmerling", "Treacherous Aura"), other))).toBeNull();
    const same = real("Werendegar", "Thorny Aura");
    expect(ownAuraRadiusFeet(actorOf(real("Gimmerling", "Treacherous Aura"), same))).toBe(15);
  });
  it("an item without the aura trait is not an aura (a passive that merely starts with a distance)", () => {
    const notAura = real("Gimmerling", "Treacherous Aura");
    notAura.system.traits.value = ["primal"];
    expect(ownAuraRadiusFeet(actorOf(notAura))).toBeNull();
  });
});

describe("#1888 enteredAura (the walk's start cell and steps, as the Stride seams pass them)", () => {
  const reactorToken = { x: 5 * GRID, y: 2 * GRID, width: 1, height: 1 };
  const moverToken = { x: 0, y: 0, width: 1, height: 1 };
  const check = (start, steps) => enteredAura({ reactorToken, moverToken, startPoint: start, steps, radiusFeet: 15, gridSize: GRID, gridDistanceFt: 5 });
  it("starting outside and ending inside", () => {
    expect(check(cell(0, 0), row(0, 0, 3))).toBe(true);
  });
  it("starting outside, passing through and ending outside still enters", () => {
    expect(check(cell(0, 0), row(0, 0, 10))).toBe(true);
  });
  it("starting inside and staying inside, or leaving, does not enter", () => {
    expect(check(cell(4, 0), row(0, 4, 6))).toBe(false);
    expect(check(cell(4, 0), row(0, 4, 12))).toBe(false);
  });
  it("never within the radius", () => {
    expect(check(cell(0, 8), row(8, 0, 10))).toBe(false);
    expect(check(cell(0, 0), [])).toBe(false);
  });
});

// ---- resolution ---------------------------------------------------------------------------------------------

function sceneOf({ reactorAt = [6, 2], moverAt = [0, 0], reactorCreature = "Gimmerling", saveDegree = 0, aura = true } = {}) {
  const trip = real(reactorCreature, "Trip Up");
  const reactor = creature("g", reactorAt[0], reactorAt[1], { disposition: 1 });
  reactor.actor.items = [trip];
  if (aura) reactor.actor.items.push(real(reactorCreature, reactorCreature === "Gimmerling" ? "Treacherous Aura" : "Thorny Aura"));
  const mover = creature("pc", moverAt[0], moverAt[1], { disposition: -1, speed: 60 });
  const added = [];
  const damage = [];
  Object.assign(mover.actor, {
    conditions: [],
    traits: new Set(),
    saves: { reflex: { roll: async () => ({ degreeOfSuccess: saveDegree }) } },
    getCondition: () => null,
    increaseCondition: async (slug) => {
      added.push(slug);
      return { slug, setFlag: async () => {} };
    },
    applyDamage: async (a) => damage.push(a),
  });
  const combat = makeCombat([mover, reactor]);
  combat.combatant = mover;
  game.combats.contents = [combat];
  return { reactor, mover, combat, added, damage, trip };
}

function installDamage() {
  globalThis.CONFIG = {
    Dice: {
      rolls: [
        class DamageRoll {
          constructor(formula) {
            this.formula = formula;
            this.total = null;
          }
          async evaluate() {
            this.total = 9;
            return this;
          }
        },
      ],
    },
  };
}

beforeEach(() => {
  installStubs();
  installDamage();
});

describe("#1888 resolveAuraEntryReactions", () => {
  const walkIn = (extra = {}) => ({ start: cell(0, 0), steps: row(0, 0, 4), gridSize: GRID, ...extra });

  it("a mover that enters the aura gets the Reflex save, damage and conditions; the reaction is spent", async () => {
    const { reactor, mover, combat, added, damage } = sceneOf({ saveDegree: 0 });
    mover.token.x = 4 * GRID;
    const ran = await resolveAuraEntryReactions(combat, mover, walkIn());
    expect(ran).toHaveLength(1);
    expect(damage).toHaveLength(1);
    expect(damage[0].damage.formula).toBe("2d10[bludgeoning]");
    expect(added.sort()).toEqual(["off-guard", "prone"]);
    expect(combat.flags.reactionUsed).toEqual({ [reactor.id]: combat.round });
  });

  it("a mover that starts inside the aura does not trigger it", async () => {
    const { mover, combat, added } = sceneOf({ moverAt: [4, 0] });
    mover.token.x = 8 * GRID;
    await resolveAuraEntryReactions(combat, mover, { start: cell(4, 0), steps: row(0, 4, 8), gridSize: GRID });
    expect(added).toEqual([]);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("a mover that never reaches the aura does not trigger it", async () => {
    const { mover, combat, added } = sceneOf({ moverAt: [0, 10], reactorAt: [6, 2] });
    await resolveAuraEntryReactions(combat, mover, { start: cell(0, 10), steps: row(10, 0, 5), gridSize: GRID });
    expect(added).toEqual([]);
  });

  it("the reaction is not offered a second time (it is spent) to another mover in the same round", async () => {
    const { reactor, mover, combat, added } = sceneOf({ saveDegree: 2 });
    const second = creature("pc2", 0, 1, { disposition: -1 });
    second.actor.saves = { reflex: { roll: async () => ({ degreeOfSuccess: 0 }) } };
    second.actor.increaseCondition = async () => { throw new Error("must not be offered"); };
    combat.combatants.push(second);
    await resolveAuraEntryReactions(combat, mover, walkIn());
    expect(added).toEqual(["off-guard"]);
    expect(combat.flags.reactionUsed).toEqual({ [reactor.id]: combat.round });
    await resolveAuraEntryReactions(combat, second, { start: cell(0, 1), steps: row(1, 0, 4), gridSize: GRID });
    expect(added).toEqual(["off-guard"]);
  });

  it("a reaction already spent this round (for example on a crit-fail) is not offered by the aura", async () => {
    const { reactor, mover, combat, added } = sceneOf();
    combat.flags.reactionUsed = { [reactor.id]: combat.round };
    await resolveAuraEntryReactions(combat, mover, walkIn());
    expect(added).toEqual([]);
  });

  it("an unreadable aura offers nothing (the crit-fail half is unaffected)", async () => {
    const { mover, combat, added } = sceneOf({ aura: false });
    await resolveAuraEntryReactions(combat, mover, walkIn());
    expect(added).toEqual([]);
  });

  it("the mover's own ally is never offered the reaction", async () => {
    const { reactor, mover, combat, added } = sceneOf();
    reactor.token.disposition = -1;
    await resolveAuraEntryReactions(combat, mover, walkIn());
    expect(added).toEqual([]);
  });

  it("a defeated or non-agent reactor offers nothing", async () => {
    for (const mutate of [(r) => { r.isDefeated = true; }, (r) => { r.getFlag = () => false; r.actor.type = "character"; }]) {
      installStubs();
      installDamage();
      const { reactor, mover, combat, added } = sceneOf();
      mutate(reactor);
      await resolveAuraEntryReactions(combat, mover, walkIn());
      expect(added).toEqual([]);
    }
  });

  it("a disrupted walk counts only the squares actually reached (the token stopped before the aura)", async () => {
    const { mover, combat, added } = sceneOf();
    mover.token.x = 1 * GRID; // stopped after one square
    await resolveAuraEntryReactions(combat, mover, walkIn({ disrupted: true }));
    expect(added).toEqual([]);
  });

  it("never throws", async () => {
    const { mover, combat } = sceneOf();
    combat.combatants = null;
    await expect(resolveAuraEntryReactions(combat, mover, walkIn())).resolves.toEqual([]);
  });
});

describe("#1888 the Stride-end seams call it (real walks)", () => {
  it("strideByPosture: a Stride into the aura triggers Trip Up", async () => {
    const { reactor, mover, combat, added } = sceneOf({ saveDegree: 0 });
    const target = creature("t", 12, 0, { disposition: 1 });
    combat.combatants.push(target);
    const result = await strideByPosture(combat, mover, "approach", target);
    expect(result).toBe("moved");
    expect(added.sort()).toEqual(["off-guard", "prone"]);
    expect(combat.flags.reactionUsed).toEqual({ [reactor.id]: combat.round });
  });

  it("strideByPosture: a Stride that passes through the aura and ends outside still triggers it", async () => {
    const { reactor, mover, combat, added } = sceneOf({ saveDegree: 2, moverAt: [0, 0], reactorAt: [6, 2] });
    const target = creature("t", 12, 0, { disposition: 1 });
    combat.combatants.push(target);
    await strideByPosture(combat, mover, "approach", target);
    expect(mover.token.x / GRID).toBeGreaterThan(9);
    expect(added).toEqual(["off-guard"]);
    expect(combat.flags.reactionUsed).toEqual({ [reactor.id]: combat.round });
  });

  it("stepToward: a Stride into the aura triggers Trip Up", async () => {
    const { reactor, mover, combat, added } = sceneOf({ saveDegree: 1, reactorAt: [6, 2] });
    const target = creature("t", 12, 0, { disposition: 1 });
    combat.combatants.push(target);
    // `distanceSquares` is how far apart the two are (12 squares); the mover has 60 ft = 12 squares of Speed.
    expect(await stepToward(combat, mover, target, 12)).toBe("moved");
    expect(added).toEqual(["off-guard"]);
    expect(combat.flags.reactionUsed).toEqual({ [reactor.id]: combat.round });
  });

  it("strideByPosture: a Stride that stays out of the aura does nothing", async () => {
    const { mover, combat, added } = sceneOf({ moverAt: [0, 12], reactorAt: [6, 0] });
    const target = creature("t", 12, 12, { disposition: 1 });
    combat.combatants.push(target);
    await strideByPosture(combat, mover, "approach", target);
    expect(added).toEqual([]);
  });

  it("a Stride that suppresses reactions (Slink) never triggers it", async () => {
    const { mover, combat, added } = sceneOf();
    const target = creature("t", 12, 0, { disposition: 1 });
    combat.combatants.push(target);
    await strideByPosture(combat, mover, "approach", target, { suppressReactions: true });
    expect(added).toEqual([]);
  });
});

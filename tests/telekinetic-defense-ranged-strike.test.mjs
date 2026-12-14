import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { collectProximityReactionOptions, collectStrikeReactionOptions } from "../scripts/combat-leaves-3.mjs";
import { strikeReactionAt } from "../scripts/combat-leaves-2.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1344 live check: the real pack Poltergeist's `Telekinetic Object` is a `melee`
// item with `system.range = {increment: 60}`, so the live WeaponPF2e#isRanged
// (`!!system.range`) is true. Telekinetic Defense ("makes a telekinetic object
// Strike") names that Strike, so it must still be offered. Attack-triggered
// counters (reach is the point) keep the melee-only rule.

const GRID = 100;
const FT = 5;
const { packsDir } = requirePf2eDataDir();
const POLTERGEIST = JSON.parse(readFileSync(path.join(packsDir, "pathfinder-monster-core", "poltergeist.json"), "utf8"));

function installStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid" }, audio: { AudioHelper: { play: async () => {} } } };
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } } },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get: () => null },
    combats: { contents: [], get: () => null },
    settings: { get: () => "" },
  };
}

/** The pack's own melee item, as a live item (`isRanged` getter) or the on-disk shape. */
function packItem(name, shape, systemOverride = {}) {
  const raw = POLTERGEIST.items.find((i) => i.name === name);
  const system = { ...structuredClone(raw.system), ...systemOverride };
  const item = { id: raw._id, _id: raw._id, name: raw.name, type: raw.type, slug: "telekinetic-object", system };
  if (shape === "live") Object.defineProperty(item, "isRanged", { get() { return !!this.system.range; }, enumerable: false });
  return item;
}

function strikeEntry(item, { traits = [], ready = true } = {}) {
  return {
    type: "strike",
    ready,
    slug: item.slug,
    label: item.name,
    traits,
    item,
    variants: [{ roll: async () => {} }],
    damage: async () => ({ total: 6 }),
  };
}

function reactionItem(name, html) {
  return { id: `it-${name}`, type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } };
}

function polterItems(extra = []) {
  const def = POLTERGEIST.items.find((i) => i.name === "Telekinetic Defense");
  return [{ ...structuredClone(def), id: def._id }, ...extra];
}

function combatant(id, gx, gy, { disposition = 1, items = [], actions = [], agent = true, traits = ["undead"] } = {}) {
  const flags = { agentControlled: agent };
  return {
    id,
    name: id,
    isDefeated: false,
    token: { id: `${id}-t`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition },
    getFlag: (_m, k) => flags[k],
    actor: { id: `${id}-a`, type: "npc", items, attributes: {}, system: { actions, traits: { value: traits }, attributes: { hp: { value: 30 } } } },
  };
}

function makeCombat(combatants) {
  const flags = { dungeonSlot: 1 };
  return {
    id: "c1",
    round: 2,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    turns: combatants,
    scene: { id: "s1", grid: { size: GRID, distance: FT }, tokens: [], walls: { contents: [] } },
    getFlag: (_m, k) => (k === "reactionUsed" ? flags.reactionUsed : flags[k]),
    setFlag: async (_m, k, v) => { flags[k] = v; },
  };
}

const sq = (gx, gy) => ({ x: gx * GRID, y: gy * GRID, width: 1, height: 1 });
const APPROACH = { trigger: "proximityApproach", path: [sq(6, 0), sq(5, 0), sq(4, 0), sq(3, 0), sq(2, 0), sq(1, 0)] };

function polter(item, strikeOpts) {
  return combatant("poltergeist", 0, 0, { items: polterItems(), actions: [strikeEntry(item, strikeOpts)] });
}

describe("Telekinetic Defense with the real pack Poltergeist (#1344)", () => {
  beforeEach(installStubs);

  for (const shape of ["live", "compendium"]) {
    it(`${shape} shape: the approach offers the named telekinetic object Strike`, () => {
      const item = packItem("Telekinetic Object", shape);
      const pc = combatant("pc", 6, 0, { disposition: -1 });
      const opts = collectProximityReactionOptions(makeCombat([polter(item), pc]), pc, APPROACH, GRID, FT);
      expect(opts).toHaveLength(1);
      expect(opts[0].def.limb).toBe("telekinetic object");
      expect(opts[0].ctx.actionSlug).toBe("telekinetic-object");
      expect(opts[0].ctx.triggerIndex).toBe(4);
    });
  }

  it("live getter is true for the 8.7.2 range object and the item is a melee type", () => {
    const item = packItem("Telekinetic Object", "live");
    expect(item.type).toBe("melee");
    expect(item.system.range).toEqual({ increment: 60, max: null });
    expect(item.isRanged).toBe(true);
  });

  it("a plain melee Strike (isRanged false, reach trait) is still offered", () => {
    const item = packItem("Telekinetic Object", "live", { range: null });
    expect(item.isRanged).toBe(false);
    const pc = combatant("pc", 6, 0, { disposition: -1 });
    const opts = collectProximityReactionOptions(makeCombat([polter(item, { traits: [{ name: "reach-10" }] }), pc]), pc, APPROACH, GRID, FT);
    expect(opts).toHaveLength(1);
  });

  it("actor traits as a Set or an Array do not change the outcome", () => {
    const item = packItem("Telekinetic Object", "live");
    for (const traits of [["undead"], new Set(["undead"])]) {
      const p = polter(item);
      p.actor.system.traits.value = traits;
      const pc = combatant("pc", 6, 0, { disposition: -1 });
      expect(collectProximityReactionOptions(makeCombat([p, pc]), pc, APPROACH, GRID, FT)).toHaveLength(1);
    }
  });

  it("a broken (not ready) named ranged Strike is still excluded", () => {
    const item = packItem("Telekinetic Object", "live");
    const pc = combatant("pc", 6, 0, { disposition: -1 });
    expect(collectProximityReactionOptions(makeCombat([polter(item, { ready: false }), pc]), pc, APPROACH, GRID, FT)).toEqual([]);
  });

  it("a ranged Strike the reaction text does not name is still excluded", () => {
    const other = { ...packItem("Telekinetic Object", "live"), name: "Hurled Cutlery", slug: "hurled-cutlery" };
    const pc = combatant("pc", 6, 0, { disposition: -1 });
    expect(collectProximityReactionOptions(makeCombat([polter(other), pc]), pc, APPROACH, GRID, FT)).toEqual([]);
  });

  it("a named ranged Strike whose increment does not cover the trigger distance is excluded", () => {
    const item = packItem("Telekinetic Object", "live", { range: { increment: 5, max: null } });
    const pc = combatant("pc", 6, 0, { disposition: -1 });
    expect(collectProximityReactionOptions(makeCombat([polter(item), pc]), pc, APPROACH, GRID, FT)).toEqual([]);
  });

  it("the approach rules still hold: starting inside 10 ft does not trigger; once per round", () => {
    const item = packItem("Telekinetic Object", "live");
    const pc = combatant("pc", 2, 0, { disposition: -1 });
    const combat = makeCombat([polter(item), pc]);
    expect(collectProximityReactionOptions(combat, pc, { trigger: "proximityApproach", path: [sq(2, 0), sq(1, 0)] }, GRID, FT)).toEqual([]);
    const far = combatant("far", 6, 0, { disposition: -1 });
    const combat2 = makeCombat([polter(item), far]);
    combat2.setFlag("m", "reactionUsed", { poltergeist: 2 });
    expect(collectProximityReactionOptions(combat2, far, APPROACH, GRID, FT)).toEqual([]);
  });
});

describe("the melee-only rule survives for attack-triggered counters (#1344)", () => {
  beforeEach(installStubs);

  it("strikeReactionAt without the opt-in still drops a ranged Strike (live shape)", () => {
    const item = packItem("Telekinetic Object", "live");
    const reactor = polter(item);
    expect(strikeReactionAt(reactor, "telekinetic object", sq(1, 0), GRID, FT)).toBeNull();
  });

  it("namedStrike without a restriction (no named Strike) still drops a ranged Strike", () => {
    const item = packItem("Telekinetic Object", "live");
    expect(strikeReactionAt(polter(item), null, sq(1, 0), GRID, FT, { namedStrike: true })).toBeNull();
  });

  it("Twisting Tail (registry counter, move trigger) is not offered on a ranged tail Strike", () => {
    const tail = { slug: "tail", name: "Tail", type: "melee", system: { range: { increment: 60 } } };
    Object.defineProperty(tail, "isRanged", { get() { return !!this.system.range; } });
    const dragon = combatant("dragon", 0, 0, { items: [reactionItem("Twisting Tail", "")], actions: [strikeEntry(tail, { traits: [{ name: "reach-15" }] })] });
    const mover = combatant("pc", 3, 0, { disposition: -1 });
    const opts = collectStrikeReactionOptions(makeCombat([dragon, mover]), mover, { trigger: "move", path: [sq(3, 0), sq(2, 0)] }, GRID, FT);
    expect(opts).toEqual([]);
  });
});

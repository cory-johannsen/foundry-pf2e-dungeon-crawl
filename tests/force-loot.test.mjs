// #2208 Task 2: the payout planner and payEncounterLoot (one move per paying list, one summed result).
import { describe, it, expect, vi } from "vitest";
import { planLootPayouts, payEncounterLoot } from "../scripts/force-loot.mjs";
import { normalizeLoot } from "../scripts/encounter-loot.mjs";

const M = "pf2e-dungeon-crawl";
const rope = { name: "Rope", type: "equipment", uuid: "Item.r" };
const gem = { name: "Gem", type: "treasure", uuid: "Item.g" };
const list = (gp, { gear = false, items = [] } = {}) => ({ items, coins: { gp }, includeNpcGear: gear });

/** A combatant in the LIVE shape: token.getFlag + token.flags (a TokenDocument), disposition -1, isDefeated/hp. */
let n = 0;
function foe(forceId, { defeated = true, shape = "live", disposition = -1, minion = false, type = "npc" } = {}) {
  const id = `c${++n}`;
  const flags = forceId ? { [M]: { forceId } } : {};
  const token =
    shape === "live"
      ? { id: `t${id}`, disposition, flags, getFlag: (m, k) => flags[m]?.[k] }
      : { id: `t${id}`, disposition, flags }; // plain object: only the flags bag
  return {
    id,
    isDefeated: shape === "live" ? defeated : false,
    token,
    actor: { id: `a${id}`, type, system: { attributes: { hp: { value: defeated ? 0 : 10 } } } },
    getFlag: (m, k) => (minion && k === "minionOf" ? "x" : undefined),
  };
}
const isDown = (c) => c.isDefeated || (c.actor?.system?.attributes?.hp?.value ?? 1) <= 0;
const plan = (o) => {
  const combatants = o.combatants;
  const defeated = o.defeated ?? combatants.filter((c) => isDown(c) && c.token?.disposition === -1);
  return planLootPayouts({ globalLoot: o.globalLoot ?? null, forces: o.forces ?? null, combatants, defeated });
};
const T = (extra = {}) => ({ hostility: "players", hostileTo: [], retaliation: "force", ...extra });

describe("planLootPayouts: no force list anywhere = today's single call (#2208)", () => {
  it("empty global list: one payout, all defeated gear, no list", () => {
    const cs = [foe("f1"), foe("f1", { defeated: false })];
    const defeated = [cs[0]];
    const p = plan({ combatants: cs, defeated, forces: { f1: T() } });
    expect(p).toEqual([{ loot: null, gear: defeated, includeNpcGear: true }]);
  });
  it("non-empty global list: that list, its checkbox", () => {
    const cs = [foe("f1")];
    for (const gear of [false, true]) {
      const g = normalizeLoot(list(5, { gear }));
      expect(plan({ combatants: cs, globalLoot: g, forces: { f1: T() } })).toEqual([{ loot: g, gear: cs, includeNpcGear: gear }]);
    }
  });
  it("no forces table, junk tables: the same single payout", () => {
    const cs = [foe("f1")];
    for (const forces of [null, undefined, [], "junk", 5, {}, { f1: "x" }, { f1: { loot: "junk" } }, { f1: T({ loot: { items: [], coins: {} } }) }]) {
      expect(plan({ combatants: cs, forces })).toEqual([{ loot: null, gear: cs, includeNpcGear: true }]);
    }
  });
  it("with nothing defeated it still returns the one (empty) payout, as today's call does", () => {
    expect(plan({ combatants: [], defeated: [], forces: null })).toEqual([{ loot: null, gear: [], includeNpcGear: true }]);
  });
});

describe("planLootPayouts: a force's list (#2208)", () => {
  it("a force whose members are all defeated pays its list, its own members' gear only via its checkbox", () => {
    const a = foe("f1"), b = foe("f1");
    for (const gear of [false, true]) {
      const l = normalizeLoot(list(7, { gear }));
      const p = plan({ combatants: [a, b], forces: { f1: T({ loot: list(7, { gear }) }) } });
      expect(p).toEqual([{ loot: l, gear: [a, b], includeNpcGear: gear }]);
    }
  });
  it("a force with a survivor pays nothing, not even its defeated members' gear", () => {
    const a = foe("f1"), b = foe("f1", { defeated: false });
    expect(plan({ combatants: [a, b], forces: { f1: T({ loot: list(7, { gear: true }) }) } })).toEqual([]);
  });
  it("an allied force pays nothing", () => {
    const a = foe("f1");
    expect(plan({ combatants: [a], forces: { f1: T({ allied: true, flipped: {}, loot: list(7) }) } })).toEqual([]);
  });
  it("a force with no members in the combat pays nothing", () => {
    const a = foe("f1");
    expect(plan({ combatants: [a], forces: { f1: T({ loot: list(1) }), f2: T({ loot: list(9) }) } }).map((p) => p.loot.coins.gp)).toEqual([1]);
  });
  it("a force-less (unknown force id) combatant is not a member of a listed force", () => {
    const a = foe("f1"), stray = foe("zz");
    const p = plan({ combatants: [a, stray], forces: { f1: T({ loot: list(3) }) } });
    expect(p.map((x) => x.gear)).toEqual([[stray], [a]]); // list-less stray gear payout first, then f1
  });
  it("minions and hazards are not members; a living minion does not block the force", () => {
    const a = foe("f1"), m = foe("f1", { defeated: false, minion: true }), h = foe("f1", { defeated: false, type: "hazard" });
    const p = plan({ combatants: [a, m, h], defeated: [a], forces: { f1: T({ loot: list(2) }) } });
    expect(p).toEqual([{ loot: normalizeLoot(list(2)), gear: [a], includeNpcGear: false }]);
  });
  it("hp <= 0 counts as defeated although nothing flagged it, in a plain-object token too", () => {
    const a = foe("f1", { shape: "plain" }); // isDefeated false, hp 0
    const p = plan({ combatants: [a], forces: { f1: T({ loot: list(2) }) } });
    expect(p).toHaveLength(1);
  });
  it("a non-hostile token (friendly summon) is not a member of any force", () => {
    const a = foe("f1"), ally = foe("f1", { disposition: 1, defeated: false });
    expect(plan({ combatants: [a, ally], defeated: [a], forces: { f1: T({ loot: list(2) }) } })).toHaveLength(1);
  });
  it("two fully defeated forces plus the encounter list: three payouts, global first", () => {
    const a = foe("f1"), b = foe("f2"), c = foe("f3");
    const g = normalizeLoot(list(1, { gear: true }));
    const p = plan({ combatants: [a, b, c], globalLoot: g, forces: { f1: T({ loot: list(2) }), f2: T({ loot: list(3) }), f3: T() } });
    expect(p.map((x) => [x.loot.coins.gp, x.gear.length, x.includeNpcGear])).toEqual([[1, 1, true], [2, 1, false], [3, 1, false]]);
    expect(p[0].gear).toEqual([c]); // the global list covers only the list-less force's members
  });
  it("the encounter-wide checkbox never pays a list-owning force's gear (no double payment)", () => {
    const a = foe("f1"), b = foe("f2");
    const g = normalizeLoot(list(1, { gear: true }));
    const p = plan({ combatants: [a, b], globalLoot: g, forces: { f1: T({ loot: list(2, { gear: true }) }), f2: T() } });
    const all = p.flatMap((x) => (x.includeNpcGear ? x.gear : []));
    expect(all).toEqual([b, a]); // each once
  });
  it("empty encounter list + a force list: list-less members' gear still pays (#1309), as its own gear payout", () => {
    const a = foe("f1"), b = foe("f2");
    const p = plan({ combatants: [a, b], forces: { f1: T({ loot: list(2) }), f2: T() } });
    expect(p).toEqual([
      { loot: null, gear: [b], includeNpcGear: true },
      { loot: normalizeLoot(list(2)), gear: [a], includeNpcGear: false },
    ]);
  });
  it("encounter list with checkbox off: list-less members' gear stays unpaid, the list pays", () => {
    const a = foe("f1"), b = foe("f2");
    const g = normalizeLoot(list(4));
    const p = plan({ combatants: [a, b], globalLoot: g, forces: { f1: T({ loot: list(2) }), f2: T() } });
    expect(p[0]).toEqual({ loot: g, gear: [b], includeNpcGear: false });
  });
  it("a survivor in the owning force and no list-less members: only the encounter list pays", () => {
    const a = foe("f1"), b = foe("f1", { defeated: false });
    const g = normalizeLoot(list(4));
    expect(plan({ combatants: [a, b], globalLoot: g, forces: { f1: T({ loot: list(2) }) } })).toEqual([{ loot: g, gear: [], includeNpcGear: false }]);
  });
  it("nothing to pay (survivor, no global list, no list-less members) is an empty plan", () => {
    const b = foe("f1", { defeated: false });
    expect(plan({ combatants: [b], defeated: [], forces: { f1: T({ loot: list(2) }) } })).toEqual([]);
  });
  it("accepts a Collection-like combatants (iterable, no array methods)", () => {
    const a = foe("f1");
    const coll = { *[Symbol.iterator]() { yield a; }, size: 1 };
    expect(planLootPayouts({ globalLoot: null, forces: { f1: T({ loot: list(2) }) }, combatants: coll, defeated: [a] })).toHaveLength(1);
  });
});

describe("payEncounterLoot (#2208)", () => {
  const party = { id: "party" };
  const combatOf = (combatants, flags) => ({ combatants, getFlag: (m, k) => (m === M ? flags[k] : undefined) });
  const mover = (results) => vi.fn(async () => results.shift() ?? { items: 0, coins: false, coinText: "" });

  it("no force list: exactly today's single call with today's arguments", async () => {
    const a = foe("f1");
    const move = mover([{ items: 1, coins: true, coinText: "3 gp" }]);
    const r = await payEncounterLoot(combatOf([a], { forces: { f1: T() } }), [a], party, { move });
    expect(move).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledWith([a], party, undefined);
    expect(r).toMatchObject({ items: 1, coins: true, coinText: "3 gp", failed: false });
  });
  it("a non-empty encounter list alone: today's { loot, includeNpcGear } options", async () => {
    const a = foe("f1");
    const move = mover([{ items: 1, coins: true, coinText: "5 gp" }]);
    await payEncounterLoot(combatOf([a], { loot: list(5, { gear: true }) }), [a], party, { move });
    expect(move).toHaveBeenCalledWith([a], party, { loot: normalizeLoot(list(5, { gear: true })), includeNpcGear: true });
  });
  it("two forces and an encounter list: three moves, summed totals (2 gp + 3 gp is 5 gp)", async () => {
    const a = foe("f1"), b = foe("f2");
    const move = mover([
      { items: 1, coins: true, coinText: "1 gp" },
      { items: 0, coins: true, coinText: "2 gp, 4 sp" },
      { items: 2, coins: true, coinText: "3 gp, 1 pp" },
    ]);
    const forces = { f1: T({ loot: list(2) }), f2: T({ loot: list(3) }) };
    const r = await payEncounterLoot(combatOf([a, b], { loot: list(1), forces }), [a, b], party, { move });
    expect(move).toHaveBeenCalledTimes(3);
    expect(move.mock.calls.map((c) => c[2].loot.coins.gp)).toEqual([1, 2, 3]);
    expect(r).toEqual({ items: 3, coins: true, coinText: "1 pp, 6 gp, 4 sp", failed: false });
  });
  it("a force with a survivor is not paid", async () => {
    const a = foe("f1"), b = foe("f1", { defeated: false }), c = foe("f2");
    const move = mover([{ items: 1, coins: false, coinText: "" }]);
    await payEncounterLoot(combatOf([a, b, c], { forces: { f1: T({ loot: list(9) }), f2: T({ loot: list(3) }) } }), [a, c], party, { move });
    expect(move).toHaveBeenCalledTimes(1);
    expect(move.mock.calls[0][2].loot.coins.gp).toBe(3);
  });
  it("a failing payout is logged and skipped, the others pay, and the result is flagged failed", async () => {
    const a = foe("f1"), b = foe("f2");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const move = vi.fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ items: 1, coins: true, coinText: "3 gp" });
    const r = await payEncounterLoot(combatOf([a, b], { forces: { f1: T({ loot: list(2) }), f2: T({ loot: list(3) }) } }), [a, b], party, { move });
    expect(move).toHaveBeenCalledTimes(2);
    expect(r).toEqual({ items: 1, coins: true, coinText: "3 gp", failed: true });
    expect(err.mock.calls.some((c) => String(c[0]).includes("loot transfer failed"))).toBe(true);
    err.mockRestore();
  });
  it("a single failing payout (today's path) yields no items and failed", async () => {
    const a = foe("f1");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await payEncounterLoot(combatOf([a], {}), [a], party, { move: vi.fn().mockRejectedValue(new Error("x")) });
    err.mockRestore();
    expect(r).toEqual({ items: 0, coins: false, coinText: "", failed: true });
  });
  it("a malformed forces flag (array, string) reads as no force lists", async () => {
    const a = foe("f1");
    for (const forces of [[], "junk", 7, null]) {
      const move = mover([{ items: 1, coins: true, coinText: "3 gp" }]);
      await payEncounterLoot(combatOf([a], { forces }), [a], party, { move });
      expect(move).toHaveBeenCalledTimes(1);
      expect(move).toHaveBeenCalledWith([a], party, undefined);
    }
  });
  it("a combat with no getFlag (plain object) still pays the single legacy call", async () => {
    const a = foe("f1");
    const move = mover([{ items: 0, coins: false, coinText: "" }]);
    await payEncounterLoot({ combatants: [a] }, [a], party, { move });
    expect(move).toHaveBeenCalledWith([a], party, undefined);
  });
});

// #3275 Task 1: lootPlanFor is the one planner both the payout and the scratch-rewards preview use.
import { lootPlanFor } from "../scripts/force-loot.mjs";
describe("lootPlanFor (#3275)", () => {
  // LIVE SHAPE: the Combat flags `loot` (the encounter-wide list) and `forces` (the table with `forces.<id>.loot`), read with combat.getFlag.
  const combatOf = (flags, combatants) => ({ combatants, getFlag: (m, k) => (m === M ? flags[k] : undefined) });
  const down = (cs) => cs.filter((c) => c.isDefeated);
  it("equals planLootPayouts of the same inputs: no list, an encounter-wide list, and defeated, surviving and allied forces", () => {
    const f1 = [foe("f1"), foe("f1")];
    const f2 = [foe("f2"), foe("f2", { defeated: false })];
    const f3 = [foe("f3")];
    const free = [foe(null)];
    const all = [...f1, ...f2, ...f3, ...free];
    const forces = {
      f1: T({ loot: list(5, { items: [{ source: rope, quantity: 1 }], gear: true }) }),
      f2: T({ loot: list(7) }),
      f3: T({ allied: true, flipped: {}, loot: list(9) }),
    };
    for (const [flags, cs] of [
      [{}, free],
      [{ loot: list(3, { gear: true }) }, free],
      [{ forces }, all],
      [{ forces, loot: list(2) }, all],
    ]) {
      const combat = combatOf(flags, cs);
      expect(lootPlanFor(combat, down(cs))).toEqual(planLootPayouts({ globalLoot: normalizeLoot(flags.loot), forces: flags.forces ?? null, combatants: cs, defeated: down(cs) }));
    }
  });
  it("a combat with no getFlag, or no combat, gives the no-list plan and does not throw", () => {
    const cs = [foe("f1")];
    expect(lootPlanFor({ combatants: cs }, cs)).toEqual([{ loot: null, gear: cs, includeNpcGear: true }]);
    expect(lootPlanFor(null, cs)).toEqual([{ loot: null, gear: cs, includeNpcGear: true }]);
  });
  it("a throwing getFlag or a malformed forces flag falls back to the encounter-wide path", () => {
    const cs = [foe("f1")];
    expect(lootPlanFor({ combatants: cs, getFlag: () => { throw new Error("x"); } }, cs)).toEqual([{ loot: null, gear: cs, includeNpcGear: true }]);
    expect(lootPlanFor(combatOf({ forces: "junk" }, cs), cs)).toEqual([{ loot: null, gear: cs, includeNpcGear: true }]);
  });
});

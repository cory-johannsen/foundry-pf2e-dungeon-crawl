// #3471: a rank-3 Marvelous Mount "must end its turn on solid ground or sink".
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { mountSinks, sinkMountsAtEndOfTurn, SOLID_KINDS } from "../scripts/mount-sink.mjs";
import { speedsForRank } from "../scripts/summon-derive.mjs";
import { walksOnWater } from "../scripts/water-walking.mjs";
import { reconcileSubmersion } from "../scripts/submerged-regions.mjs";
import { TERRAIN_BEHAVIOR_TYPE } from "../scripts/terrain.mjs";

const MOD = "pf2e-dungeon-crawl";
const region = (kinds, { submerged = false } = {}) => ({
  id: `r-${kinds.join("-")}`,
  behaviors: kinds.map((kind) => ({ type: TERRAIN_BEHAVIOR_TYPE, disabled: false, system: { kind, ...(kind === "water" && submerged ? { submerged: true } : {}) } })),
  testPoint: () => true,
});
const sceneOf = (...regions) => ({ id: "s1", grid: { size: 100, distance: 5 }, regions });

/** A flag store shaped like a live (unlinked-token) actor: getFlag/setFlag/unsetFlag; unsetFlag removes it. */
function actorOf({ rank = 3, flags, hp = 40, traits = [] } = {}) {
  const store = { ...(flags ?? { walkOnWater: speedsForRank(rank).walkOnWater, ...(speedsForRank(rank).endsOnGround ? { walkOnWaterEndsOnGround: true } : {}) }) };
  return {
    name: "Graveknight's Phantom Steed", isToken: true, traits: new Set(traits),
    system: { attributes: { hp: { value: hp } }, traits: { value: traits } }, items: [], itemTypes: { effect: [] },
    getFlag: (scope, key) => (scope === MOD ? store[key] : undefined),
    setFlag: vi.fn(async (scope, key, v) => { store[key] = v; }),
    unsetFlag: vi.fn(async (scope, key) => { delete store[key]; }),
    _store: store,
  };
}
const mountCombatant = (actor, { id = "m1", owner = "owner1", scene, defeated = false } = {}) => ({
  id, isDefeated: defeated, actor,
  token: { id: `t-${id}`, x: 200, y: 300, width: 2, height: 2, elevation: 0, parent: scene, actor },
  getFlag: (scope, key) => (scope === MOD && key === "minionOf" ? owner : undefined),
});
const setup = ({ rank = 3, regions = [region(["water"])], ...rest } = {}) => {
  const scene = sceneOf(...regions);
  const actor = actorOf({ rank, ...rest });
  const mount = mountCombatant(actor, { scene });
  const ownerC = { id: "owner1", getFlag: () => undefined };
  const combat = { scene, combatants: [ownerC, mount] };
  const post = vi.fn(async () => {});
  return { scene, actor, mount, ownerC, combat, post };
};

describe("mountSinks (solid-ground rule)", () => {
  const tok = { x: 200, y: 300, width: 2, height: 2, elevation: 0 };
  const at = (kinds) => ({ kinds: kinds instanceof Set ? kinds : new Set(kinds) });
  it("water alone sinks; no water is solid", () => {
    expect(mountSinks(sceneOf(), tok, () => at(["water"]))).toBe(true);
    expect(mountSinks(sceneOf(), tok, () => at([]))).toBe(false);
    expect(mountSinks(sceneOf(), tok, () => at(["difficult"]))).toBe(false);
  });
  it.each(["stone", "rubble", "uneven", "climbable"])("water plus %s (a bridge/floor over water) is solid", (k) => {
    expect(SOLID_KINDS).toContain(k);
    expect(mountSinks(sceneOf(), tok, () => at(["water", k]))).toBe(false);
  });
  it.each(["chasm", "lava"])("water plus %s is not ground", (k) => {
    expect(mountSinks(sceneOf(), tok, () => at(["water", k]))).toBe(true);
  });
  it("accepts kinds as a Set or an Array and reads the token's centre", () => {
    const seen = [];
    const fn = (_s, p) => { seen.push(p); return { kinds: ["water"] }; };
    expect(mountSinks(sceneOf(), tok, fn)).toBe(true);
    expect(seen[0]).toEqual({ x: 300, y: 400, elevation: 0 });
  });
  it("unreadable terrain is solid ground", () => {
    expect(mountSinks(sceneOf(), tok, () => { throw new Error("x"); })).toBe(false);
    expect(mountSinks(sceneOf(), tok, () => ({}))).toBe(false);
    expect(mountSinks(sceneOf(), tok, () => null)).toBe(false);
    expect(mountSinks(null, tok, () => at(["water"]))).toBe(false);
    expect(mountSinks(sceneOf(), null, () => at(["water"]))).toBe(false);
  });
  it("reads real terrainAt over a scene with a water region and a bridge region", () => {
    expect(mountSinks(sceneOf(region(["water"])), tok)).toBe(true);
    expect(mountSinks(sceneOf(region(["water"]), region(["stone"])), tok)).toBe(false);
    expect(mountSinks(sceneOf(), tok)).toBe(false);
  });
});

describe("sinkMountsAtEndOfTurn", () => {
  it("rank-3 on water sinks: walkOnWater cleared (read back), one card", async () => {
    const { actor, combat, ownerC, post } = setup();
    expect(walksOnWater(actor)).toBe(true);
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(1);
    expect(actor.getFlag(MOD, "walkOnWater")).not.toBe(true);
    expect(walksOnWater(actor)).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
    expect(String(post.mock.calls[0][0])).toMatch(/rider is the GM's call/);
  });
  it("a second end of turn never double-posts", async () => {
    const { combat, ownerC, post } = setup();
    await sinkMountsAtEndOfTurn(combat, ownerC, { post });
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(0);
    expect(post).toHaveBeenCalledTimes(1);
  });
  it("a sunk mount then holds its breath through the existing submerged seam", async () => {
    const { actor, combat, ownerC, scene, mount, post } = setup({ regions: [region(["water"], { submerged: true })] });
    const deps = { isActiveGm: () => true, pointOf: () => ({ x: 300, y: 400, elevation: 0 }), createAir: vi.fn(async () => ({ created: true, rounds: 7 })), restoreAir: vi.fn(), announce: vi.fn(async () => {}) };
    const tokenDoc = { ...mount.token, name: "Steed", actor, parent: scene };
    expect(await reconcileSubmersion(tokenDoc, deps)).toBeNull(); // still walking on the surface
    await sinkMountsAtEndOfTurn(combat, ownerC, { post });
    expect(await reconcileSubmersion(tokenDoc, deps)).toBe("start");
    expect(deps.createAir).toHaveBeenCalledTimes(1);
  });
  it("rank-3 on solid ground, or on a bridge region over water, does not sink", async () => {
    for (const regions of [[], [region(["stone"])], [region(["water"]), region(["stone"])], [region(["water"]), region(["uneven", "climbable"])]]) {
      const { actor, combat, ownerC, post } = setup({ regions });
      expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(0);
      expect(actor.getFlag(MOD, "walkOnWater")).toBe(true);
      expect(post).not.toHaveBeenCalled();
    }
  });
  it.each([2, 4, 5, 6])("a rank-%i mount on water is untouched by this rule", async (rank) => {
    const { actor, combat, ownerC, post } = setup({ rank });
    expect(actor.getFlag(MOD, "walkOnWaterEndsOnGround")).toBeUndefined();
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(0);
    expect(actor.unsetFlag).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
  it("a mount that is not a minion of the ending combatant is untouched", async () => {
    const { actor, combat, post } = setup();
    expect(await sinkMountsAtEndOfTurn(combat, { id: "someone-else" }, { post })).toBe(0);
    expect(actor.getFlag(MOD, "walkOnWater")).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });
  it("a dead mount (0 HP or defeated) is skipped", async () => {
    for (const mod of [{ hp: 0 }, { defeated: true }]) {
      const scene = sceneOf(region(["water"]));
      const actor = actorOf({ hp: mod.hp ?? 40 });
      const mount = mountCombatant(actor, { scene, defeated: mod.defeated });
      const post = vi.fn();
      expect(await sinkMountsAtEndOfTurn({ scene, combatants: [mount] }, { id: "owner1" }, { post })).toBe(0);
      expect(actor.getFlag(MOD, "walkOnWater")).toBe(true);
      expect(post).not.toHaveBeenCalled();
    }
  });
  it("walkOnWater already off (no flag) is untouched", async () => {
    const { actor, combat, ownerC, post } = setup({ flags: { walkOnWaterEndsOnGround: true } });
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(0);
    expect(post).not.toHaveBeenCalled();
    expect(actor.unsetFlag).not.toHaveBeenCalled();
  });
  it("unreadable terrain is solid ground, never sunk", async () => {
    const { combat, ownerC, post, actor } = setup();
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post, terrainAt: () => { throw new Error("x"); } })).toBe(0);
    expect(actor.getFlag(MOD, "walkOnWater")).toBe(true);
  });
  it("a stubborn flag (unsetFlag does not remove it on a synthetic actor) is still cleared, via clearFlag", async () => {
    const { actor, combat, ownerC, post } = setup();
    actor.unsetFlag = vi.fn(async () => {}); // the live #3517 failure: the delta keeps it
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(1);
    expect(actor.setFlag).toHaveBeenCalledWith(MOD, "walkOnWater", false);
    expect(actor.getFlag(MOD, "walkOnWater")).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
  });
  it("posts nothing if the flag could not be cleared; never throws", async () => {
    const { actor, combat, ownerC, post } = setup();
    actor.unsetFlag = vi.fn(async () => { throw new Error("db"); });
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(0);
    expect(post).not.toHaveBeenCalled();
    expect(await sinkMountsAtEndOfTurn(null, null, { post })).toBe(0);
  });
  it("a flag that stays true after the clear attempts (read back) is not sunk and posts nothing", async () => {
    const { actor, combat, ownerC, post } = setup();
    actor.unsetFlag = vi.fn(async () => {});
    actor.setFlag = vi.fn(async () => {});
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(0);
    expect(post).not.toHaveBeenCalled();
  });
  it("reads the scene from the mount's token when the combat carries none", async () => {
    const { combat, ownerC, post } = setup();
    delete combat.scene;
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(1);
  });
  it("reads the scene from the combat when the token carries no parent", async () => {
    const { combat, ownerC, post, mount } = setup();
    delete mount.token.parent;
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(1);
  });
  it("sinks two mounts of one owner independently, one card each", async () => {
    const { scene, ownerC, post } = setup();
    const a = actorOf(); const b = actorOf();
    const combat = { scene, combatants: [ownerC, mountCombatant(a, { id: "m1", scene }), mountCombatant(b, { id: "m2", scene })] };
    expect(await sinkMountsAtEndOfTurn(combat, ownerC, { post })).toBe(2);
    expect(post).toHaveBeenCalledTimes(2);
  });
});

describe("wiring", () => {
  it("module.mjs's pf2e.endTurn hook calls sinkMountsAtEndOfTurn inside the active-GM gate", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    const hook = src.slice(src.indexOf('Hooks.on("pf2e.endTurn", (combatant, encounter) => {'));
    const body = hook.slice(0, hook.indexOf("\n});"));
    expect(body.indexOf("activeGM")).toBeGreaterThan(-1);
    expect(body.indexOf("activeGM")).toBeLessThan(body.indexOf("sinkMountsAtEndOfTurn(encounter ?? combatant?.combat, combatant)"));
    expect(src).toContain('import { sinkMountsAtEndOfTurn } from "./mount-sink.mjs"');
  });
});

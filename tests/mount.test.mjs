import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  mountRider,
  mountPartnerIds,
  syncMountToRider,
  mountLockoutActive,
  activeMountOf,
  findMountSpot,
} from "../scripts/mount.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const STATS = {
  rank: 5, size: "lg", hp: { max: 58 }, ac: 27,
  saves: { fortitude: 17, reflex: 15, will: 14 },
  speeds: { land: 60, fly: 60, walkOnWater: true },
};

/** A rider combatant (1x1 at grid 5,5) and a Large steed combatant at grid 7,5. */
function world({ failMove = false, failSetFlag = false, failEffect = false } = {}) {
  const actorFlags = {};
  const effects = [];
  const riderToken = {
    id: "rt", x: 500, y: 500, width: 1, height: 1,
    update: vi.fn(async function (c) { Object.assign(this, c); }),
    move: vi.fn(async function ({ x, y }) {
      if (failMove) throw new Error("move failed");
      Object.assign(this, { x, y });
    }),
  };
  const mountToken = { id: "mt", x: 700, y: 500, width: 2, height: 2, move: vi.fn(), update: vi.fn() };
  const riderActor = {
    id: "ra",
    getFlag: (_ns, k) => actorFlags[k],
    setFlag: vi.fn(async (_ns, k, v) => {
      if (failSetFlag) throw new Error("flag failed");
      actorFlags[k] = v;
    }),
    unsetFlag: vi.fn(async (_ns, k) => { delete actorFlags[k]; }),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => {
      if (failEffect) throw new Error("effect failed");
      effects.push(...docs);
      return docs.map((_d, i) => ({ id: `eff${effects.length - docs.length + i + 1}` }));
    }),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  const mountFlags = {};
  const rider = { id: "cbR", name: "Graveknight", token: riderToken, actor: riderActor, getFlag: () => undefined };
  const mount = {
    id: "cbM", name: "Steed", token: mountToken, tokenId: "mt", actor: { system: { attributes: { hp: { value: 58 } } } },
    getFlag: (_ns, k) => mountFlags[k],
    setFlag: vi.fn(async (_ns, k, v) => { mountFlags[k] = v; }),
    unsetFlag: vi.fn(async (_ns, k) => { delete mountFlags[k]; }),
  };
  const combat = { id: "c1", combatants: [rider, mount], scene: { id: "s1", grid: { size: 100 }, tokens: [] } };
  return { combat, rider, mount, riderToken, mountToken, riderActor, actorFlags, mountFlags, effects };
}

beforeEach(() => {
  globalThis.game = { time: { worldTime: 1000 }, user: { isGM: true }, users: { activeGM: { isSelf: true } } };
});

describe("mountRider (#1069)", () => {
  it("enlarges the rider, co-locates both tokens, adds the speed effect and writes both flags", async () => {
    const w = world();
    const result = await mountRider(w.combat, w.rider, w.mount, STATS);
    expect(result).toEqual({ mounted: true });
    expect(w.riderToken.update).toHaveBeenCalledWith({ width: 2, height: 2 });
    expect(w.riderToken.move).toHaveBeenCalledWith({ x: 700, y: 500, action: "displace" });
    const [, [effect]] = w.riderActor.createEmbeddedDocuments.mock.calls[0];
    expect(effect).toMatchObject({ type: "effect", flags: { [MODULE_ID]: { agentSelfEffect: true, mountEffect: true } } });
    expect(effect.system.rules).toEqual([
      { key: "BaseSpeed", selector: "land", value: 60, force: true },
      { key: "BaseSpeed", selector: "fly", value: 60, force: true },
    ]);
    expect(w.actorFlags.mount).toEqual({
      riderCombatantId: "cbR", mountCombatantId: "cbM", mountTokenId: "mt",
      riderOriginal: { width: 1, height: 1 }, speedEffectId: "eff1",
    });
    expect(w.mountFlags.mountOf).toBe("cbR");
  });

  it("omits the fly rule for a land-only steed", async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, { ...STATS, speeds: { land: 40, fly: null, walkOnWater: false } });
    expect(w.effects[0].system.rules).toEqual([{ key: "BaseSpeed", selector: "land", value: 40, force: true }]);
  });

  it("refuses a second mount on an already-mounted rider", async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    const again = await mountRider(w.combat, w.rider, w.mount, STATS);
    expect(again.mounted).toBe(false);
  });

  it("is atomic when the move fails: the size is restored and nothing else is written", async () => {
    const w = world({ failMove: true });
    const result = await mountRider(w.combat, w.rider, w.mount, STATS);
    expect(result.mounted).toBe(false);
    expect(w.riderToken.width).toBe(1);
    expect(w.riderToken.height).toBe(1);
    expect(w.riderToken.x).toBe(500);
    expect(w.riderActor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.mountFlags.mountOf).toBeUndefined();
  });

  it("is atomic when the effect cannot be created: size and position are restored", async () => {
    const w = world({ failEffect: true });
    const result = await mountRider(w.combat, w.rider, w.mount, STATS);
    expect(result.mounted).toBe(false);
    expect(w.riderToken).toMatchObject({ x: 500, y: 500, width: 1, height: 1 });
    expect(w.actorFlags.mount).toBeUndefined();
  });

  it("is atomic when the flag write fails: effect deleted, size and position restored", async () => {
    const w = world({ failSetFlag: true });
    const result = await mountRider(w.combat, w.rider, w.mount, STATS);
    expect(result.mounted).toBe(false);
    expect(w.riderActor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["eff1"]);
    expect(w.riderToken).toMatchObject({ x: 500, y: 500, width: 1, height: 1 });
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.mountFlags.mountOf).toBeUndefined();
  });
});

describe("mountPartnerIds (#1069)", () => {
  it("names the mount from the rider and the rider from the mount", async () => {
    const w = world();
    expect(mountPartnerIds(w.rider)).toEqual([]);
    expect(mountPartnerIds(w.mount)).toEqual([]);
    await mountRider(w.combat, w.rider, w.mount, STATS);
    expect(mountPartnerIds(w.rider)).toEqual(["cbM"]);
    expect(mountPartnerIds(w.mount)).toEqual(["cbR"]);
    expect(mountPartnerIds(null)).toEqual([]);
    expect(mountPartnerIds({ id: "x", getFlag: () => undefined })).toEqual([]);
  });
});

describe("syncMountToRider (#1069)", () => {
  it("moves the mount token to the rider's new position (displace)", async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    const scene = { tokens: { get: (id) => (id === "mt" ? w.mountToken : null) } };
    const riderDoc = Object.assign(w.riderToken, { parent: scene, actor: w.riderActor });
    riderDoc.x = 900; riderDoc.y = 600;
    await syncMountToRider(riderDoc, { x: 900, y: 600 });
    expect(w.mountToken.move).toHaveBeenCalledWith({ x: 900, y: 600, action: "displace" });
  });

  it("ignores an unmounted token and a change with no position", async () => {
    const w = world();
    const scene = { tokens: { get: () => w.mountToken } };
    const doc = Object.assign(w.riderToken, { parent: scene, actor: w.riderActor });
    await syncMountToRider(doc, { x: 900 });
    expect(w.mountToken.move).not.toHaveBeenCalled();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    await syncMountToRider(doc, { name: "x" });
    expect(w.mountToken.move).not.toHaveBeenCalled();
  });

  it("does nothing when the mount already shares the rider's square", async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    const scene = { tokens: { get: () => w.mountToken } };
    const doc = Object.assign(w.riderToken, { parent: scene, actor: w.riderActor, x: 700, y: 500 });
    await syncMountToRider(doc, { x: 700 });
    expect(w.mountToken.move).not.toHaveBeenCalled();
  });

  it("is re-entrancy guarded: a nested sync for the same rider is a no-op", async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    const scene = { tokens: { get: () => w.mountToken } };
    const doc = Object.assign(w.riderToken, { parent: scene, actor: w.riderActor, x: 900, y: 600 });
    w.mountToken.move = vi.fn(async () => { await syncMountToRider(doc, { x: 900 }); });
    await syncMountToRider(doc, { x: 900, y: 600 });
    expect(w.mountToken.move).toHaveBeenCalledTimes(1);
  });

  it("only the active GM client moves the mount", async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    globalThis.game.users = { activeGM: { isSelf: false } };
    const scene = { tokens: { get: () => w.mountToken } };
    const doc = Object.assign(w.riderToken, { parent: scene, actor: w.riderActor, x: 900, y: 600 });
    await syncMountToRider(doc, { x: 900, y: 600 });
    expect(w.mountToken.move).not.toHaveBeenCalled();
  });
});

describe("gate helpers (#1069)", () => {
  const actorWith = (flags) => ({ getFlag: (_ns, k) => flags[k] });

  it("mountLockoutActive follows the world clock", () => {
    expect(mountLockoutActive(actorWith({}), 1000)).toBe(false);
    expect(mountLockoutActive(actorWith({ mountLockoutUntil: 1001 }), 1000)).toBe(true);
    expect(mountLockoutActive(actorWith({ mountLockoutUntil: 1000 }), 1000)).toBe(false);
  });

  it("an unreadable clock waives the lockout once", () => {
    const a = actorWith({ mountLockoutUntil: 9999 });
    expect(mountLockoutActive(a, undefined)).toBe(false);
    expect(mountLockoutActive(a, NaN, { clockWaived: true })).toBe(true);
  });

  it("activeMountOf ignores a stale flag and a dead steed", () => {
    const flags = { mount: { mountCombatantId: "m" } };
    const rider = { id: "r", actor: actorWith(flags) };
    const live = { id: "m", isDefeated: false, token: {}, actor: { system: { attributes: { hp: { value: 5 } } } } };
    expect(activeMountOf({ combatants: [rider, live] }, rider)).toBe(live);
    expect(activeMountOf({ combatants: [rider] }, rider)).toBeNull();
    expect(activeMountOf({ combatants: [rider, { ...live, isDefeated: true }] }, rider)).toBeNull();
    expect(activeMountOf({ combatants: [rider, { ...live, actor: { system: { attributes: { hp: { value: 0 } } } } }] }, rider)).toBeNull();
  });

  it("findMountSpot picks a free adjacent 2x2 and rejects an occupied or wall-split one", () => {
    const summoner = { gx: 5, gy: 5, gw: 1, gh: 1 };
    const spot = findMountSpot({ occupied: [summoner], summoner });
    expect(spot).toMatchObject({ gw: 2, gh: 2 });
    expect(Math.max(Math.abs(spot.gx - 5), Math.abs(spot.gy - 5))).toBeLessThanOrEqual(2);
    expect(findMountSpot({ occupied: [summoner], summoner, bounds: { gx0: 5, gy0: 5, gx1: 5, gy1: 5 } })).toBeNull();
    expect(findMountSpot({ occupied: [summoner], summoner, isBlocked: () => true })).toBeNull();
  });
});

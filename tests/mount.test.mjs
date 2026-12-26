import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  mountRider,
  mountPartnerIds,
  syncMountToRider,
  mountLockoutActive,
  activeMountOf,
  findMountSpot,
  dismount,
  onMountDestroyed,
  onMountTokenDeleted,
  onRiderConditionCreated,
  registerMountHooks,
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
  const sceneTokens = [riderToken, mountToken];
  const combat = {
    id: "c1", combatants: [rider, mount],
    scene: { id: "s1", width: 3000, height: 3000, grid: { size: 100 }, tokens: sceneTokens, walls: { contents: [] } },
  };
  riderActor.increaseCondition = vi.fn(async () => {});
  return { combat, rider, mount, riderToken, mountToken, riderActor, actorFlags, mountFlags, effects, sceneTokens };
}

beforeEach(() => {
  globalThis.game = { time: { worldTime: 1000 }, user: { isGM: true }, users: { activeGM: { isSelf: true } }, combats: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 },
  };
});

describe("mountRider (#1069)", () => {
  it("enlarges the rider, co-locates both tokens, adds the speed effect and writes both flags", async () => {
    const w = world();
    const result = await mountRider(w.combat, w.rider, w.mount, STATS);
    expect(result).toEqual({ mounted: true });
    expect(w.riderToken.update).toHaveBeenCalledWith({ width: 2, height: 2 });
    expect(w.riderToken.move).toHaveBeenCalledWith({ x: 700, y: 500, action: "displace" }, { pf2edcScripted: true });
    const [, [effect]] = w.riderActor.createEmbeddedDocuments.mock.calls[0];
    expect(effect).toMatchObject({ type: "effect", flags: { [MODULE_ID]: { agentSelfEffect: true, mountEffect: true } } });
    expect(effect.system.rules).toEqual([
      { key: "BaseSpeed", selector: "land", value: 60, force: true },
      { key: "BaseSpeed", selector: "fly", value: 60, force: true },
    ]);
    expect(w.actorFlags.mount).toEqual({
      riderCombatantId: "cbR", mountCombatantId: "cbM", mountTokenId: "mt",
      riderOriginal: { width: 1, height: 1 }, speedEffectId: "eff1", flying: true,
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
    expect(w.mountToken.move).toHaveBeenCalledWith({ x: 900, y: 600, action: "displace" }, { pf2edcScripted: true });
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


describe("dismount (#1069)", () => {
  const mounted = async (opts) => {
    const w = world(opts);
    await mountRider(w.combat, w.rider, w.mount, STATS);
    return w;
  };
  const cell = (t) => ({ gx: Math.round(t.x / 100), gy: Math.round(t.y / 100) });

  it("restores the rider's size, speed effect and flags and lands it on the mount's square when that is free", async () => {
    const w = await mounted();
    const result = await dismount(w.combat, w.rider, { reason: "dismissed", ignoreIds: ["mt"] });
    expect(result).toEqual({ dismounted: true });
    expect(w.riderToken).toMatchObject({ width: 1, height: 1, x: 700, y: 500 });
    expect(w.riderActor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["eff1"]);
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.mountFlags.mountOf).toBeUndefined();
  });

  it("leaves nothing behind: size, flags and effects are those of before mounting", async () => {
    const w = world();
    const before = { width: w.riderToken.width, height: w.riderToken.height, flags: { ...w.actorFlags }, mountFlags: { ...w.mountFlags } };
    await mountRider(w.combat, w.rider, w.mount, STATS);
    await dismount(w.combat, w.rider, { reason: "dismissed", ignoreIds: ["mt"] });
    expect({ width: w.riderToken.width, height: w.riderToken.height, flags: { ...w.actorFlags }, mountFlags: { ...w.mountFlags } }).toEqual(before);
  });

  it("lands on the nearest free square when the mount's square is taken, never on another creature", async () => {
    const w = await mounted();
    w.sceneTokens.push({ id: "blk", x: 700, y: 500, width: 1, height: 1 });
    await dismount(w.combat, w.rider, { reason: "dismissed", ignoreIds: ["mt"] });
    const c = cell(w.riderToken);
    expect(c).not.toEqual({ gx: 7, gy: 5 });
    // within the old 2x2 mount area or adjacent to it, and off the blocker
    expect(Math.abs(c.gx - 7) <= 2 && Math.abs(c.gy - 5) <= 2).toBe(true);
  });

  it("never lands behind a wall", async () => {
    const w = await mounted();
    w.sceneTokens.push({ id: "blk", x: 700, y: 500, width: 1, height: 1 });
    // a wall cutting the east edge of x=8: squares at x>=9 are unreachable
    w.combat.scene.walls = { contents: [{ c: [900, 0, 900, 3000], door: 0, ds: 0, move: 20 }] };
    await dismount(w.combat, w.rider, { reason: "dismissed", ignoreIds: ["mt"] });
    expect(cell(w.riderToken).gx).toBeLessThanOrEqual(8);
  });

  it("an un-ignored live mount keeps its square: the rider lands beside it", async () => {
    const w = await mounted();
    await dismount(w.combat, w.rider, { reason: "rider-incapacitated" });
    const c = cell(w.riderToken);
    const insideMount = c.gx >= 7 && c.gx <= 8 && c.gy >= 5 && c.gy <= 6;
    expect(insideMount).toBe(false);
  });

  it("is idempotent: a second dismount is a no-op", async () => {
    const w = await mounted();
    await dismount(w.combat, w.rider, { reason: "dismissed", ignoreIds: ["mt"] });
    w.riderActor.deleteEmbeddedDocuments.mockClear();
    w.riderToken.update.mockClear();
    expect(await dismount(w.combat, w.rider, { reason: "dismissed", ignoreIds: ["mt"] })).toEqual({ dismounted: false });
    expect(w.riderActor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.riderToken.update).not.toHaveBeenCalled();
  });

  it("a rider thrown from a flying mount falls Prone and the GM is told about falling", async () => {
    const w = await mounted();
    await dismount(w.combat, w.rider, { reason: "destroyed", ignoreIds: ["mt"] });
    expect(w.riderActor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ whisper: ["gm1"], content: expect.stringMatching(/fall/i) }));
  });

  it("a land-only steed never makes the rider fall", async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, { ...STATS, speeds: { land: 60, fly: null, walkOnWater: true } });
    await dismount(w.combat, w.rider, { reason: "destroyed", ignoreIds: ["mt"] });
    expect(w.riderActor.increaseCondition).not.toHaveBeenCalled();
  });

  it.each(["combat-end", "rider-incapacitated", "rider-defeated"])("%s does not apply Prone", async (reason) => {
    const w = await mounted();
    await dismount(w.combat, w.rider, { reason, ignoreIds: ["mt"] });
    expect(w.riderActor.increaseCondition).not.toHaveBeenCalled();
  });

  it("survives a failing step and still clears the flags", async () => {
    const w = await mounted();
    w.riderActor.deleteEmbeddedDocuments.mockRejectedValue(new Error("gone"));
    const result = await dismount(w.combat, w.rider, { reason: "dismissed", ignoreIds: ["mt"] });
    expect(result).toEqual({ dismounted: true });
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.riderToken.width).toBe(1);
  });
});

describe("onMountDestroyed (#1069)", () => {
  const mounted = async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    w.mount.token.getFlag = () => undefined;
    return w;
  };

  it("dismounts, writes the one-hour lockout from the game clock, then removes the steed", async () => {
    const w = await mounted();
    const remove = vi.fn(async () => []);
    await onMountDestroyed(w.combat, w.mount, { remove });
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.actorFlags.mountLockoutUntil).toBe(1000 + 3600);
    expect(remove).toHaveBeenCalledWith(w.combat, [w.mount]);
    expect(mountLockoutActive(w.riderActor, 4599)).toBe(true);
    expect(mountLockoutActive(w.riderActor, 4600)).toBe(false);
  });

  it("uses the lockoutSeconds on the summon record when present", async () => {
    const w = await mounted();
    w.mount.token.getFlag = (_ns, k) => (k === "summon" ? { lockoutSeconds: 120 } : undefined);
    await onMountDestroyed(w.combat, w.mount, { remove: vi.fn() });
    expect(w.actorFlags.mountLockoutUntil).toBe(1120);
  });

  it("is idempotent: a second call neither rewrites the lockout nor removes twice", async () => {
    const w = await mounted();
    const remove = vi.fn(async () => []);
    await onMountDestroyed(w.combat, w.mount, { remove });
    w.actorFlags.mountLockoutUntil = 1;
    await onMountDestroyed(w.combat, w.mount, { remove });
    expect(w.actorFlags.mountLockoutUntil).toBe(1);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("with an unreadable clock records no lockout (treated as unlocked once per combat)", async () => {
    const w = await mounted();
    globalThis.game.time = {};
    await onMountDestroyed(w.combat, w.mount, { remove: vi.fn() });
    expect(w.actorFlags.mountLockoutUntil).toBeUndefined();
  });

  it("a dismissal (dismount without destruction) writes no lockout", async () => {
    const w = await mounted();
    await dismount(w.combat, w.rider, { reason: "dismissed", ignoreIds: ["mt"] });
    expect(w.actorFlags.mountLockoutUntil).toBeUndefined();
  });
});

describe("mount hooks (#1069)", () => {
  it("registerMountHooks listens to updateToken, deleteToken and createItem", () => {
    const hooks = { on: vi.fn() };
    registerMountHooks(hooks);
    expect(hooks.on.mock.calls.map((c) => c[0]).sort()).toEqual(["createItem", "deleteToken", "updateToken"]);
  });

  it("a deleted mount token dismounts its rider without a lockout or a fall", async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    globalThis.game.combats = { contents: [w.combat] };
    w.combat.scene.id = "s1";
    await onMountTokenDeleted({ id: "mt", parent: { id: "s1" } });
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.actorFlags.mountLockoutUntil).toBeUndefined();
    expect(w.riderToken.width).toBe(1);
  });

  it("ignores a deleted token that is nobody's mount", async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    globalThis.game.combats = { contents: [w.combat] };
    await onMountTokenDeleted({ id: "other", parent: { id: "s1" } });
    expect(w.actorFlags.mount).toBeDefined();
  });

  it.each(["prone", "unconscious", "dying"])("a rider gaining %s dismounts", async (slug) => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    globalThis.game.combats = { contents: [w.combat] };
    await onRiderConditionCreated({ type: "condition", slug, parent: w.riderActor });
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.riderToken.width).toBe(1);
  });

  it("other conditions and other actors are ignored", async () => {
    const w = world();
    await mountRider(w.combat, w.rider, w.mount, STATS);
    globalThis.game.combats = { contents: [w.combat] };
    await onRiderConditionCreated({ type: "condition", slug: "frightened", parent: w.riderActor });
    await onRiderConditionCreated({ type: "condition", slug: "prone", parent: { id: "someone-else", getFlag: () => undefined } });
    await onRiderConditionCreated({ type: "effect", slug: "prone", parent: w.riderActor });
    expect(w.actorFlags.mount).toBeDefined();
  });
});

import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";

const findCreatures = vi.fn();
vi.mock("../scripts/foundry-api.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  makeFoundryApi: () => ({ spawnCreatures: vi.fn(), findCreatures }),
}));

const {
  sweepSummonLifetimes,
  dismissSummonsOfDefeatedSummoner,
  removeSummonedCombatants,
  removeSummonedTokensAtCombatEnd,
  computeNpcSummonEntries,
} = await import("../scripts/dungeon-combat.mjs");
const { mountRider, mountLockoutActive } = await import("../scripts/mount.mjs");

const MODULE_ID = "pf2e-dungeon-crawl";
const GRID = 100;
const { entries: AUDIT } = JSON.parse(readFileSync(new URL("./fixtures/npc-summon-audit.json", import.meta.url), "utf8"));
const PHANTOM = AUDIT.find((e) => e.creature === "Graveknight" && e.ability === "Phantom Mount").item;
const STATS = { rank: 5, size: "lg", hp: { max: 58 }, ac: 27, saves: { fortitude: 17, reflex: 15, will: 14 }, speeds: { land: 60, fly: 60, walkOnWater: true } };

let deletedCombatants;
let deletedTokens;
let chat;

/** A graveknight rider (cb1) mounted on a Large steed (cbM) at grid (7,5). */
async function mountedWorld({ steedHp = 58, steedDefeated = false, fly = true } = {}) {
  const actorFlags = {};
  const mountFlags = { minionOf: "cb1", agentControlled: true };
  const riderToken = {
    id: "rt", x: 500, y: 500, width: 1, height: 1, disposition: -1,
    update: vi.fn(async function (c) { Object.assign(this, c); }),
    move: vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); }),
  };
  const steedToken = {
    id: "mt", x: 700, y: 500, width: 2, height: 2, disposition: -1,
    getFlag: (_ns, k) => (k === "summon" ? { itemId: "pm1", summonerCombatantId: "cb1", kind: "mount", lockoutSeconds: 3600 } : undefined),
    move: vi.fn(), update: vi.fn(),
  };
  const item = {
    id: "pm1", name: "Phantom Mount", type: "action", slug: null, toMessage: vi.fn(), update: vi.fn(),
    system: { ...PHANTOM.system },
  };
  const riderActor = {
    id: "ra", type: "npc", name: "Graveknight", items: [item], itemTypes: { action: [item] }, conditions: [],
    getFlag: (_ns, k) => actorFlags[k],
    setFlag: vi.fn(async (_ns, k, v) => { actorFlags[k] = v; }),
    unsetFlag: vi.fn(async (_ns, k) => { delete actorFlags[k]; }),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map(() => ({ id: "eff1" }))),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
    increaseCondition: vi.fn(async () => {}),
    system: { details: { level: { value: 10 } }, attributes: { hp: { value: 175, max: 175 }, ac: { value: 31 } } },
    saves: { fortitude: { mod: 21 }, reflex: { mod: 19 }, will: { mod: 18 } },
  };
  const rider = { id: "cb1", name: "Graveknight", isDefeated: false, actor: riderActor, token: riderToken, getFlag: () => undefined };
  const steed = {
    id: "cbM", name: "Steed", isDefeated: steedDefeated, tokenId: "mt", actorId: "a-steed",
    actor: { id: "a-steed", system: { attributes: { hp: { value: steedHp } } } },
    token: steedToken,
    getFlag: (_ns, k) => mountFlags[k],
    setFlag: vi.fn(async (_ns, k, v) => { mountFlags[k] = v; }),
    unsetFlag: vi.fn(async (_ns, k) => { delete mountFlags[k]; }),
  };
  const combat = {
    id: "c1", round: 2, combatant: rider,
    scene: {
      id: "s1", width: 3000, height: 3000, grid: { size: GRID, distance: 5 },
      tokens: Object.assign([riderToken, steedToken], { get: (id) => [riderToken, steedToken].find((t) => t.id === id) }),
      walls: { contents: [] },
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => deletedTokens.push(...ids)),
    },
    combatants: [rider, steed],
    getFlag: (_ns, k) => (k === "dungeonSlot" ? 1 : undefined),
    setFlag: vi.fn(),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      deletedCombatants.push(...ids);
      for (const id of ids) { const i = combat.combatants.findIndex((c) => c.id === id); if (i >= 0) combat.combatants.splice(i, 1); }
    }),
  };
  const stats = fly ? STATS : { ...STATS, speeds: { land: 60, fly: null, walkOnWater: true } };
  expect(await mountRider(combat, rider, steed, stats)).toEqual({ mounted: true });
  return { combat, rider, steed, riderActor, riderToken, steedToken, actorFlags, mountFlags, item };
}

beforeEach(() => {
  deletedCombatants = [];
  deletedTokens = [];
  chat = [];
  findCreatures.mockReset().mockResolvedValue([{ pack: "pf2e.pathfinder-monster-core", id: "h1", name: "War Horse", level: 1 }]);
  globalThis.game = {
    user: { isGM: true }, users: { activeGM: { isSelf: true } },
    time: { worldTime: 1000 },
    actors: { get: () => ({ delete: async () => {} }) },
    combats: { contents: [] },
  };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async (m) => chat.push(m)), getWhisperRecipients: () => [{ id: "gm1" }] };  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 },
  };
});

describe("destroying the steed (#1069)", () => {
  it("a steed flagged defeated dismounts the rider, writes the one-hour lockout and removes the steed", async () => {
    const w = await mountedWorld({ steedHp: 0, steedDefeated: true });
    await dismissSummonsOfDefeatedSummoner(Object.assign(w.steed, { combat: w.combat }), { defeated: true });
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.riderToken).toMatchObject({ width: 1, height: 1 });
    expect(w.actorFlags.mountLockoutUntil).toBe(1000 + 3600);
    expect(deletedCombatants).toEqual(["cbM"]);
    expect(deletedTokens).toContain("mt");
    expect(w.riderActor.increaseCondition).toHaveBeenCalledWith("prone"); // it was flying
  });

  it("a steed at 0 HP that nothing flagged defeated is caught by the next turn-change sweep", async () => {
    const w = await mountedWorld({ steedHp: 0 });
    await sweepSummonLifetimes(w.combat, false);
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.actorFlags.mountLockoutUntil).toBe(4600);
    expect(deletedCombatants).toEqual(["cbM"]);
  });

  it("a live steed is left alone by the sweep", async () => {
    const w = await mountedWorld();
    await sweepSummonLifetimes(w.combat, true);
    expect(w.actorFlags.mount).toBeDefined();
    expect(deletedCombatants).toEqual([]);
  });

  it("a steed whose token was deleted dismounts the rider without a lockout", async () => {
    const w = await mountedWorld();
    w.steed.token = null;
    await sweepSummonLifetimes(w.combat, false);
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.actorFlags.mountLockoutUntil).toBeUndefined();
    expect(w.riderToken.width).toBe(1);
  });

  it("Phantom Mount is offered again only after the game clock passes the lockout", async () => {
    const w = await mountedWorld({ steedHp: 0, steedDefeated: true });
    await dismissSummonsOfDefeatedSummoner(Object.assign(w.steed, { combat: w.combat }), { defeated: true });
    w.riderActor.conditions = [];
    const offered = async (now) => {
      game.time.worldTime = now;
      return (await computeNpcSummonEntries(w.combat, w.rider, 3)).filter((e) => e.shape === "derivedMount").length;
    };
    expect(mountLockoutActive(w.riderActor, 4599)).toBe(true);
    expect(await offered(4599)).toBe(0);
    expect(await offered(4600)).toBe(1);
  });
});

describe("no lockout for anything but destruction (#1069)", () => {
  it("removing the steed as a summon (dismissal, expiry, orphaning) dismounts the rider with no lockout", async () => {
    const w = await mountedWorld({ fly: false });
    await removeSummonedCombatants(w.combat, [w.steed]);
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.actorFlags.mountLockoutUntil).toBeUndefined();
    expect(w.riderToken).toMatchObject({ width: 1, height: 1 });
    expect(deletedCombatants).toEqual(["cbM"]);
  });

  it("combat end dismounts the rider (no lockout, no fall) and deletes the steed's token", async () => {
    const w = await mountedWorld();
    await removeSummonedTokensAtCombatEnd(w.combat, [w.steed]);
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.actorFlags.mountLockoutUntil).toBeUndefined();
    expect(w.riderActor.increaseCondition).not.toHaveBeenCalled();
    expect(w.riderToken).toMatchObject({ width: 1, height: 1 });
    expect(deletedTokens).toContain("mt");
  });

  it("a defeated rider is dismounted and its orphaned steed removed, with no lockout", async () => {
    const w = await mountedWorld();
    w.rider.isDefeated = true;
    await dismissSummonsOfDefeatedSummoner(Object.assign(w.rider, { combat: w.combat }), { defeated: true });
    expect(w.actorFlags.mount).toBeUndefined();
    expect(w.actorFlags.mountLockoutUntil).toBeUndefined();
    expect(w.riderToken.width).toBe(1);
    expect(deletedCombatants).toEqual(["cbM"]);
  });

  it("removing ordinary (non-mount) summons is unchanged", async () => {
    const plain = {
      id: "m1", name: "m1", tokenId: "t-m1", actorId: "a-m1", isDefeated: false,
      actor: { id: "a-m1" }, token: { id: "t-m1" }, getFlag: (_ns, k) => ({ minionOf: "cb1" })[k],
    };
    const combat = { scene: { tokens: { get: () => ({}) }, deleteEmbeddedDocuments: vi.fn(async (_t, ids) => deletedTokens.push(...ids)) }, combatants: [plain], deleteEmbeddedDocuments: vi.fn(async (_t, ids) => deletedCombatants.push(...ids)) };
    await removeSummonedCombatants(combat, [plain]);
    expect(deletedCombatants).toEqual(["m1"]);
    expect(deletedTokens).toEqual(["t-m1"]);
  });
});

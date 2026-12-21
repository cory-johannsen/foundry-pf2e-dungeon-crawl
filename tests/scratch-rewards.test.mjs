import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  NO_REWARDS_FLAG, REAL_PLAY_SCENE_FLAGS, noRewardsScene, isRealPlayScene, markNoRewards, wouldBePayout, rewardsSkippedNote,
} from "../scripts/scratch-rewards.mjs";

// #3076. Live shapes: scene flags are `scene.flags["pf2e-dungeon-crawl"]` plus `scene.getFlag(MODULE_ID, key)`;
// a temporary encounter scene carries `flags[MODULE_ID].encounterScene = { originSceneId, encounterId, mapId, environment }`
// (encounter-scene.mjs); a dungeon run lives in the world setting `dungeonRuns[sceneId]` (dungeon-runner.mjs getRunState),
// its built rooms mark TILES `dungeonRoomBuilt` and its monsters' TOKENS `dungeonSlot` (dungeon-scene.mjs).
const M = "pf2e-dungeon-crawl";
const flagged = (extra = {}) => ({ id: "s1", name: "zz scratch", flags: { [M]: { ...extra } }, getFlag: (m, k) => (m === M ? extra[k] : undefined), setFlag: vi.fn(async () => {}) });
const plain = (flags = {}) => ({ id: "s1", name: "p", flags: { [M]: flags } });
const setRuns = (runs) => { globalThis.game = { settings: { get: (m, k) => (m === M && k === "dungeonRuns" ? runs : undefined) } }; };
beforeEach(() => setRuns({}));

describe("noRewardsScene", () => {
  it("is true only for a boolean true, via getFlag or the plain flags object", () => {
    expect(NO_REWARDS_FLAG).toBe("noRewards");
    expect(noRewardsScene(flagged({ noRewards: true }))).toBe(true);
    expect(noRewardsScene(plain({ noRewards: true }))).toBe(true);
    for (const v of ["true", 1, false, undefined, null]) expect(noRewardsScene(flagged({ noRewards: v }))).toBe(false);
    expect(noRewardsScene(plain({}))).toBe(false);
  });
  it("never throws on a missing scene or one with no flags", () => {
    expect(noRewardsScene(null)).toBe(false);
    expect(noRewardsScene(undefined)).toBe(false);
    expect(noRewardsScene({})).toBe(false);
  });
});

describe("isRealPlayScene", () => {
  it("lists the encounterScene scene flag", () => {
    expect(REAL_PLAY_SCENE_FLAGS).toEqual(["encounterScene"]);
    expect(isRealPlayScene(flagged({ encounterScene: { originSceneId: "o", encounterId: "e", mapId: "m", environment: "x" } }))).toBe(true);
    expect(isRealPlayScene(plain({ encounterScene: { encounterId: "e" } }))).toBe(true);
  });
  it("is true for a scene with a dungeonRuns setting entry", () => {
    setRuns({ s1: { rooms: {} } });
    expect(isRealPlayScene(plain())).toBe(true);
    setRuns({ other: { rooms: {} } });
    expect(isRealPlayScene(plain())).toBe(false);
  });
  it("is true for a scene with a built-room tile or a dungeonSlot token", () => {
    const tile = { getFlag: (m, k) => (k === "dungeonRoomBuilt" ? "r1" : undefined) };
    const token = { getFlag: (m, k) => (k === "dungeonSlot" ? "r1" : undefined) };
    expect(isRealPlayScene({ ...plain(), tiles: [tile] })).toBe(true);
    expect(isRealPlayScene({ ...plain(), tokens: [token] })).toBe(true);
    expect(isRealPlayScene({ ...plain(), tiles: [{ getFlag: () => undefined }], tokens: [] })).toBe(false);
  });
  it("is false for a plain scratch scene, a null scene", () => {
    expect(isRealPlayScene(plain())).toBe(false);
    expect(isRealPlayScene(null)).toBe(false);
  });
});

describe("markNoRewards", () => {
  it("sets the flag on a plain scene and returns true", async () => {
    const s = flagged();
    expect(await markNoRewards(s)).toBe(true);
    expect(s.setFlag).toHaveBeenCalledTimes(1);
    expect(s.setFlag).toHaveBeenCalledWith(M, "noRewards", true);
  });
  it("THROWS (no setFlag) for an encounter scene", async () => {
    const s = flagged({ encounterScene: { encounterId: "e" } });
    await expect(markNoRewards(s)).rejects.toThrow(/noRewards.*real-play|real-play.*noRewards/i);
    expect(s.setFlag).not.toHaveBeenCalled();
  });
  it("THROWS for a dungeon-run scene (setting entry, tile, token)", async () => {
    setRuns({ s1: {} });
    const a = flagged();
    await expect(markNoRewards(a)).rejects.toThrow(/real-play/);
    expect(a.setFlag).not.toHaveBeenCalled();
    setRuns({});
    for (const extra of [{ tiles: [{ getFlag: (m, k) => (k === "dungeonRoomBuilt" ? "r" : undefined) }] }, { tokens: [{ getFlag: (m, k) => (k === "dungeonSlot" ? "r" : undefined) }] }]) {
      const s = { ...flagged(), ...extra };
      await expect(markNoRewards(s)).rejects.toThrow(/real-play/);
      expect(s.setFlag).not.toHaveBeenCalled();
    }
  });
  it("throws for a missing scene", async () => {
    await expect(markNoRewards(null)).rejects.toThrow(/scene/);
  });
});

describe("wouldBePayout (#3275: counts a plan of payouts, as the real payout pays it)", () => {
  const actor = (items) => ({ actor: { toObject: () => ({ items }) } });
  const noList = (gear) => [{ loot: null, gear, includeNpcGear: true }];
  it("counts lootable items across defeated actors and ignores coins and non-lootable types", () => {
    const a = actor([{ type: "weapon" }, { type: "treasure", system: { stackGroup: "coins" } }, { type: "spell" }, { type: "treasure", system: { category: "coin" } }]);
    const b = actor([{ type: "consumable" }, { type: "armor" }, { type: "treasure", system: {} }]);
    expect(wouldBePayout(noList([a, b]))).toEqual({ items: 4, coinText: "" });
  });
  it("adds the list's items; includeNpcGear:false replaces the NPC gear", () => {
    const a = actor([{ type: "weapon" }]);
    const gm = { items: [{ source: { type: "weapon", name: "W" }, quantity: 1 }], coins: {}, includeNpcGear: false };
    expect(wouldBePayout([{ loot: gm, gear: [a], includeNpcGear: false }])).toEqual({ items: 1, coinText: "" });
    expect(wouldBePayout([{ loot: gm, gear: [a], includeNpcGear: true }])).toEqual({ items: 2, coinText: "" });
  });
  it("is zero with nothing defeated", () => { expect(wouldBePayout(noList([]))).toEqual({ items: 0, coinText: "" }); });
  it("sums the coin text over payouts in the real payout's format and never counts coins as items", () => {
    const loot = (gp, sp = 0) => ({ items: [], coins: { gp, sp }, includeNpcGear: false });
    expect(wouldBePayout([{ loot: loot(2, 4), gear: [], includeNpcGear: false }, { loot: loot(3), gear: [], includeNpcGear: false }])).toEqual({ items: 0, coinText: "5 gp, 4 sp" });
  });
  it("junk in, nothing out: no plan, a payout with no gear or list, a non-array", () => {
    for (const p of [undefined, null, [], "x", [{}], [null]]) expect(wouldBePayout(p)).toEqual({ items: 0, coinText: "" });
  });
});

describe("rewardsSkippedNote", () => {
  it("formats the lang string with the scene name and the would-be totals", () => {
    const fmt = vi.fn((k, d) => `${k}|${d.scene}|${d.xp}|${d.items}`);
    globalThis.game = { i18n: { format: fmt } };
    expect(rewardsSkippedNote({ sceneName: "zz scratch", xp: 40, items: 3 })).toBe("PF2EDC.Dungeon.RewardsSkipped|zz scratch|40|3");
  });
  it("with coins it uses the second key and carries the coin text; an empty coin text keeps the original key byte for byte (#3275)", () => {
    const fmt = vi.fn((k, d) => `${k}|${d.scene}|${d.xp}|${d.items}|${d.coins ?? ""}`);
    globalThis.game = { i18n: { format: fmt } };
    expect(rewardsSkippedNote({ sceneName: "zz", xp: 40, items: 3, coinText: "5 gp" })).toBe("PF2EDC.Dungeon.RewardsSkippedCoins|zz|40|3|5 gp");
    expect(rewardsSkippedNote({ sceneName: "zz", xp: 40, items: 3, coinText: "" })).toBe("PF2EDC.Dungeon.RewardsSkipped|zz|40|3|");
  });
});

describe("lang", () => {
  it("PF2EDC.Dungeon.RewardsSkippedCoins adds the coin text to the same sentence (#3275)", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(lang["PF2EDC.Dungeon.RewardsSkippedCoins"]).toBe('Rewards skipped (scratch scene "{scene}"): {xp} XP, {items} items and {coins} would have been awarded.');
  });
  it("PF2EDC.Dungeon.RewardsSkipped carries the scene, XP and item placeholders", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(lang["PF2EDC.Dungeon.RewardsSkipped"]).toBe('Rewards skipped (scratch scene "{scene}"): {xp} XP and {items} items would have been awarded.');
  });
});

// #1065: PC death detection, record writing and revival clearing.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  isPcDead,
  writePcCorpseRecords,
  clearPcCorpseRecords,
  onPcDeadSignal,
  onPcReviveSignal,
} from "../scripts/pc-corpses.mjs";

const MODULE = "pf2e-dungeon-crawl";

function tokenDoc(id, record = undefined) {
  let flag = record;
  return {
    id,
    x: 200,
    y: 300,
    getFlag: vi.fn((m, k) => (m === MODULE && k === "corpse" ? flag : undefined)),
    setFlag: vi.fn(async (_m, _k, v) => { flag = v; }),
    unsetFlag: vi.fn(async () => { flag = undefined; }),
    get flag() { return flag; },
  };
}

function pc({ type = "character", statuses = [], hp = 0, dyingValue = 0, dyingMax = 4, doomed = 0, tokens = [] } = {}) {
  return {
    type,
    name: "Seoni",
    system: { traits: { value: ["human", "humanoid"] }, attributes: { hp: { value: hp }, dying: { value: dyingValue, max: dyingMax } } },
    traits: [],
    statuses: new Set(statuses),
    getCondition: (slug) => (slug === "doomed" && doomed ? { value: doomed } : null),
    getDependentTokens: () => tokens,
    getActiveTokens: () => tokens,
  };
}

let settingOn;
let isGM;
beforeEach(() => {
  settingOn = true;
  isGM = true;
  globalThis.game = {
    time: { worldTime: 5000 },
    combat: { round: 2 },
    get users() { return { activeGM: { isSelf: isGM } }; },
    settings: { get: () => settingOn },
  };
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  delete globalThis.game;
});

describe("isPcDead (#1065)", () => {
  it("is true with the dead status", () => {
    expect(isPcDead(pc({ statuses: ["dead"], hp: 0 }))).toBe(true);
  });
  it("is true at dying 4 with doomed 0", () => {
    expect(isPcDead(pc({ dyingValue: 4, dyingMax: 4 }))).toBe(true);
  });
  it("is true at dying 3 with doomed 1 (max reduced, or doomed condition)", () => {
    expect(isPcDead(pc({ dyingValue: 3, dyingMax: 3, doomed: 1 }))).toBe(true);
    expect(isPcDead({ ...pc({ dyingValue: 3, doomed: 1 }), system: { attributes: { hp: { value: 0 }, dying: { value: 3 } } } })).toBe(true);
  });
  it("is false alive at 0 HP with dying 2", () => {
    expect(isPcDead(pc({ dyingValue: 2 }))).toBe(false);
  });
  it("is false for a healthy character and for a missing actor", () => {
    expect(isPcDead(pc({ hp: 20 }))).toBe(false);
    expect(isPcDead(null)).toBe(false);
  });
});

describe("writePcCorpseRecords (#1065)", () => {
  it("writes a pc record once for two signals", async () => {
    const t = tokenDoc("t1");
    const actor = pc({ statuses: ["dead"], tokens: [t] });
    expect(await writePcCorpseRecords(actor)).toBe(1);
    expect(await writePcCorpseRecords(actor)).toBe(0);
    expect(t.setFlag).toHaveBeenCalledTimes(1);
    expect(t.flag).toMatchObject({ pc: true, creatureType: "humanoid", diedAtWorldTime: 5000, round: 2, name: "Seoni", x: 200, y: 300 });
  });
  it("keeps an existing record's consumedBy", async () => {
    const t = tokenDoc("t1", { diedAtWorldTime: 10, consumedBy: ["a:b"], pc: true });
    await writePcCorpseRecords(pc({ statuses: ["dead"], tokens: [t] }));
    expect(t.setFlag).not.toHaveBeenCalled();
    expect(t.flag.consumedBy).toEqual(["a:b"]);
  });
  it("writes to every token of the actor", async () => {
    const a = tokenDoc("a");
    const b = tokenDoc("b");
    expect(await writePcCorpseRecords(pc({ statuses: ["dead"], tokens: [a, b] }))).toBe(2);
    expect(a.flag.pc).toBe(true);
    expect(b.flag.pc).toBe(true);
  });
  it("falls back to active tokens (placeables) when dependent tokens are unavailable", async () => {
    const doc = tokenDoc("a");
    const actor = pc({ statuses: ["dead"] });
    delete actor.getDependentTokens;
    actor.getActiveTokens = () => [{ document: doc }];
    expect(await writePcCorpseRecords(actor)).toBe(1);
  });
  it("writes nothing for a tokenless actor and does not throw", async () => {
    expect(await writePcCorpseRecords(pc({ statuses: ["dead"], tokens: [] }))).toBe(0);
  });
  it("writes nothing with the setting off", async () => {
    settingOn = false;
    const t = tokenDoc("t1");
    expect(await writePcCorpseRecords(pc({ statuses: ["dead"], tokens: [t] }))).toBe(0);
    expect(t.setFlag).not.toHaveBeenCalled();
  });
  it("writes nothing when the clock is unreadable", async () => {
    globalThis.game.time = {};
    const t = tokenDoc("t1");
    expect(await writePcCorpseRecords(pc({ statuses: ["dead"], tokens: [t] }))).toBe(0);
  });
  it("isolates a per-token failure", async () => {
    const bad = tokenDoc("bad");
    bad.setFlag = vi.fn(async () => { throw new Error("denied"); });
    const good = tokenDoc("good");
    expect(await writePcCorpseRecords(pc({ statuses: ["dead"], tokens: [bad, good] }))).toBe(1);
  });
});

describe("clearPcCorpseRecords (#1065)", () => {
  it("removes only pc records", async () => {
    const mine = tokenDoc("a", { diedAtWorldTime: 1, pc: true, consumedBy: ["x"] });
    const monster = tokenDoc("b", { diedAtWorldTime: 1, pc: false });
    const none = tokenDoc("c");
    expect(await clearPcCorpseRecords(pc({ tokens: [mine, monster, none] }))).toBe(1);
    expect(mine.unsetFlag).toHaveBeenCalledWith(MODULE, "corpse");
    expect(monster.unsetFlag).not.toHaveBeenCalled();
  });
});

describe("hook handlers (#1065)", () => {
  it("onPcDeadSignal writes for a dead character, once across repeated signals", async () => {
    const t = tokenDoc("t1");
    const actor = pc({ statuses: ["dead"], tokens: [t] });
    await onPcDeadSignal(actor);
    await onPcDeadSignal(actor);
    expect(t.setFlag).toHaveBeenCalledTimes(1);
  });
  it("onPcDeadSignal ignores a character that is not dead unless assumeDead", async () => {
    const t = tokenDoc("t1");
    const actor = pc({ dyingValue: 2, tokens: [t] });
    await onPcDeadSignal(actor);
    expect(t.setFlag).not.toHaveBeenCalled();
    await onPcDeadSignal(actor, { assumeDead: true });
    expect(t.setFlag).toHaveBeenCalledTimes(1);
  });
  it("handlers ignore NPC actors", async () => {
    const t = tokenDoc("t1", { diedAtWorldTime: 1, pc: true });
    const npc = pc({ type: "npc", statuses: ["dead"], tokens: [t] });
    await onPcDeadSignal(npc);
    await onPcReviveSignal(npc);
    expect(t.setFlag).not.toHaveBeenCalled();
    expect(t.unsetFlag).not.toHaveBeenCalled();
  });
  it("handlers ignore non-GM clients", async () => {
    isGM = false;
    const t = tokenDoc("t1", { diedAtWorldTime: 1, pc: true });
    await onPcDeadSignal(pc({ statuses: ["dead"], tokens: [tokenDoc("z")] }));
    await onPcReviveSignal(pc({ hp: 5, tokens: [t] }));
    expect(t.unsetFlag).not.toHaveBeenCalled();
  });
  it("onPcReviveSignal clears a revived character's record, not a still-dead one", async () => {
    const t = tokenDoc("t1", { diedAtWorldTime: 1, pc: true });
    await onPcReviveSignal(pc({ statuses: ["dead"], tokens: [t] }));
    expect(t.unsetFlag).not.toHaveBeenCalled();
    await onPcReviveSignal(pc({ hp: 8, tokens: [t] }));
    expect(t.unsetFlag).toHaveBeenCalledTimes(1);
  });
  it("a revived record is gone so corpsesNear no longer offers it", async () => {
    const { corpsesNear } = await import("../scripts/corpses.mjs");
    const t = tokenDoc("t1", { diedAtWorldTime: 4900, pc: true, x: 0, y: 0, traits: [], consumedBy: [] });
    const find = () => corpsesNear([t], { x: 200, y: 300 }, { adjacent: true, now: 5000 });
    expect(find()).toHaveLength(1);
    await onPcReviveSignal(pc({ hp: 8, tokens: [t] }));
    expect(find()).toHaveLength(0);
  });
  it("swallows and logs handler errors", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const actor = pc({ statuses: ["dead"] });
    actor.getDependentTokens = () => { throw new Error("boom"); };
    actor.getActiveTokens = () => { throw new Error("boom"); };
    await expect(onPcDeadSignal(actor)).resolves.not.toThrow();
    const revive = pc({ hp: 5 });
    revive.getDependentTokens = () => { throw new Error("boom"); };
    revive.getActiveTokens = () => { throw new Error("boom"); };
    await expect(onPcReviveSignal(revive)).resolves.not.toThrow();
    expect(err).toHaveBeenCalled();
  });
});

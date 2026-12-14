import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { parseSpellDuration, readRecords, recordOf, recordFromRegion, writeRecord, dropRecord, transferControl } from "../scripts/spells-in-play.mjs";
import { fireControllerOf, setFireController, clearFireController } from "../scripts/fire-sources.mjs";
import { makeScene, MID } from "./helpers/spells-in-play-scene.mjs";

// #2346 Task 1: one scene-held record per spell in play (who controls it, whether it is sustained, how long it may last).
// Shapes: `system.duration { value: string, sustained: boolean }` (the system's own migration builds exactly this);
// `region.flags.pf2e.origin = { type: "spell", actor: <uuid>, uuid: <item uuid>, name, traits: [...], castRank }`;
// the scene flag `spellsInPlay` is a plain object keyed by source id.
const spellItem = (duration, extra = {}) => ({ id: "sp1", name: "Wall of Fire", type: "spell", system: { duration, level: { value: 4 } }, ...extra });
const originOf = (extra = {}) => ({ type: "spell", actor: "Actor.mage1", uuid: "Actor.mage1.Item.sp1", name: "Wall of Fire", traits: ["fire"], castRank: 4, ...extra });
const regionOf = (id = "r1", origin = originOf()) => ({ id, name: "Wall of Fire", flags: { pf2e: { origin } } });

beforeEach(() => {
  globalThis.fromUuidSync = (uuid) => {
    if (uuid === "Actor.mage1") return { uuid, items: { get: (i) => (i === "sp1" ? spellItem({ value: "sustained up to 1 minute", sustained: true }) : undefined) } };
    if (uuid === "Actor.mage1.Item.sp1") return spellItem({ value: "sustained up to 1 minute", sustained: true });
    return null;
  };
});
afterEach(() => { delete globalThis.fromUuidSync; vi.restoreAllMocks(); });

describe("parseSpellDuration", () => {
  it.each([
    [{ value: "1 minute", sustained: false }, { sustained: false, maxRounds: 10 }],
    [{ value: "sustained up to 1 minute", sustained: true }, { sustained: true, maxRounds: 10 }],
    [{ value: "1 round", sustained: false }, { sustained: false, maxRounds: 1 }],
    [{ value: "10 minutes", sustained: false }, { sustained: false, maxRounds: 100 }],
    [{ value: "1 hour", sustained: false }, { sustained: false, maxRounds: 600 }],
    [{ value: "sustained up to 10 minutes", sustained: true }, { sustained: true, maxRounds: 100 }],
    [{ value: "1 day", sustained: false }, { sustained: false, maxRounds: 14400 }],
    [{ value: "1d4 rounds", sustained: false }, { sustained: false, maxRounds: null }],
    [{ value: "until the next daily preparations", sustained: false }, { sustained: false, maxRounds: null }],
    [{ value: "", sustained: true }, { sustained: true, maxRounds: null }],
    [{ value: "sustained", sustained: false }, { sustained: true, maxRounds: null }],
  ])("%j", (duration, expected) => expect(parseSpellDuration(duration)).toEqual(expected));
  it("reads nothing as unsustained, unbounded", () => {
    for (const bad of [null, undefined, {}, "1 minute", { value: 5 }]) expect(parseSpellDuration(bad)).toEqual({ sustained: false, maxRounds: null });
  });
});

describe("the store", () => {
  it("reads {} with no flag, a null scene or a malformed flag; recordOf reads one key", () => {
    expect(readRecords(makeScene())).toEqual({});
    expect(readRecords(null)).toEqual({});
    expect(readRecords(makeScene({ flags: { spellsInPlay: "junk" } }))).toEqual({});
    expect(readRecords(makeScene({ flags: { spellsInPlay: ["x"] } }))).toEqual({});
    const scene = makeScene({ flags: { spellsInPlay: { "region:r1": { sourceId: "region:r1", sustained: true } } } });
    expect(recordOf(scene, "region:r1")).toMatchObject({ sustained: true });
    expect(recordOf(scene, "region:zz")).toBeNull();
    expect(recordOf(makeScene({ flags: { spellsInPlay: { "region:j": "junk", "region:k": ["x"] } } }), "region:j")).toBeNull();
  });
  it("writeRecord stores one key and leaves the others; dropRecord removes only that key with the -= path", async () => {
    const scene = makeScene();
    await writeRecord(scene, { sourceId: "region:a", sustained: true });
    await writeRecord(scene, { sourceId: "region:b", sustained: false });
    expect(Object.keys(readRecords(scene)).sort()).toEqual(["region:a", "region:b"]);
    await dropRecord(scene, "region:a");
    expect(Object.keys(readRecords(scene))).toEqual(["region:b"]);
    expect(scene.update).toHaveBeenCalledWith({ [`flags.${MID}.spellsInPlay.-=region:a`]: null });
  });
  it("dropRecord writes nothing when there is no record", async () => {
    const scene = makeScene();
    await dropRecord(scene, "region:zzz");
    expect(scene.update).not.toHaveBeenCalled();
  });
});

describe("recordFromRegion", () => {
  it("builds the record from the Region's origin and the resolved spell item, with the caster as first controller", async () => {
    const scene = makeScene({ tokens: [{ id: "mageTok", actor: { uuid: "Actor.mage1" } }] });
    const rec = await recordFromRegion(scene, regionOf("r1"), { round: 2 });
    expect(rec).toEqual({
      sourceId: "region:r1", regionId: "r1", name: "Wall of Fire", rank: 4, controllerTokenId: "mageTok", controllerActorUuid: "Actor.mage1",
      sustained: true, maxRounds: 10, beganRound: 2, sustainedRound: 2, until: null, takenFromEnemy: false, since: 2,
    });
    expect(recordOf(scene, "region:r1")).toEqual(rec);
  });
  it("returns the existing record untouched (no second write)", async () => {
    const scene = makeScene();
    const first = await recordFromRegion(scene, regionOf("r1"), { round: 2 });
    scene.setFlag.mockClear();
    const again = await recordFromRegion(scene, regionOf("r1"), { round: 9 });
    expect(again).toEqual(first);
    expect(scene.setFlag).not.toHaveBeenCalled();
  });
  it("a spell that is not sustained is recorded unsustained; an unresolvable item leaves the duration unknown", async () => {
    globalThis.fromUuidSync = (uuid) => (uuid === "Actor.mage1" ? { uuid, items: { get: () => spellItem({ value: "1 minute", sustained: false }) } } : uuid === "Actor.mage1.Item.sp1" ? spellItem({ value: "1 minute", sustained: false }) : null);
    const a = await recordFromRegion(makeScene(), regionOf("r1"), { round: 1 });
    expect(a).toMatchObject({ sustained: false, maxRounds: 10 });
    globalThis.fromUuidSync = () => null;
    const b = await recordFromRegion(makeScene(), regionOf("r2"), { round: 1 });
    expect(b).toMatchObject({ sustained: false, maxRounds: null, controllerActorUuid: "Actor.mage1", controllerTokenId: null, rank: 4 });
  });
  it("writes nothing for a Region that no spell placed, or a null Region", async () => {
    const scene = makeScene();
    expect(await recordFromRegion(scene, regionOf("r1", { type: "effect", actor: "Actor.x", traits: [] }), { round: 1 })).toBeNull();
    expect(await recordFromRegion(scene, { id: "r2", flags: {} }, { round: 1 })).toBeNull();
    expect(await recordFromRegion(scene, null, { round: 1 })).toBeNull();
    expect(scene.setFlag).not.toHaveBeenCalled();
  });
  it("a Collection of tokens and a plain Array both find the caster's token", async () => {
    const asArray = makeScene();
    asArray.tokens = [{ id: "tA", actor: { uuid: "Actor.mage1" } }];
    expect((await recordFromRegion(asArray, regionOf("r1"), { round: 1 })).controllerTokenId).toBe("tA");
  });
});

describe("transferControl", () => {
  const caster = { tokenId: "mageTok", actorUuid: "Actor.mage1" };
  it("replaces the controller, marks the current round sustained, sets until, keeps beganRound and name, and records takenFromEnemy", async () => {
    const scene = makeScene();
    await recordFromRegion(scene, regionOf("r1"), { round: 2 });
    const rec = await transferControl(scene, "region:r1", { tokenId: "dragonTok", actorUuid: "Actor.dragon1" }, { round: 4, until: { round: 5, turn: 1 }, takenFromEnemy: true });
    expect(rec).toMatchObject({
      sourceId: "region:r1", name: "Wall of Fire", controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1",
      beganRound: 2, sustainedRound: 4, until: { round: 5, turn: 1 }, takenFromEnemy: true, since: 4,
    });
    expect(recordOf(scene, "region:r1")).toEqual(rec);
    expect(fireControllerOf(scene, "region:r1")).toEqual({ controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", since: 4 });
  });
  it("creates the record lazily for a source with no spell item (a tagged brazier): unsustained, no duration", async () => {
    const scene = makeScene();
    const rec = await transferControl(scene, "token:bz", { tokenId: "dragonTok", actorUuid: "Actor.dragon1" }, { round: 3, until: { round: 4, turn: 0 }, takenFromEnemy: false });
    expect(rec).toMatchObject({ sourceId: "token:bz", regionId: null, sustained: false, maxRounds: null, beganRound: 3, sustainedRound: 3, takenFromEnemy: false, controllerTokenId: "dragonTok" });
  });
  it("a second transfer replaces the first controller and keeps the original beganRound", async () => {
    const scene = makeScene();
    await transferControl(scene, "token:bz", { tokenId: "a", actorUuid: "Actor.a" }, { round: 1, until: { round: 2, turn: 0 } });
    const rec = await transferControl(scene, "token:bz", { tokenId: "b", actorUuid: "Actor.b" }, { round: 3, until: { round: 4, turn: 0 } });
    expect(rec).toMatchObject({ controllerTokenId: "b", controllerActorUuid: "Actor.b", beganRound: 1, sustainedRound: 3, until: { round: 4, turn: 0 } });
  });
  it("a region id with a resolvable spell takes the record's duration from the scene's own Region, or from one handed in", async () => {
    const scene = makeScene({ regions: [regionOf("r1")] });
    const rec = await transferControl(scene, "region:r1", { tokenId: "d", actorUuid: "Actor.d" }, { round: 2, until: { round: 3, turn: 0 } });
    expect(rec).toMatchObject({ sustained: true, maxRounds: 10, name: "Wall of Fire", rank: 4, regionId: "r1" });
    const other = makeScene();
    const handed = await transferControl(other, "region:r1", { tokenId: "d", actorUuid: "Actor.d" }, { round: 2, until: null, region: regionOf("r1") });
    expect(handed).toMatchObject({ sustained: true, name: "Wall of Fire" });
  });
  it("a failed write rejects (the caller reports it); it is never swallowed here", async () => {
    const scene = makeScene();
    scene.setFlag = vi.fn(async () => { throw new Error("db down"); });
    await expect(transferControl(scene, "token:bz", caster, { round: 1, until: null })).rejects.toThrow("db down");
  });
});

describe("the fire controller facades", () => {
  const legacy = { controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", since: 3 };
  it("fireControllerOf reads a record, the legacy fireControllers flag, and null", async () => {
    const scene = makeScene({ flags: { fireControllers: { "spell:old": legacy } } });
    expect(fireControllerOf(scene, "spell:old")).toEqual(legacy);
    await writeRecord(scene, { sourceId: "spell:new", controllerTokenId: "t", controllerActorUuid: "Actor.t", since: 7, sustained: true });
    expect(fireControllerOf(scene, "spell:new")).toEqual({ controllerTokenId: "t", controllerActorUuid: "Actor.t", since: 7 });
    expect(fireControllerOf(scene, "spell:none")).toBeNull();
    expect(fireControllerOf(null, "spell:none")).toBeNull();
    expect(fireControllerOf(makeScene({ flags: { fireControllers: "junk" } }), "x")).toBeNull();
  });
  it("a record wins over a legacy entry for the same source", async () => {
    const scene = makeScene({ flags: { fireControllers: { "spell:a": legacy } } });
    await writeRecord(scene, { sourceId: "spell:a", controllerTokenId: "newTok", controllerActorUuid: "Actor.new", since: 9 });
    expect(fireControllerOf(scene, "spell:a").controllerTokenId).toBe("newTok");
  });
  it("setFireController keeps its old arguments and writes the store, not the legacy flag; another source is unaffected", async () => {
    const scene = makeScene();
    await setFireController(scene, "spell:a", legacy);
    await setFireController(scene, "token:t1", { ...legacy, since: 4 });
    expect(fireControllerOf(scene, "spell:a")).toEqual(legacy);
    expect(fireControllerOf(scene, "token:t1").since).toBe(4);
    expect(scene.getFlag(MID, "fireControllers")).toBeUndefined();
    expect(recordOf(scene, "spell:a")).toMatchObject({ sourceId: "spell:a", sustained: false });
  });
  it("setFireController over a fuller record changes only the controller fields", async () => {
    const scene = makeScene();
    await recordFromRegion(scene, regionOf("r1"), { round: 2 });
    await setFireController(scene, "region:r1", { controllerTokenId: "z", controllerActorUuid: "Actor.z", since: 5 });
    expect(recordOf(scene, "region:r1")).toMatchObject({ name: "Wall of Fire", sustained: true, maxRounds: 10, controllerTokenId: "z", since: 5 });
  });
  it("clearFireController removes the record and a legacy entry; nothing is written when neither exists", async () => {
    const scene = makeScene({ flags: { fireControllers: { "spell:old": legacy } } });
    await setFireController(scene, "spell:a", legacy);
    await setFireController(scene, "spell:b", legacy);
    await clearFireController(scene, "spell:a");
    expect(fireControllerOf(scene, "spell:a")).toBeNull();
    expect(fireControllerOf(scene, "spell:b")).toEqual(legacy);
    await clearFireController(scene, "spell:old");
    expect(fireControllerOf(scene, "spell:old")).toBeNull();
    scene.update.mockClear();
    await clearFireController(scene, "spell:zzz");
    expect(scene.update).not.toHaveBeenCalled();
  });
});

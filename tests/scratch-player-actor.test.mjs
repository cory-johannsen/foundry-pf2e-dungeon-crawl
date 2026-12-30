// #4380: isScratchPlayerActor, the one guard that lets a scratch (flagged zz clone) player character past runCandidate's character / player-owned refusals.
// Live shapes (plan "Live data shape"): the clone's flag is flags["pf2e-dungeon-crawl"].zzScratch (a non-empty string) read by getFlag or the flags object; scene.tokens a Collection-like
// ({ contents }) or an Array, each token with `actorId`; Party members an Array of { id }; scene flags read by getFlag or the flags object.
import { describe, it, expect } from "vitest";
import { isScratchPlayerActor } from "../scripts/scratch-hazard-turn.mjs";

const MODULE = "pf2e-dungeon-crawl";
const mkScene = ({ name = "zz-scratch", flags = {}, tokens = [{ id: "t1", actorId: "pc1" }], asCollection = false, viaFlagsObject = false } = {}) => {
  const f = { holdAi: true, scratch: { runId: "r", createdAt: 1, actorIds: [] }, ...flags };
  const list = asCollection ? { contents: tokens } : tokens;
  return viaFlagsObject ? { id: "sc1", name, flags: { [MODULE]: f }, tiles: [], tokens: list } : { id: "sc1", name, getFlag: (m, k) => (m === MODULE ? f[k] : undefined), tiles: [], tokens: list };
};
const mkActor = ({ id = "pc1", name = "zz-Healer", type = "character", flag = "run1", viaGetFlag = true } = {}) => viaGetFlag
  ? { id, name, type, getFlag: (m, k) => (m === MODULE && k === "zzScratch" ? flag : undefined) }
  : { id, name, type, flags: { [MODULE]: { zzScratch: flag } } };

describe("isScratchPlayerActor (#4380)", () => {
  it("true: a flagged zz character with a token on a held zz scene, by getFlag or by the flags object, with Array or Collection-like tokens", () => {
    expect(isScratchPlayerActor(mkActor(), mkScene())).toBe(true);
    expect(isScratchPlayerActor(mkActor({ viaGetFlag: false }), mkScene({ asCollection: true, viaFlagsObject: true }))).toBe(true);
  });
  const refused = [
    ["a real character (no flag, no zz)", () => [mkActor({ name: "Seraphina", flag: null }), mkScene()]],
    ["an unflagged zz actor", () => [mkActor({ flag: null }), mkScene()]],
    ["a flagged actor named without zz", () => [mkActor({ name: "Healer" }), mkScene()]],
    ["an empty-string flag", () => [mkActor({ flag: "" }), mkScene()]],
    ["a non-string flag", () => [mkActor({ flag: true }), mkScene()]],
    ["a party-type actor", () => [mkActor({ type: "party" }), mkScene()]],
    ["a flagged actor with no token on the scene", () => [mkActor(), mkScene({ tokens: [{ id: "t2", actorId: "other" }] })]],
    ["a scene not named zz", () => [mkActor(), mkScene({ name: "Tavern" })]],
    ["a scene not held", () => [mkActor(), mkScene({ flags: { holdAi: false } })]],
    ["a real-play scene (encounter scene)", () => [mkActor(), mkScene({ flags: { encounterScene: true } })]],
    ["a null scene", () => [mkActor(), null]],
    ["a null actor", () => [null, mkScene()]],
  ];
  it.each(refused)("false: %s", (_n, build) => {
    const [actor, scene] = build();
    expect(isScratchPlayerActor(actor, scene, { partyMemberIds: [] })).toBe(false);
  });
  it("false: a flagged zz clone that is also a Party member", () => {
    expect(isScratchPlayerActor(mkActor(), mkScene(), { partyMemberIds: ["pc1"] })).toBe(false);
    expect(isScratchPlayerActor(mkActor(), mkScene(), { partyMemberIds: ["other"] })).toBe(true);
  });
  it("never throws on a hostile shape", () => {
    expect(isScratchPlayerActor({ get id() { throw new Error("x"); } }, mkScene())).toBe(false);
    expect(isScratchPlayerActor(mkActor(), { get name() { throw new Error("x"); } })).toBe(false);
  });
});

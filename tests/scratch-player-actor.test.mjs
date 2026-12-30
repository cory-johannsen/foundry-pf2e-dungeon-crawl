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

// #4380: the production reaction path. livePlayerReactionOwners (the one production caller that names scratchPlayerIds) prompts a scratch clone only through the registered resolver.
import { readFileSync, readdirSync } from "node:fs";
import { beforeEach, afterEach } from "vitest";
import { livePlayerReactionOwners } from "../scripts/combat-leaves.mjs";
import { setScratchPlayerResolver } from "../scripts/player-reactions.mjs";

describe("the production reaction path (#4380)", () => {
  const owner = { id: "p1", active: true, isGM: false };
  const reactor = () => ({ id: "k1", actor: { id: "pc1", testUserPermission: (u) => u.id === "p1" }, getFlag: () => undefined, parent: { scene: { id: "sc1" } } });
  beforeEach(() => { globalThis.game = { users: [owner, { id: "gm", active: true, isGM: true }], actors: { party: { members: [] } }, settings: { get: () => ({}) } }; });
  afterEach(() => { setScratchPlayerResolver(null); delete globalThis.game; });
  it("no resolver: a non-Party clone is not promptable (as before)", () => {
    expect(livePlayerReactionOwners(reactor(), { sourceIsAi: true })).toEqual([]);
  });
  it("the resolver names the clone: its active non-GM owner is prompted", () => {
    setScratchPlayerResolver((r) => [r.actor.id]);
    expect(livePlayerReactionOwners(reactor(), { sourceIsAi: true }).map((u) => u.id)).toEqual(["p1"]);
  });
  it("the resolver naming another actor prompts nobody", () => {
    setScratchPlayerResolver(() => ["other"]);
    expect(livePlayerReactionOwners(reactor(), { sourceIsAi: true })).toEqual([]);
  });
  it("scan: `scratchPlayerIds` appears in scripts/ only in player-reactions and combat-leaves (livePlayerReactionOwners); no other playerReactionOwners caller passes it", () => {
    const dir = new URL("../scripts/", import.meta.url);
    const hits = readdirSync(dir).filter((f) => f.endsWith(".mjs") && /scratchPlayerIds/.test(readFileSync(new URL(f, dir), "utf8")));
    expect(hits.sort()).toEqual(["combat-leaves.mjs", "player-reactions.mjs"]);
    const leaves = readFileSync(new URL("combat-leaves.mjs", dir), "utf8");
    const fn = leaves.slice(leaves.indexOf("export function livePlayerReactionOwners"), leaves.indexOf("/** #1386: whether `source`"));
    expect(fn).toMatch(/scratchPlayerIds: scratchPlayerIdsFor\(reactor\)/);
  });
});

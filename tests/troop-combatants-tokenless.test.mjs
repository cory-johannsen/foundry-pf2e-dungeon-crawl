// #3495 live fix: a troop's combatant is TOKEN-LESS like pf2e's own (EncounterPF2e.createCombatants). Fixtures use pf2e's REAL getter shape
// (pf2e.mjs ~27356): combatant.token = super.token ?? tokens.at(0); combatant.actor = super.actor ?? tokens.at(0).actor;
// combatant.tokens = [super.token, ...scene tokens with the same troop id] (token-less: super.token is null, so no duplicate).
// Token flag flags.pf2e.troop is an OBJECT {id, linked}; combatant flag is the id STRING.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { combatantCreationData, combatantTokenId, combatantTokenIds, combatantForToken, combatantForTokenId } from "../scripts/troop-combatants.mjs";
import { dedupeTroopCombatants, troopTokens, segmentViews } from "../scripts/troop-segments.mjs";
import { handleDuelTokenUpdate } from "../scripts/fated-duel-guards.mjs";
import { makeDuel } from "../scripts/fated-duel.mjs";
import { resolveBreathSubject } from "../scripts/combat-primitives.mjs";

const MOD = "pf2e-dungeon-crawl";
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { find: (f) => arr.find(f), filter: (f) => arr.filter(f), some: (f) => arr.some(f), contents: arr, [Symbol.iterator]: () => arr[Symbol.iterator]() });
const npcActor = { id: "oprak", name: "Oprak", type: "npc", system: { traits: { value: ["troop"] } }, items: [] };
const seg = (n, extra = {}) => ({ id: `seg${n}`, actor: npcActor, parent: { id: "sc" }, x: n * 100, y: 0, width: 1, height: 1, flags: { pf2e: { troop: { id: "oprak-1", linked: false } } }, ...extra });
const gob = { id: "g", actor: { id: "gob", name: "Gob" }, parent: { id: "sc" }, flags: { pf2e: {} } };

/** A token-less troop combatant over a mutable scene token list, exactly like pf2e's getters. */
function tokenlessCombatant(sceneTokens, over = {}) {
  const c = {
    id: "c1", sceneId: "sc", tokenId: undefined, name: "Oprak", flags: { pf2e: { troop: "oprak-1" }, [MOD]: { agentControlled: true } },
    get tokens() { return [null, ...sceneTokens().filter((t) => t.flags.pf2e.troop?.id === "oprak-1")].filter(Boolean); },
    get token() { return this.tokens.at(0) ?? null; },
    get actor() { return this.token?.actor ?? null; },
    ...over,
  };
  return c;
}
/** An OLD anchored combatant (v0.134.466/467): tokenId = anchor, `tokens` lists the anchor twice. */
function anchoredCombatant(sceneTokens) {
  const c = {
    id: "c1", sceneId: "sc", tokenId: "seg1", name: "Oprak", flags: { pf2e: { troop: "oprak-1" } },
    get tokens() { const l = sceneTokens().filter((t) => t.flags.pf2e.troop?.id === "oprak-1"); return [l[0], ...l]; },
    get token() { return sceneTokens().find((t) => t.id === "seg1") ?? null; },
    get actor() { return this.token?.actor ?? null; },
  };
  return c;
}

describe("combatantCreationData", () => {
  it("a troop token gives a token-less combatant: sceneId + merged flags, NO tokenId", () => {
    const d = combatantCreationData(seg(1), "sc", { flags: { [MOD]: { agentControlled: true } } });
    expect(d).toEqual({ sceneId: "sc", flags: { [MOD]: { agentControlled: true }, pf2e: { troop: "oprak-1" } } });
    expect("tokenId" in d).toBe(false);
  });
  it("a hidden troop token carries hidden like pf2e's own data; extra (initiative) rides along", () => {
    const d = combatantCreationData(seg(1, { hidden: true }), "sc", { extra: { initiative: 12.99 } });
    expect(d).toEqual({ sceneId: "sc", hidden: true, initiative: 12.99, flags: { pf2e: { troop: "oprak-1" } } });
  });
  it("a non-troop token keeps tokenId, and with no flags carries none", () => {
    expect(combatantCreationData(gob, "sc")).toEqual({ tokenId: "g", sceneId: "sc" });
    expect(combatantCreationData(gob, "sc", { flags: { [MOD]: { agentControlled: true } }, extra: { initiative: 3 } })).toEqual({ tokenId: "g", sceneId: "sc", initiative: 3, flags: { [MOD]: { agentControlled: true } } });
  });
});

describe("token-less troop combatant (live getter shape)", () => {
  let scene = [seg(1), seg(2), seg(3), seg(4), gob];
  const sceneTokens = () => scene;
  const sceneColl = () => ({ get: (id) => scene.find((t) => t.id === id), find: (f) => scene.find(f), [Symbol.iterator]: () => scene[Symbol.iterator]() });
  const mk = (asArray) => {
    const troopC = tokenlessCombatant(sceneTokens);
    const gobC = { id: "c2", tokenId: "g", token: gob, actor: gob.actor, flags: {} };
    const list = [troopC, gobC];
    return { troopC, gobC, combat: { scene: { id: "sc", tokens: sceneColl() }, combatants: asArray ? list : collection(list) } };
  };
  it("fixture is the real shape: tokenId undefined, 4 tokens with no duplicate, actor/token = first segment", () => {
    const { troopC } = mk(true);
    expect(troopC.tokenId).toBeUndefined();
    expect(troopC.tokens.map((t) => t.id)).toEqual(["seg1", "seg2", "seg3", "seg4"]);
    expect(troopC.token.id).toBe("seg1");
    expect(troopC.actor).toBe(npcActor);
  });
  for (const asArray of [true, false]) {
    const label = asArray ? "Array" : "Collection";
    it(`any of the 4 segment tokens finds the combatant (${label})`, () => {
      scene = [seg(1), seg(2), seg(3), seg(4), gob];
      const { troopC, combat } = mk(asArray);
      for (const n of [1, 2, 3, 4]) {
        expect(combatantForTokenId(combat, `seg${n}`)).toBe(troopC);
        expect(combatantForToken(combat, scene[n - 1])).toBe(troopC);
      }
    });
    it(`an id-less token never matches a token-less combatant (${label})`, () => {
      scene = [seg(1), seg(2), seg(3), seg(4), gob];
      const { combat } = mk(asArray);
      expect(combatantForToken(combat, { flags: { pf2e: { troop: { id: "oprak-1" } } } })).toBeNull();
      expect(combatantForToken(combat, {})).toBeNull();
      expect(combatantForTokenId(combat, undefined)).toBeNull();
    });
  }
  it("deleting the first segment token leaves the combatant resolvable; its token getter moves to the next segment", () => {
    scene = [seg(1), seg(2), seg(3), seg(4), gob];
    const { troopC, combat } = mk(true);
    scene = scene.filter((t) => t.id !== "seg1");
    expect(troopC.token.id).toBe("seg2");
    expect(troopC.tokens).toHaveLength(3);
    for (const id of ["seg2", "seg3", "seg4"]) expect(combatantForTokenId(combat, id)).toBe(troopC);
    expect(combatantTokenId(troopC)).toBe("seg2");
  });
  it("combatantTokenId / combatantTokenIds: first segment / every segment, no tokenId needed", () => {
    scene = [seg(1), seg(2), seg(3), seg(4), gob];
    const { troopC, gobC } = mk(true);
    expect(combatantTokenId(troopC)).toBe("seg1");
    expect(combatantTokenIds(troopC)).toEqual(["seg1", "seg2", "seg3", "seg4"]);
    expect(combatantTokenId(gobC)).toBe("g");
    expect(combatantTokenIds(gobC)).toEqual(["g"]);
    expect(combatantTokenId(null)).toBeNull();
    expect(combatantTokenIds(undefined)).toEqual([]);
    expect(combatantTokenIds({ tokenId: "x" })).toEqual(["x"]);
  });
  it("troopTokens / segmentViews / dedupe work for it (the attacker/mover is the first segment; cover/flank measure from any segment)", () => {
    scene = [seg(1), seg(2), seg(3), seg(4), gob];
    const { troopC } = mk(true);
    expect(troopTokens(troopC).map((t) => t.id)).toEqual(["seg1", "seg2", "seg3", "seg4"]);
    expect(segmentViews(troopC).map((v) => v.segmentTokenId)).toEqual(["seg1", "seg2", "seg3", "seg4"]);
    expect(dedupeTroopCombatants([troopC])).toEqual([troopC]);
  });
});

describe("OLD anchored combats (v0.134.466/467) keep working and never throw", () => {
  const scene = [seg(1), seg(2), seg(3), seg(4), gob];
  const old = anchoredCombatant(() => scene);
  const combat = { scene: { id: "sc", tokens: { get: (id) => scene.find((t) => t.id === id), [Symbol.iterator]: () => scene[Symbol.iterator]() } }, combatants: collection([old]) };
  it("fixture lists the anchor twice (5 entries)", () => expect(old.tokens).toHaveLength(5));
  it("lookups from every segment, token helpers and dedupe", () => {
    for (const n of [1, 2, 3, 4]) expect(combatantForTokenId(combat, `seg${n}`)).toBe(old);
    expect(combatantTokenId(old)).toBe("seg1");
    expect(combatantTokenIds(old)).toEqual(["seg1", "seg2", "seg3", "seg4"]);
    expect(troopTokens(old).map((t) => t.id)).toEqual(["seg1", "seg2", "seg3", "seg4"]);
    expect(dedupeTroopCombatants([old])).toEqual([old]);
  });
  it("a throwing / empty combat never throws", () => {
    const bad = { get tokens() { throw new Error("x"); }, get token() { throw new Error("y"); } };
    expect(combatantTokenIds(bad)).toEqual([]);
    expect(() => combatantTokenId(bad)).toThrow(); // pf2e getters do not throw live; the lookups below are the guarded paths
    expect(combatantForTokenId({ combatants: [bad] }, "seg1")).toBeNull();
  });
});

describe("regression: tokenId reads fixed for a token-less troop combatant", () => {
  const scene = [seg(1), seg(2), seg(3), seg(4)];
  const troopC = () => tokenlessCombatant(() => scene);
  it("Fated Duel movement guard: a move of ANY troop segment finds the duelist (was: tokenId === tokenDoc.id)", () => {
    const G = 100;
    const t = troopC();
    t.id = "ca"; t.name = "Oprak";
    const other = { id: "cb", name: "B", actorId: "ab", tokenId: "tok-b", token: { id: "tok-b", x: 20 * G, y: 0, width: 1, height: 1 }, isDefeated: false };
    const flags = { fatedDuels: [makeDuel({ a: { id: "ca", actorId: "oprak" }, b: { id: "cb", actorId: "ab" }, now: 1000, id: "d1" })] };
    const combat = { id: "k", combatants: collection([t, other]), scene: { id: "sc", grid: { size: G, distance: 5 } }, getFlag: (m, k) => (m === MOD ? flags[k] : undefined) };
    const post = vi.fn(async () => {});
    const deps = { combat: () => combat, post, now: () => 1_700_000_000_000, isActiveGm: () => true, userId: "u1" };
    expect(handleDuelTokenUpdate({ id: "seg3", x: 0, y: 0, width: 1, height: 1 }, { x: 0, y: 40 * G }, {}, "u1", deps)).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
  });
  it("resolveBreathSubject finds a troop combatant from a segment token id (was: x.tokenId === tokenId)", () => {
    const t = troopC();
    globalThis.game = { combat: { combatants: collection([t]), scene: { id: "sc", tokens: { get: (id) => scene.find((s) => s.id === id) } } }, scenes: { viewed: { tokens: { get: (id) => scene.find((s) => s.id === id) } } }, actors: { get: () => null } };
    expect(resolveBreathSubject({ tokenId: "seg4" })).toBe(t);
    delete globalThis.game;
  });
});

// Source pins: speaker/segment lookups go through the helpers, never `c.tokenId === ...` on a combatant list.
const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
describe("source pins (tokenId audit)", () => {
  const LOOKUPS = {
    "action-restriction-install.mjs": [/combatantForTokenId\(combat, tokenId\)/],
    "battle-medicine.mjs": [/combatantForTokenId\(combat, message\?\.speaker\?\.token\)/],
    "defensive-advance.mjs": [/combatantForTokenId\(combat, message\.speaker\?\.token\)/, /tokenId: combatantTokenId\(mover\), combatId/],
    "vicious-swing.mjs": [/combatantForTokenId\(combat, message\.speaker\?\.token\)/],
    "devoted-guardian.mjs": [/combatantForTokenId\(combat, message\.speaker\?\.token\)/, /combatantTokenIds\(m\)\.includes\(guardianToken\.id\)/, /tokenId: combatantTokenId\(guardianCombatant\)/],
    "flurry-of-blows.mjs": [/combatantForTokenId\(combat, message\.speaker\?\.token\)/, /actorTokenId: combatantTokenId\(mover\)/],
    "triangle-shot.mjs": [/combatantForTokenId\(combat, message\.speaker\?\.token\)/, /actorTokenId: combatantTokenId\(mover\)/],
    "monster-hunter.mjs": [/combatantForTokenId\(combat, message\?\.speaker\?\.token\)/],
    "no-cause-for-alarm.mjs": [/combatantForTokenId\(combat, message\?\.speaker\?\.token\)/],
    "fated-duel-guards.mjs": [/combatantTokenIds\(c\)\.includes\(tokenDoc\.id\)/, /flatMap\(\(c\) => combatantTokenIds\(c\)\)/],
    "strategic-assessment.mjs": [/combatantForTokenId\(c, tokenId\)/, /combatantForTokenId\(combat, tokenId\)/],
    "combat-primitives.mjs": [/combatantForTokenId\(game\.combat, tokenId\)/],
    "combat-leaves-4.mjs": [/tokenIds\.push\(\.\.\.combatantTokenIds\(combatant\)\)/, /const swallower = combatantForTokenId\(combat, tokenId\)/, /message\.speaker\?\.token \?\? combatantTokenId\(/],
    "prose-zones.mjs": [/for \(const id of combatantTokenIds\(combatant\)\)/],
    "combat-npc-abilities.mjs": [/combatantTokenIds\(x\)\.includes\(card\.tokenId\)/], // #2728 PR 9: moved here from dungeon-combat.mjs (executeNpcAbilityCandidate)
    "combat-base-reactions.mjs": [/otherNpcCombatants\.flatMap\(\(c\) => combatantTokenIds\(c\)\)/, /emptyDefeatedTokenIds\.push\(\.\.\.combatantTokenIds\(combatant\)\)/], // #2728 PR 3: resolveCombatInner moved here
  };
  for (const [file, pins] of Object.entries(LOOKUPS)) {
    it(`${file} reads the combatant's token through the helpers`, () => {
      const src = read(file);
      for (const re of pins) expect(src).toMatch(re);
    });
  }
  it("no re-anchor remains and createCombat/summon build data through combatantCreationData", () => {
    expect(read("module.mjs")).not.toMatch(/reanchor|preDeleteToken/i);
    expect(read("troop-combatants.mjs")).not.toMatch(/reanchor/i);
    expect(read("combat-leaves-2.mjs")).toMatch(/combatantCreationData\(t, scene\.id/);
    expect(read("npc-summon.mjs")).toMatch(/combatantCreationData\(spawnedToken/);
  });
});

// #3495: createCombat and the summon creator build ONE combatant per troop. Live shapes: token flag is an OBJECT
// {id, linked?}; combatant flag is the id STRING; scene.tokens / combat.combatants are Collection-like.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createCombat } from "../scripts/combat-leaves-2.mjs";
import { spawnSummonCreature } from "../scripts/npc-summon.mjs";

const MOD = "pf2e-dungeon-crawl";
const PARTY = ["JXoEHUzeuuvD5m75", "fUaNXbus5YNqdHAD"];
const actor = (id) => ({ id, name: id });
const tok = (id, a, flags = {}, pf2e = {}) => ({
  id,
  actor: a,
  flags: { pf2e },
  getFlag: (m, k) => (m === MOD ? flags[k] : undefined),
});
const collection = (arr) => ({ find: (f) => arr.find(f), filter: (f) => arr.filter(f), get: (id) => arr.find((x) => x.id === id), [Symbol.iterator]: () => arr[Symbol.iterator]() });
const oprakSegs = () => [1, 2, 3, 4].map((n) => tok(`seg${n}`, actor("oprak"), { encounterId: "e1" }, { troop: { id: "oprak-1" } }));

let combat;
function setup(tokens, { collectionTokens = true } = {}) {
  const flags = {};
  combat = {
    id: "cbt",
    getFlag: (m, k) => flags[`${m}.${k}`],
    setFlag: vi.fn(async (m, k, v) => { flags[`${m}.${k}`] = v; }),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `c${i}`, ...d }))),
  };
  globalThis.Combat = { create: vi.fn(async () => combat) };
  globalThis.game = {
    user: { isGM: true },
    actors: { party: { members: PARTY.map((id) => ({ id, type: "character" })) } },
    settings: { get: () => undefined },
  };
  const scene = { id: "sc", tokens: collectionTokens ? { ...collection(tokens), filter: (f) => tokens.filter(f) } : { filter: (f) => tokens.filter(f) } };
  return scene;
}
const data = () => combat.createEmbeddedDocuments.mock.calls[0][1];

describe("createCombat groups a troop (#3495)", () => {
  it("4 Oprak segments + a goblin -> 2 combatants; the troop's is TOKEN-LESS with the troop id string and agentControlled", async () => {
    const scene = setup([...oprakSegs(), tok("g", actor("gob"), { encounterId: "e1" })]);
    await createCombat(scene, "encounterId", "e1");
    expect(data()).toHaveLength(2);
    expect("tokenId" in data()[0]).toBe(false);
    expect(data()[0].sceneId).toBe("sc");
    expect(data()[0].flags.pf2e.troop).toBe("oprak-1");
    expect(data()[0].flags[MOD].agentControlled).toBe(true);
    expect(data()[1].tokenId).toBe("g");
    expect(data()[1].flags.pf2e).toBeUndefined();
  });
  it("a non-troop encounter is unchanged, and party combatants carry no flags", async () => {
    const scene = setup([tok("g", actor("gob"), { encounterId: "e1" }), ...PARTY.map((id, i) => tok(`pc${i}`, actor(id)))]);
    await createCombat(scene, "encounterId", "e1");
    expect(data()).toEqual([
      { tokenId: "g", sceneId: "sc", flags: { [MOD]: { agentControlled: true } } },
      { tokenId: "pc0", sceneId: "sc" },
      { tokenId: "pc1", sceneId: "sc" },
    ]);
  });
  it("party subset path (#3078) still drops left-out members", async () => {
    const scene = setup([...oprakSegs(), ...PARTY.map((id, i) => tok(`pc${i}`, actor(id)))]);
    await createCombat(scene, "encounterId", "e1", { participants: [PARTY[0]] });
    expect(data().map((d) => d.tokenId)).toEqual([undefined, "pc0"]);
    expect(data()[0].flags.pf2e.troop).toBe("oprak-1");
  });
  it("a plain-Array-filter scene works too", async () => {
    const scene = setup(oprakSegs(), { collectionTokens: false });
    await createCombat(scene, "encounterId", "e1");
    expect(data().map((d) => d.tokenId)).toEqual([undefined]);
    expect(data()[0].flags.pf2e.troop).toBe("oprak-1");
  });
});

describe("spawnSummonCreature with a troop segment (#3495)", () => {
  const run = async (combatants, spawnedPf2e) => {
    globalThis.game = { time: { worldTime: 0 }, actors: { get: () => null } };
    const spawned = tok("newseg", actor("a"), {}, spawnedPf2e);
    const c = {
      scene: { id: "sc", tokens: collection([spawned]) },
      combatants,
      createEmbeddedDocuments: vi.fn(async (_t, d) => [{ id: "newc", ...d[0] }]),
    };
    const spawnCreatures = vi.fn().mockResolvedValue([{ actorId: "a1", tokenId: "newseg" }]);
    const res = await spawnSummonCreature({ pack: "p", id: "x" }, { nearActorId: "s", disposition: -1, summonerCombatantId: "cb1", itemId: "i" }, { api: { spawnCreatures }, combat: c });
    return { res, c };
  };
  const anchor = { id: "c1", tokenId: "seg1", sceneId: "sc", flags: { pf2e: { troop: "oprak-1" } } };
  it("second segment of a troop already in the combat adds no combatant and returns the existing id", async () => {
    for (const combatants of [collection([anchor]), [anchor]]) {
      const { res, c } = await run(combatants, { troop: { id: "oprak-1" } });
      expect(c.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(res).toEqual({ actorId: "a1", tokenId: "newseg", combatantId: "c1" });
    }
  });
  it("first segment of a new troop gets the troop flag merged beside the minion flags", async () => {
    const { c } = await run(collection([]), { troop: { id: "oprak-9" } });
    const f = c.createEmbeddedDocuments.mock.calls[0][1][0].flags;
    expect(f.pf2e.troop).toBe("oprak-9");
    expect(f[MOD]).toEqual({ agentControlled: true, minionOf: "cb1" });
    expect("tokenId" in c.createEmbeddedDocuments.mock.calls[0][1][0]).toBe(false);
    expect(c.createEmbeddedDocuments.mock.calls[0][1][0].sceneId).toBe("sc");
  });
  it("a non-troop summon keeps tokenId and the initiative offset", async () => {
    const { c } = await run(collection([]), {});
    expect(c.createEmbeddedDocuments.mock.calls[0][1][0].tokenId).toBe("newseg");
  });
  it("a non-troop summon is unchanged", async () => {
    const { c } = await run(collection([anchor]), {});
    expect(c.createEmbeddedDocuments.mock.calls[0][1][0].flags).toEqual({ [MOD]: { agentControlled: true, minionOf: "cb1" } });
  });
});

// #4194: combat end and the loose-NPC sweep delete only actors the module created (its "Dungeon Crawl" folder, never a character). The real resolveCombatInner and sweepLooseNpcActors run.
// Live shapes: actor.folder is a Folder document; an unlinked token's actor.id is the BASE world actor id (the delete acts on game.actors.get(id)). Made-up names only.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { autoResolveIfDecided } from "../scripts/dungeon-combat.mjs";
import { sweepLooseNpcActors, sweepCompletedDungeonScene } from "../scripts/dungeon-scene.mjs";
import { makeFoundryApi } from "../scripts/foundry-api.mjs";

const M = "pf2e-dungeon-crawl";
const folder = { id: "FOLD", type: "Actor", name: "Dungeon Crawl", flags: { [M]: { actorFolder: true } } };
const elsewhere = { id: "OTHER", type: "Actor", name: "My Monsters", flags: {} };

const mkActor = (id, { type = "npc", fold = folder, hp = 12, items = [] } = {}) => ({
  id, type, folder: fold, name: id, system: { attributes: { hp: { value: hp } }, details: { level: { value: 2 } } },
  toObject: () => ({ items, name: id }), inventory: { coins: {} }, getFlag: () => undefined,
  delete: vi.fn(async () => {}),
});
const mkCombatant = (id, actor, { defeated = false, disposition = -1 } = {}) => ({
  id, tokenId: `t-${id}`, isDefeated: defeated, actor, actorId: actor.id,
  token: { id: `t-${id}`, disposition, actorLink: false, update: vi.fn(async () => {}) }, getFlag: () => undefined,
});

let W;
function build({ combatFlags = { encounterId: "enc1" }, defeatedHostiles = ["foldMon"], extraCombatants = [] } = {}) {
  const pc = mkActor("pc", { type: "character", fold: null, hp: 20 });
  const actors = {
    pc,
    foldMon: mkActor("foldMon", { hp: 0, items: [{ type: "weapon", name: "Made-Up Club" }] }),
    foldMon2: mkActor("foldMon2", { hp: 0 }),
    worldNpc: mkActor("worldNpc", { fold: elsewhere, hp: 0 }),
    lonelyNpc: mkActor("lonelyNpc", { fold: null, hp: 0 }),
    stray: mkActor("stray", { type: "character", fold: null, hp: 9 }), // a real character that is NOT in The Party
    strayInFolder: mkActor("strayInFolder", { type: "character", fold: folder, hp: 9 }),
    cover: mkActor("cover", { hp: 5 }),
    worldCover: mkActor("worldCover", { fold: elsewhere, hp: 5 }),
  };
  const sceneTokens = [];
  const scene = {
    id: "S1", name: "Some Dungeon", flags: { [M]: {} }, tokens: sceneTokens, tiles: [],
    getFlag: () => undefined, deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  const combatants = [
    mkCombatant("cp", pc, { disposition: 1 }),
    ...defeatedHostiles.map((id) => mkCombatant(`c-${id}`, actors[id], { defeated: true })),
    ...extraCombatants.map(([id, opts]) => mkCombatant(`c-${id}`, actors[id], opts)),
  ];
  const combat = {
    id: "c1", scene, combatants, getFlag: (m, k) => combatFlags[k], delete: vi.fn(async () => {}),
  };
  const party = { members: [pc], createEmbeddedDocuments: vi.fn(async () => {}), inventory: { addCoins: vi.fn(async () => {}) } };
  const api = { ...makeFoundryApi(), partyLevel: async () => 1, postChatCard: vi.fn(async () => {}), grantPartyXp: vi.fn(async () => {}), healAndClearConditions: vi.fn(async () => {}) };
  W = { actors, scene, combat, party, api, pc };
  globalThis.game = {
    user: { isGM: true }, users: {}, folders: [elsewhere, folder],
    actors: { party, get: (id) => actors[id], contents: Object.values(actors) },
    combats: { has: () => true, find: () => combat },
    i18n: { localize: (k) => k, format: (k) => k },
  };
  return W;
}
beforeEach(() => {
  globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
  globalThis.Actor = { deleteDocuments: vi.fn(async () => {}), createDocuments: vi.fn(async () => [{ id: "loot1", update: vi.fn() }]) };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.ui = { notifications: { warn: vi.fn() } };
});
const deleted = () => globalThis.Actor.deleteDocuments.mock.calls.flatMap((c) => c[0]).sort();
const tokensDeleted = () => W.scene.deleteEmbeddedDocuments.mock.calls.flatMap((c) => c[1]).sort();
const end = () => autoResolveIfDecided(W.combat, { api: W.api });

describe("combat end (resolveCombatInner), a standalone encounter (no corpse conversion)", () => {
  it("a folder NPC is deleted", async () => {
    build({ defeatedHostiles: ["foldMon2"] });
    await end();
    expect(deleted()).toEqual(["foldMon2"]);
  });
  it("a world NPC outside the folder is kept, and its token is removed", async () => {
    build({ defeatedHostiles: ["worldNpc"] });
    await end();
    expect(deleted()).toEqual([]);
    expect(tokensDeleted()).toEqual(["t-c-worldNpc"]);
  });
  it("an NPC in no folder at all is kept", async () => {
    build({ defeatedHostiles: ["lonelyNpc"] });
    await end();
    expect(deleted()).toEqual([]);
  });
  it("a real character that is NOT in The Party, with a token in the combat, survives (the actor and, as today, nothing else is protected: its token goes)", async () => {
    build({ defeatedHostiles: ["foldMon2"], extraCombatants: [["stray", { disposition: 1 }]] });
    await end();
    expect(deleted()).toEqual(["foldMon2"]);
    expect(deleted()).not.toContain("stray");
  });
  it("a character even inside the module folder survives", async () => {
    build({ defeatedHostiles: ["foldMon2"], extraCombatants: [["strayInFolder", { disposition: 1 }]] });
    await end();
    expect(deleted()).toEqual(["foldMon2"]);
  });
  it("a mixed combat deletes only the folder actors", async () => {
    build({ defeatedHostiles: ["foldMon2", "worldNpc", "lonelyNpc"], extraCombatants: [["stray", { disposition: 1 }]] });
    await end();
    expect(deleted()).toEqual(["foldMon2"]);
  });
  it("the real Party member is untouched", async () => {
    build({ defeatedHostiles: ["foldMon2"] });
    await end();
    expect(deleted()).not.toContain("pc");
    expect(W.pc.delete).not.toHaveBeenCalled();
  });
  it("an unlinked token whose base actor is a world NPC: the base actor survives (the delete reads game.actors.get of the token's actor id)", async () => {
    build({ defeatedHostiles: ["worldNpc"] });
    expect(W.combat.combatants[1].token.actorLink).toBe(false);
    await end();
    expect(deleted()).not.toContain("worldNpc");
  });
  it("cover actors in the folder are deleted, outside it are kept", async () => {
    build({ defeatedHostiles: ["foldMon2"], combatFlags: { encounterId: "enc1" } });
    const cover = (id, actor) => ({ id: `tk-${id}`, actor, getFlag: (m, k) => (k === "coverItem" ? true : k === "encounterId" ? "enc1" : undefined) });
    W.scene.tokens.push(cover("a", W.actors.cover), cover("b", W.actors.worldCover));
    await end();
    expect(deleted()).toEqual(["cover", "foldMon2"]);
    expect(tokensDeleted()).toEqual(expect.arrayContaining(["tk-a", "tk-b"]));
  });
});

describe("combat end in a dungeon run (corpse conversion)", () => {
  const run = { dungeonSlot: "r2" };
  it("a defeated folder hostile with loot becomes a corpse and its original is deleted as today", async () => {
    build({ combatFlags: run, defeatedHostiles: ["foldMon"] });
    await end();
    expect(globalThis.Actor.createDocuments).toHaveBeenCalledTimes(1);
    expect(deleted()).toEqual(["foldMon"]);
  });
  it("a defeated NON-folder hostile with loot: the corpse is still created, the original actor is not deleted", async () => {
    build({ combatFlags: run, defeatedHostiles: ["worldNpc"] });
    W.actors.worldNpc.toObject = () => ({ items: [{ type: "weapon", name: "Made-Up Club" }], name: "worldNpc" });
    await end();
    expect(globalThis.Actor.createDocuments).toHaveBeenCalledTimes(1);
    expect(deleted()).toEqual([]);
  });
  it("an empty-loot defeated folder hostile is deleted, a non-folder one is kept", async () => {
    build({ combatFlags: run, defeatedHostiles: ["foldMon2", "worldNpc"] });
    await end();
    expect(globalThis.Actor.createDocuments).not.toHaveBeenCalled();
    expect(deleted()).toEqual(["foldMon2"]);
    expect(tokensDeleted()).toEqual(expect.arrayContaining(["t-c-foldMon2", "t-c-worldNpc"]));
  });
});

describe("sweepLooseNpcActors", () => {
  function sceneWith(ids) {
    build();
    const tokens = ids.map((id) => ({ id: `tk-${id}`, actor: W.actors[id] }));
    const scene = { id: "S9", tokens, deleteEmbeddedDocuments: vi.fn(async () => {}) };
    return scene;
  }
  it("deletes folder actors, keeps non-folder and character actors, returns { deleted, kept }", async () => {
    const scene = sceneWith(["foldMon2", "worldNpc", "lonelyNpc", "stray", "strayInFolder", "pc"]);
    const out = await sweepLooseNpcActors(scene);
    expect(out).toEqual({ deleted: 1, kept: 4 });
    expect(deleted()).toEqual(["foldMon2"]);
    expect(scene.deleteEmbeddedDocuments).toHaveBeenCalledWith("Token", expect.arrayContaining(["tk-worldNpc", "tk-foldMon2"]));
  });
  it("deleteTokens: false leaves the tokens and still filters the actors", async () => {
    const scene = sceneWith(["foldMon2", "worldNpc"]);
    const out = await sweepLooseNpcActors(scene, { deleteTokens: false });
    expect(scene.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(out).toEqual({ deleted: 1, kept: 1 });
  });
  it("an empty scene returns zero counts", async () => {
    expect(await sweepLooseNpcActors(sceneWith([]))).toEqual({ deleted: 0, kept: 0 });
    expect(globalThis.Actor.deleteDocuments).not.toHaveBeenCalled();
  });
  it("sweepCompletedDungeonScene still resolves to the number of deleted actors", async () => {
    const scene = sceneWith(["foldMon2", "worldNpc"]);
    scene.tiles = [];
    expect(await sweepCompletedDungeonScene(scene, { healAndClearParty: vi.fn(async () => {}) })).toBe(1);
  });
});

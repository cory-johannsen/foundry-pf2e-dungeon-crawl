import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../scripts/data-loader.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, loadRoomFeatureArt: vi.fn(async () => ({})) };
});

import { makeFoundryApi } from "../scripts/foundry-api.mjs";
import { spawnRoomFeatureToken } from "../scripts/dungeon-scene.mjs";
import { resolveSlotCombat } from "../scripts/dungeon-combat.mjs";

// #1650: every module-created world actor is filed in the "Dungeon Crawl" folder.

let created;
function install({ folders = [{ id: "F1", name: "Dungeon Crawl", type: "Actor", flags: {} }], folderCreate } = {}) {
  created = [];
  globalThis.foundry = {
    utils: { mergeObject: (a, b) => ({ ...a, ...b }) },
    audio: { AudioHelper: { play: () => ({ catch: () => {} }) } },
  };
  globalThis.Folder = { create: folderCreate ?? vi.fn(async () => { throw new Error("no folder"); }) };
  globalThis.Actor = {
    deleteDocuments: async () => {},
    createDocuments: vi.fn(async (docs) => {
      created.push(...docs);
      return [{
        id: "a1", name: "Test", system: {}, prototypeToken: { width: 1, height: 1 },
        getTokenDocument: async () => ({ toObject: () => ({}) }),
        delete: async () => {},
      }];
    }),
  };
  globalThis.game = {
    user: { isGM: true }, users: { activeGM: { isSelf: true } },
    folders,
    actors: { party: { members: [{ id: "pc" }] } },
    packs: { get: () => ({ getDocument: async () => ({ prototypeToken: { texture: { src: "x.webp" } }, toObject: () => ({ name: "Test", items: [] }) }) }) },
    i18n: { format: (k) => k, localize: (k) => k },
  };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 } };
}
const scene = () => ({
  id: "s1", grid: { size: 100 }, width: 1000, height: 1000, tokens: [],
  createEmbeddedDocuments: async () => [{ id: "t1" }],
});

describe("module actors are filed in the Dungeon Crawl folder (#1650)", () => {
  beforeEach(() => install());

  it("spawned monster actor data carries folder F1", async () => {
    await makeFoundryApi(scene()).spawnCreatures([{ pack: "p", id: "i" }], { disposition: -1 });
    expect(created[0].folder).toBe("F1");
  });
  it("built summon actor data carries folder F1", async () => {
    await makeFoundryApi(scene()).spawnBuiltCreature({ name: "Summon", type: "npc" }, { disposition: 1 });
    expect(created[0].folder).toBe("F1");
  });
  it("cover-item actor data carries folder F1", async () => {
    await makeFoundryApi(scene()).spawnCoverItems(["crate"], { originArea: { x: 0, y: 0, width: 500, height: 500 }, seed: "s" });
    expect(created.length).toBeGreaterThan(0);
    expect(created[0].folder).toBe("F1");
  });
  it("room feature prop actor data carries folder F1", async () => {
    await spawnRoomFeatureToken(
      { ...scene(), getFlag: () => undefined }, "r1", "treasure",
      { rank: 1, col: 1, seed: "s", theme: "undead" },
    ).catch(() => {});
    expect(created[0].folder).toBe("F1");
  });
  it("corpse loot actor gets F1 even when source.folder is another folder", async () => {
    const MOD = "pf2e-dungeon-crawl";
    const combatant = {
      id: "hb", actorId: "a-hb", tokenId: "tok-hb", isDefeated: true, getFlag: () => undefined,
      token: { disposition: -1, flags: {}, getFlag: () => undefined, update: vi.fn(async () => {}) },
      actor: {
        id: "a-hb", type: "npc", name: "hb",
        system: { attributes: { hp: { value: 0 } }, details: { level: { value: 3 } } },
        toObject: () => ({ folder: "ORIGINAL", items: [{ type: "weapon", name: "Sword" }] }),
        inventory: { coins: {} },
      },
    };
    const flags = { dungeonSlot: 1 };
    const combat = {
      id: "combat1", combatants: [combatant], getFlag: (_m, k) => flags[k], delete: async () => {},
      scene: { id: "scene1", tokens: [], deleteEmbeddedDocuments: async () => {} },
    };
    game.combats = { find: (fn) => [combat].find(fn), filter: (fn) => [combat].filter(fn), has: () => true, contents: [combat] };
    void MOD;
    await resolveSlotCombat({ id: "scene1" }, 1, "victory", { partyLevel: async () => 3, grantPartyXp: async () => {} });
    const loot = created.find((d) => d.name === "hb (corpse)");
    expect(loot.folder).toBe("F1");
  });
  it("folder failure still creates the actor unfiled", async () => {
    install({ folders: [] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await makeFoundryApi(scene()).spawnCreatures([{ pack: "p", id: "i" }], { disposition: -1 });
    expect(Actor.createDocuments).toHaveBeenCalled();
    expect("folder" in created[0]).toBe(false);
  });
});

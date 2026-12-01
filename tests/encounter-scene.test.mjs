import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createEncounterScene,
  enterEncounterScene,
  returnFromEncounterScene,
  markResolving,
  clearResolving,
  isResolving,
} from "../scripts/encounter-scene.mjs";
import { makeFoundryApi } from "../scripts/foundry-api.mjs";

const MOD = "pf2e-dungeon-crawl";
let calls;
let origin;

const encScene = (over = {}) => ({
  id: "enc",
  flags: { [MOD]: { encounterScene: { originSceneId: "orig", encounterId: "e1", mapId: "m1" } } },
  delete: vi.fn(async () => calls.push("delete")),
  ...over,
});

beforeEach(() => {
  calls = [];
  origin = { id: "orig", activate: vi.fn(async () => calls.push("activate")) };
  globalThis.game = {
    scenes: { get: (id) => (id === "orig" ? origin : undefined) },
    combats: [],
    i18n: { localize: (k) => k },
  };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.Scene = { create: vi.fn(async (d) => ({ ...d, id: "new" })) };
});

describe("createEncounterScene", () => {
  it("passes the exact payload to Scene.create", async () => {
    const map = { id: "m1", label: "Mossy Glade", file: "assets/encounter-maps/m1.webp" };
    await createEncounterScene({ map, originSceneId: "orig", encounterId: "e1", environment: "forest" });
    expect(Scene.create).toHaveBeenCalledWith({
      name: "Encounter: Mossy Glade",
      levels: [{ name: "Level", background: { src: "modules/pf2e-dungeon-crawl/assets/encounter-maps/m1.webp" } }],
      width: 1920,
      height: 1024,
      grid: { size: 64, distance: 5, units: "ft" },
      padding: 0,
      tokenVision: false,
      fog: { exploration: false },
      environment: { globalLight: { enabled: true } },
      flags: { [MOD]: { encounterScene: { originSceneId: "orig", encounterId: "e1", mapId: "m1", environment: "forest" } } },
    });
  });
});

describe("enterEncounterScene", () => {
  it("activates the scene", async () => {
    const s = { activate: vi.fn(async () => {}) };
    await enterEncounterScene(s);
    expect(s.activate).toHaveBeenCalled();
  });
});

describe("returnFromEncounterScene", () => {
  it("activates origin then deletes", async () => {
    expect(await returnFromEncounterScene(encScene())).toBe("returned");
    expect(calls).toEqual(["activate", "delete"]);
  });
  it("keeps and warns when origin missing", async () => {
    globalThis.game.scenes.get = () => undefined;
    const s = encScene();
    expect(await returnFromEncounterScene(s)).toBe("kept");
    expect(s.delete).not.toHaveBeenCalled();
    expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.ReturnOriginMissing");
  });
  it("keeps when flag absent", async () => {
    const s = encScene({ flags: {} });
    expect(await returnFromEncounterScene(s)).toBe("kept");
    expect(s.delete).not.toHaveBeenCalled();
  });
  it("keeps when scene is the origin", async () => {
    const s = encScene({ id: "orig" });
    expect(await returnFromEncounterScene(s)).toBe("kept");
    expect(s.delete).not.toHaveBeenCalled();
  });
  it("keeps when another combat runs on it", async () => {
    globalThis.game.combats = [{ scene: { id: "enc" } }];
    const s = encScene();
    expect(await returnFromEncounterScene(s)).toBe("kept");
    expect(s.delete).not.toHaveBeenCalled();
  });
  it("ignores the combat id passed as ignoreCombatId, other combats still block", async () => {
    globalThis.game.combats = [{ id: "c1", scene: { id: "enc" } }];
    const s = encScene();
    expect(await returnFromEncounterScene(s, { ignoreCombatId: "c1" })).toBe("returned");
    globalThis.game.combats = [{ id: "c1", scene: { id: "enc" } }, { id: "c2", scene: { id: "enc" } }];
    const s2 = encScene();
    expect(await returnFromEncounterScene(s2, { ignoreCombatId: "c1" })).toBe("kept");
    expect(s2.delete).not.toHaveBeenCalled();
  });
  describe("orphan NPC actors", () => {
    const tok = (id, actor) => ({ id: `t-${id}`, actor });
    beforeEach(() => {
      globalThis.Actor = { deleteDocuments: vi.fn(async () => calls.push("actors")) };
      globalThis.game.actors = { party: { members: [{ id: "pc" }] } };
    });
    it("deletes non-party non-character actors once, before the scene delete", async () => {
      const s = encScene({
        tokens: [
          tok(1, { id: "n1", type: "npc", hasPlayerOwner: false }),
          tok(2, { id: "n1", type: "npc", hasPlayerOwner: false }),
          tok(3, { id: "pc", type: "character", hasPlayerOwner: true }),
          tok(4, { id: "pl", type: "character", hasPlayerOwner: false }),
          tok(5, { id: "ow", type: "npc", hasPlayerOwner: true }),
        ],
      });
      expect(await returnFromEncounterScene(s)).toBe("returned");
      expect(Actor.deleteDocuments).toHaveBeenCalledTimes(1);
      expect(Actor.deleteDocuments).toHaveBeenCalledWith(["n1"]);
      expect(calls).toEqual(["activate", "actors", "delete"]);
    });
    it("is a no-op when nothing is left", async () => {
      expect(await returnFromEncounterScene(encScene({ tokens: [] }))).toBe("returned");
      expect(Actor.deleteDocuments).not.toHaveBeenCalled();
    });
    it("a sweep failure cannot block the scene delete", async () => {
      Actor.deleteDocuments = vi.fn(async () => { throw new Error("x"); });
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const s = encScene({ tokens: [tok(1, { id: "n1", type: "npc" })] });
      expect(await returnFromEncounterScene(s)).toBe("returned");
      expect(s.delete).toHaveBeenCalled();
      err.mockRestore();
    });
  });
  it("returns kept instead of throwing", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    origin.activate = vi.fn(async () => {
      throw new Error("boom");
    });
    expect(await returnFromEncounterScene(encScene())).toBe("kept");
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("resolving set", () => {
  it("tracks mark/clear", () => {
    expect(isResolving("a")).toBe(false);
    markResolving("a");
    expect(isResolving("a")).toBe(true);
    clearResolving("a");
    expect(isResolving("a")).toBe(false);
  });
});

describe("spawnPartyTokens", () => {
  it("places tokens inside the area and tolerates empty members", async () => {
    const created = [];
    const scene = {
      grid: { size: 64 },
      tokens: [],
      createEmbeddedDocuments: vi.fn(async (_t, docs) => {
        created.push(...docs);
        return docs.map((d, i) => ({ id: `t${i}` }));
      }),
    };
    const api = makeFoundryApi(scene);
    expect(await api.spawnPartyTokens([], { area: { x: 0, y: 0, width: 192, height: 192 } })).toEqual([]);
    const actor = (id) => ({
      id,
      name: id,
      prototypeToken: { width: 1, height: 1 },
      getTokenDocument: async (d) => ({ toObject: () => ({ ...d }) }),
    });
    await api.spawnPartyTokens([actor("a"), actor("b")], { area: { x: 64, y: 64, width: 192, height: 192 } });
    expect(created).toHaveLength(2);
    for (const t of created) {
      expect(t.disposition).toBe(1);
      expect(t.hidden).toBe(false);
      expect(t.actorLink).toBe(true);
      expect(t.x).toBeGreaterThanOrEqual(64);
      expect(t.x).toBeLessThan(256);
    }
    expect(created[0].x === created[1].x && created[0].y === created[1].y).toBe(false);
  });

  it("falls back to freeSpot when the rect is full", async () => {
    const created = [];
    const scene = {
      grid: { size: 64 },
      tokens: [{ x: 64, y: 64, width: 1, height: 1 }],
      createEmbeddedDocuments: vi.fn(async (_t, docs) => {
        created.push(...docs);
        return docs.map(() => ({ id: "t" }));
      }),
    };
    const api = makeFoundryApi(scene);
    const actor = {
      id: "a",
      name: "a",
      prototypeToken: { width: 1, height: 1 },
      getTokenDocument: async (d) => ({ toObject: () => ({ ...d }) }),
    };
    await api.spawnPartyTokens([actor], { area: { x: 64, y: 64, width: 64, height: 64 } });
    expect(created).toHaveLength(1);
    expect(created[0].x === 64 && created[0].y === 64).toBe(false);
  });
});

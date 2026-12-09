import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeFoundryApi } from "../scripts/foundry-api.mjs";

// #1393: spawnCreatures creates a flagged web prop token for a hostile creature
// with Spring upon Prey, once per room, before the ambush tag is computed.
const MOD = "pf2e-dungeon-crawl";
const reaction = (name) => ({ name, type: "action", system: { actionType: { value: "reaction" } } });

const deepMerge = (a, b) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b ?? {})) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) ? deepMerge(out[k] ?? {}, v) : v;
  }
  return out;
};

let actorsCreated;
let webActors;
let tokensCreated;
let sceneObj;
let failWebToken;

function install(creatureItems) {
  actorsCreated = [];
  webActors = [];
  tokensCreated = [];
  failWebToken = false;
  globalThis.foundry = { utils: { mergeObject: deepMerge } };
  globalThis.Actor = {
    createDocuments: vi.fn(async ([data]) => {
      actorsCreated.push(data);
      if (data.type === "loot") {
        const web = {
          id: `webactor${webActors.length + 1}`,
          name: data.name,
          system: {},
          prototypeToken: { width: 1, height: 1 },
          delete: vi.fn(async () => {}),
          getTokenDocument: async (d) => ({ toObject: () => ({ name: data.name, ...d, flags: {} }) }),
        };
        webActors.push(web);
        return [web];
      }
      const n = actorsCreated.length;
      return [
        {
          id: `mob${n}`,
          name: data.name,
          system: {},
          items: creatureItems,
          prototypeToken: { width: 1, height: 1 },
          getTokenDocument: async (d) => ({ toObject: () => ({ name: data.name, ...d, flags: {} }) }),
        },
      ];
    }),
  };
  globalThis.game = {
    packs: { get: () => ({ getDocument: async () => ({ prototypeToken: { texture: { src: "x.webp" } }, toObject: () => ({ name: "Lurker" }) }) }) },
  };
  sceneObj = {
    grid: { size: 100 },
    width: 3000,
    height: 3000,
    tokens: [],
    createEmbeddedDocuments: vi.fn(async (_t, list) => {
      const out = [];
      for (const d of list) {
        if (failWebToken && d.flags?.[MOD]?.webFeature) throw new Error("boom");
        const tok = { ...d, id: `tok${sceneObj.tokens.length + 1}` };
        sceneObj.tokens.push(tok);
        tokensCreated.push(tok);
        out.push({ id: tok.id });
      }
      return out;
    }),
  };
}

const AREA = { x: 1000, y: 1000, width: 1000, height: 1000 }; // grid 10..20, center (15,15)
const spawn = (opts = {}, entries = [{ pack: "p", id: "i" }]) =>
  makeFoundryApi(sceneObj).spawnCreatures(entries, { disposition: -1, originArea: AREA, ...opts });
const webTokens = () => tokensCreated.filter((t) => t.flags?.[MOD]?.webFeature);
const mobTokens = () => tokensCreated.filter((t) => !t.flags?.[MOD]?.webFeature);

describe("web producer (#1393)", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("creates one web token and tags the lurker in the same spawn", async () => {
    install([reaction("Spring upon Prey")]);
    await spawn({ hidden: true, extraFlags: { [MOD]: { dungeonSlot: 3 } } });
    expect(webActors).toHaveLength(1);
    expect(actorsCreated.filter((a) => a.type === "loot")).toHaveLength(1);
    const web = webTokens();
    expect(web).toHaveLength(1);
    expect(web[0].disposition).toBe(0);
    expect(web[0].hidden).toBe(true);
    expect(web[0].flags[MOD].dungeonSlot).toBe(3);
    expect(web[0].flags[MOD].webFeature).toBe(true);
    const [mob] = mobTokens();
    expect(mob.flags[MOD].ambush).toEqual({ kind: "web", webTokenId: web[0].id });
  });

  it("places the web near the room center, never on an occupied square", async () => {
    install([reaction("Spring upon Prey")]);
    await spawn();
    expect(webTokens()[0]).toMatchObject({ x: 1500, y: 1500 });
    install([reaction("Spring upon Prey")]);
    sceneObj.tokens.push({ id: "blocker", x: 1500, y: 1500, width: 1, height: 1, flags: {} });
    await spawn();
    const w = webTokens()[0];
    expect([w.x, w.y]).not.toEqual([1500, 1500]);
    expect(w.x).toBeGreaterThanOrEqual(1000);
    expect(w.x).toBeLessThan(2000);
    // the creature does not stack on the web either
    const m = mobTokens()[0];
    expect([m.x, m.y]).not.toEqual([w.x, w.y]);
  });

  it("two lurkers in one call share one web", async () => {
    install([reaction("Spring upon Prey")]);
    await spawn({}, [{ pack: "p", id: "i" }, { pack: "p", id: "j" }]);
    expect(webTokens()).toHaveLength(1);
    const ids = mobTokens().map((t) => t.flags[MOD].ambush.webTokenId);
    expect(ids).toEqual([webTokens()[0].id, webTokens()[0].id]);
  });

  it("reuses a hand-placed web inside the area", async () => {
    install([reaction("Spring upon Prey")]);
    sceneObj.tokens.push({ id: "hand", x: 1200, y: 1200, width: 1, height: 1, flags: { [MOD]: { webFeature: true } } });
    await spawn();
    expect(webActors).toHaveLength(0);
    expect(webTokens()).toHaveLength(0);
    expect(mobTokens()[0].flags[MOD].ambush.webTokenId).toBe("hand");
  });

  it("creates nothing for a creature without the reaction, a non-hostile summon, or no originArea", async () => {
    install([]);
    await spawn();
    expect(webActors).toHaveLength(0);
    install([reaction("Spring upon Prey")]);
    await spawn({ disposition: 1 });
    expect(webActors).toHaveLength(0);
    install([reaction("Spring upon Prey")]);
    await spawn({ originArea: null });
    expect(webActors).toHaveLength(0);
    expect(webTokens()).toHaveLength(0);
  });

  it("a failed web token deletes the prop actor and the creature spawns untagged", async () => {
    install([reaction("Spring upon Prey")]);
    failWebToken = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await spawn();
    expect(err).toHaveBeenCalled();
    expect(webActors[0].delete).toHaveBeenCalled();
    expect(mobTokens()).toHaveLength(1);
    expect(mobTokens()[0].flags?.[MOD]?.ambush).toBeUndefined();
  });
});

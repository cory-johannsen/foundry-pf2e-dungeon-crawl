// #1648: with several GM-role users connected, the combat-end resolution (XP,
// loot, victory chat) must run on the single active GM client only.
import { describe, it, expect, vi } from "vitest";
import { autoResolveIfDecided } from "../scripts/dungeon-combat.mjs";

// One shared "world": every GM client reacts to the same hook firing against
// the same combat; only the active one may pay out.
function makeWorld() {
  const world = { xp: 0, loot: 0, chat: 0, deleted: 0, combatPresent: true };
  const party = {
    members: [{ id: "pc" }],
    createEmbeddedDocuments: vi.fn(async () => { world.loot += 1; }),
    inventory: { addCoins: vi.fn(async () => {}) },
  };
  const combat = {
    id: "c1",
    scene: { id: "s1", tokens: [], getFlag: () => undefined, deleteEmbeddedDocuments: async () => {} },
    combatants: [
      {
        id: "n1", tokenId: "t1", isDefeated: true,
        token: { disposition: -1, update: async () => {} },
        getFlag: () => undefined,
        actor: {
          id: "a-n1",
          system: { attributes: { hp: { value: 0 } }, details: { level: { value: 2 } } },
          toObject: () => ({ items: [{ type: "weapon", name: "Sword" }] }),
          inventory: { coins: {} },
        },
      },
      { id: "pc1", actorId: "pc", isDefeated: false, token: { disposition: 1 }, getFlag: () => undefined, actor: { id: "pc", type: "character" } },
    ],
    getFlag: (_m, k) => (k === "encounterId" ? "enc1" : undefined),
    delete: async () => { world.deleted += 1; },
  };
  const api = {
    partyLevel: async () => 1,
    grantPartyXp: vi.fn(async () => { world.xp += 1; }),
    postChatCard: vi.fn(async () => { world.chat += 1; }),
  };
  return { world, party, combat, api };
}

// users: { activeGM } is what the client sees; user is the client's own user.
function asClient(w, { activeGM, isGM }) {
  globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
  globalThis.Actor = { deleteDocuments: vi.fn(async () => {}), createDocuments: vi.fn(async () => [{ id: "loot1" }]) };
  globalThis.game = {
    user: { isGM },
    users: activeGM === undefined ? {} : { activeGM },
    actors: { party: w.party },
    combats: { has: () => true, find: () => w.combat },
    i18n: { localize: (k) => k, format: (k, d) => `${k}|${d.items}|${d.coins}` },
  };
  globalThis.ui = { notifications: { warn: vi.fn() } };
}

describe("#1648 combat resolution runs on the active GM only", () => {
  it("two GM clients firing the same hook pay XP, loot and the chat exactly once", async () => {
    const w = makeWorld();
    asClient(w, { activeGM: { isSelf: true }, isGM: true });
    const active = await autoResolveIfDecided(w.combat, { api: w.api });
    asClient(w, { activeGM: { isSelf: false }, isGM: true });
    const other = await autoResolveIfDecided(w.combat, { api: w.api });
    expect(active).toMatchObject({ outcome: "victory" });
    expect(other).toBeNull();
    expect(w.world).toMatchObject({ xp: 1, loot: 1, chat: 1, deleted: 1 });
  });
  it("the non-active GM client does nothing at all", async () => {
    const w = makeWorld();
    asClient(w, { activeGM: { isSelf: false }, isGM: true });
    expect(await autoResolveIfDecided(w.combat, { api: w.api })).toBeNull();
    expect(w.world).toMatchObject({ xp: 0, loot: 0, chat: 0, deleted: 0 });
  });
  it("a single GM (active) still resolves once", async () => {
    const w = makeWorld();
    asClient(w, { activeGM: { isSelf: true }, isGM: true });
    await autoResolveIfDecided(w.combat, { api: w.api });
    expect(w.world).toMatchObject({ xp: 1, loot: 1, chat: 1 });
  });
  it("no active GM known: any GM client still resolves (fallback), once", async () => {
    const w = makeWorld();
    asClient(w, { activeGM: undefined, isGM: true });
    await autoResolveIfDecided(w.combat, { api: w.api });
    expect(w.world).toMatchObject({ xp: 1, loot: 1, chat: 1 });
  });
  it("a non-GM client never resolves", async () => {
    const w = makeWorld();
    asClient(w, { activeGM: { isSelf: false }, isGM: false });
    expect(await autoResolveIfDecided(w.combat, { api: w.api })).toBeNull();
    expect(w.world.xp).toBe(0);
  });
  it("an explicit GM action (anyGm) resolves on a non-active GM client", async () => {
    const w = makeWorld();
    asClient(w, { activeGM: { isSelf: false }, isGM: true });
    const r = await autoResolveIfDecided(w.combat, { api: w.api, anyGm: true });
    expect(r).toMatchObject({ outcome: "victory" });
    expect(w.world.xp).toBe(1);
  });
});

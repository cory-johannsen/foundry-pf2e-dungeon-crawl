import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  sweepSummonLifetimes,
  dismissSummonsOfDefeatedSummoner,
  isSummonRemovalRunning,
  combatSideStatus,
  resolveSlotCombat,
} from "../scripts/dungeon-combat.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

let deletedCombatants;
let deletedTokens;
let deletedActors;
let chat;

function summoner(id = "cb1", { defeated = false, hp = 20 } = {}) {
  return {
    id, name: id, isDefeated: defeated,
    actor: { id: `a-${id}`, system: { attributes: { hp: { value: hp } } } },
    token: { disposition: -1 },
    getFlag: () => undefined,
  };
}

function minion(id, summonerId, { expiresAt = null, hp = 10, defeated = false, itemId = "i1" } = {}) {
  const flags = { minionOf: summonerId, agentControlled: true };
  return {
    id, name: id, isDefeated: defeated, tokenId: `t-${id}`, actorId: `a-${id}`,
    actor: { id: `a-${id}`, system: { attributes: { hp: { value: hp } }, details: { level: { value: 5 } } }, toObject: () => ({ items: [{ type: "equipment", name: "Granted Loot" }] }), inventory: { coins: { gp: 9 } } },
    token: {
      id: `t-${id}`, disposition: -1,
      getFlag: (_ns, k) => (k === "summon" ? { itemId, summonerCombatantId: summonerId, expiresAtWorldTime: expiresAt } : undefined),
    },
    getFlag: (_ns, k) => flags[k],
  };
}

function makeCombat(combatants, { current = null } = {}) {
  const combat = {
    id: "c1", round: 2,
    combatant: current ?? combatants[0],
    scene: {
      id: "s1", tokens: { get: () => ({}) },
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => deletedTokens.push(...ids)),
    },
    combatants,
    getFlag: (_ns, k) => (k === "dungeonSlot" ? 1 : undefined),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      deletedCombatants.push(...ids);
      for (const id of ids) combat.combatants.splice(combat.combatants.findIndex((c) => c.id === id), 1);
    }),
  };
  return combat;
}

beforeEach(() => {
  deletedCombatants = [];
  deletedTokens = [];
  deletedActors = [];
  chat = [];
  globalThis.game = {
    user: { isGM: true },
    time: { worldTime: 1000 },
    actors: { get: (id) => ({ delete: async () => deletedActors.push(id) }) },
  };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async (m) => chat.push(m.content)) };
});

describe("summon lifetime (#983)", () => {
  it("dismisses an expired summon, reading worldTime fresh, and leaves an unexpired one", async () => {
    const combat = makeCombat([summoner(), minion("m1", "cb1", { expiresAt: 1000 }), minion("m2", "cb1", { expiresAt: 1600 }), minion("m3", "cb1")]);
    await sweepSummonLifetimes(combat);
    expect(deletedCombatants).toEqual(["m1"]);
    expect(deletedTokens).toEqual(["t-m1"]);
    expect(deletedActors).toEqual(["a-m1"]);
    expect(chat[0]).toContain("fades away as its duration ends");
    globalThis.game.time.worldTime = 1600;
    await sweepSummonLifetimes(combat);
    expect(deletedCombatants).toEqual(["m1", "m2"]);
  });

  it("removes a slain summon only at a round start (no corpse, no loot)", async () => {
    const combat = makeCombat([summoner(), minion("m1", "cb1", { hp: 0 }), minion("m2", "cb1", { defeated: true })]);
    await sweepSummonLifetimes(combat);
    expect(deletedCombatants).toEqual([]);
    await sweepSummonLifetimes(combat, true);
    expect(deletedCombatants).toEqual(["m1", "m2"]);
    expect(deletedActors).toEqual(["a-m1", "a-m2"]);
  });

  it("dismisses a defeated summoner's live minions in the same turn (Review Focus)", async () => {
    const combat = makeCombat([summoner("cb1", { defeated: true }), minion("m1", "cb1"), minion("m2", "cb1")]);
    const sumr = combat.combatants[0];
    sumr.combat = combat;
    await dismissSummonsOfDefeatedSummoner(sumr, { defeated: true });
    expect(deletedCombatants).toEqual(["m1", "m2"]);
    expect(chat[0]).toContain("vanishes with its summoner");
  });

  it("also catches a summoner at 0 HP that nothing flagged defeated", async () => {
    const combat = makeCombat([summoner("cb1", { hp: 0 }), minion("m1", "cb1")]);
    await sweepSummonLifetimes(combat);
    expect(deletedCombatants).toEqual(["m1"]);
  });

  it("ignores a non-defeat update and never fires for a minion's own update", async () => {
    const combat = makeCombat([summoner("cb1", { defeated: true }), minion("m1", "cb1")]);
    const sumr = combat.combatants[0];
    sumr.combat = combat;
    await dismissSummonsOfDefeatedSummoner(sumr, { initiative: 3 });
    await dismissSummonsOfDefeatedSummoner(combat.combatants[1], { defeated: true });
    expect(deletedCombatants).toEqual([]);
  });

  it("does nothing while a minion is the current combatant (the turn driver skips it first)", async () => {
    const m1 = minion("m1", "cb1", { expiresAt: 5 });
    const combat = makeCombat([summoner(), m1], { current: m1 });
    await sweepSummonLifetimes(combat);
    expect(deletedCombatants).toEqual([]);
  });

  it("is GM-only and clears its removal guard afterwards", async () => {
    globalThis.game.user.isGM = false;
    const combat = makeCombat([summoner(), minion("m1", "cb1", { expiresAt: 5 })]);
    await sweepSummonLifetimes(combat);
    expect(deletedCombatants).toEqual([]);
    globalThis.game.user.isGM = true;
    await sweepSummonLifetimes(combat);
    expect(isSummonRemovalRunning()).toBe(false);
  });

  it("never throws when a deletion fails", async () => {
    const combat = makeCombat([summoner(), minion("m1", "cb1", { expiresAt: 5 })]);
    combat.deleteEmbeddedDocuments = vi.fn().mockRejectedValue(new Error("x"));
    await expect(sweepSummonLifetimes(combat)).resolves.toBeUndefined();
  });
});

describe("summons and the fight's outcome (#983)", () => {
  it("a live summon neither keeps hostiles undefeated nor counts as a defeated party side", () => {
    const hostile = { ...summoner("h1", { defeated: true }) };
    const pc = { id: "pc", isDefeated: false, token: { disposition: 1 }, getFlag: () => undefined, actor: { type: "npc" } };
    const m = minion("m1", "h1");
    expect(combatSideStatus({ combatants: [hostile, pc, m] })).toEqual({ hostilesDefeated: true, partyDefeated: false });
  });
});

describe("combat end (#983)", () => {
  it("deletes every remaining summoned token and actor and excludes them from XP and loot", async () => {
    const order = [];
    const defeated = {
      id: "n1", tokenId: "tok-n1", isDefeated: true,
      token: { disposition: -1, update: async () => {} },
      getFlag: () => undefined,
      actor: {
        id: "a-n1", system: { attributes: { hp: { value: 0 } }, details: { level: { value: 2 } } },
        toObject: () => ({ items: [{ type: "weapon", name: "Sword" }] }), inventory: { coins: { gp: 3 } },
      },
    };
    const summon = minion("m1", "n1", { hp: 0, defeated: true });
    const party = {
      members: [{ id: "pc" }],
      createEmbeddedDocuments: vi.fn(async () => order.push("items")),
      inventory: { addCoins: vi.fn(async () => order.push("coins")) },
    };
    const api = { partyLevel: async () => 1, grantPartyXp: vi.fn(), postChatCard: vi.fn() };
    const scene = {
      id: "s1", tokens: Object.assign([], { get: () => ({}) }),
      getFlag: (_m, k) => (k === "encounterScene" ? { originSceneId: "o" } : undefined),
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => deletedTokens.push(...ids)),
    };
    const combat = {
      id: "c1", combatants: [defeated, summon], scene,
      getFlag: (_m, k) => (k === "dungeonSlot" ? 1 : undefined),
      delete: async () => {},
    };
    globalThis.foundry = { utils: { escapeHTML: (s) => s }, audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
    globalThis.Actor = { deleteDocuments: vi.fn(), createDocuments: vi.fn(async () => [{ id: "loot1" }]) };
    globalThis.game = {
      ...globalThis.game,
      actors: { party, get: (id) => ({ delete: async () => deletedActors.push(id) }) },
      combats: { find: (fn) => [combat].find(fn) },
      i18n: { localize: (k) => k, format: (k, d) => `${k}|${d.items}|${d.coins}` },
    };
    globalThis.ui = { notifications: { warn: vi.fn() } };

    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);

    // The summon's token and temporary actor are gone.
    expect(deletedTokens).toContain("t-m1");
    expect(deletedActors).toContain("a-m1");
    // XP counts only the real hostile (level 2 at party level 1), not the level-5 summon.
    const { totalCombatXp } = await import("../scripts/combat-rewards.mjs");
    expect(api.grantPartyXp).toHaveBeenCalledWith(totalCombatXp([2], 1), "combat");
    // Loot: only the real hostile's sword; never the summon's "Granted Loot".
    const [, data] = party.createEmbeddedDocuments.mock.calls[0];
    expect(data.map((d) => d.name)).toEqual(["Sword"]);
    expect(MODULE_ID).toBe("pf2e-dungeon-crawl");
  });
});

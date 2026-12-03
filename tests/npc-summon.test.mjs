import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  spawnSummonCreature,
  stripSummonLoot,
  applySummonAdjustments,
  deleteSummonedTokenAndActor,
  itemKeys,
} from "../scripts/npc-summon.mjs";

describe("spawnSummonCreature extras (#1069)", () => {
  it("forwards accept to spawnCreatures and merges recordExtras into the summon record", async () => {
    globalThis.game = { time: { worldTime: 5 }, actors: { get: () => null } };
    const spawnCreatures = vi.fn().mockResolvedValue([{ actorId: "a1", tokenId: "t1" }]);
    const combat = { createEmbeddedDocuments: vi.fn().mockResolvedValue([{ id: "cb2" }]), scene: { id: "s1" } };
    const accept = () => true;
    await spawnSummonCreature({ pack: "p", id: "x" }, {
      nearActorId: "s", disposition: -1, summonerCombatantId: "cb1", itemId: "i", kind: "mount",
      persistsUntil: "untilSlainDismissed", recordExtras: { lockoutSeconds: 3600 }, accept,
    }, { api: { spawnCreatures }, combat });
    const opts = spawnCreatures.mock.calls[0][1];
    expect(opts.accept).toBe(accept);
    expect(opts.extraFlags["pf2e-dungeon-crawl"].summon).toMatchObject({ kind: "mount", lockoutSeconds: 3600 });
  });

  it("omits accept when none is given", async () => {
    globalThis.game = { time: { worldTime: 5 }, actors: { get: () => null } };
    const spawnCreatures = vi.fn().mockResolvedValue([{ actorId: "a1", tokenId: "t1" }]);
    const combat = { createEmbeddedDocuments: vi.fn().mockResolvedValue([{ id: "cb2" }]), scene: { id: "s1" } };
    await spawnSummonCreature({ pack: "p", id: "x" }, { nearActorId: "s", disposition: -1, summonerCombatantId: "cb1", itemId: "i" }, { api: { spawnCreatures }, combat });
    expect("accept" in spawnCreatures.mock.calls[0][1]).toBe(false);
  });
});

describe("spawnSummonCreature (#983)", () => {
  beforeEach(() => {
    globalThis.game = { time: { worldTime: 1840 }, actors: { get: () => null } };
  });

  it("calls spawnCreatures with extraFlags correctly namespaced under the module id", async () => {
    const spawnCreatures = vi.fn().mockResolvedValue([{ name: "War Horse", actorId: "a1", tokenId: "t1" }]);
    const combat = { createEmbeddedDocuments: vi.fn().mockResolvedValue([{ id: "cb2" }]), scene: { id: "s1" } };
    await spawnSummonCreature({ pack: "pf2e.pathfinder-monster-core", id: "x" }, {
      nearActorId: "summonerA", disposition: -1, summonerCombatantId: "cb1", itemId: "item1", kind: "creature",
      expiresAtWorldTime: null, persistsUntil: "untilSlainDismissedReplaced",
    }, { api: { spawnCreatures }, combat });
    expect(spawnCreatures).toHaveBeenCalledWith([{ pack: "pf2e.pathfinder-monster-core", id: "x" }], expect.objectContaining({
      nearActorId: "summonerA", disposition: -1, place: "beside",
      extraFlags: { "pf2e-dungeon-crawl": { summon: expect.objectContaining({ summonerCombatantId: "cb1", itemId: "item1", createdAtWorldTime: 1840 }) } },
    }));
  });

  it("creates the token as a minionOf combatant flagged agentControlled, initiative just below the summoner", async () => {
    const createEmbeddedDocuments = vi.fn().mockResolvedValue([{ id: "cb2" }]);
    const spawnCreatures = vi.fn().mockResolvedValue([{ name: "War Horse", actorId: "a1", tokenId: "t1" }]);
    const combat = { createEmbeddedDocuments, scene: { id: "s1" } };
    const result = await spawnSummonCreature({ pack: "p", id: "x" }, { nearActorId: "s", disposition: -1, summonerCombatantId: "cb1", itemId: "item1", kind: "creature", summonerInitiative: 20 }, { api: { spawnCreatures }, combat });
    expect(createEmbeddedDocuments).toHaveBeenCalledWith("Combatant", [expect.objectContaining({
      tokenId: "t1", sceneId: "s1", initiative: 19.99,
      flags: { "pf2e-dungeon-crawl": { agentControlled: true, minionOf: "cb1" } },
    })]);
    expect(result).toEqual({ actorId: "a1", tokenId: "t1", combatantId: "cb2" });
  });

  it("rolls the token and actor back and rethrows when combatant creation fails", async () => {
    const actorDelete = vi.fn();
    globalThis.game.actors.get = () => ({ delete: actorDelete });
    const deleteEmbeddedDocuments = vi.fn();
    const spawnCreatures = vi.fn().mockResolvedValue([{ name: "x", actorId: "a1", tokenId: "t1" }]);
    const combat = {
      createEmbeddedDocuments: vi.fn().mockRejectedValue(new Error("boom")),
      scene: { id: "s1", tokens: { get: () => ({}) }, deleteEmbeddedDocuments },
    };
    await expect(
      spawnSummonCreature({ pack: "p", id: "x" }, { nearActorId: "s", disposition: -1, summonerCombatantId: "cb1", itemId: "i" }, { api: { spawnCreatures }, combat }),
    ).rejects.toThrow("boom");
    expect(deleteEmbeddedDocuments).toHaveBeenCalledWith("Token", ["t1"]);
    expect(actorDelete).toHaveBeenCalled();
  });

  it("returns null when nothing was spawned", async () => {
    const result = await spawnSummonCreature({ pack: "p", id: "x" }, { disposition: -1, summonerCombatantId: "cb1", itemId: "i" }, {
      api: { spawnCreatures: vi.fn().mockResolvedValue([]) }, combat: { scene: { id: "s1" } },
    });
    expect(result).toBeNull();
  });
});

describe("stripSummonLoot (#983)", () => {
  it("removes coin items and non-native lootable items but never the creature's own actions or native gear", async () => {
    const deleteEmbeddedDocuments = vi.fn();
    const items = [
      { id: "i1", type: "treasure", name: "Gold Pieces", system: { stackGroup: "coins" } },
      { id: "i2", type: "equipment", name: "Granted Trinket", system: {} },
      { id: "i3", type: "action", name: "Gallop", system: {} },
      { id: "i4", type: "weapon", name: "Native Spear", system: {} },
      { id: "i5", type: "melee", name: "Hoof", system: {} },
    ];
    globalThis.game = { actors: { get: () => ({ items, deleteEmbeddedDocuments }) } };
    await stripSummonLoot("a1", { keep: itemKeys([{ type: "weapon", name: "Native Spear" }]) });
    expect(deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["i1", "i2"]);
  });

  it("does nothing for a missing actor and never throws", async () => {
    globalThis.game = { actors: { get: () => null } };
    await expect(stripSummonLoot("nope")).resolves.toBeUndefined();
  });
});

describe("applySummonAdjustments (#983)", () => {
  it("adds the summoned trait plus extras, sets elite and heals to the new max", async () => {
    const actor = {
      system: { traits: { value: ["animal"] }, attributes: { hp: { max: 40 } } },
      update: vi.fn(),
    };
    globalThis.game = { actors: { get: () => actor } };
    await applySummonAdjustments("a1", { adjustment: "elite", addTraits: ["fiend", "unholy"] });
    expect(actor.update).toHaveBeenNthCalledWith(1, {
      "system.traits.value": ["animal", "summoned", "fiend", "unholy"],
      "system.attributes.adjustment": "elite",
    });
    expect(actor.update).toHaveBeenNthCalledWith(2, { "system.attributes.hp.value": 40 });
  });
});

describe("deleteSummonedTokenAndActor (#983)", () => {
  it("never throws on a failed deletion", async () => {
    const scene = { tokens: { get: () => ({}) }, deleteEmbeddedDocuments: vi.fn().mockRejectedValue(new Error("x")) };
    globalThis.game = { actors: { get: () => null } };
    expect(await deleteSummonedTokenAndActor(scene, "t1", "a1")).toBe(false);
  });
});

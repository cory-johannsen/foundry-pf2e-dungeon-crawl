// #3078: the combat carries the participants selection: only the checked party members become combatants,
// XP still goes to every party character, loot still goes to the shared Party stash.
import { describe, it, expect, vi, beforeEach } from "vitest";
vi.mock("../scripts/encounter-scene.mjs", async (orig) => ({ ...(await orig()), returnFromEncounterScene: vi.fn(async () => {}) }));

import {
  startCombat,
  startCombatForEncounterId,
  startCombatForRoom,
  stageCombatForEncounterId,
  resolveSlotCombat,
  moveLootToParty,
} from "../scripts/dungeon-combat.mjs";
import { combatantTokens } from "../scripts/combat-leaves.mjs";
import { makeFoundryApi } from "../scripts/foundry-api.mjs";

const MOD = "pf2e-dungeon-crawl";
// Live shape (#3078 read-only query): party.members is a plain Array of character Actors with 16-char string ids;
// scene.tokens is a Collection (here: an object whose filter returns an Array, as Collection#filter does).
const IDS = ["JXoEHUzeuuvD5m75", "fUaNXbus5YNqdHAD", "pIf0edwhMXJ9uPXw", "zaUAHAh9M0LJcHuX"];
const actor = (id) => ({ id, name: id, system: { exploration: [] }, items: [], skills: {} });
const tok = (id, a, flags = {}) => ({ id, actor: a, getFlag: (m, k) => (m === MOD ? flags[k] : undefined) });

function makeCombat() {
  const flags = {};
  return {
    id: "cbt",
    flags,
    getFlag: (m, k) => flags[`${m}.${k}`],
    setFlag: vi.fn(async (m, k, v) => { flags[`${m}.${k}`] = v; }),
    rollInitiative: vi.fn(async () => {}),
    setMultipleInitiatives: vi.fn(async () => {}),
    startCombat: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `c${i}`, tokenId: d.tokenId }))),
    combatants: new Map(),
  };
}

let combat;
let scene;
beforeEach(() => {
  combat = makeCombat();
  globalThis.Combat = { create: vi.fn(async () => combat) };
  globalThis.Hooks = { on: () => {} };
  globalThis.game = {
    user: { isGM: true },
    i18n: { format: (k) => k, localize: (k) => k },
    actors: { party: { members: IDS.map((id) => ({ id, type: "character" })) } },
    settings: { get: () => undefined },
    combats: { contents: [], has: () => false },
    modules: { get: () => ({ version: "0" }) },
  };
  const goblin = actor("goblin");
  const tokens = [
    tok("t-gob", goblin, { encounterId: "enc1", dungeonSlot: "room1" }),
    ...IDS.map((id, i) => tok(`t-pc${i}`, actor(id))),
  ];
  scene = { id: "sc", tokens: { filter: (f) => tokens.filter(f) } };
});
const createdTokenIds = () => combat.createEmbeddedDocuments.mock.calls[0][1].map((c) => c.tokenId);
const ALL = ["t-gob", "t-pc0", "t-pc1", "t-pc2", "t-pc3"];

describe("combatantTokens", () => {
  it("with no participants is exactly today's list (monsters, then every party token)", () => {
    expect(combatantTokens(scene, "encounterId", "enc1").map((t) => t.id)).toEqual(ALL);
    expect(combatantTokens(scene, "encounterId", "enc1", null).map((t) => t.id)).toEqual(ALL);
  });
  it("keeps monster tokens and only the listed party tokens", () => {
    expect(combatantTokens(scene, "encounterId", "enc1", [IDS[1], IDS[3]]).map((t) => t.id)).toEqual(["t-gob", "t-pc1", "t-pc3"]);
  });
  it("an empty list leaves only the monster tokens", () => {
    expect(combatantTokens(scene, "encounterId", "enc1", []).map((t) => t.id)).toEqual(["t-gob"]);
  });
});

describe("stage / start carry participants", () => {
  it("staged: only the checked members' tokens become combatants and the participants flag is stored", async () => {
    await stageCombatForEncounterId(scene, "enc1", { participants: [IDS[0], IDS[2]] });
    expect(createdTokenIds()).toEqual(["t-gob", "t-pc0", "t-pc2"]);
    expect(combat.flags[`${MOD}.participants`]).toEqual([IDS[0], IDS[2]]);
    expect(combat.rollInitiative).not.toHaveBeenCalled();
  });
  it("started: the same subset, and initiative is rolled", async () => {
    await startCombatForEncounterId(scene, "enc1", { participants: [IDS[3]] });
    expect(createdTokenIds()).toEqual(["t-gob", "t-pc3"]);
    expect(combat.flags[`${MOD}.participants`]).toEqual([IDS[3]]);
    expect(combat.rollInitiative).toHaveBeenCalledTimes(1);
  });
  it("a left-out member's token is not a combatant (and never gets an agentControlled flag)", async () => {
    await stageCombatForEncounterId(scene, "enc1", { participants: [IDS[0]] });
    expect(createdTokenIds()).not.toContain("t-pc1");
  });
  it("null / absent participants: today's combatants and no participants flag, same setFlag calls", async () => {
    await stageCombatForEncounterId(scene, "enc1", {});
    expect(createdTokenIds()).toEqual(ALL);
    expect(combat.flags).not.toHaveProperty(`${MOD}.participants`);
    expect(combat.setFlag.mock.calls.map((c) => c[1])).toEqual(["encounterId"]);
    combat = makeCombat();
    globalThis.Combat = { create: vi.fn(async () => combat) };
    await stageCombatForEncounterId(scene, "enc1", { participants: null });
    expect(combat.setFlag.mock.calls.map((c) => c[1])).toEqual(["encounterId"]);
    expect(createdTokenIds()).toEqual(ALL);
  });
  it("an empty participants list stores no flag and does not drop the party (the generator refuses it earlier)", async () => {
    await stageCombatForEncounterId(scene, "enc1", { participants: [] });
    expect(combat.flags).not.toHaveProperty(`${MOD}.participants`);
    expect(createdTokenIds()).toEqual(ALL);
  });
  it("the dungeon-run path (startCombatForRoom, no dialog) uses the whole party", async () => {
    await startCombatForRoom(scene, "room1");
    expect(createdTokenIds()).toEqual(ALL);
    expect(combat.flags).not.toHaveProperty(`${MOD}.participants`);
  });
  it("startCombat forwards participants to createCombat (startCombatEntry shape)", async () => {
    await startCombat(scene, "encounterId", "enc1", { participants: [IDS[1]] });
    expect(createdTokenIds()).toEqual(["t-gob", "t-pc1"]);
  });
});

describe("XP and loot are unchanged by the selection", () => {
  it("grantPartyXp pays every party character, whatever the combat's participants flag says", async () => {
    const updates = [];
    const members = IDS.map((id) => ({
      id, type: "character",
      system: { details: { xp: { value: 10, max: 1000 } } },
      update: vi.fn(async (d) => updates.push([id, d["system.details.xp.value"]])),
      getFlag: () => false, setFlag: vi.fn(),
    }));
    globalThis.game.actors = { party: { members } };
    globalThis.game.i18n = { localize: (k) => k, format: (k) => k };
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    await makeFoundryApi({ id: "sc" }).grantPartyXp(40, "combat");
    expect(updates).toEqual(IDS.map((id) => [id, 50]));
  });
  it("a won combat with a participants flag still grants the XP and moves the loot to the Party actor", async () => {
    const party = {
      members: [{ id: IDS[0] }],
      createEmbeddedDocuments: vi.fn(async () => {}),
      inventory: { addCoins: vi.fn(async () => {}) },
    };
    const api = { partyLevel: async () => 1, grantPartyXp: vi.fn(async () => {}), postChatCard: vi.fn(async () => {}) };
    const dead = {
      id: "n1", tokenId: "tok-n1", isDefeated: true, token: { disposition: -1, update: async () => {} },
      actor: { id: "a-n1", system: { attributes: { hp: { value: 0 } }, details: { level: { value: 2 } } }, toObject: () => ({ items: [{ type: "weapon", name: "Sword" }] }), inventory: { coins: { gp: 3 } } },
    };
    const sc = { id: "s1", tokens: [], getFlag: (_m, k) => (k === "encounterScene" ? { originSceneId: "o" } : undefined), deleteEmbeddedDocuments: vi.fn(async () => {}) };
    const cmb = {
      id: "c1", combatants: [dead], scene: sc,
      getFlag: (_m, k) => (k === "dungeonSlot" ? 1 : k === "participants" ? [IDS[0]] : undefined),
      delete: async () => {},
    };
    globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
    globalThis.Actor = { deleteDocuments: vi.fn(async () => {}), createDocuments: vi.fn(async () => []) };
    globalThis.game = { user: { isGM: true }, actors: { party }, combats: { find: (fn) => [cmb].find(fn) }, i18n: { localize: (k) => k, format: (k) => k } };
    globalThis.ui = { notifications: { warn: vi.fn() } };
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    expect(api.grantPartyXp).toHaveBeenCalledTimes(1);
    expect(api.grantPartyXp.mock.calls[0]).toHaveLength(2); // (totalXp, "combat"): no participant argument
    expect((await moveLootToParty([dead], party)).items).toBe(1);
    expect(party.createEmbeddedDocuments).toHaveBeenCalled();
  });
});

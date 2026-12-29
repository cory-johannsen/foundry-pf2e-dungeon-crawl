// #4184: the END of a scratch combat (flag encounterId, scene noRewards + holdAi) touches only the scratch creatures: a party wipe by a dying PC deletes, heals and pays nothing real.
// Fixture shapes follow tests/scratch-rewards-victory.test.mjs (the live combat shape); the real resolveCombatInner runs.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { autoResolveIfDecided } from "../scripts/dungeon-combat.mjs";
import { makeFoundryApi } from "../scripts/foundry-api.mjs";

const M = "pf2e-dungeon-crawl";

function world({ combatFlags = { encounterId: "scratch-run1" }, sceneFlags = { noRewards: true, holdAi: true } } = {}) {
  const pc = {
    id: "pc", type: "character", name: "Real Party Member", system: { details: { xp: { value: 990, max: 1000 } }, attributes: { hp: { value: 0 } } },
    update: vi.fn(async () => {}), setFlag: vi.fn(async () => {}), delete: vi.fn(async () => {}), getFlag: () => undefined,
  };
  const realNpc = { id: "realNpc", type: "npc", folder: null, name: "Real World NPC", delete: vi.fn(async () => {}) };
  const monster = { id: "mon", type: "npc", folder: { id: "FOLD" }, system: { attributes: { hp: { value: 12 } }, details: { level: { value: 2 } } }, toObject: () => ({ items: [] }), inventory: { coins: {} } };
  const party = { members: [pc], createEmbeddedDocuments: vi.fn(async () => {}), inventory: { addCoins: vi.fn(async () => {}) } };
  const scene = {
    id: "S1", name: "zz-scratch run1", flags: { [M]: sceneFlags }, tokens: [], tiles: [],
    getFlag: (m, k) => (m === M ? sceneFlags[k] : undefined),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  const combat = {
    id: "c1", scene,
    combatants: [
      { id: "cm", tokenId: "tm", isDefeated: false, token: { disposition: -1, update: async () => {} }, getFlag: () => undefined, actor: monster },
      { id: "cp", actorId: "pc", isDefeated: true, token: { disposition: 1 }, getFlag: () => undefined, actor: pc }, // the dying PC
    ],
    getFlag: (m, k) => combatFlags[k],
    delete: vi.fn(async () => {}),
  };
  const api = { ...makeFoundryApi(), partyLevel: async () => 1, postChatCard: vi.fn(async () => {}), grantPartyXp: vi.fn(async () => {}), healAndClearConditions: vi.fn(async () => {}) };
  return { pc, realNpc, monster, party, combat, api, scene };
}
function install(f) {
  globalThis.game = {
    user: { isGM: true }, users: {}, folders: [{ id: "FOLD", type: "Actor", name: "Dungeon Crawl", flags: { [M]: { actorFolder: true } } }], actors: { party: f.party, get: (id) => ({ mon: f.monster, realNpc: f.realNpc, pc: f.pc })[id] }, combats: { has: () => true, find: () => f.combat },
    i18n: { localize: (k) => k, format: (k) => k },
  };
  globalThis.ui = { notifications: { warn: vi.fn() } };
}
beforeEach(() => {
  globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
  globalThis.Actor = { deleteDocuments: vi.fn(async () => {}), createDocuments: vi.fn(async () => [{ id: "loot1" }]) };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
});
const run = async (f) => { install(f); return autoResolveIfDecided(f.combat, { api: f.api }); };

describe("a dying PC ends a scratch combat (encounterId, noRewards, holdAi)", () => {
  it("A: the real party member is untouched: no update, flag, delete, XP or heal", async () => {
    const f = world();
    const r = await run(f);
    expect(r.outcome).toBe("defeat");
    expect(f.pc.update).not.toHaveBeenCalled();
    expect(f.pc.setFlag).not.toHaveBeenCalled();
    expect(f.pc.delete).not.toHaveBeenCalled();
    expect(f.api.grantPartyXp).not.toHaveBeenCalled();
    expect(f.api.healAndClearConditions).not.toHaveBeenCalled();
    expect(f.party.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(f.party.inventory.addCoins).not.toHaveBeenCalled();
    for (const call of globalThis.Actor.deleteDocuments.mock.calls) expect(call[0]).not.toContain("pc");
  });
  it("B: only the scratch creature's actor is deleted; a real NPC that is not a combatant is never listed", async () => {
    const f = world();
    await run(f);
    const deleted = globalThis.Actor.deleteDocuments.mock.calls.flatMap((c) => c[0]);
    expect(deleted).toEqual(["mon"]);
    expect(deleted).not.toContain("realNpc");
  });
  it("D/E: the result carries NO dungeonSlot, so module.mjs's onCombatAutoResolved never calls resolveCurrentRoom (no room advance, no rest for the night, no sweepCompletedDungeonScene)", async () => {
    const f = world();
    const r = await run(f);
    expect(r.dungeonSlot).toBeNull();
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/await resolveRoomIfCurrent\(result, \{ getRunState, resolveCurrentRoom \}\)/); // #4194: the same dungeonSlot != null guard now lives in resolveRoomIfCurrent (dungeon-runner.mjs), plus the current-room check
  });
  it("contrast: the SAME combat flagged dungeonSlot would advance the room (why the scratch combat is never flagged that way)", async () => {
    const f = world({ combatFlags: { dungeonSlot: "r2" } });
    const r = await run(f);
    expect(r.dungeonSlot).toBe("r2");
  });
  it("a victory pays nothing real either (noRewards): no XP, loot or coins", async () => {
    const f = world();
    f.combat.combatants[0].isDefeated = true;
    f.combat.combatants[0].actor.system.attributes.hp.value = 0;
    f.combat.combatants[1].isDefeated = false;
    f.pc.system.attributes.hp.value = 20;
    const r = await run(f);
    expect(r.outcome).toBe("victory");
    expect(f.api.grantPartyXp).not.toHaveBeenCalled();
    expect(f.pc.update).not.toHaveBeenCalled();
    expect(f.party.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

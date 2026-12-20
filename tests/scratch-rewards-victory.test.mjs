import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { autoResolveIfDecided } from "../scripts/dungeon-combat.mjs";
import { makeFoundryApi } from "../scripts/foundry-api.mjs";
import { totalCombatXp } from "../scripts/combat-rewards.mjs";

// #3076: a victory on a `noRewards` scene pays nothing through ANY reward path of resolveCombatInner's victory block
// (grantPartyXp: XP write, readyToLevelUp flag, XP + level-up chat; moveLootToParty: items, coins; the loot chat card) and posts one note.
// Fixture shapes follow tests/dungeon-combat-resolution-single-gm.test.mjs (the live combat shape) and the real grantPartyXp.
const M = "pf2e-dungeon-crawl";

function world({ sceneFlags = {}, combatFlags = { encounterId: "enc1" }, noScene = false, pcDefeated = false } = {}) {
  const w = { chat: [], deleted: 0, ready: [] };
  const pc = {
    id: "pc", type: "character", system: { details: { xp: { value: 990, max: 1000 } } },
    update: vi.fn(async function (c) { this.system.details.xp.value = c["system.details.xp.value"]; }),
    getFlag: () => undefined,
    setFlag: vi.fn(async () => {}),
  };
  const party = { members: [pc], createEmbeddedDocuments: vi.fn(async () => {}), inventory: { addCoins: vi.fn(async () => {}) } };
  const scene = {
    id: "s1", name: "zz scratch", flags: { [M]: sceneFlags }, tokens: [], tiles: [],
    getFlag: (m, k) => (m === M ? sceneFlags[k] : undefined),
    deleteEmbeddedDocuments: async () => {},
  };
  const combat = {
    id: "c1", scene: noScene ? null : scene,
    combatants: [
      {
        id: "n1", tokenId: "t1", isDefeated: true, token: { disposition: -1, update: async () => {} }, getFlag: () => undefined,
        actor: {
          id: "a-n1", system: { attributes: { hp: { value: 0 } }, details: { level: { value: 2 } } },
          toObject: () => ({ items: [{ type: "weapon", name: "Sword" }, { type: "consumable", name: "Potion" }] }),
          inventory: { coins: { gp: 5 } },
        },
      },
      { id: "pc1", actorId: "pc", isDefeated: pcDefeated, token: { disposition: 1 }, getFlag: () => undefined, actor: { id: "pc", type: "character" } },
    ],
    getFlag: (m, k) => combatFlags[k],
    delete: async () => { w.deleted += 1; },
  };
  const api = { ...makeFoundryApi(), partyLevel: async () => 1, postChatCard: vi.fn(async ({ content }) => { w.chat.push(content); }) };
  return { w, pc, party, combat, api, scene };
}

beforeEach(() => {
  globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
  globalThis.Actor = { deleteDocuments: vi.fn(async () => {}), createDocuments: vi.fn(async () => [{ id: "loot1" }]) };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
});
function install(f) {
  globalThis.game = {
    user: { isGM: true }, users: {}, actors: { party: f.party }, combats: { has: () => true, find: () => f.combat },
    i18n: { localize: (k) => k, format: (k, d) => `${k}|${JSON.stringify(d)}` },
  };
  globalThis.ui = { notifications: { warn: vi.fn() } };
}
const run = async (f) => { install(f); return autoResolveIfDecided(f.combat, { api: f.api }); };

describe("#3076 gate in the victory block", () => {
  it("an unflagged scene pays XP, the loot and its chat card, exactly as before", async () => {
    const f = world();
    expect((await run(f)).outcome).toBe("victory");
    expect(f.pc.update).toHaveBeenCalledTimes(1);
    expect(f.pc.setFlag).toHaveBeenCalledWith(M, "readyToLevelUp", true);
    expect(f.party.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(f.party.inventory.addCoins).toHaveBeenCalledTimes(1);
    expect(f.w.chat).toHaveLength(1);
    expect(f.w.chat[0]).toContain("PF2EDC.Encounter.LootToParty");
    expect(f.w.chat.join()).not.toContain("RewardsSkipped");
  });

  it("a flagged scene pays no XP, no level-up flag, no items, no coins and posts one rewards-skipped note", async () => {
    const f = world({ sceneFlags: { noRewards: true } });
    expect((await run(f)).outcome).toBe("victory");
    expect(f.pc.update).not.toHaveBeenCalled();
    expect(f.pc.setFlag).not.toHaveBeenCalled();
    expect(f.party.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(f.party.inventory.addCoins).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
    expect(f.w.chat).toHaveLength(1);
    expect(f.w.chat[0]).toContain("PF2EDC.Dungeon.RewardsSkipped");
    expect(f.w.deleted).toBe(1); // the rest of the victory path still runs
  });

  it("the note carries the XP and item count an unflagged run of the same fixture pays", async () => {
    const paid = world();
    await run(paid);
    const paidXp = paid.pc.system.details.xp.value - 990;
    const paidItems = paid.party.createEmbeddedDocuments.mock.calls[0][1].length;
    const f = world({ sceneFlags: { noRewards: true } });
    await run(f);
    expect(paidXp).toBe(totalCombatXp([2], 1));
    expect(f.w.chat[0]).toContain(JSON.stringify({ scene: "zz scratch", xp: paidXp, items: paidItems }));
  });

  it("a flagged scene with a GM loot list counts it in the note and still pays nothing", async () => {
    const loot = { items: [{ source: { type: "weapon", name: "Axe" }, quantity: 1 }], coins: { gp: 3 }, includeNpcGear: false };
    const f = world({ sceneFlags: { noRewards: true }, combatFlags: { encounterId: "e", loot } });
    await run(f);
    expect(f.party.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(f.w.chat[0]).toContain('"items":1');
  });

  it("a dungeon-run combat (dungeonSlot) on a flagged scene also pays nothing", async () => {
    const f = world({ sceneFlags: { noRewards: true }, combatFlags: { dungeonSlot: "r1" } });
    await run(f);
    expect(f.pc.update).not.toHaveBeenCalled();
    expect(f.party.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(f.w.chat).toHaveLength(1);
    expect(f.w.chat[0]).toContain("RewardsSkipped");
  });

  it("a wipe on a flagged scene is unchanged: no note, no payout", async () => {
    const f = world({ sceneFlags: { noRewards: true }, pcDefeated: true });
    f.combat.combatants[0].isDefeated = false;
    f.combat.combatants[0].actor.system.attributes.hp.value = 5;
    expect((await run(f)).outcome).toBe("defeat");
    expect(f.w.chat).toEqual([]);
    expect(f.pc.update).not.toHaveBeenCalled();
  });

  it("a combat with no scene does not throw and pays as today", async () => {
    const f = world({ noScene: true });
    expect((await run(f)).outcome).toBe("victory");
    expect(f.pc.update).toHaveBeenCalledTimes(1);
    expect(f.party.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("a note failure still pays nothing", async () => {
    const f = world({ sceneFlags: { noRewards: true } });
    f.api.postChatCard = vi.fn(async () => { throw new Error("chat down"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await run(f);
    expect(f.pc.update).not.toHaveBeenCalled();
    expect(f.party.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("#3076 dungeon-combat.mjs edit is call-site only (#2388)", () => {
  const src = readFileSync(new URL("../scripts/dungeon-combat.mjs", import.meta.url), "utf8");
  it("calls the gate once, in the victory condition, and imports it once", () => {
    expect(src.match(/skipScratchRewards/g)).toHaveLength(2);
    expect(src).toMatch(/import \{ skipScratchRewards \} from "\.\/scratch-rewards\.mjs"; \/\/ #3076\n/);
    expect(src).toMatch(/if \(outcome === "victory" && !\(await skipScratchRewards\(combat, defeatedHostileCombatants, api\)\)\) \{/);
  });
  it("adds exactly 2 lines (the import and the changed condition) against origin/main", () => {
    let numstat;
    try {
      execSync("git rev-parse --verify origin/main", { stdio: "ignore" });
      numstat = execSync("git diff origin/main -U0 -- scripts/dungeon-combat.mjs", { encoding: "utf8" });
    } catch { return; } // no origin/main in this checkout: the two pins above still hold
    // lines other tickets add to the file (tagged with their own number, e.g. #3082's pinned in scratch-hold-ai.test.mjs) are not this ticket's
    const added = numstat.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++") && !l.includes("#3082"));
    expect(added.length).toBeLessThanOrEqual(2);
  });
});

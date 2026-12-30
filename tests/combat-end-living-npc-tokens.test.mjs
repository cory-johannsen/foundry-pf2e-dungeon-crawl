// #4319 (third live fail, module-free run A on v0.134.741): removing a living party-side non-Party NPC's combatant makes Foundry/the system start a DETACHED, non-awaited update on the
// COMBAT; if combat.delete() lands first it logs "The Combat <id> does not exist in combats". Deleting the combatant's TOKEN after the combat instead hit the token-actor write
// ("undefined id [..] does not exist in the EmbeddedCollection collection", v0.134.733). Both orders fail, so the living combatants are removed FIRST (combat.deleteEmbeddedDocuments),
// the detached update is given COMBATANT_LEAVE_SETTLE_MS to land while the combat still exists (a timer: that update may carry no diff and fire no hook to wait on), then
// combat.delete(), then every token and actor as before.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { resolveSlotCombat } from "../scripts/dungeon-combat.mjs";

const order = [];
let combat; let scene; let api; let tokensGone; let systemWriteErrors; let systemWriteTargets; let combatDeleted;
const synthetic = (id) => ({ id: `a-${id}`, uuid: `Scene.s1.Token.tok-${id}.Actor.a-${id}`, system: { attributes: { hp: { value: 10 } }, details: { level: { value: 2 } } }, toObject: () => ({ items: [] }), inventory: { coins: {} } });
const npc = (id, { disposition, defeated }) => ({ id, tokenId: `tok-${id}`, isDefeated: defeated, token: { id: `tok-${id}`, disposition, update: async () => {} }, actor: synthetic(id) });

function setup() {
  order.length = 0; combatDeleted = false; tokensGone = new Set(); systemWriteErrors = []; systemWriteTargets = [];
  const party = { members: [{ id: "pc" }], createEmbeddedDocuments: vi.fn(async () => {}), inventory: { addCoins: vi.fn(async () => {}) } };
  api = { partyLevel: async () => 1, grantPartyXp: vi.fn(async () => {}), postChatCard: vi.fn(async () => {}) };
  const foe = npc("foe", { disposition: -1, defeated: true });
  const ally = npc("ally", { disposition: 1, defeated: false }); // a party-side NON-Party NPC, still alive
  combat = { id: "c1", combatants: [foe, ally], scene: null, getFlag: (_m, k) => (k === "dungeonSlot" ? 1 : undefined) };
  scene = {
    id: "s1", tokens: [], getFlag: () => undefined,
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) tokensGone.add(id);
      const leaving = combat.combatants.filter((c) => ids.includes(c.tokenId)); // Foundry removes the combatants of deleted tokens
      combat.combatants = combat.combatants.filter((c) => !ids.includes(c.tokenId));
      order.push(`tokens:${ids.join(",")}`);
      if (leaving.length && !combatDeleted) scheduleCoreCombatUpdate(); // a combatant leaving a live combat; none left after the combat is gone
    }),
  };
  combat.scene = scene;
  // Foundry/the system: a combatant leaving schedules a DETACHED update on the Combat (a tick later, never awaited by the delete); it fails if the combat is gone by then.
  function scheduleCoreCombatUpdate() {
    setTimeout(() => { if (combatDeleted) systemWriteErrors.push("The Combat c1 does not exist in combats"); else order.push("core-update"); }, 20);
  }
  combat.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    combat.combatants = combat.combatants.filter((c) => !ids.includes(c.id));
    order.push(`combatants:${ids.join(",")}`);
    scheduleCoreCombatUpdate();
  });
  // The system's end-of-encounter handler: a detached async write to every combatant still LIVING in the combat's collection, after a tick: its synthetic actor's token must still exist.
  combat.delete = async () => {
    order.push("delete");
    combatDeleted = true;
    const living = combat.combatants.filter((c) => !c.isDefeated);
    setTimeout(async () => {
      for (const c of living) {
        systemWriteTargets.push(c.id);
        if (tokensGone.has(c.tokenId)) systemWriteErrors.push(`undefined id [${c.tokenId}] does not exist in the EmbeddedCollection collection.`);
      }
    }, 0);
    await new Promise((r) => setTimeout(r, 0));
  };
  globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
  globalThis.Actor = { deleteDocuments: vi.fn(async () => {}), createDocuments: vi.fn(async () => [{ id: "loot1" }]) };
  globalThis.game = { user: { isGM: true }, actors: { party }, combats: { find: (fn) => [combat].find(fn) }, i18n: { localize: (k) => k, format: (k) => k } };
  globalThis.ui = { notifications: { warn: vi.fn() } };
}
beforeEach(setup);

describe("a living non-Party NPC leaves the combat before combat.delete() (#4319)", () => {
  it("the living ally's combatant is removed first, the core update lands while the combat exists, then the combat, then the tokens; neither live error occurs", async () => {
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    await new Promise((r) => setTimeout(r, 50)); // let every detached write run
    expect(order).toEqual(["combatants:ally", "core-update", "delete", "tokens:tok-ally,tok-foe"]);
    expect(systemWriteErrors).toEqual([]);
    expect(systemWriteTargets).toEqual([]); // nothing living is left in the combat for the end-of-encounter handler
  });
  it("a combat with only a defeated hostile keeps today's order and waits for nothing (delete, then its token)", async () => {
    combat.combatants = combat.combatants.filter((c) => c.id === "foe");
    const t0 = Date.now();
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    expect(order).toEqual(["delete", "tokens:tok-foe"]);
    expect(combat.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(Date.now() - t0).toBeLessThan(150);
  });
  it("a Party member is never removed early (its combatant stays for the combat's own end)", async () => {
    globalThis.game.actors.party.members = [{ id: "a-ally" }];
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    expect(combat.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(order.filter((o) => o.startsWith("tokens")).join()).toBe("tokens:tok-foe");
  });
  it("a failed combatant removal never strands the combat: it is logged, the combat is deleted anyway and the tokens go after it", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    combat.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    expect(order).toEqual(["delete", "tokens:tok-ally,tok-foe"]);
    expect(err).toHaveBeenCalled();
  });
});

// #4319 (second live fail): at a natural combat end the console.error "undefined id [...] does not exist in the EmbeddedCollection collection" fired ONLY while a LIVING
// party-side non-Party NPC (an ally, summon or companion) was still a combatant; removing that combatant first made it go (verifier, v0.134.733). A Foundry/system handler
// writes to each living combatant's synthetic actor after combat.delete(), racing resolveCombatInner's token deletion. A living non-Party NPC's token is now deleted BEFORE
// combat.delete() (the way summoned minions already are, #983): its combatant leaves first (the deleteCombatant cleanups run), and the combat-end handlers never see its actor.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { resolveSlotCombat } from "../scripts/dungeon-combat.mjs";

const order = [];
let combat; let scene; let api; let tokensGone; let systemWriteErrors; let systemWriteTargets;
const synthetic = (id) => ({ id: `a-${id}`, uuid: `Scene.s1.Token.tok-${id}.Actor.a-${id}`, system: { attributes: { hp: { value: 10 } }, details: { level: { value: 2 } } }, toObject: () => ({ items: [] }), inventory: { coins: {} } });
const npc = (id, { disposition, defeated }) => ({ id, tokenId: `tok-${id}`, isDefeated: defeated, token: { id: `tok-${id}`, disposition, update: async () => {} }, actor: synthetic(id) });

function setup() {
  order.length = 0; tokensGone = new Set(); systemWriteErrors = []; systemWriteTargets = [];
  const party = { members: [{ id: "pc" }], createEmbeddedDocuments: vi.fn(async () => {}), inventory: { addCoins: vi.fn(async () => {}) } };
  api = { partyLevel: async () => 1, grantPartyXp: vi.fn(async () => {}), postChatCard: vi.fn(async () => {}) };
  const foe = npc("foe", { disposition: -1, defeated: true });
  const ally = npc("ally", { disposition: 1, defeated: false }); // a party-side NON-Party NPC, still alive
  combat = { id: "c1", combatants: [foe, ally], scene: null, getFlag: (_m, k) => (k === "dungeonSlot" ? 1 : undefined) };
  scene = {
    id: "s1", tokens: [], getFlag: () => undefined,
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) tokensGone.add(id);
      combat.combatants = combat.combatants.filter((c) => !ids.includes(c.tokenId)); // Foundry removes the combatants of deleted tokens
      order.push(`tokens:${ids.join(",")}`);
    }),
  };
  combat.scene = scene;
  // The system's end-of-encounter handler: a detached async write to every LIVING combatant's synthetic actor, after a tick (what the verifier's stack shows).
  combat.delete = async () => {
    order.push("delete");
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

describe("a living non-Party NPC's token goes before combat.delete() (#4319)", () => {
  it("the living ally's token is deleted BEFORE the combat, the defeated hostile's after, and the system's write never targets a gone token", async () => {
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    await new Promise((r) => setTimeout(r, 5)); // let the detached system write run
    expect(order[0]).toBe("tokens:tok-ally");
    expect(order[1]).toBe("delete");
    expect(order[2]).toBe("tokens:tok-foe");
    expect(systemWriteErrors).toEqual([]);
    expect(systemWriteTargets).toEqual([]); // the ally's combatant left first: nothing living remains for the handler to write to
  });
  it("a combat with only a defeated hostile keeps today's order (delete, then its token)", async () => {
    combat.combatants = combat.combatants.filter((c) => c.id === "foe");
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    expect(order).toEqual(["delete", "tokens:tok-foe"]);
  });
  it("a Party member is never deleted (its combatant stays for the combat's own end)", async () => {
    globalThis.game.actors.party.members = [{ id: "a-ally" }];
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    expect(order.filter((o) => o.startsWith("tokens")).join()).toBe("tokens:tok-foe");
  });
  it("a failed early deletion never strands the combat: it is deleted anyway and the tokens are retried after it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const real = scene.deleteEmbeddedDocuments.getMockImplementation();
    let first = true;
    scene.deleteEmbeddedDocuments = vi.fn(async (t, ids) => { if (first) { first = false; throw new Error("boom"); } return real(t, ids); });
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    expect(order).toEqual(["delete", "tokens:tok-ally,tok-foe"]);
  });
});

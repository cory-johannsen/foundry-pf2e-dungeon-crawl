// #4319 (live fail of #4325): at a natural combat end the module's deleteCombat cleanup (a long chain of async writes on the combatants' actors) ran CONCURRENTLY with
// resolveCombatInner's token deletion, so a write that came after the unlinked tokens were deleted failed in the client's database update ("undefined id [...] does not
// exist in the EmbeddedCollection collection": the parent uuid Scene.x.Token.y.Actor.z no longer resolves). The cleanup is now tracked per combat and awaited before the
// tokens are deleted.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { resolveSlotCombat } from "../scripts/dungeon-combat.mjs";
import { trackCombatEndCleanup, awaitCombatEndCleanup, trackedCombatEndCleanups, resetCombatEndCleanupForTests } from "../scripts/combat-end-cleanup.mjs";

const order = [];
let tokensGone;
let writeErrors;
/** LIVE shape: an unlinked token's synthetic actor writes through Scene.x.Token.y.Actor.z, which throws once its token is deleted. */
const syntheticActorWrite = async () => {
  if (tokensGone) throw new Error("undefined id [tok-n1] does not exist in the EmbeddedCollection collection.");
  order.push("write");
};
let combat; let scene; let api;
function setup() {
  tokensGone = false; writeErrors = [];
  const party = { members: [{ id: "pc" }], createEmbeddedDocuments: vi.fn(async () => {}), inventory: { addCoins: vi.fn(async () => {}) } };
  api = { partyLevel: async () => 1, grantPartyXp: vi.fn(async () => {}), postChatCard: vi.fn(async () => {}) };
  scene = { id: "s1", tokens: [], getFlag: () => undefined, deleteEmbeddedDocuments: vi.fn(async () => { tokensGone = true; order.push("tokens"); }) };
  const n1 = { id: "n1", tokenId: "tok-n1", isDefeated: true, token: { disposition: -1, update: async () => {} }, actor: { id: "a-n1", uuid: "Scene.s1.Token.tok-n1.Actor.a-n1", system: { attributes: { hp: { value: 0 } }, details: { level: { value: 2 } } }, toObject: () => ({ items: [] }), inventory: { coins: {} } } };
  combat = { id: "c1", combatants: [n1], scene, getFlag: (_m, k) => (k === "dungeonSlot" ? 1 : undefined), delete: async () => order.push("delete") };
  globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
  globalThis.Actor = { deleteDocuments: vi.fn(async () => {}), createDocuments: vi.fn(async () => [{ id: "loot1" }]) };
  globalThis.game = { user: { isGM: true }, actors: { party }, combats: { find: (fn) => [combat].find(fn) }, i18n: { localize: (k) => k, format: (k) => k } };
  globalThis.ui = { notifications: { warn: vi.fn() } };
}
beforeEach(() => { order.length = 0; resetCombatEndCleanupForTests(); setup(); });

describe("the deleteCombat cleanup finishes before the combat's tokens are deleted (#4319)", () => {
  it("a slow cleanup that writes to an unlinked actor after an await lands BEFORE the tokens go, with no error", async () => {
    combat.delete = async () => {
      order.push("delete");
      // the hook fires synchronously inside combat.delete; its async chain is detached (a hook's return is ignored)
      trackCombatEndCleanup(combat.id, (async () => {
        await new Promise((r) => setTimeout(r, 20));
        try { await syntheticActorWrite(); } catch (err) { writeErrors.push(err.message); }
      })());
    };
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    expect(writeErrors).toEqual([]);
    expect(order).toEqual(["delete", "write", "tokens"]);
  });
  it("a cleanup that throws or hangs does not block the tokens (bounded wait, never throws)", async () => {
    combat.delete = async () => { order.push("delete"); trackCombatEndCleanup(combat.id, Promise.reject(new Error("boom"))); };
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    expect(order).toEqual(["delete", "tokens"]);
    order.length = 0; setup();
    combat.delete = async () => { order.push("delete"); trackCombatEndCleanup(combat.id, new Promise(() => {})); };
    vi.useFakeTimers();
    const p = resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    await vi.advanceTimersByTimeAsync(30_000);
    await p;
    vi.useRealTimers();
    expect(order).toEqual(["delete", "tokens"]);
  });
  it("with no tracked cleanup nothing waits (the combat of another id is not awaited)", async () => {
    trackCombatEndCleanup("other", new Promise(() => {}));
    await resolveSlotCombat({ id: "s1" }, 1, "victory", api);
    expect(order).toEqual(["delete", "tokens"]);
  });
});

describe("combat-end-cleanup tracker (#4319)", () => {
  it("awaits every promise tracked for the id, then forgets them", async () => {
    let done = 0;
    trackCombatEndCleanup("x", new Promise((r) => setTimeout(() => { done++; r(); }, 5)));
    trackCombatEndCleanup("x", new Promise((r) => setTimeout(() => { done++; r(); }, 10)));
    await awaitCombatEndCleanup("x");
    expect(done).toBe(2);
    expect(trackedCombatEndCleanups("x")).toBe(0); // forgotten once awaited: no leak
  });
});

describe("the module hook tracks its cleanup (source pin, module.mjs)", () => {
  it("module.mjs hands the deleteCombat cleanup promise to trackCombatEndCleanup", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/Hooks\.on\("deleteCombat", \(combat\) => trackCombatEndCleanup\(combat\.id, runCombatEndCleanup\(combat\)\)\);/);
  });
});

// #2277 Task 3 WIRING: the "Pick up a dropped weapon" Interact through the REAL entries (getPendingAgentTurn builds the offer,
// applyAgentDecision runs it), and what happens to a dropped-weapon token when the fight ends and when the run ends (the real
// resolveSlotCombat, handleCorpseLootChange and sweepLooseNpcActors / sweepCompletedDungeonScene). Real feat, pistol and ammunition
// data; an in-memory world for the loot actors, tokens and item stores.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, resolveSlotCombat } from "../scripts/dungeon-combat.mjs";
import { handleCorpseLootChange } from "../scripts/corpse-cleanup.mjs";
import { sweepCompletedDungeonScene, sweepLooseNpcActors } from "../scripts/dungeon-scene.mjs";
import { wieldedWeapons } from "../scripts/firearm-state.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { MODULE_ID, REAL, docPistol, installWorld, osSetup, stackOf, turnState } from "./helpers/ostentatious-fixture.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/** A Gunslinger holding `weapons` (default one loaded pistol: a hand free) with the world wired. */
function setup({ weapons = [docPistol({ rounds: 1 })], stack = [stackOf(5)], fail = {}, ...rest } = {}) {
  const s = osSetup({ weapons, stack, ...rest });
  s.world = installWorld(s, { fail });
  return s;
}
const offered = async (s) => (await getPendingAgentTurn(s.combat)).featVocabulary.filter((e) => e.kind === "pickUpDroppedWeapon");
const loot = (s) => [...s.world.actors.values()];
const cards = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => String(m?.content ?? ""));

/** Picks the offered entry for `tokenId` (the first when omitted) the way the model does and applies it through applyAgentDecision. */
async function decide(s, tokenId = null) {
  const entry = (await offered(s)).find((e) => !tokenId || e.droppedTokenId === tokenId);
  if (!entry) throw new Error("the pick-up was not offered");
  turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: null, rationale: "r" }];
  const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.kind === "pickUpDroppedWeapon" && c.droppedTokenId === entry.droppedTokenId);
  return applyAgentDecision(s.combat, "gs", candidate.id, "r");
}

describe("the real turn builder offers Pick up a dropped weapon", () => {
  it("offers it for a dropped token in the Gunslinger's space, adjacent (side and diagonal), at cost 1, to a character", async () => {
    for (const [x, y] of [[300, 200], [400, 200], [200, 300], [400, 300]]) {
      const s = setup();
      const { token } = await s.world.spawnDropped({ x, y });
      const entries = await offered(s);
      expect(entries, `${x},${y}`).toHaveLength(1);
      expect(entries[0]).toMatchObject({ type: "feat", kind: "pickUpDroppedWeapon", cost: 1, targetId: null, droppedTokenId: token.id });
      expect(entries[0].effectSummary).toMatch(/Flintlock Pistol/);
    }
  });
  it("is not offered with the token two squares away, unflagged, or with a loot actor that holds no weapon", async () => {
    const far = setup();
    await far.world.spawnDropped({ x: 500, y: 200 });
    expect(await offered(far)).toEqual([]);
    const plain = setup();
    await plain.world.spawnDropped({ flagged: false });
    expect(await offered(plain)).toEqual([]);
    const looted = setup();
    await looted.world.spawnDropped({ keepWeapon: false });
    expect(await offered(looted)).toEqual([]);
  });
  it("is not offered with both hands full, with no action left, or to a non-character", async () => {
    const full = setup({ weapons: [docPistol({ rounds: 1 }), docPistol({ rounds: 1 })] });
    await full.world.spawnDropped();
    expect(await offered(full)).toEqual([]);
    const spent = setup({ actions: 0 });
    await spent.world.spawnDropped();
    expect(await offered(spent)).toEqual([]);
    const npc = setup();
    await npc.world.spawnDropped();
    npc.actor.type = "npc";
    expect(await offered(npc)).toEqual([]);
  });
  it("is offered with one hand free and with two, and once per token when two lie in reach", async () => {
    const two = setup({ weapons: [] });
    await two.world.spawnDropped();
    await two.world.spawnDropped({ x: 400, y: 200 });
    const entries = await offered(two);
    expect(entries).toHaveLength(2);
    expect(new Set(entries.map((e) => e.slug)).size).toBe(2);
  });
  it("a persisted pick becomes a real candidate carrying the token and the cost", async () => {
    const s = setup();
    const { token } = await s.world.spawnDropped();
    const [entry] = await offered(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: null, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.kind === "pickUpDroppedWeapon");
    expect(candidate).toMatchObject({ type: "feat", droppedTokenId: token.id, cost: 1, targetId: null });
  });
});

describe("the real decision path picks the weapon up", () => {
  it("returns the weapon and its rounds, wields it again, deletes the token and the loot actor, and spends one action", async () => {
    const s = setup();
    const { loot: lootActor, token } = await s.world.spawnDropped({ x: 400, y: 200, rounds: 1 });
    await decide(s);
    const weapons = s.actor.itemTypes.weapon;
    expect(weapons).toHaveLength(2);
    const back = weapons.find((w) => w.id !== s.weapons[0].id);
    expect(back.system.equipped).toMatchObject({ carryType: "held", handsHeld: 1 });
    expect(wieldedWeapons(s.actor)).toHaveLength(2);
    expect(back.subitems.map((x) => x.quantity)).toEqual([1]); // the chambered round came back with it
    expect(s.actor.itemTypes.ammo.reduce((n, a) => n + a.quantity, 0)).toBe(6); // the pack's five and the dropped round
    expect(s.combat.scene.tokens.map((t) => t.id)).not.toContain(token.id);
    expect(s.world.actors.has(lootActor.id)).toBe(false);
    expect(s.world.deleted.actors).toContain(lootActor.id);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(cards().join(" ")).toMatch(/picks up|picked up/i);
  });
  it("round trip: a failed Ostentatious Reload drops the pistol and the pick-up returns it, wielded, with every round", async () => {
    const s = setup({ weapons: [docPistol({ rounds: 1 }), docPistol({ rounds: 0 })], degrees: ["failure"] });
    const [first] = s.weapons;
    s.perf.roll.mockImplementation(async () => ({ degreeOfSuccess: 1, total: 12 }));
    const [entry] = (await getPendingAgentTurn(s.combat)).featVocabulary.filter((e) => e.gunslingerKind === "ostentatiousReload");
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: null, rationale: "r" }];
    const drop = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === "ostentatiousReload");
    await applyAgentDecision(s.combat, "gs", drop.id, "r");
    expect(wieldedWeapons(s.actor)).toHaveLength(1);
    expect(s.combat.scene.tokens).toHaveLength(1);
    turnState(s.combat).maneuverPicks = null;
    await decide(s);
    expect(wieldedWeapons(s.actor)).toHaveLength(2);
    expect(s.combat.scene.tokens).toHaveLength(0);
    expect(loot(s)).toHaveLength(0);
    const back = s.actor.itemTypes.weapon.find((w) => w.name === first.name && w.id !== s.weapons[1].id);
    expect(back.subitems.map((x) => x.quantity)).toEqual([1]);
    expect(s.actor.itemTypes.ammo.reduce((n, a) => n + a.quantity, 0)).toBe(5);
  });
  it("is refused (performed: false, nothing spent, nothing deleted) when the token is gone, moved away, or the hands filled after the offer", async () => {
    const gone = setup();
    const g = await gone.world.spawnDropped();
    const [entry] = await offered(gone);
    turnState(gone.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: null, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(gone.combat)).candidates.find((c) => c.kind === "pickUpDroppedWeapon");
    await g.token.delete();
    await applyAgentDecision(gone.combat, "gs", candidate.id, "r");
    expect(turnState(gone.combat).actionsRemaining).toBe(3);
    expect(gone.actor.itemTypes.weapon).toHaveLength(1);
    expect(gone.world.actors.has(g.loot.id)).toBe(true);

    const moved = setup();
    const m = await moved.world.spawnDropped();
    const [e2] = await offered(moved);
    turnState(moved.combat).maneuverPicks = [{ type: "feat", slug: e2.slug, targetId: null, rationale: "r" }];
    const c2 = (await getPendingAgentTurn(moved.combat)).candidates.find((c) => c.kind === "pickUpDroppedWeapon");
    m.token.x = 700;
    await applyAgentDecision(moved.combat, "gs", c2.id, "r");
    expect(turnState(moved.combat).actionsRemaining).toBe(3);
    expect(moved.world.actors.has(m.loot.id)).toBe(true);

    const busy = setup();
    const b = await busy.world.spawnDropped();
    const [e3] = await offered(busy);
    turnState(busy.combat).maneuverPicks = [{ type: "feat", slug: e3.slug, targetId: null, rationale: "r" }];
    const c3 = (await getPendingAgentTurn(busy.combat)).candidates.find((c) => c.kind === "pickUpDroppedWeapon");
    busy.weapons[0].system.equipped = { carryType: "held", handsHeld: 2 };
    await applyAgentDecision(busy.combat, "gs", c3.id, "r");
    expect(turnState(busy.combat).actionsRemaining).toBe(3);
    expect(busy.world.actors.has(b.loot.id)).toBe(true);
  });
  it("a two-handed weapon with only one hand free is carried, not wielded", async () => {
    const s = setup();
    const two = docPistol({ rounds: 0, sys: { usage: { value: "held-in-two-hands" } } });
    await s.world.spawnDropped({ weapon: two, rounds: 0 });
    await decide(s);
    const back = s.actor.itemTypes.weapon.find((w) => w.id !== s.weapons[0].id);
    expect(back.system.equipped).toMatchObject({ carryType: "worn", handsHeld: 0 });
    expect(wieldedWeapons(s.actor)).toHaveLength(1);
  });
  it("picks the weapon up even when the rounds were looted out of the loot actor", async () => {
    const s = setup();
    await s.world.spawnDropped({ rounds: 0 });
    await decide(s);
    expect(wieldedWeapons(s.actor)).toHaveLength(2);
    expect(s.actor.itemTypes.ammo.reduce((n, a) => n + a.quantity, 0)).toBe(5);
  });

  describe("a failure part-way leaves everything where it was", () => {
    it("the weapon cannot be created on the Gunslinger: the token and the loot actor stay", async () => {
      const s = setup();
      const { loot: l, token } = await s.world.spawnDropped();
      s.actor.createEmbeddedDocuments.mockImplementation(async () => { throw new Error("injected: create on the Gunslinger failed"); });
      await decide(s);
      expect(s.combat.scene.tokens.map((t) => t.id)).toEqual([token.id]);
      expect(s.world.actors.has(l.id)).toBe(true);
      expect(l.items).toHaveLength(2);
      expect(s.actor.itemTypes.weapon).toHaveLength(1);
      expect(turnState(s.combat).actionsRemaining).toBe(3);
    });
    it("the token cannot be deleted: what was created on the Gunslinger is removed again and the loot actor keeps its items", async () => {
      const s = setup();
      const { loot: l, token } = await s.world.spawnDropped();
      s.combat.scene.deleteEmbeddedDocuments.mockImplementation(async () => { throw new Error("injected: deleting the token failed"); });
      await decide(s);
      expect(s.actor.itemTypes.weapon).toHaveLength(1);
      expect(s.actor.itemTypes.ammo.reduce((n, a) => n + a.quantity, 0)).toBe(5);
      expect(s.world.actors.has(l.id)).toBe(true);
      expect(l.items).toHaveLength(2);
      expect(s.combat.scene.tokens.map((t) => t.id)).toEqual([token.id]);
      expect(turnState(s.combat).actionsRemaining).toBe(3);
    });
    it("the loot actor cannot be deleted: the Gunslinger keeps the weapon, the actor's items are cleared so nothing is duplicated, and the GM is told", async () => {
      const s = setup();
      const { loot: l } = await s.world.spawnDropped();
      globalThis.Actor.deleteDocuments.mockImplementation(async () => { throw new Error("injected: deleting the loot actor failed"); });
      await decide(s);
      expect(wieldedWeapons(s.actor)).toHaveLength(2);
      expect(l.items).toHaveLength(0);
      expect(turnState(s.combat).actionsRemaining).toBe(2);
    });
  });
});

describe("a dropped weapon outlives the fight and is swept when the run ends", () => {
  /** A combat on the world's scene with one living NPC (its token already on the scene), as resolveSlotCombat's real path reads it. */
  function combatWith(s, npcTokenId) {
    const ogre = {
      id: "n1", actorId: "ogreA", tokenId: npcTokenId, isDefeated: false, token: { disposition: -1, update: async () => {} },
      actor: { id: "ogreA", type: "npc", system: { attributes: { hp: { value: 7 } }, details: { level: { value: 3 } } }, toObject: () => ({ items: [] }), inventory: { coins: {} } },
    };
    const flags = { dungeonSlot: 1 };
    const combat = { id: "c1", combatants: [ogre], scene: s.combat.scene, getFlag: (_m, k) => flags[k], delete: vi.fn(async () => {}) };
    globalThis.foundry = { ...globalThis.foundry, audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
    globalThis.game.combats = { find: (fn) => [combat].find(fn), filter: (fn) => [combat].filter(fn), has: () => true, contents: [combat] };
    return { combat, ogre };
  }

  it("combat end removes the NPC's token but spares the dropped-weapon token and its loot actor", async () => {
    const s = setup();
    s.combat.scene.id = "scene1";
    const dropped = await s.world.spawnDropped();
    await s.world.addToken({ name: "Ogre", actorId: "ogreA", x: 800, y: 200, width: 1, height: 1, disposition: -1, flags: { [MODULE_ID]: { dungeonSlot: 1 } } });
    const npcToken = s.combat.scene.tokens.at(-1);
    const { combat } = combatWith(s, npcToken.id);
    await resolveSlotCombat({ id: "scene1" }, 1, "victory", { partyLevel: async () => 3, grantPartyXp: async () => {} });
    expect(combat.delete).toHaveBeenCalled();
    expect(s.combat.scene.tokens.map((t) => t.id)).toContain(dropped.token.id);
    expect(s.combat.scene.tokens.map((t) => t.id)).not.toContain(npcToken.id);
    expect(s.world.actors.has(dropped.loot.id)).toBe(true);
    expect(globalThis.Actor.deleteDocuments.mock.calls.flat(2)).not.toContain(dropped.loot.id);
  });

  it("a player emptying the loot sheet lets the corpse re-check remove the token and the actor, and only then", async () => {
    vi.useFakeTimers();
    const s = setup();
    globalThis.game.users = { activeGM: { isSelf: true } };
    globalThis.game.scenes = { viewed: s.combat.scene };
    const { loot: l, token } = await s.world.spawnDropped();
    handleCorpseLootChange(l);
    await vi.advanceTimersByTimeAsync(6000);
    expect(s.combat.scene.tokens.map((t) => t.id)).toEqual([token.id]); // still holds the weapon
    const [weapon, round] = l.items;
    await l.deleteEmbeddedDocuments("Item", [weapon.id]);
    handleCorpseLootChange(l);
    await vi.advanceTimersByTimeAsync(6000);
    expect(s.combat.scene.tokens.map((t) => t.id)).toEqual([token.id]); // the round is still there
    await l.deleteEmbeddedDocuments("Item", [round.id]);
    handleCorpseLootChange(l);
    await vi.advanceTimersByTimeAsync(6000);
    expect(s.combat.scene.tokens).toHaveLength(0);
    expect(s.world.actors.has(l.id)).toBe(false);
  });
  it("an emptied loot token that is not a dropped weapon (and no corpse) is not touched by the re-check", async () => {
    vi.useFakeTimers();
    const s = setup();
    globalThis.game.users = { activeGM: { isSelf: true } };
    globalThis.game.scenes = { viewed: s.combat.scene };
    const { loot: l, token } = await s.world.spawnDropped({ flagged: false, rounds: 0 });
    await l.deleteEmbeddedDocuments("Item", l.items.map((i) => i.id));
    handleCorpseLootChange(l);
    await vi.advanceTimersByTimeAsync(6000);
    expect(s.combat.scene.tokens.map((t) => t.id)).toEqual([token.id]);
  });

  it("sweepLooseNpcActors removes a never-recovered dropped weapon with the other loose actors at run end", async () => {
    const s = setup();
    const dropped = await s.world.spawnDropped();
    await sweepLooseNpcActors(s.combat.scene);
    expect(s.combat.scene.tokens.map((t) => t.id)).not.toContain(dropped.token.id);
    expect(s.world.actors.has(dropped.loot.id)).toBe(false);
  });
  it("the completed-run sweep removes it too and leaves the party's own tokens", async () => {
    const s = setup();
    globalThis.ui = { notifications: { error: vi.fn() } };
    const dropped = await s.world.spawnDropped();
    const party = await s.world.addToken({ name: "Gunslinger", actorId: "gs", x: 300, y: 200, width: 1, height: 1, flags: {} });
    await sweepCompletedDungeonScene(s.combat.scene, { healAndClearParty: vi.fn(async () => {}) });
    expect(s.combat.scene.tokens.map((t) => t.id)).toEqual([party.id]);
    expect(s.world.actors.has(dropped.loot.id)).toBe(false);
  });
});

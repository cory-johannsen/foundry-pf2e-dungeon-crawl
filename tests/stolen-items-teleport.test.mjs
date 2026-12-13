import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// #1979: the module's own teleportation effects on a creature carrying Claim Wealth's stolen items: an NPC teleport
// (Jaunt style, planned.kind "teleport") and Dimensional Ambush's teleport each make it vomit the items up at the
// destination. Inventory of every `{ teleport: true }` / `displace` site: see the commit message.
const spawnCreatures = vi.fn();
vi.mock("../scripts/foundry-api.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  makeFoundryApi: () => ({ spawnCreatures, findCreatures: vi.fn().mockResolvedValue([]) }),
}));

const { applyAgentDecision, getPendingAgentTurn } = await import("../scripts/dungeon-combat.mjs");
const { G, installGlobals, makeCombatant, makeCombat } = await import("./helpers/feat-execution-fixture.mjs");
const { ability, strike, opponent, setup: ambushSetup, installStrikeGlobals } = await import("./helpers/npc-strike-fixture.mjs");

const MID = "pf2e-dungeon-crawl";
const RING = { item: { _id: "a", name: "Gold Ring", type: "equipment", flags: {}, system: { containerId: null } }, contents: [], from: { actorId: "L1", tokenId: "t1", name: "Corpse" }, claimedAt: 1 };
let created;

/** Gives a mover a stolenItems record and a scene that takes the vomit's token. */
function carryLoot(mover, records = [RING]) {
  const store = records ? { stolenItems: structuredClone(records) } : {};
  mover.actor.getFlag = (s, k) => (s === MID ? store[k] : undefined);
  mover.actor.unsetFlag = vi.fn(async (_s, k) => { delete store[k]; });
  mover.token.parent = { id: "s", createEmbeddedDocuments: vi.fn(async (_t, docs) => { created.tokens.push(...docs); return docs.map((d) => ({ id: "vomitTok", ...d })); }) };
  return store;
}

beforeEach(() => {
  created = { actors: [], tokens: [] };
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.folders = [];
  globalThis.Folder = { create: vi.fn(async () => null) };
  globalThis.Roll = class { async evaluate() { this.total = 2; return this; } };
  globalThis.Actor = {
    createDocuments: vi.fn(async ([data]) => {
      created.actors.push(data);
      return [{ id: "vomitActor", ...data, getTokenDocument: async (over) => ({ toObject: () => ({ actorId: "vomitActor", ...over }) }), delete: vi.fn() }];
    }),
  };
});

describe("an NPC teleport (#1979)", () => {
  const JAUNT = "<p>The poracha teleports up to 40 feet to a location it can see.</p>\n<p>It can't use Jaunt again for [[/gmr 1d4 #Recharge Jaunt]]{1d4 rounds}.</p>";
  function jaunt(records) {
    const item = { id: "ab1", name: "Jaunt", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null, description: { value: JAUNT } }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
    const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], speed: 30 });
    const goblin = makeCombatant({ id: "gob", gx: 7, gy: 1, disposition: 1 });
    const combat = makeCombat(mover, [goblin], { picks: [{ type: "npcMove", slug: "jaunt", targetId: "gob" }], width: 16 });
    combat.turns = [mover, goblin];
    combat.scene.regions = [];
    const store = carryLoot(mover, records);
    return { mover, combat, store };
  }

  it("vomits the stolen items up on the destination square, once", async () => {
    const { mover, combat, store } = jaunt();
    await applyAgentDecision(combat, "npc", "npcMove:ab1:next-to:gob", "r");
    expect(mover.token.move).toHaveBeenLastCalledWith({ x: 6 * G, y: 1 * G, action: "displace" });
    expect(created.actors).toHaveLength(1);
    expect(created.actors[0].items.map((i) => i.name)).toEqual(["Gold Ring"]);
    expect(created.tokens[0]).toMatchObject({ x: mover.token.x, y: mover.token.y });
    expect(store.stolenItems).toBeUndefined();
  });

  it("a teleporting creature with nothing stolen drops nothing", async () => {
    const { combat } = jaunt(null);
    await applyAgentDecision(combat, "npc", "npcMove:ab1:next-to:gob", "r");
    expect(created.actors).toHaveLength(0);
  });
});

describe("Dimensional Ambush (#1979)", () => {
  it("vomits the stolen items up at the destination", async () => {
    installStrikeGlobals();
    globalThis.game.users = { activeGM: { isSelf: true } };
    globalThis.game.folders = [];
    const { setSpellRiderTable } = await import("../scripts/npc-spell-riders.mjs");
    const table = JSON.parse(readFileSync(new URL("../data/npc-spell-riders.json", import.meta.url), "utf8"));
    const fixture = JSON.parse(readFileSync(new URL("./fixtures/npc-spell-riders.json", import.meta.url), "utf8"));
    setSpellRiderTable(table.entries);
    const real = fixture.entries.find((e) => e.actor === "katpaskir").item;
    const claw = strike("claw");
    const item = ability({ name: "Dimensional Ambush", description: real.system.description.value, cost: 2 });
    item.system.rules = [{ domain: "damage", key: "RollOption", option: "power-attack", toggleable: true }, real.system.rules[1]];
    const { combat, npc } = ambushSetup({ item, strikes: [claw], opponents: [opponent("mid", 5, 1)], mapIncrement: 0, picks: [{ type: "npcStrike", slug: "dimensional-ambush", targetId: "mid" }] });
    npc.actor.spellcasting = { contents: [{ id: "e1", system: { prepared: { value: "innate" } }, spells: { contents: [{ id: "sp-t", slug: "translocate", rank: 5, system: { location: { heightenedLevel: 5 }, level: { value: 4 }, range: { value: "120 feet" } } }] }, statistic: { dc: { value: 40 }, check: { mod: 32 } }, cast: vi.fn(async () => {}) }] };
    npc.actor.toggleRollOption = vi.fn(async () => {});
    const store = carryLoot(npc);
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:mid", "r");
    expect(npc.token.move).toHaveBeenCalled();
    expect(created.actors).toHaveLength(1);
    expect(store.stolenItems).toBeUndefined();
  });
});

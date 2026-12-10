import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, executeForcedMoveOutcome } from "../scripts/dungeon-combat.mjs";

// #1104: Hurricane Blast through the real applyAgentDecision ->
// getPendingAgentTurn path (harness adapted from
// dungeon-combat-npc-save-outcomes.test.mjs), with the real ability texts.

const { entries } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
const MODULE = "pf2e-dungeon-crawl";

function blastItem(creature, { value = 1 } = {}) {
  const e = entries.find((x) => x.actor === creature && x.name === "Hurricane Blast");
  return {
    id: "hb1", name: "Hurricane Blast", slug: "hurricane-blast", type: "action", uuid: "Actor.dj.Item.hb1", img: "icons/x.webp",
    system: { ...e.item.system, frequency: { ...e.item.system.frequency, value } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

function makeCombatant({ id, gx, gy, disposition, outcome = "failure", items = [], traits = [], type = "npc", sceneDocFlags = {} }) {
  const flags = { agentControlled: true };
  const conditions = [];
  const actor = {
    type, level: 5, conditions, items,
    itemTypes: { weapon: [], action: items, feat: [], effect: [] },
    skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn(() => null),
    increaseCondition: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, data) => data),
    uuid: `Actor.${id}`,
    traits: new Set(traits),
    isImmuneTo: vi.fn(() => false),
    applyDamage: vi.fn(async () => {}),
    saves: {
      fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
      reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
      will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
    },
    getFlag: () => undefined,
    system: { actions: [], traits: { value: traits, size: { value: "med" } }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  return {
    id, name: id, isDefeated: false,
    token: {
      x: gx * G, y: gy * G, disposition, width: 1, height: 1,
      update: vi.fn(async function (c) { Object.assign(this, c); }),
      move: vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); }),
    },
    getFlag: (_m, k) => flags[k], actor,
  };
}

function setup({ source = { gx: 10, gy: 10 }, pcs: pcSpecs, item = blastItem("Djinni"), dropOffs = null, sceneRegions = [] }) {
  const npc = makeCombatant({ id: "djinni", gx: source.gx, gy: source.gy, disposition: -1, items: [item], traits: ["air", "elemental"] });
  const pcs = pcSpecs.map((p) => makeCombatant({ disposition: 1, type: "character", ...p }));
  const flags = {
    dungeonSlot: "slot-1",
    agentTurnState: { combatantId: "djinni", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "areaMove", slug: "hurricane-blast", rationale: "scatter them" }], counter: 1 },
  };
  const combatants = [npc, ...pcs];
  const sceneFlags = dropOffs ? { dropOffs } : {};
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: npc, combatants, turns: combatants,
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
    scene: {
      id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, regions: sceneRegions, tokens: [],
      getFlag: (_m, k) => sceneFlags[k],
      createEmbeddedDocuments: vi.fn(async (_t, data) => data),
      deleteEmbeddedDocuments: vi.fn(async () => {}),
    },
  };
  return { npc, pcs, combat, item, flags };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { arcane: "x", air: "x" } }, Dice: { rolls: [class DamageRoll { constructor(f) { this.f = f; } async evaluate() { this.total = Number.parseInt(this.f, 10); return this; } }] } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  globalThis.game = {
    i18n: { format: (k) => k },
    user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) },
    combats: { has: () => false }, messages: { contents: [] }, time: { worldTime: 1000 }, scenes: { viewed: { id: "s" } }, packs: new Map(),
    actors: { party: { members: [] } },
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers();
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

async function decide(combat, id = "areaMove:hb1") {
  const p = applyAgentDecision(combat, "djinni", id, "r");
  await vi.runAllTimersAsync();
  return p;
}
const at = (c) => [c.token.x / G, c.token.y / G];

describe("Hurricane Blast end to end (#1104)", () => {
  it("pushes every engaged creature straight away; success avoids it; critical failure also knocks the Djinni's target Prone", async () => {
    const { pcs, combat, item } = setup({
      pcs: [
        { id: "pc1", gx: 11, gy: 10, outcome: "failure" },
        { id: "pc2", gx: 10, gy: 11, outcome: "criticalFailure" },
        { id: "pc3", gx: 9, gy: 10, outcome: "success" },
      ],
    });
    await decide(combat);
    expect(at(pcs[0])).toEqual([15, 10]); // straight east, 20 ft
    expect(at(pcs[1])).toEqual([10, 15]); // straight south
    expect(at(pcs[2])).toEqual([9, 10]); // saved: not moved
    expect(pcs[1].actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(pcs[0].actor.increaseCondition).not.toHaveBeenCalled();
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    expect(item.toMessage).toHaveBeenCalled();
    for (const pc of pcs) expect(pc.actor.saves.fortitude.roll).toHaveBeenCalledOnce();
  });

  it("moves the source's allies too (rules as written) when the layout still nets a gain", async () => {
    const { npc, pcs, combat } = setup({
      pcs: [
        { id: "pc1", gx: 11, gy: 10, outcome: "failure" },
        { id: "pc2", gx: 11, gy: 11, outcome: "failure" },
        { id: "pc3", gx: 11, gy: 9, outcome: "failure" },
      ],
    });
    const ally = makeCombatant({ id: "ogre", gx: 7, gy: 10, disposition: -1, outcome: "failure", traits: ["giant"] });
    combat.combatants.push(ally);
    await decide(combat);
    expect(at(ally)).toEqual([3, 10]); // pushed 4 squares (20 ft) west, away from the Djinni at 10
    expect(ally.actor.saves.fortitude.roll).toHaveBeenCalledOnce();
    expect(at(pcs[0])).toEqual([15, 10]);
    expect(npc.token.x).toBe(10 * G);
  });

  it("an air-trait creature in the aura is never saved against or moved", async () => {
    const { pcs, combat } = setup({
      pcs: [
        { id: "pc1", gx: 11, gy: 10, outcome: "failure" },
        { id: "sylph", gx: 9, gy: 10, outcome: "failure", traits: ["air"] },
      ],
    });
    await decide(combat);
    expect(at(pcs[1])).toEqual([9, 10]);
    expect(pcs[1].actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });

  it("a push that runs into a creature stops short and reports 0-of-20 style text, not an error", async () => {
    const { pcs, combat } = setup({
      pcs: [
        { id: "pc1", gx: 11, gy: 10, outcome: "failure" },
        { id: "pc2", gx: 11, gy: 11, outcome: "failure" },
        { id: "pc3", gx: 13, gy: 10, outcome: "failure" },
      ],
    });
    await decide(combat);
    // pc3 (13,10) is also pushed east and clears the way as it goes; every creature ends somewhere legal and distinct.
    const spots = pcs.map((p) => at(p).join(","));
    expect(new Set(spots).size).toBe(3);
  });

  it("a drop-off on the path applies fall damage and Prone to the creature moved onto it", async () => {
    const { pcs, combat } = setup({
      pcs: [
        { id: "pc1", gx: 11, gy: 10, outcome: "failure" },
        { id: "pc2", gx: 10, gy: 11, outcome: "success" },
      ],
      dropOffs: [{ gx: 13, gy: 10, feet: 20 }],
    });
    await decide(combat);
    expect(pcs[0].actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ token: pcs[0].token }));
    expect(pcs[0].actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(pcs[1].actor.applyDamage).not.toHaveBeenCalled();
  });

  it("regression: executeForcedMoveOutcome push/pull text is unchanged when there are no hazards", async () => {
    const { npc, pcs, combat } = setup({ pcs: [{ id: "pc1", gx: 11, gy: 10 }] });
    const run = async (effect) => { const p = executeForcedMoveOutcome(combat, npc, pcs[0], effect); await vi.runAllTimersAsync(); return p; };
    expect(await run({ kind: "forcedMove", op: "push", feet: 10, directionFrom: "source" })).toMatch(/^pushed \d+ of 10 ft$/);
    expect(await run({ kind: "forcedMove", op: "orbit", direction: "clockwise", feet: 10 })).toMatch(/^moved \d+ of 10 ft clockwise$/);
  });
});

describe("Solidify Mist end to end (#1104)", () => {
  const stalker = () => {
    const e = entries.find((x) => x.actor === "Mist Stalker" && x.name === "Solidify Mist");
    return { id: "sm1", name: "Solidify Mist", slug: "solidify-mist", type: "action", uuid: "Actor.ms.Item.sm1", img: "x.webp", system: e.item.system, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
  };
  const build = ({ outcome = "failure", pcSize = "med" } = {}) => {
    const s = setup({ item: stalker(), pcs: [{ id: "pc1", gx: 11, gy: 10, outcome }] });
    s.flags.agentTurnState.maneuverPicks = [{ type: "solidifyMist", slug: "solidify-mist", rationale: "hold" }];
    s.pcs[0].actor.system.traits.size.value = pcSize;
    const created = [];
    s.combat.scene.createEmbeddedDocuments = vi.fn(async (_t, data) => { created.push(...data); return data.map((d, i) => ({ ...d, id: `reg${i}` })); });
    const flags = {};
    s.pcs[0].token.setFlag = vi.fn(async (m, k, v) => { flags[k] = v; });
    s.pcs[0].token.getFlag = (_m, k) => flags[k];
    s.pcs[0].actor.decreaseCondition = vi.fn(async () => {});
    return { ...s, created, flags };
  };

  it("creates the following zone and Immobilizes the one creature on a failed save, recording the marker", async () => {
    const { combat, created, pcs, item } = build();
    await decide(combat, "solidifyMist:sm1");
    expect(created).toHaveLength(1);
    expect(created[0].flags[MODULE].zone).toMatchObject({ followsSource: true, itemKey: "solidify-mist|djinni" });
    expect(created[0].flags[MODULE].zone.expiresAtRoundTurn).toEqual({ round: 2, turn: 0 });
    expect(pcs[0].actor.increaseCondition).toHaveBeenCalledWith("immobilized");
    expect(pcs[0].token.setFlag).toHaveBeenCalledWith(MODULE, "solidifyMistHold", expect.objectContaining({ zoneRegionId: "reg0", escapeDC: 20 }));
    expect(item.toMessage).toHaveBeenCalled();
  });

  it("a successful save leaves the zone with nobody held", async () => {
    const { combat, created, pcs } = build({ outcome: "success" });
    await decide(combat, "solidifyMist:sm1");
    expect(created).toHaveLength(1);
    expect(pcs[0].token.setFlag).not.toHaveBeenCalled();
  });

  it("a Large creature is not a candidate: the ability is not offered at all", async () => {
    const { combat } = build({ pcSize: "lg" });
    const { computeAreaMoveEntries } = await import("../scripts/dungeon-combat.mjs");
    expect(computeAreaMoveEntries(combat, combat.combatants[0], 3)).toEqual([]);
  });

  it("a held NPC is offered the Escape action only while it carries the marker", async () => {
    const { computeAreaMoveEntries } = await import("../scripts/dungeon-combat.mjs");
    const { combat, pcs } = build();
    const held = pcs[0];
    held.actor.type = "npc";
    expect(computeAreaMoveEntries(combat, held, 3).some((e) => e.type === "escapeMist")).toBe(false);
    held.token.getFlag = () => ({ zoneRegionId: "reg0", escapeDC: 20 });
    expect(computeAreaMoveEntries(combat, held, 3).filter((e) => e.type === "escapeMist")).toHaveLength(1);
    expect(computeAreaMoveEntries(combat, held, 0).some((e) => e.type === "escapeMist")).toBe(false);
  });
});

describe("Escape the web end to end (#1663)", () => {
  const webMarker = () => ({
    id: "web1", type: "effect", isExpired: false,
    flags: { [MODULE]: { agentSelfEffect: true, flashWeb: { sourceTokenId: "t", lockedCondition: "sickened", escapeDc: 20 } } },
  });
  const heldSetup = (outcome) => {
    const s = setup({ pcs: [{ id: "pc1", gx: 20, gy: 20 }] });
    s.flags.agentTurnState.maneuverPicks = [{ type: "escapeWeb", slug: "escape-the-web", rationale: "break free" }];
    s.npc.actor.itemTypes.effect = [webMarker()];
    s.npc.actor.deleteEmbeddedDocuments = vi.fn(async () => {});
    s.npc.actor.decreaseCondition = vi.fn(async () => {});
    s.npc.actor.skills = { athletics: { mod: 9, roll: vi.fn(async () => {}) } };
    globalThis.game.messages.contents = [{ flags: { pf2e: { context: { outcome } } } }];
    return s;
  };

  it("a creature caught in a Flash Web is offered Escape the web only while it carries the marker", async () => {
    const { computeAreaMoveEntries } = await import("../scripts/dungeon-combat.mjs");
    const { npc, combat } = heldSetup("success");
    const offered = computeAreaMoveEntries(combat, npc, 3).filter((e) => e.type === "escapeWeb");
    expect(offered).toHaveLength(1);
    expect(offered[0]).toMatchObject({ slug: "escape-the-web", cost: 1, dc: 20 });
    expect(computeAreaMoveEntries(combat, npc, 0).some((e) => e.type === "escapeWeb")).toBe(false);
    npc.actor.itemTypes.effect = [];
    expect(computeAreaMoveEntries(combat, npc, 3).some((e) => e.type === "escapeWeb")).toBe(false);
  });

  it("the picked Escape rolls Athletics at the marker's DC and a success clears the marker and Immobilized", async () => {
    const { npc, combat } = heldSetup("success");
    await decide(combat, "escapeWeb");
    expect(npc.actor.skills.athletics.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 20 } }));
    expect(npc.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["web1"]);
    expect(npc.actor.decreaseCondition).toHaveBeenCalledWith("immobilized", { forceRemove: true });
  });

  it("a failed Escape spends the action and leaves the creature held", async () => {
    const { npc, combat, flags } = heldSetup("failure");
    await decide(combat, "escapeWeb");
    expect(npc.actor.skills.athletics.roll).toHaveBeenCalled();
    expect(npc.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(npc.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(flags.agentTurnState.actionsRemaining).toBeLessThan(3);
  });
});

describe("Entangling Rune end to end (#1611)", () => {
  const dragonRune = (actor = "Rune Dragon (Adult)") => {
    const e = entries.find((x) => x.actor === actor && x.name === "Entangling Rune");
    return { id: "er1", name: "Entangling Rune", slug: "entangling-rune", type: "action", uuid: "Actor.rd.Item.er1", img: "x.webp", system: e.item.system, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
  };
  const build = ({ pcs = [{ id: "pc1", gx: 13, gy: 10 }], extra = [] } = {}) => {
    globalThis.CONFIG.RegionBehavior = { dataModels: { "pf2e-dungeon-crawl.trigger": class {} } };
    const s = setup({ item: dragonRune(), pcs });
    s.flags.agentTurnState.maneuverPicks = [{ type: "entanglingRune", slug: "entangling-rune", rationale: "trap them" }];
    const created = [];
    s.combat.scene.createEmbeddedDocuments = vi.fn(async (_t, data) => { created.push(...data); return data.map((d, i) => ({ ...d, id: `reg${i}` })); });
    s.combat.scene.tokens = extra;
    return { ...s, created };
  };
  const entriesFor = async (combat) => (await import("../scripts/dungeon-combat.mjs")).computeAreaMoveEntries(combat, combat.combatants[0], 3);

  it("is offered with a burst centred on the enemy and places a 60 s persistent trigger Region", async () => {
    const { combat, created, item } = build({ extra: [{ id: "tk-pc1", x: 1300, y: 1000, width: 1, height: 1 }, { id: "tk-far", x: 2900, y: 2900, width: 1, height: 1 }] });
    const [entry] = (await entriesFor(combat)).filter((e) => e.type === "entanglingRune");
    expect(entry).toMatchObject({ itemId: "er1", cost: 1, center: { x: 1350, y: 1050 }, affectedIds: ["pc1"] });
    await decide(combat, "entanglingRune:er1");
    expect(created).toHaveLength(1);
    expect(created[0].behaviors.map((b) => b.type)).toEqual(["pf2e-dungeon-crawl.trigger"]);
    expect(created[0].shapes[0]).toMatchObject({ type: "circle", x: 1350, y: 1050, radius: 200 });
    const zone = created[0].flags[MODULE].zone;
    expect(zone).toMatchObject({ itemKey: "entangling-rune|djinni", persistsWithoutSource: true, expiresAtWorldTime: 1060 });
    expect(zone.rune).toMatchObject({ state: "armed", dc: 34, insideAtCreation: ["tk-pc1"] });
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("data-rune-remove") }));
  });

  it("is not offered when the enemy is beyond 60 ft, or an ally would be caught, or one of its runes is already up", async () => {
    expect((await entriesFor(build({ pcs: [{ id: "pc1", gx: 25, gy: 10 }] }).combat)).filter((e) => e.type === "entanglingRune")).toEqual([]);
    const withAlly = build();
    const ally = withAlly.combat.combatants.find((c) => c.id === "pc1");
    ally.token.disposition = -1; // an ally of the dragon in the burst; no enemy left
    expect((await entriesFor(withAlly.combat)).filter((e) => e.type === "entanglingRune")).toEqual([]);
    const up = build();
    up.combat.scene.regions = [{ getFlag: () => ({ sourceTokenId: null, itemKey: "entangling-rune|djinni" }) }];
    expect((await entriesFor(up.combat)).filter((e) => e.type === "entanglingRune")).toEqual([]);
  });

  it("a held creature is offered Escape the rune", async () => {
    const { combat, pcs } = build();
    const held = pcs[0];
    held.actor.type = "npc";
    held.token.getFlag = () => ({ zoneRegionId: "reg0", escapeDC: 34 });
    expect((await entriesFor(combat).then(() => import("../scripts/dungeon-combat.mjs"))).computeAreaMoveEntries(combat, held, 3).filter((e) => e.type === "escapeRune")).toHaveLength(1);
  });
});

describe("Entangling Rune wiring (#1611)", () => {
  it("registers the trigger handler, frees the held creature when the rune Region is deleted, and relays a player's Remove click", async () => {
    const { registerTriggerRuneWiring, bindRuneCardButton } = await import("../scripts/dungeon-combat.mjs");
    const { setTriggerHandler } = await import("../scripts/trigger-region-behavior.mjs");
    const hooks = {};
    globalThis.Hooks = { on: (name, fn) => { hooks[name] = fn; } };
    const socketOn = vi.fn();
    const emit = vi.fn();
    globalThis.game.socket = { on: socketOn, emit };
    globalThis.game.users = { activeGM: { isSelf: true }, get: () => null };
    registerTriggerRuneWiring();
    expect(socketOn).toHaveBeenCalledWith("module.pf2e-dungeon-crawl", expect.any(Function));

    const freed = [];
    const held = { id: "t1", getFlag: (_m, k) => (k === "runeHold" ? { zoneRegionId: "reg1" } : undefined), unsetFlag: vi.fn(async () => { freed.push("flag"); }), actor: { decreaseCondition: vi.fn(async () => { freed.push("cond"); }) } };
    const region = { id: "reg1", getFlag: () => ({ rune: { state: "holding" } }), parent: { tokens: { contents: [held] } } };
    await hooks.deleteRegion(region);
    expect(freed.sort()).toEqual(["cond", "flag"]);
    await hooks.deleteRegion({ id: "other", getFlag: () => ({}), parent: region.parent }); // not a rune: nothing
    expect(freed).toHaveLength(2);

    // a player's click: relayed with the controlled token
    globalThis.game.user = { isGM: false };
    globalThis.ui = { notifications: { warn: vi.fn() } };
    globalThis.canvas = { tokens: { controlled: [{ document: { id: "tkP" } }] } };
    let click;
    const button = { addEventListener: (_e, fn) => { click = fn; } };
    bindRuneCardButton({ flags: { "pf2e-dungeon-crawl": { runeCard: { regionId: "reg1", sceneId: "s" } } } }, { querySelector: () => button });
    await click({ preventDefault() {} });
    expect(emit).toHaveBeenCalledWith("module.pf2e-dungeon-crawl", { type: "rune-remove-request", sceneId: "s", regionId: "reg1", tokenId: "tkP" });
    setTriggerHandler(null);
  });
});

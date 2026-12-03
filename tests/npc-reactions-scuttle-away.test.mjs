import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { REACTION_DEFS, REACTION_TRIGGERS, reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { subjectMatches } from "../scripts/npc-reactions-death.mjs";
import { executeScuttleAway } from "../scripts/npc-reactions-other-death.mjs";
import { resetChariotDetectorState, CHARIOT_DESTROYED_FLAG } from "../scripts/ostovite-chariot.mjs";
import {
  collectOtherDeathReactionOptions,
  emitChariotDestroyed,
  handleOstoviteActorPreUpdate,
  handleOstoviteActorUpdate,
  applyDefeatIfReducedToZero,
} from "../scripts/dungeon-combat.mjs";

const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/ostovite-chariot.json");
const riderTable = load("data/ostovite-rider-targeting.json");
const fixture = load("tests/fixtures/ostovite-monster-core-2.json");
const realItem = (name) => structuredClone(fixture.items.find((i) => i.name === name));

let log;
let combatSeq = 0;

function installGlobals() {
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s), randomID: () => "rid" } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      log.push(`chat:${data.content}`);
      return { id: `m${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (k) => k },
    messages: { contents: [] },
    combats: { contents: [], find(fn) { return this.contents.find(fn); }, filter(fn) { return this.contents.filter(fn); }, get(id) { return this.contents.find((c) => c.id === id) ?? null; }, has(id) { return this.contents.some((c) => c.id === id); } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    combat: { round: 1, turn: 0 },
    time: { worldTime: 100 },
  };
}

function ostoviteCombatant({ id = "osto", cell = { gx: 5, gy: 5 }, withReaction = true, agentControlled = true, hp = 20 } = {}) {
  const flagStore = {};
  const items = [{ id: "chariot", name: "Bone Chariot", type: "action", slug: "bone-chariot", flags: {}, system: { description: realItem("Bone Chariot").system.description, rules: realItem("Bone Chariot").system.rules }, getFlag: () => undefined, setFlag: async () => {}, update: async () => {} }];
  if (withReaction) {
    const sa = realItem("Scuttle Away");
    items.push({ id: "sa", name: "Scuttle Away", type: "action", slug: "scuttle-away", system: { actionType: sa.system.actionType, description: sa.system.description, rules: [] } });
  }
  const token = {
    id: `${id}-token`,
    x: cell.gx * GRID,
    y: cell.gy * GRID,
    width: 1,
    height: 1,
    disposition: -1,
    texture: { src: "x.webp" },
    linkToActorSize: true,
    update: async (d) => { log.push(`token.update:${JSON.stringify(d)}`); },
    move: async function (c) { log.push(`move:${c.x / GRID},${c.y / GRID}`); this.x = c.x; this.y = c.y; },
  };
  const actor = {
    id: `${id}-actor`,
    name: "Ostovite",
    slug: "ostovite",
    type: "npc",
    items,
    system: { attributes: { hp: { value: hp, max: 30 } }, movement: { speeds: { land: { value: 25 } } }, traits: { value: ["fiend", "unholy"] } },
    getFlag: (_m, k) => flagStore[k],
    setFlag: async (_m, k, v) => { flagStore[k] = v; log.push(`actor.setFlag:${k}`); },
    toggleRollOption: async (...a) => { log.push(`toggle:${a.join(",")}`); return false; },
    createEmbeddedDocuments: async (_t, docs) => { log.push("effect"); return docs; },
    flagStore,
  };
  return {
    id,
    name: "Ostovite",
    actorId: actor.id,
    isDefeated: false,
    actor,
    token,
    getFlag: (_m, k) => (k === "agentControlled" ? agentControlled : undefined),
  };
}

function heroCombatant({ cell = { gx: 4, gy: 5 } } = {}) {
  return {
    id: "hero",
    name: "Hero",
    actorId: "pc-actor",
    isDefeated: false,
    actor: { id: "pc-actor", type: "character", items: [], system: { attributes: { hp: { value: 30 } } } },
    token: { id: "hero-token", x: cell.gx * GRID, y: cell.gy * GRID, width: 1, height: 1, disposition: 1 },
    getFlag: () => undefined,
  };
}

function makeCombat(combatants, { width = 2000, height = 2000, round = 1 } = {}) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `combat${++combatSeq}`,
    round,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    scene: { id: "scene1", width, height, grid: { size: GRID, distance: 5 }, tokens: [], walls: { contents: [] }, regions: [] },
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; if (k === "reactionUsed") log.push("reactionUsed"); },
    flags,
  };
  for (const c of combatants) c.parent = combat;
  game.combats.contents.push(combat);
  return combat;
}

beforeEach(() => {
  log = [];
  resetChariotDetectorState();
  installGlobals();
});

describe("the Scuttle Away registry row (#1156)", () => {
  it("is a self-subject chariotDestroyed row that matches the real item name", () => {
    const row = REACTION_DEFS.find((d) => d.id === "scuttle-away");
    expect(row).toBeTruthy();
    expect(row.match.test("Scuttle Away")).toBe(true);
    expect(row.triggers).toEqual(["chariotDestroyed"]);
    expect(row.kind).toBe("scuttleAway");
    expect(row.subject).toEqual({ relation: "self" });
    expect(REACTION_TRIGGERS).toContain("chariotDestroyed");
  });
  it("the real pack item is found by reactionItemsFor", () => {
    const c = ostoviteCombatant();
    expect(reactionItemsFor(c.actor).map((f) => f.def.id)).toContain("scuttle-away");
  });
  it("subjectMatches: self matches only the reactor itself", () => {
    const facts = { sameSide: true, subjectAlive: true, squares: 0, distanceFt: 0, canSee: true, canSense: true };
    expect(subjectMatches({ relation: "self" }, { ...facts, isSelf: true })).toBe(true);
    expect(subjectMatches({ relation: "self" }, { ...facts, isSelf: false })).toBe(false);
    // the other relations are unchanged
    expect(subjectMatches({ relation: "ally" }, { ...facts, isSelf: false })).toBe(true);
    expect(subjectMatches({ relation: "any", within: "adjacent" }, { ...facts, squares: 3 })).toBe(false);
  });
});

describe("collectOtherDeathReactionOptions for chariotDestroyed", () => {
  it("offers Scuttle Away to the agent-controlled ostovite itself, once per round", () => {
    const osto = ostoviteCombatant();
    const combat = makeCombat([osto, heroCombatant()]);
    const options = collectOtherDeathReactionOptions(combat, osto, "chariotDestroyed");
    expect(options).toHaveLength(1);
    expect(options[0].reactor).toBe(osto);
    expect(options[0].def.id).toBe("scuttle-away");
    combat.flags.reactionUsed = { osto: 1 };
    expect(collectOtherDeathReactionOptions(combat, osto, "chariotDestroyed")).toEqual([]);
  });
  it("is not offered to a non-agent, to an actor without the item, or to a defeated one", () => {
    const hero = heroCombatant();
    const a = ostoviteCombatant({ agentControlled: false });
    expect(collectOtherDeathReactionOptions(makeCombat([a, hero]), a, "chariotDestroyed")).toEqual([]);
    const b = ostoviteCombatant({ withReaction: false });
    expect(collectOtherDeathReactionOptions(makeCombat([b, hero]), b, "chariotDestroyed")).toEqual([]);
    const c = ostoviteCombatant();
    c.isDefeated = true;
    expect(collectOtherDeathReactionOptions(makeCombat([c, hero]), c, "chariotDestroyed")).toEqual([]);
  });
  it("is never offered to anyone else (a bystander ally with the item is not the subject)", () => {
    const osto = ostoviteCombatant();
    const other = ostoviteCombatant({ id: "other", cell: { gx: 8, gy: 8 } });
    const combat = makeCombat([osto, other]);
    const options = collectOtherDeathReactionOptions(combat, osto, "chariotDestroyed");
    expect(options.map((o) => o.reactor.id)).toEqual(["osto"]);
  });
  it("regression: the #1019 triggers still skip the subject itself", () => {
    const osto = ostoviteCombatant();
    const combat = makeCombat([osto, heroCombatant()]);
    expect(collectOtherDeathReactionOptions(combat, osto, "died")).toEqual([]);
    expect(collectOtherDeathReactionOptions(combat, osto, "reducedToZero")).toEqual([]);
  });
});

describe("executeScuttleAway", () => {
  const reactor = { id: "r", name: "Ostovite" };
  it("moves along the planned route and announces it", async () => {
    const plan = { cell: { gx: 9, gy: 5 }, mode: "stride", steps: [{ gx: 6, gy: 5 }, { gx: 9, gy: 5 }], score: 6 };
    const deps = { planScuttle: vi.fn(() => plan), walk: vi.fn(async () => {}), announce: vi.fn(async () => {}) };
    const result = await executeScuttleAway({ combat: {}, reactor }, deps);
    expect(result).toMatchObject({ performed: true, moved: true, mode: "stride", cell: { gx: 9, gy: 5 } });
    expect(deps.walk).toHaveBeenCalledWith({}, reactor, plan);
    expect(deps.announce).toHaveBeenCalledWith(reactor, "moved");
  });
  it("with no legal cell spends the reaction without moving and announces it", async () => {
    const deps = { planScuttle: () => null, walk: vi.fn(), announce: vi.fn(async () => {}) };
    const result = await executeScuttleAway({ combat: {}, reactor }, deps);
    expect(result).toMatchObject({ performed: true, moved: false });
    expect(deps.walk).not.toHaveBeenCalled();
    expect(deps.announce).toHaveBeenCalledWith(reactor, "blocked");
  });
  it("a failing plan or walk is contained", async () => {
    const boom = { planScuttle: () => { throw new Error("x"); }, walk: vi.fn(), announce: vi.fn(async () => {}) };
    await expect(executeScuttleAway({ combat: {}, reactor }, boom)).resolves.toMatchObject({ moved: false });
    const walkFails = { planScuttle: () => ({ cell: { gx: 1, gy: 1 }, mode: "step", steps: [{ gx: 1, gy: 1 }] }), walk: async () => { throw new Error("y"); }, announce: vi.fn(async () => {}) };
    await expect(executeScuttleAway({ combat: {}, reactor }, walkFails)).resolves.toMatchObject({ moved: false });
  });
});

describe("emitChariotDestroyed (the chariotDestroyed trigger)", () => {
  const info = (osto, combat, lethal = false) => ({ actor: osto.actor, token: osto.token, combat, cause: "belowHalf", lethal });

  it("strides away from the opponent, marking the reaction used BEFORE the move", async () => {
    const osto = ostoviteCombatant();
    const combat = makeCombat([osto, heroCombatant()]);
    await emitChariotDestroyed(info(osto, combat));
    const used = log.indexOf("reactionUsed");
    const moved = log.findIndex((l) => l.startsWith("move:"));
    expect(used).toBeGreaterThan(-1);
    expect(moved).toBeGreaterThan(used);
    expect(combat.flags.reactionUsed).toEqual({ osto: 1 });
    // the hero is west of the ostovite: it Strides the full five squares east
    // (ties on score break to the lowest row, so the exact row is the NE corner)
    expect(osto.token.x).toBe(10 * GRID);
    expect(Math.abs(osto.token.y - 5 * GRID)).toBeLessThanOrEqual(5 * GRID);
    expect(ChatMessage.calls.some((c) => c.content.includes("PF2EDC.Ostovite.Scuttles"))).toBe(true);
  });

  it("takes only a Step when a Stride does not beat it by the margin", async () => {
    // east edge of a 7-column board, hero two squares west: strides gain just 1
    const osto = ostoviteCombatant({ cell: { gx: 6, gy: 3 } });
    const combat = makeCombat([osto, heroCombatant({ cell: { gx: 4, gy: 3 } })], { width: 700, height: 700 });
    await emitChariotDestroyed(info(osto, combat));
    expect(log.filter((l) => l.startsWith("move:"))).toEqual(["move:6,2"]);
  });

  it("is deterministic: the same board picks the same cell", async () => {
    const run = async () => {
      log = [];
      const osto = ostoviteCombatant({ cell: { gx: 6, gy: 3 } });
      const combat = makeCombat([osto, heroCombatant({ cell: { gx: 4, gy: 3 } })], { width: 700, height: 700 });
      await emitChariotDestroyed(info(osto, combat));
      return log.filter((l) => l.startsWith("move:"));
    };
    expect(await run()).toEqual(await run());
  });

  it("with no legal cell spends the reaction without moving and announces it", async () => {
    const osto = ostoviteCombatant({ cell: { gx: 0, gy: 0 } });
    const combat = makeCombat([osto, heroCombatant({ cell: { gx: 0, gy: 0 } })], { width: 100, height: 100 });
    // a one-square board: nothing to move to
    await emitChariotDestroyed(info(osto, combat));
    expect(combat.flags.reactionUsed).toEqual({ osto: 1 });
    expect(log.some((l) => l.startsWith("move:"))).toBe(false);
    expect(ChatMessage.calls.some((c) => c.content.includes("PF2EDC.Ostovite.ScuttleBlocked"))).toBe(true);
  });

  it("offers nothing for a lethal hit (a defeated creature cannot move)", async () => {
    const osto = ostoviteCombatant({ hp: 0 });
    const combat = makeCombat([osto, heroCombatant()]);
    await emitChariotDestroyed(info(osto, combat, true));
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(log).toEqual([]);
  });

  it("offers nothing without a combat, a non-agent ostovite, or on a second emission in a round", async () => {
    const osto = ostoviteCombatant();
    await expect(emitChariotDestroyed(info(osto, null))).resolves.toBeUndefined();
    const npcOnly = ostoviteCombatant({ agentControlled: false });
    const combat = makeCombat([npcOnly, heroCombatant()]);
    await emitChariotDestroyed(info(npcOnly, combat));
    expect(combat.flags.reactionUsed).toBeUndefined();
    const again = ostoviteCombatant({ id: "o2" });
    const c2 = makeCombat([again, heroCombatant()]);
    await emitChariotDestroyed(info(again, c2));
    const moves = log.filter((l) => l.startsWith("move:")).length;
    await emitChariotDestroyed(info(again, c2));
    expect(log.filter((l) => l.startsWith("move:")).length).toBe(moves);
  });

  it("a throw before the reaction is marked leaves it unused", async () => {
    const osto = ostoviteCombatant();
    const combat = makeCombat([osto, heroCombatant()]);
    // an unreadable reactor token is caught by the collector: nothing marked, nothing thrown
    osto.token = undefined;
    await expect(emitChariotDestroyed({ actor: osto.actor, token: null, combat, cause: "belowHalf", lethal: false })).resolves.toBeUndefined();
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
});

describe("end to end through the hook handlers", () => {
  const damage = async (osto, before, after) => {
    const options = {};
    const changes = { system: { attributes: { hp: { value: after } } } };
    osto.actor.system.attributes.hp.value = before;
    handleOstoviteActorPreUpdate(osto.actor, changes, options);
    osto.actor.system.attributes.hp.value = after;
    await handleOstoviteActorUpdate(osto.actor, changes, options, { table, riderTable });
  };

  it("a below-half hit destroys the chariot, then Scuttle Away moves the ostovite (once)", async () => {
    const osto = ostoviteCombatant();
    const combat = makeCombat([osto, heroCombatant()]);
    await damage(osto, 20, 12);
    expect(osto.actor.flagStore[CHARIOT_DESTROYED_FLAG]).toMatchObject({ cause: "belowHalf" });
    const marker = log.indexOf(`actor.setFlag:${CHARIOT_DESTROYED_FLAG}`);
    expect(marker).toBeGreaterThan(-1);
    expect(log.findIndex((l) => l.startsWith("move:"))).toBeGreaterThan(marker);
    expect(combat.flags.reactionUsed).toEqual({ osto: 1 });
    // a second hit changes nothing more
    const moves = log.filter((l) => l.startsWith("move:")).length;
    await damage(osto, 12, 6);
    expect(log.filter((l) => l.startsWith("move:")).length).toBe(moves);
  });

  it("a lethal hit records the destroyed chariot, offers no Scuttle Away, then defeats it", async () => {
    const osto = ostoviteCombatant();
    const combat = makeCombat([osto, heroCombatant()]);
    osto.toggleDefeated = async () => { log.push("defeat"); osto.isDefeated = true; };
    const done = damage(osto, 20, 0);
    const defeat = applyDefeatIfReducedToZero(osto);
    await Promise.all([done, defeat]);
    expect(osto.actor.flagStore[CHARIOT_DESTROYED_FLAG]).toBeTruthy();
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(log.some((l) => l.startsWith("move:"))).toBe(false);
    expect(log.indexOf(`actor.setFlag:${CHARIOT_DESTROYED_FLAG}`)).toBeLessThan(log.indexOf("defeat"));
  });

  it("a non-ostovite taking the same damage is untouched", async () => {
    const goblin = ostoviteCombatant({ id: "gob" });
    goblin.actor.slug = "goblin";
    goblin.actor.name = "Goblin";
    goblin.actor.items = [];
    const combat = makeCombat([goblin, heroCombatant()]);
    await damage(goblin, 20, 5);
    expect(log).toEqual([]);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("an ostovite whose Bone Chariot text drifted is untouched", async () => {
    const osto = ostoviteCombatant();
    osto.actor.items[0].system.description = { value: "<p>drifted</p>" };
    const combat = makeCombat([osto, heroCombatant()]);
    await damage(osto, 20, 5);
    expect(log).toEqual([]);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
});

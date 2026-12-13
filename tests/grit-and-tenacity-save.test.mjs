// #2289: Grit and Tenacity through the module-owned save path (rollSaveWithReactions) and the collector, on a character reactor.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import {
  rollSaveWithReactions,
  collectSaveReactionOptions,
  getReactionUsed,
} from "../scripts/dungeon-combat.mjs";

const MODULE = "pf2e-dungeon-crawl";
const REAL = JSON.parse(readFileSync(new URL("./fixtures/grit-and-tenacity-real.json", import.meta.url), "utf8"));

const GRID = 100;
let settings;
let idCounter;
let combatCounter = 0;
let messageCounter = 0;

let worldTime = 7359;
class FakeModifier {
  constructor(data) {
    Object.assign(this, data);
  }
}

function installStubs({ gmLess = true } = {}) {
  idCounter = 0;
  settings = { movementStepDelayMs: 0, agentServiceUrl: "", agentServiceApiKey: "", dungeonRuns: gmLess ? { scene1: { hostUserId: "player1" } } : {} };
  globalThis.foundry = { utils: { randomID: () => `rid${++idCounter}` } };
  globalThis.Roll = class {
    async evaluate() {
      this.total = 2;
      return this;
    }
  };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: `chat${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => settings[key] },
    time: { get worldTime() { return worldTime; } },
    pf2e: { Modifier: FakeModifier },
  };
}

const d20 = (face) => ({ dice: [{ faces: 20, results: [{ result: face, active: true }] }] });

/** A save statistic that rolls the next scripted `{ outcome, total, natural }`
 * and posts the matching chat message, recording every roll() argument. */
function saveStat(script) {
  const calls = [];
  return {
    calls,
    roll: async (args) => {
      calls.push(args);
      const next = script.shift() ?? { outcome: "success", total: 20, natural: 10 };
      game.messages.contents.push({
        id: `save${game.messages.contents.length}`,
        flags: { pf2e: { context: { type: "saving-throw", outcome: next.outcome } } },
        rolls: [{ total: next.total, ...d20(next.natural) }],
      });
      return { total: next.total, ...d20(next.natural), degreeOfSuccess: ["criticalFailure", "failure", "success", "criticalSuccess"].indexOf(next.outcome) };
    },
  };
}

function reactionItem(name, { frequency = null, description = "", type = "action", refillAt = undefined } = {}) {
  const item = {
    id: `i-${name}`,
    type,
    name,
    updates: [],
    flags: refillAt === undefined ? {} : { [MODULE]: { frequencyRefillAt: refillAt } },
    system: { actionType: { value: "reaction" }, description: { value: description }, ...(frequency ? { frequency: { ...frequency } } : {}) },
  };
  item.getFlag = (m, k) => item.flags?.[m]?.[k];
  item.update = async (u) => {
    item.updates.push(u);
    if (u["system.frequency.value"] != null) item.system.frequency.value = u["system.frequency.value"];
    const stamp = u[`flags.${MODULE}.frequencyRefillAt`];
    if (stamp != null) item.flags = { [MODULE]: { frequencyRefillAt: stamp } };
  };
  return item;
}

/** The real feat (pack text, live frequency shape) as an item on a character. */
function gritItem({ value = 1, refillAt = undefined } = {}) {
  return reactionItem(REAL.name, { type: "feat", description: REAL.description, frequency: { value, max: REAL.frequency.max, per: REAL.frequency.per }, refillAt });
}

function creature({ id, x = 0, y = 0, disposition = -1, items = [], saves = {}, agentControlled = true, type = "npc", conditions = {} } = {}) {
  const flags = { agentControlled };
  const actor = {
    id: `${id}-actor`,
    uuid: `Actor.${id}`,
    type,
    items,
    saves,
    increased: [],
    getCondition: (slug) => conditions[slug] ?? null,
    increaseCondition: async (slug) => actor.increased.push(slug),
    system: { attributes: { hp: { value: 30 } } },
    applyDamage: async (a) => (actor.damage ??= []).push(a),
  };
  return {
    id,
    name: id,
    tokenId: `${id}-token`,
    isDefeated: false,
    token: { id: `${id}-token`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    actor,
  };
}

function makeCombat(combatants, { round = 1, current = null } = {}) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `combat${++combatCounter}`,
    round,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: current,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => {
      flags[key] = value;
    },
    flags,
  };
  for (const c of combatants) c.combat = combat;
  game.combats.contents.push(combat);
  return combat;
}


const saves = (fortitude, will = null, reflex = null) => ({ fortitude, ...(will ? { will } : {}), ...(reflex ? { reflex } : {}) });
const gunslinger = (item, stat, over = {}) => creature({ id: "gun", type: "character", items: [item], saves: stat, ...over });

beforeEach(() => {
  worldTime = 7359;
  installStubs();
});

describe("Grit and Tenacity on a module-rolled save (#2289)", () => {
  it("rerolls a failed Fortitude save with a +2 circumstance Modifier and uses the second result, even a worse one", async () => {
    const item = gritItem();
    const stat = saveStat([{ outcome: "failure", total: 12, natural: 6 }, { outcome: "criticalFailure", total: 4, natural: 1 }]);
    const gun = gunslinger(item, saves(stat));
    const combat = makeCombat([gun]);
    const out = await rollSaveWithReactions(combat, null, gun, "fortitude", 20);
    expect(out).toBe("criticalFailure");
    expect(stat.calls).toHaveLength(2);
    expect(stat.calls[1]).toMatchObject({ dc: { value: 20 }, createMessage: true });
    expect(stat.calls[1].modifiers).toHaveLength(1);
    expect(stat.calls[1].modifiers[0]).toBeInstanceOf(FakeModifier);
    expect(stat.calls[1].modifiers[0]).toMatchObject({ label: "Grit and Tenacity", modifier: 2, type: "circumstance" });
    expect(stat.calls[0].modifiers).toBeUndefined(); // the first roll is the plain one
    expect(game.messages.contents).toHaveLength(2); // the reroll is a visible chat message
    expect(getReactionUsed(combat, "gun", 1)).toBe(true);
  });

  it("takes a better second result", async () => {
    const stat = saveStat([{ outcome: "failure", total: 12, natural: 6 }, { outcome: "success", total: 24, natural: 14 }]);
    const gun = gunslinger(gritItem(), saves(null, stat));
    expect(await rollSaveWithReactions(makeCombat([gun]), null, gun, "will", 20)).toBe("success");
    expect(stat.calls).toHaveLength(2);
  });

  it("spends the hourly use and stamps the refill time one hour of world time ahead, in one update", async () => {
    const item = gritItem();
    const stat = saveStat([{ outcome: "failure", total: 12, natural: 6 }, { outcome: "success", total: 24, natural: 14 }]);
    const gun = gunslinger(item, saves(stat));
    await rollSaveWithReactions(makeCombat([gun]), null, gun, "fortitude", 20);
    expect(item.updates).toEqual([{ "system.frequency.value": 0, [`flags.${MODULE}.frequencyRefillAt`]: 7359 + 3600 }]);
    expect(item.system.frequency.value).toBe(0);
  });

  it("is not offered on Reflex, or on a success", async () => {
    let stat = saveStat([{ outcome: "failure", total: 12, natural: 6 }]);
    let gun = gunslinger(gritItem(), saves(saveStat([]), null, stat));
    expect(await rollSaveWithReactions(makeCombat([gun]), null, gun, "reflex", 20)).toBe("failure");
    expect(stat.calls).toHaveLength(1);

    stat = saveStat([{ outcome: "success", total: 25, natural: 15 }]);
    gun = gunslinger(gritItem(), saves(stat));
    expect(await rollSaveWithReactions(makeCombat([gun]), null, gun, "fortitude", 20)).toBe("success");
    expect(stat.calls).toHaveLength(1);
  });

  it("is refused a second time inside the hour, and allowed again an hour later", async () => {
    const item = gritItem();
    const first = saveStat([{ outcome: "failure", total: 12, natural: 6 }, { outcome: "failure", total: 13, natural: 7 }]);
    const gun = gunslinger(item, saves(first));
    const combat = makeCombat([gun]);
    await rollSaveWithReactions(combat, null, gun, "fortitude", 20);
    expect(first.calls).toHaveLength(2);

    // the next round: the reaction slot is back, the frequency is not.
    combat.round = 2;
    worldTime = 7359 + 3599;
    gun.actor.saves.fortitude = saveStat([{ outcome: "failure", total: 12, natural: 6 }]);
    expect(await rollSaveWithReactions(combat, null, gun, "fortitude", 20)).toBe("failure");
    expect(gun.actor.saves.fortitude.calls).toHaveLength(1);

    // an hour of world time after the use: available, spent from a full frequency, stamped again.
    combat.round = 3;
    worldTime = 7359 + 3600;
    gun.actor.saves.fortitude = saveStat([{ outcome: "failure", total: 12, natural: 6 }, { outcome: "success", total: 26, natural: 16 }]);
    expect(await rollSaveWithReactions(combat, null, gun, "fortitude", 20)).toBe("success");
    expect(gun.actor.saves.fortitude.calls).toHaveLength(2);
    expect(item.updates.at(-1)).toEqual({ "system.frequency.value": 0, [`flags.${MODULE}.frequencyRefillAt`]: 7359 + 3600 + 3600 });
  });

  it("a per-day frequency (Cat's Luck) gets no refill stamp", async () => {
    const cat = reactionItem("Cat's Luck", { frequency: { value: 1, max: 1, per: "day" } });
    const stat = saveStat([{ outcome: "failure", total: 12, natural: 6 }, { outcome: "success", total: 24, natural: 14 }]);
    const c = creature({ id: "cat", items: [cat], saves: { reflex: stat } });
    await rollSaveWithReactions(makeCombat([c]), null, c, "reflex", 20);
    expect(cat.updates).toEqual([{ "system.frequency.value": 0 }]);
  });
});

describe("the collector offers Grit and Tenacity to a character reactor (#2289)", () => {
  const event = { outcome: "failure", total: 12, natural: 6, dc: 20, saveSlug: "fortitude", traits: [], owned: true };

  it("offers it on a Fortitude or Will failure to an agent-controlled character, only for its own save", () => {
    const gun = gunslinger(gritItem(), saves(saveStat([])));
    const combat = makeCombat([gun]);
    const options = collectSaveReactionOptions(combat, gun, event);
    expect(options.map((o) => o.def.id)).toEqual(["grit-and-tenacity"]);
    expect(collectSaveReactionOptions(combat, gun, { ...event, saveSlug: "will", outcome: "criticalFailure" }).map((o) => o.def.id)).toEqual(["grit-and-tenacity"]);
    expect(collectSaveReactionOptions(combat, gun, { ...event, saveSlug: "reflex" })).toEqual([]);
    expect(collectSaveReactionOptions(combat, gun, { ...event, outcome: "success" })).toEqual([]);
  });

  it("never offers it for another creature's save, or to a creature that is not agent-controlled", () => {
    const gun = gunslinger(gritItem(), saves(saveStat([])));
    const ally = creature({ id: "ally", saves: saves(saveStat([])) });
    const combat = makeCombat([gun, ally]);
    expect(collectSaveReactionOptions(combat, ally, event)).toEqual([]);
    const player = gunslinger(gritItem(), saves(saveStat([])), { agentControlled: false });
    expect(collectSaveReactionOptions(makeCombat([player]), player, event)).toEqual([]);
  });

  it("is not offered with no use left and a refill still in the future, and is when the stamp is reached", () => {
    const spent = gunslinger(gritItem({ value: 0, refillAt: 10959 }), saves(saveStat([])));
    const combat = makeCombat([spent]);
    worldTime = 10958;
    expect(collectSaveReactionOptions(combat, spent, event)).toEqual([]);
    worldTime = 10959;
    expect(collectSaveReactionOptions(combat, spent, event).map((o) => o.def.id)).toEqual(["grit-and-tenacity"]);
  });
});

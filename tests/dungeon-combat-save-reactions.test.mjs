import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { liveSaveCard } from "./helpers/save-card-live-shape.mjs";
import {
  rollSaveWithReactions,
  applyConditionWithReactions,
  collectSaveReactionOptions,
  collectConditionReactionOptions,
  handleSaveRollForReactions,
  handleConditionCreatedForReactions,
  castSpellAndApplySave,
  getReactionUsed,
  answerReactionConfirm,
  commitSaveRerollReaction,
  commitUnveilSecretReveal,
  commitSaveAdjustmentReaction,
  isModuleRollingSave,
} from "../scripts/dungeon-combat.mjs";

const GRID = 100;
let settings;
let idCounter;
let combatCounter = 0;
let messageCounter = 0;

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

function reactionItem(name, { frequency = null, description = "" } = {}) {
  const item = {
    id: `i-${name}`,
    type: "action",
    name,
    updates: [],
    system: { actionType: { value: "reaction" }, description: { value: description }, ...(frequency ? { frequency: { ...frequency } } : {}) },
  };
  item.update = async (u) => {
    item.updates.push(u);
    if (u["system.frequency.value"] != null) item.system.frequency.value = u["system.frequency.value"];
  };
  return item;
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

const saves = (reflex, will = null, fortitude = null) => ({ reflex, ...(will ? { will } : {}), ...(fortitude ? { fortitude } : {}) });

beforeEach(() => installStubs());

describe("rollSaveWithReactions (#960) -- own-save adjustments", () => {
  it("returns the plain outcome, with the unchanged roll arguments, when nothing reacts", async () => {
    const stat = saveStat([{ outcome: "success", total: 22, natural: 12 }]);
    const target = creature({ id: "orc", saves: saves(stat) });
    const combat = makeCombat([target]);
    const out = await rollSaveWithReactions(combat, null, target, "reflex", 20);
    expect(out).toBe("success");
    expect(stat.calls).toEqual([{ dc: { value: 20 }, createMessage: true }]);
  });

  it("returns null when the target has no such save", async () => {
    const target = creature({ id: "orc" });
    expect(await rollSaveWithReactions(makeCombat([target]), null, target, "will", 20)).toBeNull();
  });

  it("Golden Luck improves a failure to a success, spends the reaction and starts its recharge", async () => {
    const item = reactionItem("Golden Luck", { description: "can't use this ability again for [[/gmr 1d4 #Recharge Golden Luck]]{1d4 rounds}" });
    const stat = saveStat([{ outcome: "failure", total: 12, natural: 8 }]);
    const dragon = creature({ id: "dragon", items: [item], saves: saves(stat) });
    const combat = makeCombat([dragon]);
    const out = await rollSaveWithReactions(combat, null, dragon, "reflex", 20);
    expect(out).toBe("success");
    expect(stat.calls).toHaveLength(1); // no reroll
    expect(getReactionUsed(combat, "dragon", 1)).toBe(true);
    expect(combat.flags.abilityRecharge.dragon["golden-luck"].availableAtRound).toBeGreaterThan(1);
    expect(ChatMessage.calls.at(-1).content).toContain("SaveReactionChat");
  });

  it("Golden Luck is not offered on a success, while recharging, or after the reaction was used", async () => {
    const mk = () => {
      const stat = saveStat([{ outcome: "success", total: 25, natural: 15 }]);
      return creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(stat) });
    };
    let dragon = mk();
    let combat = makeCombat([dragon]);
    expect(await rollSaveWithReactions(combat, null, dragon, "reflex", 20)).toBe("success");
    expect(getReactionUsed(combat, "dragon", 1)).toBe(false);

    dragon = creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(saveStat([{ outcome: "failure", total: 5, natural: 3 }])) });
    combat = makeCombat([dragon]);
    combat.flags.abilityRecharge = { dragon: { "golden-luck": { availableAtRound: 3 } } };
    expect(await rollSaveWithReactions(combat, null, dragon, "reflex", 20)).toBe("failure");

    dragon = creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(saveStat([{ outcome: "failure", total: 5, natural: 3 }])) });
    combat = makeCombat([dragon]);
    combat.flags.reactionUsed = { dragon: 1 };
    expect(await rollSaveWithReactions(combat, null, dragon, "reflex", 20)).toBe("failure");
  });

  it("is never offered to a creature that is not agent-controlled", async () => {
    const dragon = creature({ id: "dragon", agentControlled: false, items: [reactionItem("Golden Luck")], saves: saves(saveStat([{ outcome: "failure", total: 5, natural: 3 }])) });
    expect(await rollSaveWithReactions(makeCombat([dragon]), null, dragon, "reflex", 20)).toBe("failure");
  });

  it("Reality Twist softens only a critical failure", async () => {
    const mk = (outcome) => creature({ id: "pleroma", items: [reactionItem("Reality Twist")], saves: saves(saveStat([{ outcome, total: 2, natural: 2 }])) });
    let p = mk("failure");
    expect(await rollSaveWithReactions(makeCombat([p]), null, p, "reflex", 20)).toBe("failure");
    p = mk("criticalFailure");
    expect(await rollSaveWithReactions(makeCombat([p]), null, p, "reflex", 30)).toBe("failure");
  });

  it("Reality Twist on the live shape: the pack's own item on an embedded-collection actor", async () => {
    const { packsDir } = requirePf2eDataDir();
    const pack = JSON.parse(readFileSync(join(packsDir, "pathfinder-monster-core/pleroma.json"), "utf8"));
    const src = pack.items.find((i) => i.name === "Reality Twist");
    expect(src.system.actionType.value).toBe("reaction");
    // live: actor.items is an EmbeddedCollection (a Map of id -> item), not an Array
    // (Foundry's Collection overrides the Map iterator to yield values, so Array.from(items) is the items)
    const asCollection = (item) => {
      const c = new Map([[item.id, item]]);
      c[Symbol.iterator] = () => c.values();
      return Object.assign(c, { contents: [item] });
    };
    const mk = (outcome) => {
      const item = { ...structuredClone(src), id: "twist1", updates: [], update: async () => {} };
      const p = creature({ id: "pleroma", saves: saves(saveStat([{ outcome, total: 2, natural: 2 }])) });
      p.actor.items = asCollection(item);
      return p;
    };
    const run = async (outcome, dc) => { const p = mk(outcome); return rollSaveWithReactions(makeCombat([p]), null, p, "reflex", dc); };
    expect(await run("criticalFailure", 30)).toBe("failure");
    expect(await run("failure", 20)).toBe("failure");
    expect(await run("success", 5)).toBe("success");
    expect(await run("criticalSuccess", 1)).toBe("criticalSuccess");
  });

  it("Cat's Luck rerolls a failed Reflex save as a real message, keeps the better, spends a daily use", async () => {
    const item = reactionItem("Cat's Luck", { frequency: { value: 1, max: 1, per: "day" } });
    const stat = saveStat([{ outcome: "failure", total: 12, natural: 6 }, { outcome: "success", total: 24, natural: 14 }]);
    const cat = creature({ id: "cat", items: [item], saves: saves(stat) });
    const combat = makeCombat([cat]);
    const out = await rollSaveWithReactions(combat, null, cat, "reflex", 20);
    expect(out).toBe("success");
    expect(stat.calls).toHaveLength(2);
    expect(stat.calls[1]).toMatchObject({ dc: { value: 20 }, createMessage: true });
    expect(game.messages.contents).toHaveLength(2); // the reroll is a visible chat message
    expect(item.system.frequency.value).toBe(0);
    expect(getReactionUsed(combat, "cat", 1)).toBe(true);
  });

  it("Cat's Luck keeps the original when the reroll is no better, and ignores non-Reflex saves and spent uses", async () => {
    let stat = saveStat([{ outcome: "criticalFailure", total: 4, natural: 4 }, { outcome: "criticalFailure", total: 3, natural: 3 }]);
    let cat = creature({ id: "cat", items: [reactionItem("Cat's Luck", { frequency: { value: 1, max: 1, per: "day" } })], saves: saves(stat) });
    expect(await rollSaveWithReactions(makeCombat([cat]), null, cat, "reflex", 20)).toBe("criticalFailure");

    stat = saveStat([{ outcome: "failure", total: 12, natural: 6 }]);
    cat = creature({ id: "cat", items: [reactionItem("Cat's Luck", { frequency: { value: 1, max: 1, per: "day" } })], saves: saves(saveStat([]), stat) });
    expect(await rollSaveWithReactions(makeCombat([cat]), null, cat, "will", 20)).toBe("failure");
    expect(stat.calls).toHaveLength(1);

    stat = saveStat([{ outcome: "failure", total: 12, natural: 6 }]);
    cat = creature({ id: "cat", items: [reactionItem("Cat's Luck", { frequency: { value: 0, max: 1, per: "day" } })], saves: saves(stat) });
    expect(await rollSaveWithReactions(makeCombat([cat]), null, cat, "reflex", 20)).toBe("failure");
    expect(stat.calls).toHaveLength(1);
  });

  it("Abrogation of Consequences needs the linguistic trait on the effect", async () => {
    const mk = () => creature({ id: "att", items: [reactionItem("Abrogation of Consequences")], saves: saves(saveStat([]), saveStat([{ outcome: "success", total: 22, natural: 12 }])) });
    let att = mk();
    expect(await rollSaveWithReactions(makeCombat([att]), null, att, "will", 20, { traits: ["mental"] })).toBe("success");
    att = mk();
    expect(await rollSaveWithReactions(makeCombat([att]), null, att, "will", 20, { traits: ["linguistic"] })).toBe("criticalSuccess");
    att = mk();
    expect(await rollSaveWithReactions(makeCombat([att]), null, att, "will", 20, { spell: { system: { traits: { value: ["linguistic", "mental"] } } } })).toBe("criticalSuccess");
  });

  it("an adjusted outcome is what castSpellAndApplySave applies damage with", async () => {
    const stat = saveStat([{ outcome: "failure", total: 12, natural: 8 }]);
    const dragon = creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(stat) });
    const damageRoll = { alter: async (mult) => ({ scaledBy: mult }) };
    const spell = { id: "s1", system: { traits: { value: [] } }, rollDamage: async () => damageRoll };
    const caster = creature({ id: "mage", disposition: 1 });
    caster.actor.spellcasting = { contents: [{ id: "e1", cast: async () => {}, statistic: { dc: { value: 20 } }, spells: { contents: [spell] } }] };
    const combat = makeCombat([dragon, caster]);
    const out = await castSpellAndApplySave(caster, dragon, "s1", "e1", "reflex");
    expect(out).toBe("success");
    // half damage (a success), not the full damage the raw failure would have taken
    expect(dragon.actor.damage).toHaveLength(1);
    expect(dragon.actor.damage[0]).toMatchObject({ damage: { scaledBy: 0.5 }, outcome: "success" });
    expect(combat).toBeTruthy();
  });
});

describe("saveRolled reactions for other creatures (#960)", () => {
  const frolicDescription = "";
  function setup({ saverDisposition = -1, reactorItems, distanceSquares = 1, saverId = "orc", reactorId = "dancer", reactorDisposition = -1 } = {}) {
    const stat = saveStat([{ outcome: "failure", total: 10, natural: 5 }, { outcome: "success", total: 22, natural: 14 }]);
    const saver = creature({ id: saverId, x: 0, disposition: saverDisposition, saves: saves(saveStat([]), stat) });
    const reactor = creature({ id: reactorId, x: distanceSquares * GRID, disposition: reactorDisposition, items: reactorItems });
    const combat = makeCombat([saver, reactor]);
    return { saver, reactor, combat, stat };
  }

  it("Distracting Frolic: an ally within 10 feet rerolls a mental save and takes the better", async () => {
    const { saver, reactor, combat, stat } = setup({ reactorItems: [reactionItem("Distracting Frolic", { description: frolicDescription })] });
    const out = await rollSaveWithReactions(combat, null, saver, "will", 20, { traits: ["mental"] });
    expect(out).toBe("success");
    expect(stat.calls).toHaveLength(2);
    expect(getReactionUsed(combat, reactor.id, 1)).toBe(true);
  });

  it("Distracting Frolic is not offered for a non-mental effect, an enemy, or a distant ally", async () => {
    let s = setup({ reactorItems: [reactionItem("Distracting Frolic")] });
    expect(await rollSaveWithReactions(s.combat, null, s.saver, "will", 20, { traits: ["fire"] })).toBe("failure");
    s = setup({ reactorItems: [reactionItem("Distracting Frolic")], saverDisposition: 1 });
    expect(await rollSaveWithReactions(s.combat, null, s.saver, "will", 20, { traits: ["mental"] })).toBe("failure");
    s = setup({ reactorItems: [reactionItem("Distracting Frolic")], distanceSquares: 3 }); // 15 ft
    expect(await rollSaveWithReactions(s.combat, null, s.saver, "will", 20, { traits: ["mental"] })).toBe("failure");
  });

  it("Free Mind turns an ally's near-miss into a success and a success into a critical success", async () => {
    const mk = (outcome, total) => {
      const stat = saveStat([{ outcome, total, natural: 10 }]);
      const saver = creature({ id: "orc", saves: saves(saveStat([]), stat) });
      const reactor = creature({ id: "yamah", x: 2 * GRID, items: [reactionItem("Free Mind")] });
      return { saver, combat: makeCombat([saver, reactor]) };
    };
    let t = mk("success", 17);
    expect(await rollSaveWithReactions(t.combat, null, t.saver, "will", 15, { traits: ["mental"] })).toBe("criticalSuccess");
    t = mk("criticalSuccess", 30);
    expect(await rollSaveWithReactions(t.combat, null, t.saver, "will", 15, { traits: ["mental"] })).toBe("criticalSuccess");
    expect(getReactionUsed(t.combat, "yamah", 1)).toBe(false); // +4 would change nothing
    t = mk("success", 17);
    expect(await rollSaveWithReactions(t.combat, null, t.saver, "will", 15, { traits: ["fire"] })).toBe("success");
  });

  it("Shift Fate applies the LOWER roll to an opponent of the norn and the HIGHER roll to her ally", async () => {
    // opponent saver: first roll success (22) vs reroll failure (10) -> lower
    let stat = saveStat([{ outcome: "success", total: 22, natural: 14 }, { outcome: "failure", total: 10, natural: 5 }]);
    let saver = creature({ id: "hero", disposition: 1, type: "character", agentControlled: false, saves: saves(saveStat([]), stat) });
    let norn = creature({ id: "norn", x: 10 * GRID, disposition: -1, items: [reactionItem("Shift Fate")] });
    expect(await rollSaveWithReactions(makeCombat([saver, norn]), null, saver, "will", 15)).toBe("failure");

    // ally saver: first failure (10) vs reroll success (22) -> higher
    stat = saveStat([{ outcome: "failure", total: 10, natural: 5 }, { outcome: "success", total: 22, natural: 14 }]);
    saver = creature({ id: "orc", disposition: -1, saves: saves(saveStat([]), stat) });
    norn = creature({ id: "norn", x: 10 * GRID, disposition: -1, items: [reactionItem("Shift Fate")] });
    expect(await rollSaveWithReactions(makeCombat([saver, norn]), null, saver, "will", 15)).toBe("success");
  });

  it("Shift Fate is out of range beyond 120 feet and never offered to the saver itself", async () => {
    const stat = saveStat([{ outcome: "success", total: 22, natural: 14 }, { outcome: "failure", total: 10, natural: 5 }]);
    const saver = creature({ id: "hero", disposition: 1, saves: saves(saveStat([]), stat) });
    const far = creature({ id: "norn", x: 30 * GRID, disposition: -1, items: [reactionItem("Shift Fate")] });
    const combat = makeCombat([saver, far]);
    expect(await rollSaveWithReactions(combat, null, saver, "will", 15)).toBe("success");
    const event = { outcome: "success", total: 22, dc: 15, saveSlug: "will", traits: [] };
    const self = creature({ id: "norn2", items: [reactionItem("Shift Fate")] });
    const c2 = makeCombat([self]);
    expect(collectSaveReactionOptions(c2, self, event)).toEqual([]);
  });
});

describe("applyConditionWithReactions (#960) -- Slough Skin", () => {
  const slough = () => reactionItem("Slough Skin", { frequency: { value: 1, max: 1, per: "day" } });

  it("applies the condition normally when nothing negates it", async () => {
    const orc = creature({ id: "orc" });
    const combat = makeCombat([orc]);
    expect(await applyConditionWithReactions(combat, orc, { slug: "frightened", value: 1 })).toBe(true);
    expect(orc.actor.increased).toEqual(["frightened"]);
  });

  it("negates a harmful condition, spends the use and the reaction", async () => {
    const item = slough();
    const worm = creature({ id: "worm", items: [item] });
    const attacker = creature({ id: "pc", disposition: 1, type: "character", agentControlled: false });
    const combat = makeCombat([worm, attacker]);
    expect(await applyConditionWithReactions(combat, worm, { slug: "frightened", value: 1 }, { source: attacker })).toBe("negated");
    expect(worm.actor.increased).toEqual([]);
    expect(item.system.frequency.value).toBe(0);
    expect(getReactionUsed(combat, "worm", 1)).toBe(true);
    // second condition the same round: no reaction left
    expect(await applyConditionWithReactions(combat, worm, { slug: "prone", value: null }, { source: attacker })).toBe(true);
  });

  it("never negates a condition the reactor inflicts on itself", async () => {
    const worm = creature({ id: "worm", items: [slough()] });
    const combat = makeCombat([worm]);
    expect(await applyConditionWithReactions(combat, worm, { slug: "off-guard", value: null }, { source: worm })).toBe(true);
    expect(getReactionUsed(combat, "worm", 1)).toBe(false);
  });

  it("ignores harmless and damage-derived conditions", async () => {
    const worm = creature({ id: "worm", items: [slough()] });
    const combat = makeCombat([worm]);
    expect(collectConditionReactionOptions(combat, worm, "dying")).toEqual([]);
    expect(collectConditionReactionOptions(combat, worm, "hidden")).toEqual([]);
    expect(collectConditionReactionOptions(combat, worm, "frightened")).toHaveLength(1);
  });
});

describe("system-owned saves and conditions (#960)", () => {
  function saveMessage({ speakerToken, outcome = "failure", total = 12, natural = 6, dc = 20, domains = ["reflex", "saving-throw"], options = [] }) {
    const message = {
      id: `sysmsg${++messageCounter}`,
      speaker: { token: speakerToken },
      flags: { pf2e: { context: { type: "saving-throw", outcome, dc: { value: dc }, domains, options } } },
      rolls: [{ total, ...d20(natural) }],
      updates: [],
      update: async (u) => message.updates.push(u),
    };
    return message;
  }

  it("GM-less: a Golden Luck monster's failed player-spell save is adjusted automatically and flagged on the message", async () => {
    const dragon = creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(saveStat([])) });
    const combat = makeCombat([dragon]);
    const message = saveMessage({ speakerToken: "dragon-token" });
    await handleSaveRollForReactions(message);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(true);
    expect(message.updates[0]).toMatchObject({
      "flags.pf2e-dungeon-crawl.reactionAdjustedOutcome": "success",
      "flags.pf2e-dungeon-crawl.reactionOriginalOutcome": "failure",
    });
    expect(ChatMessage.calls.at(-1).content).toContain("apply the adjusted one by hand");
  });

  it("a save the module is rolling itself is ignored by the system-owned handler", async () => {
    const stat = saveStat([{ outcome: "failure", total: 12, natural: 6 }]);
    const dragon = creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(stat) });
    const combat = makeCombat([dragon]);
    // the module's own roll creates the message mid-roll; fire the hook then
    const real = stat.roll;
    const hookCalls = [];
    stat.roll = async (args) => {
      const r = await real(args);
      hookCalls.push(handleSaveRollForReactions({ ...game.messages.contents.at(-1), speaker: { token: "dragon-token" }, flags: { pf2e: { context: { type: "saving-throw", outcome: "failure", dc: { value: 20 }, domains: ["reflex"] } } } }));
      return r;
    };
    expect(await rollSaveWithReactions(combat, null, dragon, "reflex", 20)).toBe("success");
    await Promise.all(hookCalls);
    expect(ChatMessage.calls.filter((c) => c.content.includes("SaveReactionChat"))).toHaveLength(1);
  });

  it("with a human GM: posts a confirm card instead; accepting applies the reaction", async () => {
    installStubs({ gmLess: false });
    const dragon = creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(saveStat([])) });
    const combat = makeCombat([dragon]);
    const message = saveMessage({ speakerToken: "dragon-token" });
    game.messages.contents.push(message);
    await handleSaveRollForReactions(message);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(false);
    const card = ChatMessage.calls.find((c) => c.flags?.["pf2e-dungeon-crawl"]?.reactionConfirm);
    expect(card.content).toContain("SaveReactionConfirmCard");
    const { combatId, confirmId } = card.flags["pf2e-dungeon-crawl"].reactionConfirm;
    expect(await answerReactionConfirm(combatId, confirmId, true)).toBe("used");
    expect(getReactionUsed(combat, "dragon", 1)).toBe(true);
    expect(message.updates[0]["flags.pf2e-dungeon-crawl.reactionAdjustedOutcome"]).toBe("success");
  });

  it("with a human GM, declining leaves the save alone", async () => {
    installStubs({ gmLess: false });
    const dragon = creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(saveStat([])) });
    const combat = makeCombat([dragon]);
    const message = saveMessage({ speakerToken: "dragon-token" });
    await handleSaveRollForReactions(message);
    const card = ChatMessage.calls.find((c) => c.flags?.["pf2e-dungeon-crawl"]?.reactionConfirm);
    const { combatId, confirmId } = card.flags["pf2e-dungeon-crawl"].reactionConfirm;
    expect(await answerReactionConfirm(combatId, confirmId, false)).toBe("declined");
    expect(getReactionUsed(combat, "dragon", 1)).toBe(false);
    expect(message.updates).toEqual([]);
  });

  it("Slough Skin deletes a harmful condition item the system created (GM-less)", async () => {
    const worm = creature({ id: "worm", items: [reactionItem("Slough Skin", { frequency: { value: 1, max: 1, per: "day" } })] });
    const other = creature({ id: "pc", disposition: 1, type: "character", agentControlled: false });
    const combat = makeCombat([worm, other], { current: other });
    let deleted = 0;
    const condition = { type: "condition", slug: "frightened", actor: worm.actor, uuid: "Item.c1", delete: async () => deleted++ };
    await handleConditionCreatedForReactions(condition);
    expect(deleted).toBe(1);
    expect(getReactionUsed(combat, "worm", 1)).toBe(true);
  });

  it("Slough Skin ignores a condition created on the reactor's own turn, harmless ones, and PCs", async () => {
    const worm = creature({ id: "worm", items: [reactionItem("Slough Skin")] });
    const combat = makeCombat([worm], { current: worm });
    let deleted = 0;
    const mk = (slug, actor = worm.actor) => ({ type: "condition", slug, actor, uuid: "Item.c1", delete: async () => deleted++ });
    await handleConditionCreatedForReactions(mk("frightened")); // own turn
    combat.combatant = null;
    await handleConditionCreatedForReactions(mk("hidden"));
    await handleConditionCreatedForReactions(mk("frightened", { ...worm.actor, type: "character", id: "other" }));
    expect(deleted).toBe(0);
  });
});

describe("system-rolled save reroll commit (#1035)", () => {
  const commitFor = (over = {}) => ({ commitId: "c1", reactorId: "cat", saverId: "pcsave", defId: "cats-luck", round: 1, saveSlug: "reflex", dc: 20, traits: [], ...over });
  const setup = (itemOver = {}) => {
    const item = reactionItem("Cat's Luck", { frequency: { value: 1, max: 1, per: "day" }, ...itemOver });
    const cat = creature({ id: "cat", items: [item] });
    const pc = creature({ id: "pcsave", disposition: 1, type: "character", agentControlled: false, x: 100 });
    return { item, cat, pc, combat: makeCombat([cat, pc]) };
  };

  it("spends the reaction and the daily use and announces, once", async () => {
    const { item, combat } = setup();
    // Cat's Luck is an own-save row: the saver must be the reactor itself
    expect(await commitSaveRerollReaction(combat, commitFor({ saverId: "cat" }))).toBe(true);
    expect(getReactionUsed(combat, "cat", 1)).toBe(true);
    expect(item.system.frequency.value).toBe(0);
    expect(ChatMessage.calls.at(-1).content).toContain("SaveRerollReactionChat");
    // a duplicate commit finds the reaction spent and applies nothing twice
    expect(await commitSaveRerollReaction(combat, commitFor({ saverId: "cat" }))).toBe(false);
    expect(ChatMessage.calls.filter((c) => c.content.includes("SaveRerollReactionChat"))).toHaveLength(1);
  });

  it("refuses a stale round, a spent reaction, a missing use, or a wrong def", async () => {
    let { combat } = setup();
    expect(await commitSaveRerollReaction(combat, commitFor({ saverId: "cat", round: 0 }))).toBe(false);
    ({ combat } = setup());
    combat.flags.reactionUsed = { cat: 1 };
    expect(await commitSaveRerollReaction(combat, commitFor({ saverId: "cat" }))).toBe(false);
    ({ combat } = setup({ frequency: { value: 0, max: 1, per: "day" } }));
    expect(await commitSaveRerollReaction(combat, commitFor({ saverId: "cat" }))).toBe(false);
    ({ combat } = setup());
    expect(await commitSaveRerollReaction(combat, commitFor({ saverId: "cat", defId: "shift-fate" }))).toBe(false);
    expect(getReactionUsed(combat, "cat", 1)).toBe(false);
  });

  it("the after-the-fact handler skips a card a reroll reaction already shaped (never applies twice)", async () => {
    const dragon = creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(saveStat([])) });
    const combat = makeCombat([dragon]);
    const message = {
      id: "sysmsgX",
      speaker: { token: "dragon-token" },
      flags: { pf2e: { context: { type: "saving-throw", outcome: "failure", dc: { value: 20 }, domains: ["reflex"], options: [] } }, "pf2e-dungeon-crawl": { saveRerollReaction: commitFor() } },
      rolls: [{ total: 12, ...d20(6) }],
      updates: [],
      update: async (u) => message.updates.push(u),
    };
    await handleSaveRollForReactions(message);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(false);
    expect(message.updates).toEqual([]);
  });

  it("isModuleRollingSave is true only while the module itself rolls a save", async () => {
    expect(isModuleRollingSave()).toBe(false);
    let during = null;
    const target = creature({ id: "orc", saves: saves({ roll: async () => { during = isModuleRollingSave(); return { total: 20, ...d20(10), degreeOfSuccess: 2 }; } }) });
    game.messages.contents.push({ id: "mm", flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{ total: 20 }] });
    await rollSaveWithReactions(makeCombat([target]), null, target, "reflex", 15);
    expect(during).toBe(true);
    expect(isModuleRollingSave()).toBe(false);
  });
});

describe("Unveil Secret reveal commit (#1612)", () => {
  const recordFor = (over = {}) => ({ commitId: "u1", dragonId: "dragon", rollerId: "pc", markerId: "m1", round: 1, ...over });
  const setup = () => {
    const dragon = creature({ id: "dragon" });
    const pc = creature({ id: "pc", disposition: 1, type: "character", agentControlled: false });
    const marker = { id: "m1", delete: async () => { pc.actor.items.splice(0, 1); } };
    pc.actor.items = Object.assign([marker], { get: (id) => pc.actor.items.find((i) => i.id === id) });
    return { dragon, pc, marker, combat: makeCombat([dragon, pc]) };
  };

  it("spends the dragon's reaction, ends the marker and announces, once", async () => {
    const { combat, pc } = setup();
    expect(await commitUnveilSecretReveal(combat, recordFor())).toBe(true);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(true);
    expect(pc.actor.items).toHaveLength(0);
    expect(ChatMessage.calls.at(-1).content).toContain("UnveilSecretRevealChat");
    // a duplicate finds the reaction spent: nothing is spent or announced twice
    expect(await commitUnveilSecretReveal(combat, recordFor())).toBe(false);
    expect(ChatMessage.calls.filter((c) => c.content.includes("UnveilSecretRevealChat"))).toHaveLength(1);
  });

  it("a dragon whose reaction was already spent does not spend again, but the marker still ends", async () => {
    const { combat, pc } = setup();
    combat.flags.reactionUsed = { dragon: 1 };
    expect(await commitUnveilSecretReveal(combat, recordFor())).toBe(false);
    expect(pc.actor.items).toHaveLength(0);
  });

  it("a stale round or unknown combatant commits nothing", async () => {
    const { combat, pc } = setup();
    expect(await commitUnveilSecretReveal(combat, recordFor({ round: 0 }))).toBe(false);
    expect(await commitUnveilSecretReveal(combat, recordFor({ dragonId: "ghost" }))).toBe(false);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(false);
    expect(pc.actor.items).toHaveLength(1);
  });

  it("the after-the-fact save handler skips a card the reveal already shaped", async () => {
    const dragon = creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(saveStat([])) });
    const combat = makeCombat([dragon]);
    const message = {
      id: "sysmsgU",
      speaker: { token: "dragon-token" },
      flags: { pf2e: { context: { type: "saving-throw", outcome: "failure", dc: { value: 20 }, domains: ["reflex"], options: [] } }, "pf2e-dungeon-crawl": { unveilSecretReveal: recordFor() } },
      rolls: [{ total: 12, ...d20(6) }],
      updates: [],
      update: async (u) => message.updates.push(u),
    };
    await handleSaveRollForReactions(message);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(false);
    expect(message.updates).toEqual([]);
  });
});

// #1392: the GM-side commit of a save card the interception layer already corrected.
describe("commitSaveAdjustmentReaction (#1392)", () => {
  const record = (over = {}) => ({
    kind: "save", commitId: "sv1", combatId: "x", reactorId: "dragon", defId: "golden-luck", saverId: "dragon",
    round: 1, original: "failure", adjusted: "success", total: 12, natural: 6, dc: 20, saveSlug: "reflex", traits: [], ...over,
  });
  const setup = () => {
    const dragon = creature({ id: "dragon", items: [reactionItem("Golden Luck")], saves: saves(saveStat([])) });
    const combat = makeCombat([dragon]);
    return { dragon, combat };
  };

  it("spends the reaction and posts exactly one public line, with no 'apply by hand' note (the card is already corrected)", async () => {
    const { combat } = setup();
    expect(await commitSaveAdjustmentReaction(combat, record())).toBe(true);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(true);
    const lines = ChatMessage.calls.filter((c) => c.content.includes("SaveReactionChat"));
    expect(lines).toHaveLength(1);
    expect(ChatMessage.calls.every((c) => !c.content.includes("apply the adjusted one by hand"))).toBe(true);
  });

  it("is rejected without spending anything twice when the reaction is already used, the round is stale, or the reactor is gone", async () => {
    const { combat } = setup();
    expect(await commitSaveAdjustmentReaction(combat, record({ round: 3 }))).toBe(false);
    expect(await commitSaveAdjustmentReaction(combat, record({ reactorId: "nobody" }))).toBe(false);
    expect(await commitSaveAdjustmentReaction(combat, record())).toBe(true);
    const callsAfterFirst = ChatMessage.calls.length;
    expect(await commitSaveAdjustmentReaction(combat, record({ commitId: "sv2" }))).toBe(false);
    expect(ChatMessage.calls.length).toBe(callsAfterFirst);
  });

  it("is rejected when the reaction no longer applies to the recorded save (a stale record)", async () => {
    const { combat } = setup();
    expect(await commitSaveAdjustmentReaction(combat, record({ original: "success", adjusted: "criticalSuccess" }))).toBe(false);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(false);
  });

  it("handleSaveRollForReactions skips a card the interception layer already corrected (no double adjustment)", async () => {
    const { combat } = setup();
    // The card was created corrected (critical failure -> failure) and the GM-side commit has not landed yet, so the
    // reaction is still unspent and still applies to the corrected "failure": only the flag keeps the retroactive path out.
    const card = liveSaveCard({ outcome: "failure", flags: { "pf2e-dungeon-crawl": { saveReactionIntercept: record({ original: "criticalFailure", adjusted: "failure" }) } } });
    card.id = "corrected1";
    card.update = async () => { throw new Error("must not be touched"); };
    await handleSaveRollForReactions(card);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(false);
    expect(ChatMessage.calls).toHaveLength(0);
    // control: the same live-shaped card WITHOUT the flag is picked up by the retroactive path
    const plain = liveSaveCard({ outcome: "failure" });
    plain.id = "plain1";
    plain.update = async () => {};
    await handleSaveRollForReactions(plain);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(true);
  });
});

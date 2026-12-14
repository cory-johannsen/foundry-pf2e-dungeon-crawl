import { describe, it, expect, beforeEach } from "vitest";
import { rollAndApplyStrike } from "../scripts/dungeon-combat.mjs";

const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;

let settings;
let idCounter;

function installFoundryStubs({ gmLessSceneId = null, agentServiceUrl = "" } = {}) {
  idCounter = 0;
  settings = {
    movementStepDelayMs: 0,
    agentServiceUrl,
    agentServiceApiKey: "k",
    dungeonRuns: gmLessSceneId ? { [gmLessSceneId]: { hostUserId: "player1" } } : {},
  };
  globalThis.foundry = { utils: { randomID: () => `rid${++idCounter}` } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: `msg${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: {
      contents: [],
      get(id) {
        return this.contents.find((m) => m.id === id) ?? null;
      },
    },
    combats: {
      contents: [],
      get(id) {
        return this.contents.find((c) => c.id === id) ?? null;
      },
    },
    settings: { get: (_m, key) => settings[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: {
      Modifier: class {
        constructor(data) {
          Object.assign(this, data);
        }
      },
    },
  };
}

function d20(face) {
  return { dice: [{ faces: 20, results: [{ result: face, active: true }] }] };
}

/** A Strike action whose roll posts an attack-roll message with the given
 * total/dc/natural/outcome and records every roll() argument. */
function strikeAction({ slug = "claw", label = "Claw", reach = null, outcome = "success", total = 25, dc = 20, natural = 10, damageTotal = 6, attackEffects = [] } = {}) {
  const rollCalls = [];
  return {
    type: "strike",
    ready: true,
    slug,
    label,
    traits: reach ? [{ name: `reach-${reach}` }] : [],
    item: { slug, isRanged: false, system: { attackEffects: { value: attackEffects } } },
    rollCalls,
    variants: [
      {
        roll: async (args) => {
          rollCalls.push(args);
          game.messages.contents.push({
            id: `atk${game.messages.contents.length}`,
            flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: dc }, options: ["melee"] } } },
            rolls: [{ total, ...d20(natural) }],
          });
        },
      },
    ],
    damage: async () => ({ total: damageTotal }),
    critical: async () => ({ total: damageTotal * 2 }),
  };
}

function reactionItem(name, rules = []) {
  return { type: "action", name, system: { actionType: { value: "reaction" }, rules } };
}

const TWISTING_TAIL_RULES = [
  { key: "RollOption", option: "twisting-tail", toggleable: true, domain: "attack-roll" },
  { key: "FlatModifier", predicate: ["twisting-tail"], selector: "tail-attack", type: "untyped", value: -2 },
];

function npc({ id, x = 0, y = 0, disposition = -1, items = [], strikes = [], shield = null, agentControlled = true, name = id } = {}) {
  const flags = { agentControlled };
  const applyDamageCalls = [];
  return {
    id,
    name,
    tokenId: `${id}-token`,
    isDefeated: false,
    token: { id: `${id}-token`, x, y, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-actor`,
      uuid: `Actor.${id}`,
      type: "npc",
      items,
      attributes: { shield },
      system: { actions: strikes, attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async (args) => applyDamageCalls.push(args),
    },
    applyDamageCalls,
  };
}

function pc({ id = "pc", x = 0, y = 0, agentControlled = false } = {}) {
  const c = npc({ id, x, y, disposition: 1, agentControlled, name: "Hero" });
  c.actor.id = "pc-actor";
  c.actor.type = "character";
  c.actor.conditions = [];
  return c;
}

function makeCombat({ combatants, round = 1, sceneId = "scene1", combatant = null } = {}) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1",
    round,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant,
    scene: { id: sceneId, grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => {
      flags[key] = value;
    },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}



const AVENGING_BITE =
  "<p><strong>Trigger</strong> A creature within reach of the witchwarg's jaws attacks one of the witchwarg's allies.</p><hr /><p><strong>Effect</strong> The witchwarg makes a jaws Strike against the triggering creature.</p>";

// #1051: Rust takes its Strike, dice and crit rule from the creature's own pf2e 8.7.2 text.
const RUST_TEXTS = {
  vloriak: "A vloriak's saliva causes metal to rust rapidly. If it succeeds at a tongue Strike or Disarm attempt, the vloriak deals 2d6[untyped] damage (doubled on a critical hit) to a metal item the target is wearing or holding, ignoring its Hardness. If the vloriak hits an unattended metal item, the item takes this damage automatically. If a creature uses the Shield Block reaction with a metal shield against a tongue attack, the shield is automatically broken, but no other item is rusted on that attack.",
  rustMonster: "A rust monster's antenna causes metal to rapidly rust and corrode. If it succeeds at an antenna Strike or Disarm attempt with its antenna, the rust monster deals 2d6[untyped] damage (doubled on a critical hit) to a metal item the target is wearing or holding, ignoring its Hardness. If the rust monster hits an unattended metal item, the item takes this damage automatically. If a creature uses the Shield Block reaction with a metal shield against an antenna attack, the shield is automatically broken, but no other item is rusted on that attack.",
};
const passive = (name, text = name === "Rust" ? RUST_TEXTS.vloriak : "") => ({ id: `p-${name}`, type: "action", name, system: { actionType: { value: "passive" }, rules: [], description: { value: text } } });
const reaction = (id, name, html) => ({ id, type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } });

function armorItem({ hp = 18, hardness = 5 } = {}) {
  const system = { hp: { value: hp, max: 20, brokenThreshold: 10 }, hardness, baseItem: "chain-mail", material: { type: null } };
  return { name: "Chain Mail", system, isBroken: false, isDestroyed: false, update: async (d) => (system.hp.value = d["system.hp.value"]) };
}

describe("#979 passive equipment riders at the module's Strike seams", () => {
  beforeEach(() => installFoundryStubs());

  it("a plain candidate Strike: Destructive Strike breaks the target's armor on a critical hit only", async () => {
    const crit = npc({ id: "sentinel", x: 0, y: 0, disposition: -1, items: [passive("Destructive Strike")], strikes: [strikeAction({ outcome: "criticalSuccess" })] });
    const hit = npc({ id: "sentinel2", x: 0, y: 0, disposition: -1, items: [passive("Destructive Strike")], strikes: [strikeAction({ outcome: "success" })] });
    const target = npc({ id: "pcx", x: 0, y: 100, disposition: 1 });
    const spare = npc({ id: "pcy", x: 0, y: 100, disposition: 1 });
    target.actor.wornArmor = armorItem();
    spare.actor.wornArmor = armorItem();
    const combat = makeCombat({ combatants: [crit, hit, target, spare] });

    await rollAndApplyStrike(combat, crit, target);
    await rollAndApplyStrike(combat, hit, spare);

    expect(target.actor.wornArmor.system.hp.value).toBe(10);
    expect(spare.actor.wornArmor.system.hp.value).toBe(18);
    expect(target.applyDamageCalls).toHaveLength(1); // the creature still takes its own damage
  });

  it("a reaction Strike (Avenging Bite) runs the same seam", async () => {
    const jaws = strikeAction({ slug: "jaws", label: "Jaws", outcome: "criticalSuccess" });
    const warg = npc({ id: "warg", x: 100, y: 0, disposition: 1, items: [reaction("ab", "Avenging Bite", AVENGING_BITE), passive("Destructive Strike")], strikes: [jaws] });
    const ally = npc({ id: "ally", x: 0, y: 100, disposition: 1 });
    const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 5, dc: 20, natural: 3, outcome: "failure" })] });
    attacker.actor.wornArmor = armorItem();
    const combat = makeCombat({ combatants: [attacker, warg, ally] });

    await rollAndApplyStrike(combat, attacker, ally);

    expect(jaws.rollCalls).toHaveLength(1);
    expect(attacker.actor.wornArmor.system.hp.value).toBe(10);
  });

  it("a rider failure never blocks the Strike's own damage", async () => {
    const sentinel = npc({ id: "sentinel", x: 0, y: 0, disposition: -1, items: [passive("Destructive Strike")], strikes: [strikeAction({ outcome: "criticalSuccess" })] });
    const target = npc({ id: "pcx", x: 0, y: 100, disposition: 1 });
    target.actor.wornArmor = armorItem();
    target.actor.wornArmor.update = async () => {
      throw new Error("denied");
    };
    const combat = makeCombat({ combatants: [sentinel, target] });
    const err = console.error;
    console.error = () => {};
    try {
      await rollAndApplyStrike(combat, sentinel, target);
    } finally {
      console.error = err;
    }
    expect(target.applyDamageCalls).toHaveLength(1);
  });
});

describe("#1051 Rust and Shield Block at the Strike seam", () => {
  beforeEach(() => {
    installFoundryStubs();
    globalThis.Roll = class {
      constructor(f) {
        this.formula = f;
      }
      async evaluate() {
        this.total = 7;
        return this;
      }
    };
  });

  function steelPiece(name, baseItem, { type = "shield", hp = 20, hardness = 5, carryType = "held" } = {}) {
    const system = { hp: { value: hp, max: 20, brokenThreshold: 10 }, hardness, baseItem, material: { type: null }, equipped: { carryType } };
    return { name, type, system, isBroken: false, isDestroyed: false, update: async (d) => (system.hp.value = d["system.hp.value"]) };
  }
  const tongue = () => strikeAction({ slug: "tongue", label: "Tongue", damageTotal: 9 });

  it("a metal shield that Shield Blocked the tongue Strike is broken and the armor is left alone", async () => {
    const vloriak = npc({ id: "vloriak", x: 0, y: 0, disposition: -1, items: [passive("Rust")], strikes: [tongue()] });
    const guard = npc({ id: "guard", x: 100, y: 0, disposition: 1, items: [reactionItem("Shield Block")], shield: { raised: true, broken: false, destroyed: false, hardness: 5, name: "Steel Shield" } });
    guard.actor.heldShield = steelPiece("Steel Shield", "steel-shield");
    guard.actor.wornArmor = steelPiece("Chain Mail", "chain-mail", { type: "armor", carryType: "worn" });
    const combat = makeCombat({ combatants: [vloriak, guard] });

    await rollAndApplyStrike(combat, vloriak, guard);

    expect(guard.applyDamageCalls[0].shieldBlockRequest).toBe(true);
    expect(guard.actor.heldShield.system.hp.value).toBe(10);
    expect(guard.actor.wornArmor.system.hp.value).toBe(20);
  });
  it("the Rust Monster's antenna Strike (live name Antenna) rusts the armor at the seam (#1051)", async () => {
    const monster = npc({ id: "rm", x: 0, y: 0, disposition: -1, items: [passive("Rust", RUST_TEXTS.rustMonster)], strikes: [strikeAction({ slug: "antenna", label: "Antenna", damageTotal: 9 })] });
    const guard = npc({ id: "guard", x: 100, y: 0, disposition: 1 });
    guard.actor.wornArmor = steelPiece("Chain Mail", "chain-mail", { type: "armor", carryType: "worn" });
    const combat = makeCombat({ combatants: [monster, guard] });

    await rollAndApplyStrike(combat, monster, guard);

    expect(guard.actor.wornArmor.system.hp.value).toBe(13);
  });
  it("the Rust Monster's mandibles Strike does not rust the armor (#1051)", async () => {
    const monster = npc({ id: "rm", x: 0, y: 0, disposition: -1, items: [passive("Rust", RUST_TEXTS.rustMonster)], strikes: [strikeAction({ slug: "mandibles", label: "Mandibles", damageTotal: 9 })] });
    const guard = npc({ id: "guard", x: 100, y: 0, disposition: 1 });
    guard.actor.wornArmor = steelPiece("Chain Mail", "chain-mail", { type: "armor", carryType: "worn" });
    const combat = makeCombat({ combatants: [monster, guard] });

    await rollAndApplyStrike(combat, monster, guard);

    expect(guard.actor.wornArmor.system.hp.value).toBe(20);
  });
  it("without a Shield Block the armor takes the 2d6 instead", async () => {
    const vloriak = npc({ id: "vloriak", x: 0, y: 0, disposition: -1, items: [passive("Rust")], strikes: [tongue()] });
    const guard = npc({ id: "guard", x: 100, y: 0, disposition: 1 });
    guard.actor.heldShield = steelPiece("Steel Shield", "steel-shield");
    guard.actor.wornArmor = steelPiece("Chain Mail", "chain-mail", { type: "armor", carryType: "worn" });
    const combat = makeCombat({ combatants: [vloriak, guard] });

    await rollAndApplyStrike(combat, vloriak, guard);

    expect(guard.actor.heldShield.system.hp.value).toBe(20);
    expect(guard.actor.wornArmor.system.hp.value).toBe(13);
  });
});

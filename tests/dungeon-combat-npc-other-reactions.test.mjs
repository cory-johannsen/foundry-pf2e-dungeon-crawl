import { describe, it, expect, beforeEach } from "vitest";
import { rollAndApplyStrike, handleAttackRollForOtherReactions, handleManualStrikeDamage } from "../scripts/dungeon-combat.mjs";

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


const TAIL_LASH =
  "<p><strong>Trigger</strong> A creature within reach of the dragon's tail takes an action to Strike or attempt a skill check</p><hr /><p><strong>Effect</strong> The dragon Strikes with its tail at the triggering creature at a -2 penalty. If it hits, the creature takes a -2 circumstance penalty to the triggering roll.</p>";
const AVENGING_BITE =
  "<p><strong>Trigger</strong> A creature within reach of the witchwarg's jaws attacks one of the witchwarg's allies.</p><hr /><p><strong>Effect</strong> The witchwarg makes a jaws Strike against the triggering creature.</p>";

function derivedReaction(id, name, html) {
  return { id, type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } };
}

describe("#961 attack-triggered counter-Strikes against an AI attacker's Strike", () => {
  beforeEach(() => installFoundryStubs());

  it("Tail Lash: tail Strike at -2; a hit whose -2 flips the triggering hit to a miss drops its damage", async () => {
    const tail = strikeAction({ slug: "tail", label: "Tail", reach: 15 });
    const dragon = npc({ id: "dragon", x: 200, y: 0, disposition: 1, items: [derivedReaction("tl", "Tail Lash", TAIL_LASH)], strikes: [tail] });
    const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 21, dc: 20, natural: 11 })] });
    const combat = makeCombat({ combatants: [attacker, dragon] });
    const target = npc({ id: "pcx", x: 0, y: 100, disposition: 1 });
    combat.combatants.push(target);

    const outcome = await rollAndApplyStrike(combat, attacker, target);

    expect(tail.rollCalls).toHaveLength(1);
    expect(tail.rollCalls[0].modifiers[0]).toMatchObject({ modifier: -2, type: "untyped" });
    expect(combat.flags.reactionUsed).toEqual({ dragon: 1 });
    expect(outcome).toBe("failure");
    expect(target.applyDamageCalls).toHaveLength(0);
    expect(ChatMessage.calls.at(-1).content).toContain("Tail Lash");
  });

  it("a counter-Strike miss applies no retroactive penalty: the triggering hit stands", async () => {
    const tail = strikeAction({ slug: "tail", label: "Tail", reach: 15, outcome: "failure", total: 5 });
    const dragon = npc({ id: "dragon", x: 200, y: 0, disposition: 1, items: [derivedReaction("tl", "Tail Lash", TAIL_LASH)], strikes: [tail] });
    const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 21, dc: 20, natural: 11 })] });
    const combat = makeCombat({ combatants: [attacker, dragon] });
    const target = npc({ id: "pcx", x: 0, y: 100, disposition: 1 });
    combat.combatants.push(target);

    const outcome = await rollAndApplyStrike(combat, attacker, target);

    expect(tail.rollCalls).toHaveLength(1);
    expect(outcome).toBe("success");
    expect(target.applyDamageCalls).toHaveLength(1);
  });

  it("Avenging Bite fires for an attack on an ally, not for one on the reactor itself", async () => {
    const jaws = strikeAction({ slug: "jaws", label: "Jaws" });
    const warg = npc({ id: "warg", x: 100, y: 0, disposition: 1, items: [derivedReaction("ab", "Avenging Bite", AVENGING_BITE)], strikes: [jaws] });
    const ally = npc({ id: "ally", x: 0, y: 100, disposition: 1 });
    const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 5, dc: 20, natural: 3, outcome: "failure" })] });
    const combat = makeCombat({ combatants: [attacker, warg, ally] });

    await rollAndApplyStrike(combat, attacker, warg);
    expect(jaws.rollCalls).toHaveLength(0);

    await rollAndApplyStrike(combat, attacker, ally);
    expect(jaws.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ warg: 1 });
  });

  it("one reaction per round, and none when the limb is out of reach or the reactor is not agent-controlled", async () => {
    const jaws = strikeAction({ slug: "jaws", label: "Jaws" });
    const far = npc({ id: "far", x: 900, y: 0, disposition: 1, items: [derivedReaction("ab", "Avenging Bite", AVENGING_BITE)], strikes: [strikeAction({ slug: "jaws" })] });
    const manual = npc({ id: "manual", x: 100, y: 0, disposition: 1, agentControlled: false, items: [derivedReaction("ab2", "Avenging Bite", AVENGING_BITE)], strikes: [jaws] });
    const ally = npc({ id: "ally", x: 0, y: 100, disposition: 1 });
    const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 5, dc: 20, natural: 3, outcome: "failure" })] });
    const combat = makeCombat({ combatants: [attacker, far, manual, ally] });

    await rollAndApplyStrike(combat, attacker, ally);

    expect(jaws.rollCalls).toHaveLength(0);
    expect(far.actor.system.actions[0].rollCalls).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
});

describe("#961 attack-triggered counter-Strikes against a player's Strike", () => {
  beforeEach(() => installFoundryStubs());

  function playerAttack({ total = 21, dc = 20, natural = 12, outcome = "success", targetToken = "ally-token" } = {}) {
    const attack = {
      id: "attack1",
      speaker: { scene: "scene1", token: "pc-token" },
      flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: dc }, target: { token: `Scene.scene1.Token.${targetToken}` }, options: ["melee", "item:type:weapon"] } } },
      rolls: [{ total, ...d20(natural) }],
    };
    const damage = {
      id: "damage1",
      speaker: { scene: "scene1", token: "pc-token" },
      flags: { pf2e: { context: { type: "damage-roll", outcome, target: { token: `Scene.scene1.Token.${targetToken}` }, options: ["melee", "item:type:weapon"] } } },
      rolls: [{ total: 9 }],
      item: null,
      update: async () => {},
    };
    game.messages.contents.push(attack, damage);
    return { attack, damage };
  }

  it("Avenging Bite answers the player's attack on an NPC ally with a jaws Strike on the player", async () => {
    const jaws = strikeAction({ slug: "jaws", label: "Jaws" });
    const warg = npc({ id: "warg", x: 100, y: 0, items: [derivedReaction("ab", "Avenging Bite", AVENGING_BITE)], strikes: [jaws] });
    const ally = npc({ id: "ally", x: 200, y: 0 });
    const hero = pc();
    const combat = makeCombat({ combatants: [hero, warg, ally] });
    const { attack } = playerAttack();

    await handleAttackRollForOtherReactions(attack);

    expect(jaws.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ warg: 1 });
  });

  it("a retroactive penalty that turns the player's hit into a miss records it so the damage roll is skipped", async () => {
    const tail = strikeAction({ slug: "tail", label: "Tail", reach: 15 });
    const dragon = npc({ id: "dragon", x: 200, y: 0, items: [derivedReaction("tl", "Tail Lash", TAIL_LASH)], strikes: [tail] });
    const ally = npc({ id: "ally", x: 400, y: 0 });
    const hero = pc();
    const combat = makeCombat({ combatants: [hero, dragon, ally] });
    const { attack, damage } = playerAttack({ total: 21, dc: 20, natural: 11 });

    await handleAttackRollForOtherReactions(attack);
    await handleManualStrikeDamage(damage);

    expect(combat.flags.reactionAttackMisses).toHaveProperty("attack1");
    expect(ally.applyDamageCalls).toHaveLength(0);
  });

  it("ignores an AI attacker's message (those resolve inline)", async () => {
    const jaws = strikeAction({ slug: "jaws", label: "Jaws" });
    const warg = npc({ id: "warg", x: 100, y: 0, items: [derivedReaction("ab", "Avenging Bite", AVENGING_BITE)], strikes: [jaws] });
    const ally = npc({ id: "ally", x: 200, y: 0 });
    const gob = npc({ id: "gob", x: 0, y: 0, disposition: 1 });
    makeCombat({ combatants: [gob, warg, ally] });
    const { attack } = playerAttack();
    attack.speaker.token = "gob-token";

    await handleAttackRollForOtherReactions(attack);

    expect(jaws.rollCalls).toHaveLength(0);
  });
});

import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { rollAndApplyStrike, handleAttackRollForOtherReactions, handleManualStrikeDamage, executeCounterStrikeReaction, collectOtherTriggeredOptions } from "../scripts/dungeon-combat.mjs";
import { buildDerivedReactionDefs } from "../scripts/npc-reaction-triggers.mjs";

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

  // #3154 (refs #3135): an unlinked player's attack (or a base-actor roll from a script) carries speaker.actor and no speaker.token.
  it.each([[{ scene: "scene1", actor: "pc-actor", token: null, alias: "Hero" }], [{ scene: "scene1", actor: "pc-actor" }]])("Avenging Bite answers an unlinked player's attack (speaker %j)", async (speaker) => {
    const jaws = strikeAction({ slug: "jaws", label: "Jaws" });
    const warg = npc({ id: "warg", x: 100, y: 0, items: [derivedReaction("ab", "Avenging Bite", AVENGING_BITE)], strikes: [jaws] });
    const ally = npc({ id: "ally", x: 200, y: 0 });
    const hero = pc();
    const combat = makeCombat({ combatants: [hero, warg, ally] });
    const { attack } = playerAttack();
    attack.speaker = speaker;

    await handleAttackRollForOtherReactions(attack);

    expect(jaws.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ warg: 1 });
  });
  it("an unknown speaker token or a speaker with no actor starts nothing", async () => {
    for (const speaker of [{ scene: "scene1", actor: "pc-actor", token: "elsewhere" }, { scene: "scene1", actor: null, token: null }]) {
      const jaws = strikeAction({ slug: "jaws", label: "Jaws" });
      const warg = npc({ id: "warg", x: 100, y: 0, items: [derivedReaction("ab", "Avenging Bite", AVENGING_BITE)], strikes: [jaws] });
      const combat = makeCombat({ combatants: [pc(), warg, npc({ id: "ally", x: 200, y: 0 })] });
      const { attack } = playerAttack();
      attack.speaker = speaker;
      await handleAttackRollForOtherReactions(attack);
      expect(jaws.rollCalls).toHaveLength(0);
      expect(combat.flags.reactionUsed).toBeUndefined();
    }
  });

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

// ---------------------------------------------------------------------------
// #1402: counter-Strike riders over the REAL pf2e 8.7.2 reaction text.
// ---------------------------------------------------------------------------
const afterEventRows = JSON.parse(readFileSync(new URL("./fixtures/npc-other-reaction-audit.json", import.meta.url), "utf8")).afterEventReactions.rows;
const realHtml = (reaction, creature) => {
  const row = afterEventRows.find((r) => r.reaction === reaction && r.creature === creature);
  if (!row) throw new Error(`no fixture row ${creature}: ${reaction}`);
  return row.html;
};

/** The `chosen` option the executor receives, built from the reactor's real item. */
function chosenFor(reactor, itemId, actionSlug, ctx = {}) {
  const def = buildDerivedReactionDefs(reactor.actor).find((d) => d.itemId === itemId);
  if (!def) throw new Error(`no derived def for ${itemId}`);
  return {
    reactor,
    def,
    ctx: { item: reactor.actor.items.find((i) => i.id === itemId), actionSlug, attackTotal: 25, dcValue: 20, natural: 12, outcome: "success", ...ctx },
  };
}

/** A reactor with one real reaction item and one Strike of the given limb. */
function reactorWith(id, reaction, creature, strike, { x = 200, y = 0, disposition = 1 } = {}) {
  return npc({ id, x, y, disposition, items: [derivedReaction(`${id}-r`, reaction, realHtml(reaction, creature))], strikes: [strike] });
}

describe("#1402 Wrappings Lash: a critical hit disrupts the triggering action", () => {
  beforeEach(() => installFoundryStubs());
  const setup = (counterOutcome) => {
    const wrap = strikeAction({ slug: "web-wrappings", label: "Web Wrappings", reach: 10, outcome: counterOutcome });
    const morrigna = reactorWith("morrigna", "Wrappings Lash", "Morrigna", wrap);
    const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 25, dc: 20, natural: 12 })] });
    const target = npc({ id: "pcx", x: 0, y: 100, disposition: 1 });
    const combat = makeCombat({ combatants: [attacker, morrigna, target] });
    return { wrap, morrigna, attacker, target, combat };
  };

  it("a critical hit drops the triggering Strike (no damage) and reports it disrupted", async () => {
    const { wrap, attacker, target, combat } = setup("criticalSuccess");
    const outcome = await rollAndApplyStrike(combat, attacker, target);
    expect(wrap.rollCalls).toHaveLength(1);
    expect(outcome).toBe("failure");
    expect(target.applyDamageCalls).toHaveLength(0);
    expect(combat.flags.reactionUsed).toEqual({ morrigna: 1 });
  });

  it("a plain hit does not disrupt: the triggering Strike lands", async () => {
    const { wrap, attacker, target, combat } = setup("success");
    const outcome = await rollAndApplyStrike(combat, attacker, target);
    expect(wrap.rollCalls).toHaveLength(1);
    expect(outcome).toBe("success");
    expect(target.applyDamageCalls).toHaveLength(1);
  });

  it("the executor returns disrupted:true on a critical hit and not on a hit or a miss", async () => {
    for (const [counter, expected] of [["criticalSuccess", true], ["success", false], ["failure", false]]) {
      installFoundryStubs();
      const { morrigna, attacker, combat } = setup(counter);
      const result = await executeCounterStrikeReaction(combat, chosenFor(morrigna, "morrigna-r", "web-wrappings"), attacker, null);
      expect(!!result.disrupted, counter).toBe(expected);
      expect(result.turnedToMiss === true, counter).toBe(expected);
    }
  });

  it("a critical hit on an attack that had already missed disrupts nothing it could drop", async () => {
    const { morrigna, attacker, combat } = setup("criticalSuccess");
    const result = await executeCounterStrikeReaction(combat, chosenFor(morrigna, "morrigna-r", "web-wrappings", { outcome: "failure" }), attacker, null);
    expect(result.disrupted).toBe(true);
    expect(result.turnedToMiss).toBe(false);
    expect(result.newOutcome).toBe("failure");
  });

  it("against a player's Strike a critical hit records the attack as missed so its damage roll is skipped", async () => {
    const wrap = strikeAction({ slug: "web-wrappings", label: "Web Wrappings", reach: 10, outcome: "criticalSuccess" });
    const morrigna = reactorWith("morrigna", "Wrappings Lash", "Morrigna", wrap, { disposition: -1 });
    const ally = npc({ id: "ally", x: 0, y: 100 });
    const hero = pc();
    const combat = makeCombat({ combatants: [hero, morrigna, ally] });
    const attack = {
      id: "attack7",
      speaker: { scene: "scene1", token: "pc-token" },
      flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome: "success", dc: { value: 20 }, target: { token: "Scene.scene1.Token.ally-token" }, options: ["melee"] } } },
      rolls: [{ total: 25, ...d20(12) }],
    };
    game.messages.contents.push(attack);

    await handleAttackRollForOtherReactions(attack);

    expect(wrap.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionAttackMisses ?? {}).toHaveProperty("attack7");
  });

  it("is not offered once the reaction is spent, for a reactor that is not agent-controlled, or when the text changed", async () => {
    for (const mutate of [
      (m, combat) => (combat.flags.reactionUsed = { morrigna: 1 }),
      (m) => (m.getFlag = (_mod, key) => (key === "agentControlled" ? false : undefined)),
      (m) => (m.actor.items[0].system.description.value = m.actor.items[0].system.description.value.replace("is disrupted", "is ignored")),
    ]) {
      installFoundryStubs();
      const { wrap, morrigna, attacker, target, combat } = setup("criticalSuccess");
      mutate(morrigna, combat);
      await rollAndApplyStrike(combat, attacker, target);
      expect(wrap.rollCalls).toHaveLength(0);
    }
  });
});

describe("#1402 Tail Lash (every wording not parsed by the grammar) applies the -2 retroactive penalty", () => {
  beforeEach(() => installFoundryStubs());
  const CASES = [
    ["River Drake", null],
    ["Demonic Ocean Drake", null],
    ["Ahrkinos (3-4)", null],
    ["Enraged Bun the Black", null],
    ["Venexus's Chosen", null],
    ["Bog Dragon (Adult)", -2],
  ];
  for (const [creature, strikePenalty] of CASES) {
    it(`${creature}: a hit whose -2 flips the triggering hit drops its damage; the Strike penalty is ${strikePenalty ?? "none"}`, async () => {
      const tail = strikeAction({ slug: "tail", label: "Tail", reach: 15 });
      const reactor = reactorWith("tailer", "Tail Lash", creature, tail);
      const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 21, dc: 20, natural: 11 })] });
      const combat = makeCombat({ combatants: [attacker, reactor] });
      const target = npc({ id: "pcx", x: 0, y: 100, disposition: 1 });
      combat.combatants.push(target);

      const outcome = await rollAndApplyStrike(combat, attacker, target);

      expect(tail.rollCalls).toHaveLength(1);
      if (strikePenalty === null) expect(tail.rollCalls[0].modifiers).toBeUndefined();
      else expect(tail.rollCalls[0].modifiers[0]).toMatchObject({ modifier: strikePenalty, type: "untyped" });
      expect(outcome).toBe("failure");
      expect(target.applyDamageCalls).toHaveLength(0);
      expect(combat.flags.reactionUsed).toEqual({ tailer: 1 });
    });
  }

  it("a -2 that does not flip the triggering hit leaves it standing", async () => {
    const tail = strikeAction({ slug: "tail", label: "Tail", reach: 15 });
    const reactor = reactorWith("tailer", "Tail Lash", "River Drake", tail);
    const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 30, dc: 20, natural: 11 })] });
    const combat = makeCombat({ combatants: [attacker, reactor] });
    const target = npc({ id: "pcx", x: 0, y: 100, disposition: 1 });
    combat.combatants.push(target);
    expect(await rollAndApplyStrike(combat, attacker, target)).toBe("success");
    expect(target.applyDamageCalls).toHaveLength(1);
  });
});

describe("#1402 Quill Thrust: Step toward the attacker, then a quill Strike outside the multiple attack penalty", () => {
  beforeEach(() => installFoundryStubs());
  /** A quill Strike with a MAP ladder: variants[1] and [2] are the -5 / -10 attacks. */
  function quillStrike() {
    const s = strikeAction({ slug: "quill", label: "Quill", reach: 10, outcome: "failure", total: 5 });
    const first = s.variants[0];
    s.variants = [0, 1, 2].map((n) => ({ roll: async (args) => { await first.roll(args); s.rollCalls.at(-1).variant = n; } }));
    return s;
  }
  function setup(x = 200) {
    const quill = quillStrike();
    const peluda = reactorWith("peluda", "Quill Thrust", "Peluda", quill, { x, y: 0 });
    const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1 });
    const combat = makeCombat({ combatants: [attacker, peluda] });
    return { quill, peluda, attacker, combat };
  }

  it("Steps toward the attacker (one square, no reactions) BEFORE the Strike", async () => {
    const { quill, peluda, attacker, combat } = setup();
    const order = [];
    const origRoll = quill.variants[0].roll;
    quill.variants[0].roll = async (a) => { order.push("strike"); return origRoll(a); };
    const steps = [];
    const strideByPosture = async (...args) => { order.push("step"); steps.push(args); return "moved"; };

    await executeCounterStrikeReaction(combat, chosenFor(peluda, "peluda-r", "quill"), attacker, null, { strideByPosture });

    expect(order).toEqual(["step", "strike"]);
    expect(steps[0].slice(0, 4)).toEqual([combat, peluda, "approach", attacker]);
    expect(steps[0][4]).toMatchObject({ maxSquares: 1, suppressReactions: true });
    expect(combat.flags.reactionUsed).toEqual({ peluda: 1 });
  });

  it("through the real movement pipeline the peluda moves one square toward a 10 ft attacker, then Strikes", async () => {
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
    const { quill, peluda, attacker, combat } = setup(200);
    combat.scene.walls = { contents: [] };
    attacker.token.update = peluda.token.update = async function (c) { Object.assign(this, c); };
    await executeCounterStrikeReaction(combat, chosenFor(peluda, "peluda-r", "quill"), attacker, null);
    // one square (Step), ending adjacent to the attacker at (0, 0)
    expect(Math.max(Math.abs(peluda.token.x - 200), Math.abs(peluda.token.y))).toBe(100);
    expect(Math.max(Math.abs(peluda.token.x), Math.abs(peluda.token.y))).toBe(100);
    expect(quill.rollCalls).toHaveLength(1);
  });

  it("a blocked Step (a result, or a throw) still allows the Strike from the current square", async () => {
    for (const strideByPosture of [async () => "no-clear-square", async () => { throw new Error("boom"); }]) {
      installFoundryStubs();
      const { quill, peluda, attacker, combat } = setup();
      await executeCounterStrikeReaction(combat, chosenFor(peluda, "peluda-r", "quill"), attacker, null, { strideByPosture });
      expect(quill.rollCalls).toHaveLength(1);
    }
  });

  it("the Strike is made at the first (no-penalty) variant and the reactor's MAP bookkeeping is untouched", async () => {
    const { quill, peluda, attacker, combat } = setup();
    combat.flags.agentTurnState = { peluda: { mapIncrement: 2, actionsRemaining: 1 } };
    const before = JSON.stringify(combat.flags.agentTurnState);
    await executeCounterStrikeReaction(combat, chosenFor(peluda, "peluda-r", "quill"), attacker, null, { strideByPosture: async () => "moved" });
    expect(quill.rollCalls.map((c) => c.variant)).toEqual([0]);
    expect(quill.rollCalls[0].modifiers).toBeUndefined();
    expect(JSON.stringify(combat.flags.agentTurnState)).toBe(before);
  });

  it("through an AI attacker's melee Strike: offered within 10 feet of the peluda, the reaction is spent, the Strike made", async () => {
    const { quill, peluda, attacker, combat } = setup();
    attacker.actor.system.actions = [strikeAction({ reach: 20, total: 5, dc: 20, natural: 3, outcome: "failure" })];
    await rollAndApplyStrike(combat, attacker, peluda);
    expect(quill.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ peluda: 1 });
  });

  it("not offered for an attacker 15 feet away, an attack on someone else, a spent reaction or changed text", async () => {
    for (const arrange of [
      (c) => (c.peluda.token.x = 300),
      (c) => (c.target = npc({ id: "other", x: 0, y: 100 }), c.combat.combatants.push(c.target)),
      (c) => (c.combat.flags.reactionUsed = { peluda: 1 }),
      (c) => (c.peluda.actor.items[0].system.description.value = c.peluda.actor.items[0].system.description.value.replace("shifts their position", "holds their position")),
    ]) {
      installFoundryStubs();
      const c = setup();
      c.target = c.peluda;
      c.attacker.actor.system.actions = [strikeAction({ reach: 20, total: 5, dc: 20, natural: 3, outcome: "failure" })];
      arrange(c);
      await rollAndApplyStrike(c.combat, c.attacker, c.target);
      expect(c.quill.rollCalls).toHaveLength(0);
    }
  });
});

describe("#1402 the no-range-penalty rider (Vengeful Throw's second range increment)", () => {
  beforeEach(() => installFoundryStubs());
  function setup(distanceSquares) {
    const spear = strikeAction({ slug: "spear-thrown", label: "Spear", outcome: "failure", total: 5 });
    spear.item.isRanged = true;
    spear.item.system.range = 20;
    const marauder = reactorWith("marauder", "Vengeful Throw", "Sedacthy Marauder", spear, { x: 0, y: 0 });
    const damager = npc({ id: "gob", x: distanceSquares * GRID, y: 0, disposition: -1 });
    const combat = makeCombat({ combatants: [damager, marauder] });
    return { spear, marauder, damager, combat };
  }

  it("offsets the -2 range-increment penalty inside the second increment (20-40 ft)", async () => {
    const { spear, marauder, damager, combat } = setup(6); // 30 ft
    await executeCounterStrikeReaction(combat, chosenFor(marauder, "marauder-r", "spear-thrown"), damager, null);
    expect(spear.rollCalls[0].modifiers).toHaveLength(1);
    expect(spear.rollCalls[0].modifiers[0]).toMatchObject({ modifier: 2, type: "untyped" });
  });

  it("adds nothing in the first increment or past the second", async () => {
    for (const squares of [3, 9]) {
      // 15 ft (first increment, no penalty to offset) and 45 ft (third increment: not within the second)
      installFoundryStubs();
      const { spear, marauder, damager, combat } = setup(squares);
      await executeCounterStrikeReaction(combat, chosenFor(marauder, "marauder-r", "spear-thrown"), damager, null);
      expect(spear.rollCalls[0].modifiers, `${squares * 5} ft`).toBeUndefined();
    }
  });
});

describe("#1402 save-damage reactions never run as a counter-Strike", () => {
  beforeEach(() => installFoundryStubs());
  it("a critical melee hit on a cinder dragon does not make a Strike (the save-damage executor owns it)", async () => {
    const jaws = strikeAction({ slug: "jaws", label: "Jaws", reach: 15 });
    const dragon = reactorWith("dragon", "Boiling Blood", "Cinder Dragon (Adult)", jaws, { x: 100, y: 0 });
    const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 40, dc: 20, natural: 15, outcome: "criticalSuccess" })] });
    const combat = makeCombat({ combatants: [attacker, dragon] });
    await rollAndApplyStrike(combat, attacker, dragon);
    expect(jaws.rollCalls).toHaveLength(0);
    // Task 2 asserted the reaction stayed unspent (no executor existed yet); #1402 Task 4's
    // executeSaveDamageReaction now owns it (tests/dungeon-combat-save-damage-reaction.test.mjs).
    void combat;
  });
});

// #1403: the Strike half of the "Strike or skill check" trigger runs through the
// same attack-reaction path under the new actionInReach kind.
describe("#1403 actionInReach: the Strike half of Tail Lash / Wrappings Lash", () => {
  beforeEach(() => installFoundryStubs());
  const CASES = [
    ["Tail Lash", "River Drake", "Tail", 15],
    ["Tail Lash", "Black Dragon (Adult)", "Tail", 15],
    ["Tail Lash", "Bog Dragon (Adult)", "Tail", 15],
    ["Tail Lash", "Venexus's Chosen", "Tail", 15],
    ["Wrappings Lash", "Morrigna", "Web Wrappings", 10],
  ];
  const attackMessage = (outcome = "success") => ({
    flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, options: ["melee"] } } },
    rolls: [{ total: 25, ...d20(12) }],
  });
  function setup(creature, reaction, slug, reach, { x = 200 } = {}) {
    const strike = strikeAction({ slug: slug.toLowerCase().replace(" ", "-"), label: slug, reach });
    const reactor = reactorWith("tailer", reaction, creature, strike, { x });
    const attacker = npc({ id: "gob", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 21, dc: 20, natural: 11 })] });
    const target = npc({ id: "pcx", x: 0, y: 100, disposition: 1 });
    const combat = makeCombat({ combatants: [attacker, reactor, target] });
    return { strike, reactor, attacker, target, combat };
  }

  for (const [reaction, creature, slug, reach] of CASES) {
    it(`${creature}: a Strike by a creature in reach of the ${slug} offers the reaction under actionInReach`, () => {
      const { reactor, attacker, target, combat } = setup(creature, reaction, slug, reach);
      const options = collectOtherTriggeredOptions(combat, attacker, target, attackMessage(), "success");
      expect(options).toHaveLength(1);
      expect(options[0].reactor.id).toBe(reactor.id);
      expect(options[0].def.triggers).toEqual(["actionInReach"]);
      expect(options[0].def.triggerParams).toMatchObject({ strike: true, skillCheck: true });
    });
    it(`${creature}: a Strike by a creature outside the ${slug}'s reach offers nothing`, () => {
      const { attacker, target, combat } = setup(creature, reaction, slug, reach, { x: 1000 });
      expect(collectOtherTriggeredOptions(combat, attacker, target, attackMessage(), "success")).toHaveLength(0);
    });
    it(`${creature}: a ranged Strike by a creature in reach still triggers it (the trigger is not melee-only)`, () => {
      const { attacker, target, combat } = setup(creature, reaction, slug, reach);
      const ranged = attackMessage();
      ranged.flags.pf2e.context.options = ["ranged"];
      expect(collectOtherTriggeredOptions(combat, attacker, target, ranged, "success")).toHaveLength(1);
    });
  }

  it("the River Drake still runs its Strike for an AI attacker's Strike, spending the reaction", async () => {
    const { strike, attacker, target, combat } = setup("River Drake", "Tail Lash", "tail", 15);
    const outcome = await rollAndApplyStrike(combat, attacker, target);
    expect(strike.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ tailer: 1 });
    expect(outcome).toBe("failure");
  });
});

// #3011: an impulse attack (the AI Elemental Blast) triggers only the rows whose own trigger text says "attack" (`onImpulseAttack`);
// a row whose text makes the attacker "Strike" is not offered; a Strike message is unchanged.
describe("#3011 collectOtherTriggeredOptions for an Elemental Blast", () => {
  beforeEach(() => installFoundryStubs());
  const message = (action, options = ["ranged"]) => ({
    flags: { pf2e: { context: { type: "attack-roll", action, outcome: "success", dc: { value: 20 }, options, identifier: "fire.fire.ranged.1" } } },
    rolls: [{ total: 25, ...d20(12) }],
  });
  function world(items, strikes, { x = 100, targetIsReactor = false } = {}) {
    const reactor = npc({ id: "reactor", x, y: 0, disposition: 1, items, strikes });
    const attacker = npc({ id: "kin", x: 0, y: 0, disposition: -1, strikes: [strikeAction({ total: 21, dc: 20, natural: 11 })] });
    const target = targetIsReactor ? reactor : npc({ id: "ally", x: 0, y: 100, disposition: 1 });
    const combat = makeCombat({ combatants: targetIsReactor ? [attacker, reactor] : [attacker, reactor, target] });
    return { reactor, attacker, target, combat };
  }
  it("Avenging Bite (\"attacks one of the witchwarg's allies\") is offered for a blast on its ally, with the same row for a Strike", () => {
    const { attacker, target, combat } = world([derivedReaction("ab", "Avenging Bite", AVENGING_BITE)], [strikeAction({ slug: "jaws", label: "Jaws" })]);
    expect(collectOtherTriggeredOptions(combat, attacker, target, message("elemental-blast"), "success")).toHaveLength(1);
    expect(collectOtherTriggeredOptions(combat, attacker, target, message("strike"), "success")).toHaveLength(1);
  });
  it("Tail Lash (\"takes an action to Strike or attempt a skill check\") is offered for a Strike and NOT for a blast", () => {
    const { attacker, target, combat } = world([derivedReaction("tl", "Tail Lash", TAIL_LASH)], [strikeAction({ slug: "tail", label: "Tail", reach: 15 })], { x: 200 });
    expect(collectOtherTriggeredOptions(combat, attacker, target, message("strike"), "success")).toHaveLength(1);
    expect(collectOtherTriggeredOptions(combat, attacker, target, message("elemental-blast"), "success")).toHaveLength(0);
  });
});

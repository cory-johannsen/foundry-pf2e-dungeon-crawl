import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  collectActionInReachSkillOptions,
  commitSkillCheckReaction,
  handleSkillCheckForReactions,
} from "../scripts/dungeon-combat.mjs";
import { installCheckRollWrapper, skillCheckReactionIntercept, CHECK_ROLL_CANCELLED } from "../scripts/check-roll-intercept.mjs";
import { SKILL_REACTION_HANDLED_OPTION } from "../scripts/npc-reactions.mjs";

// #1403: the skill-check half of actionInReach (Tail Lash, Wrappings Lash) over the REAL pf2e
// 8.7.2 reaction text (tests/fixtures/npc-other-reaction-audit.json).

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


function derivedReaction(id, name, html) {
  return { id, type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } };
}

const afterEventRows = JSON.parse(readFileSync(new URL("./fixtures/npc-other-reaction-audit.json", import.meta.url), "utf8")).afterEventReactions.rows;
const realHtml = (reaction, creature) => {
  const row = afterEventRows.find((r) => r.reaction === reaction && r.creature === creature);
  if (!row) throw new Error(`no fixture row ${creature}: ${reaction}`);
  return row.html;
};

/** A reactor with one real reaction item and one Strike of the given limb. */
function reactorWith(id, reaction, creature, strike, { x = 200, y = 0, disposition = 1 } = {}) {
  return npc({ id, x, y, disposition, items: [derivedReaction(`${id}-r`, reaction, realHtml(reaction, creature))], strikes: [strike] });
}


const ACTION_ATTACK = ["action:trip", "item:trait:attack", "self:action:slug:trip"];
const rollerPc = () => pc({ id: "pc", x: 0, y: 0 });
const skillCtx = (over = {}) => ({ type: "skill-check", options: ["action:trip", "item:trait:attack"], ...over });

function setup(reaction, creature, slug, reach, { x = 200, strikeOver = {} } = {}) {
  const strike = strikeAction({ slug: slug.toLowerCase().replace(" ", "-"), label: slug, reach, ...strikeOver });
  const reactor = reactorWith("tailer", reaction, creature, strike, { x, disposition: -1 });
  const roller = rollerPc();
  const combat = makeCombat({ combatants: [roller, reactor] });
  return { strike, reactor, roller, combat };
}

describe("collectActionInReachSkillOptions (#1403)", () => {
  beforeEach(() => installFoundryStubs());

  it("offers Tail Lash for an action skill check by a creature in reach of the tail", () => {
    const { roller, combat, reactor } = setup("Tail Lash", "River Drake", "Tail", 15);
    const options = collectActionInReachSkillOptions(combat, roller, skillCtx());
    expect(options).toHaveLength(1);
    expect(options[0].reactor.id).toBe(reactor.id);
    expect(options[0].def.triggers).toEqual(["actionInReach"]);
    expect(options[0].ctx.actionSlug).toBe("tail");
  });

  it("offers Wrappings Lash for Morrigna the same way", () => {
    const { roller, combat } = setup("Wrappings Lash", "Morrigna", "Web Wrappings", 10);
    expect(collectActionInReachSkillOptions(combat, roller, skillCtx())).toHaveLength(1);
  });

  it.each([
    ["a plain sheet skill roll (no action marker)", { options: ["skill:athletics"] }],
    ["only the self: action echo (not the made-as-an-action marker)", { options: ["self:action:slug:trip", "self:action:trait:attack"] }],
    ["no options at all", { options: undefined }],
  ])("offers nothing for %s", (_n, over) => {
    const { roller, combat } = setup("Tail Lash", "River Drake", "Tail", 15);
    expect(collectActionInReachSkillOptions(combat, roller, skillCtx(over))).toHaveLength(0);
  });

  it("a truthy context.action is the made-as-an-action marker too", () => {
    const { roller, combat } = setup("Tail Lash", "River Drake", "Tail", 15);
    expect(collectActionInReachSkillOptions(combat, roller, { type: "skill-check", options: ["skill:athletics"], action: "trip" })).toHaveLength(1);
  });

  it("offers nothing outside the limb's reach", () => {
    const { roller, combat } = setup("Tail Lash", "River Drake", "Tail", 15, { x: 1000 });
    expect(collectActionInReachSkillOptions(combat, roller, skillCtx())).toHaveLength(0);
  });

  it("offers nothing once the reactor spent its reaction this round", () => {
    const { roller, combat } = setup("Tail Lash", "River Drake", "Tail", 15);
    combat.flags.reactionUsed = { tailer: 1 };
    expect(collectActionInReachSkillOptions(combat, roller, skillCtx())).toHaveLength(0);
  });

  it("offers nothing for a roller on the reactor's own side, a defeated reactor or a player-controlled reactor", () => {
    const { roller, combat, reactor } = setup("Tail Lash", "River Drake", "Tail", 15);
    reactor.token.disposition = 1;
    expect(collectActionInReachSkillOptions(combat, roller, skillCtx())).toHaveLength(0);
    reactor.token.disposition = -1;
    reactor.isDefeated = true;
    expect(collectActionInReachSkillOptions(combat, roller, skillCtx())).toHaveLength(0);
    reactor.isDefeated = false;
    reactor.getFlag = () => false;
    expect(collectActionInReachSkillOptions(combat, roller, skillCtx())).toHaveLength(0);
  });

  describe("Bog dragon: the skill-check half is limited to an attack action (attackActionOnly)", () => {
    it("an action WITHOUT the attack trait does not trigger it", () => {
      const { roller, combat } = setup("Tail Lash", "Bog Dragon (Adult)", "Tail", 15);
      expect(collectActionInReachSkillOptions(combat, roller, skillCtx({ options: ["action:seek"] }))).toHaveLength(0);
    });
    it.each([["item:trait:attack"], ["attack"], ["self:action:trait:attack"]])("an action carrying %s does", (opt) => {
      const { roller, combat } = setup("Tail Lash", "Bog Dragon (Adult)", "Tail", 15);
      expect(collectActionInReachSkillOptions(combat, roller, skillCtx({ options: ["action:trip", opt] }))).toHaveLength(1);
    });
    it("a non-attack action still triggers the other Tail Lash wordings (River Drake)", () => {
      const { roller, combat } = setup("Tail Lash", "River Drake", "Tail", 15);
      expect(collectActionInReachSkillOptions(combat, roller, skillCtx({ options: ["action:seek"] }))).toHaveLength(1);
    });
  });
});

describe("commitSkillCheckReaction (#1403)", () => {
  beforeEach(() => installFoundryStubs());

  async function commit(reaction, creature, slug, reach, outcome) {
    const s = setup(reaction, creature, slug, reach, { strikeOver: { outcome } });
    const [chosen] = collectActionInReachSkillOptions(s.combat, s.roller, skillCtx());
    const result = await commitSkillCheckReaction(s.combat, chosen, s.roller, { slug: "athletics" }, { type: "skill-check" });
    return { ...s, result };
  }

  it("Tail Lash hit: the Strike runs, the reaction is spent, and a -2 circumstance penalty is returned for the roll", async () => {
    const { strike, combat, result } = await commit("Tail Lash", "River Drake", "Tail", 15, "success");
    expect(strike.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ tailer: 1 });
    expect(result.cancel).toBe(false);
    expect(result.penalty).toMatchObject({ modifier: -2, type: "circumstance" });
    expect(result.penalty.slug).toBeTruthy();
  });

  it("Tail Lash critical hit also takes the -2 and does not cancel", async () => {
    const { result } = await commit("Tail Lash", "River Drake", "Tail", 15, "criticalSuccess");
    expect(result.cancel).toBe(false);
    expect(result.penalty).toMatchObject({ modifier: -2, type: "circumstance" });
  });

  it("Tail Lash miss: spent, no penalty, no cancel", async () => {
    const { combat, result } = await commit("Tail Lash", "River Drake", "Tail", 15, "failure");
    expect(combat.flags.reactionUsed).toEqual({ tailer: 1 });
    expect(result).toEqual({ penalty: null, cancel: false });
  });

  it("Wrappings Lash critical hit cancels the roll (the action stays spent) with no penalty", async () => {
    const { strike, combat, result } = await commit("Wrappings Lash", "Morrigna", "Web Wrappings", 10, "criticalSuccess");
    expect(strike.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ tailer: 1 });
    expect(result).toEqual({ penalty: null, cancel: true });
  });

  it("Wrappings Lash plain hit: no change to the roll", async () => {
    const { result } = await commit("Wrappings Lash", "Morrigna", "Web Wrappings", 10, "success");
    expect(result).toEqual({ penalty: null, cancel: false });
  });

  it("announces the reaction in chat", async () => {
    await commit("Tail Lash", "River Drake", "Tail", 15, "success");
    expect(ChatMessage.calls.at(-1).content).toContain("Tail Lash");
  });
});

describe("the wrapper end to end: reaction before the roll, once per check (#1403)", () => {
  beforeEach(() => installFoundryStubs());

  function wire(reaction, creature, slug, reach, outcome) {
    const s = setup(reaction, creature, slug, reach, { strikeOver: { outcome } });
    const order = [];
    s.strike.variants[0].roll = async (args) => {
      order.push("strike");
      s.strike.rollCalls.push(args);
      game.messages.contents.push({
        id: "atk1",
        flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, options: ["melee"] } } },
        rolls: [{ total: 25, ...d20(12) }],
      });
    };
    const original = vi.fn(async () => {
      order.push("roll");
      return { total: 18 };
    });
    const checkClass = { roll: original };
    installCheckRollWrapper({
      checkClass,
      modifierClass: game.pf2e.Modifier,
      intercept: skillCheckReactionIntercept({
        getCombat: () => s.combat,
        collectOptions: collectActionInReachSkillOptions,
        commit: commitSkillCheckReaction,
      }),
    });
    const check = { slug: "athletics", push: vi.fn(() => order.push("push")) };
    const context = { type: "skill-check", token: { id: "pc-token" }, actor: { id: "pc-actor" }, options: new Set(ACTION_ATTACK) };
    return { ...s, order, original, checkClass, check, context };
  }

  it("a hit adds the -2 to the check before the original roll, after the Strike", async () => {
    const w = wire("Tail Lash", "River Drake", "Tail", 15, "success");
    await w.checkClass.roll(w.check, w.context);
    expect(w.order).toEqual(["strike", "push", "roll"]);
    expect(w.check.push.mock.calls[0][0]).toMatchObject({ modifier: -2, type: "circumstance" });
  });

  it("a critical hit cancels the roll: the original never runs and the call returns null", async () => {
    const w = wire("Wrappings Lash", "Morrigna", "Web Wrappings", 10, "criticalSuccess");
    expect(await w.checkClass.roll(w.check, w.context)).toBeNull();
    expect(w.order).toEqual(["strike"]);
    expect(w.original).not.toHaveBeenCalled();
    expect(w.combat.flags.reactionUsed).toEqual({ tailer: 1 });
  });

  it("the same check's chat message does not fire the reaction a second time", async () => {
    const w = wire("Tail Lash", "River Drake", "Tail", 15, "success");
    await w.checkClass.roll(w.check, w.context);
    const seen = w.original.mock.calls[0][1].options;
    const options = Array.from(seen);
    expect(options).toContain(SKILL_REACTION_HANDLED_OPTION);
    const message = { id: "chk1", speaker: { scene: "scene1", token: "pc-token" }, flags: { pf2e: { context: { type: "skill-check", options } } } };
    w.combat.flags.reactionUsed = {};
    await handleSkillCheckForReactions(message);
    expect(w.strike.rollCalls).toHaveLength(1);
  });
});

describe("handleSkillCheckForReactions: the player-client fallback (#1403)", () => {
  beforeEach(() => installFoundryStubs());
  const message = (over = {}) => ({
    id: "chk1",
    speaker: { scene: "scene1", token: "pc-token" },
    flags: { pf2e: { context: { type: "skill-check", options: ACTION_ATTACK, ...over } } },
  });

  it("answers a player's action skill check after the fact with the Strike, and says it cannot change the roll", async () => {
    const { strike, combat } = setup("Tail Lash", "River Drake", "Tail", 15);
    await handleSkillCheckForReactions(message());
    expect(strike.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ tailer: 1 });
    const text = ChatMessage.calls.map((c) => c.content).join("\n");
    expect(text).toMatch(/after the roll|already rolled|too late/i);
  });

  it("a critical hit after the fact does not cancel anything and applies no -2", async () => {
    const { strike } = setup("Wrappings Lash", "Morrigna", "Web Wrappings", 10, { strikeOver: { outcome: "criticalSuccess" } });
    await handleSkillCheckForReactions(message());
    expect(strike.rollCalls).toHaveLength(1);
  });

  it.each([
    ["a secret check", { options: [...ACTION_ATTACK, "secret"] }],
    ["a check already handled by the wrapper", { options: [...ACTION_ATTACK, SKILL_REACTION_HANDLED_OPTION] }],
    ["a plain sheet skill roll", { options: ["skill:athletics"] }],
    ["a saving throw", { type: "saving-throw" }],
    ["an attack roll", { type: "attack-roll" }],
  ])("does nothing for %s", async (_n, over) => {
    const { strike } = setup("Tail Lash", "River Drake", "Tail", 15);
    await handleSkillCheckForReactions(message(over));
    expect(strike.rollCalls).toHaveLength(0);
  });

  // #3154 (refs #3135): an unlinked creature's check (or a base-actor roll from a script) carries speaker.actor and no speaker.token.
  it.each([[{ scene: "scene1", actor: "pc-actor", token: null, alias: "pc" }], [{ scene: "scene1", actor: "pc-actor" }]])("an unlinked roller's action skill check (speaker %j) is answered too", async (speaker) => {
    const { strike, combat } = setup("Tail Lash", "River Drake", "Tail", 15);
    await handleSkillCheckForReactions({ ...message(), speaker });
    expect(strike.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ tailer: 1 });
  });
  it("an unknown token, no actor or an empty speaker is answered by nothing", async () => {
    const { strike } = setup("Tail Lash", "River Drake", "Tail", 15);
    for (const speaker of [{ scene: "scene1", actor: "pc-actor", token: "elsewhere" }, { scene: "scene1", actor: null, token: null }, { scene: "scene1" }]) {
      await handleSkillCheckForReactions({ ...message(), speaker });
    }
    expect(strike.rollCalls).toHaveLength(0);
  });

  it("only the active GM client handles it", async () => {
    const { strike } = setup("Tail Lash", "River Drake", "Tail", 15);
    game.users.activeGM = { isSelf: false };
    await handleSkillCheckForReactions(message());
    expect(strike.rollCalls).toHaveLength(0);
  });
});

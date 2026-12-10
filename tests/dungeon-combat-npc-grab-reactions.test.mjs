import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  registerNpcGrabReactions,
  collectGrabReactorOptions,
  executeCounterStrikeReaction,
} from "../scripts/dungeon-combat.mjs";
import { recordGrab } from "../scripts/dungeon-strike-riders.mjs";
import { classifyReactionItem, buildDerivedReactionDefs } from "../scripts/npc-reaction-triggers.mjs";

// #1403: reactorGrabs and Deadly Mandibles, over the REAL pf2e 8.7.2 reaction text
// (tests/fixtures/npc-other-reaction-audit.json): "The giant mantis Grabs a creature with its leg" ->
// "pulls the creature adjacent to it, then makes a mandibles Strike against the creature".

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



const auditRows = JSON.parse(readFileSync(new URL("./fixtures/npc-other-reaction-audit.json", import.meta.url), "utf8")).rows;
const realHtml = (reaction, creature) => {
  const row = auditRows.find((r) => r.reaction === reaction && r.creature === creature);
  if (!row) throw new Error(`no fixture row ${creature}: ${reaction}`);
  return row.html;
};
const MANDIBLES_HTML = realHtml("Deadly Mandibles", "Giant Mantis");

function mantisSetup({ mantisX = 0, heroX = 400, html = MANDIBLES_HTML, mantisItems = null } = {}) {
  const hero = pc({ id: "hero", x: heroX, y: 0 });
  hero.token.update = async function (c) { Object.assign(this, c); };
  const mandibles = strikeAction({ slug: "mandibles", label: "Mandibles", reach: null });
  const sample = { heroXAtStrike: null };
  const original = mandibles.variants[0].roll;
  mandibles.variants[0].roll = async (args) => {
    sample.heroXAtStrike = hero.token.x;
    return original(args);
  };
  const mantis = npc({
    id: "mantis",
    x: mantisX,
    y: 0,
    disposition: -1,
    items: mantisItems ?? [derivedReaction("mantis-r", "Deadly Mandibles", html)],
    strikes: [mandibles],
  });
  mantis.token.update = async function (c) { Object.assign(this, c); };
  const combat = makeCombat({ combatants: [hero, mantis] });
  combat.scene.walls = { contents: [] };
  return { hero, mantis, mandibles, combat, sample };
}

describe("Deadly Mandibles: a leg grab by the giant mantis (#1403)", () => {
  let off;
  beforeEach(() => {
    installFoundryStubs();
    off = registerNpcGrabReactions();
  });
  afterEach(() => off());

  it("pulls the grabbed creature adjacent FIRST, then makes the mandibles Strike, spending the reaction", async () => {
    const { hero, mantis, mandibles, combat, sample } = mantisSetup();
    await recordGrab(combat, mantis, hero, { limb: "leg" });
    expect(hero.token.x).toBe(100);
    expect(sample.heroXAtStrike).toBe(100);
    expect(mandibles.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ mantis: 1 });
    expect(ChatMessage.calls.at(-1).content).toContain("Deadly Mandibles");
  });

  it("already adjacent: no pull, only the Strike", async () => {
    const { hero, mantis, mandibles, combat } = mantisSetup({ heroX: 100 });
    await recordGrab(combat, mantis, hero, { limb: "leg" });
    expect(hero.token.x).toBe(100);
    expect(mandibles.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ mantis: 1 });
  });

  it("no legal adjacent space: the target stays, nothing is rolled and the reaction is NOT spent", async () => {
    const { hero, mantis, mandibles, combat } = mantisSetup();
    const ring = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        ring.push(npc({ id: `wall${dx}${dy}`, x: dx * 100, y: dy * 100, disposition: -1 }));
      }
    }
    combat.combatants.push(...ring);
    await recordGrab(combat, mantis, hero, { limb: "leg" });
    expect(hero.token.x).toBe(400);
    expect(mandibles.rollCalls).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("a second recordGrab for the same grab in the same round does not fire it again", async () => {
    const { hero, mantis, mandibles, combat } = mantisSetup();
    await recordGrab(combat, mantis, hero, { limb: "leg" });
    combat.flags.reactionUsed = {};
    await recordGrab(combat, mantis, hero, { limb: "leg" });
    expect(mandibles.rollCalls).toHaveLength(1);
  });

  it("a grab with another limb (not its leg) does nothing", async () => {
    const { hero, mantis, mandibles, combat } = mantisSetup();
    await recordGrab(combat, mantis, hero, { limb: "mandibles" });
    expect(mandibles.rollCalls).toHaveLength(0);
    expect(hero.token.x).toBe(400);
    await recordGrab(combat, mantis, hero, {});
    expect(mandibles.rollCalls).toHaveLength(0);
  });

  it("a grab by a creature without Deadly Mandibles does nothing", async () => {
    const { hero, combat } = mantisSetup();
    const ogre = npc({ id: "ogre", x: 300, y: 0, disposition: -1, strikes: [strikeAction({ slug: "mandibles" })] });
    combat.combatants.push(ogre);
    await recordGrab(combat, ogre, hero, { limb: "leg" });
    expect(ogre.actor.system.actions[0].rollCalls).toHaveLength(0);
    expect(hero.token.x).toBe(400);
  });

  it("a mantis that already spent its reaction this round does nothing", async () => {
    const { hero, mantis, mandibles, combat } = mantisSetup();
    combat.flags.reactionUsed = { mantis: 1 };
    await recordGrab(combat, mantis, hero, { limb: "leg" });
    expect(mandibles.rollCalls).toHaveLength(0);
    expect(hero.token.x).toBe(400);
  });

  it("a mantis whose item text changed (no longer the pinned wording) does nothing", async () => {
    const changed = MANDIBLES_HTML.replace("pulls the creature adjacent to it, then makes a mandibles Strike against the creature", "pulls the creature close, then makes a mandibles Strike");
    const { hero, mantis, mandibles, combat } = mantisSetup({ html: changed });
    await recordGrab(combat, mantis, hero, { limb: "leg" });
    expect(mandibles.rollCalls).toHaveLength(0);
    expect(hero.token.x).toBe(400);
  });

  it("only the active GM client reacts", async () => {
    const { hero, mantis, mandibles, combat } = mantisSetup();
    game.users.activeGM = { isSelf: false };
    await recordGrab(combat, mantis, hero, { limb: "leg" });
    expect(mandibles.rollCalls).toHaveLength(0);
  });

  it("a player-controlled mantis-bearer is never auto-reacted for", async () => {
    const { hero, mantis, mandibles, combat } = mantisSetup();
    mantis.getFlag = () => false;
    await recordGrab(combat, mantis, hero, { limb: "leg" });
    expect(mandibles.rollCalls).toHaveLength(0);
  });
});

describe("collectGrabReactorOptions (#1403)", () => {
  beforeEach(() => installFoundryStubs());
  it("offers Deadly Mandibles for a leg grab, with the Strike resolved without a reach check (the pull brings the target in)", () => {
    const { hero, mantis, combat } = mantisSetup();
    const options = collectGrabReactorOptions(combat, mantis, hero, "leg");
    expect(options).toHaveLength(1);
    expect(options[0].reactor.id).toBe("mantis");
    expect(options[0].def.triggers).toEqual(["reactorGrabs"]);
    expect(options[0].def.riders).toMatchObject({ pullFirst: true });
    expect(options[0].ctx.actionSlug).toBe("mandibles");
  });
  it("offers nothing for another limb", () => {
    const { hero, mantis, combat } = mantisSetup();
    expect(collectGrabReactorOptions(combat, mantis, hero, "jaws")).toHaveLength(0);
    expect(collectGrabReactorOptions(combat, mantis, hero, null)).toHaveLength(0);
  });
});

describe("the pullFirst rider (#1403)", () => {
  beforeEach(() => installFoundryStubs());
  const run = async (movedSquares, heroX = 400) => {
    const s = mantisSetup({ heroX });
    const [chosen] = collectGrabReactorOptions(s.combat, s.mantis, s.hero, "leg");
    const pullTokenToward = vi.fn(async () => {
      if (movedSquares) s.hero.token.x = Math.max(100, heroX - movedSquares * 100);
      return { movedSquares };
    });
    const result = await executeCounterStrikeReaction(s.combat, chosen, s.hero, { source: "policy" }, { pullTokenToward });
    return { ...s, result, pullTokenToward };
  };

  it("pulls the full way (3 squares to get from 4 to adjacent), then Strikes", async () => {
    const { pullTokenToward, mandibles, combat } = await run(3);
    expect(pullTokenToward.mock.calls[0][3]).toBe(3);
    expect(mandibles.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ mantis: 1 });
  });
  it("a pull that moved nothing leaves the reaction unspent and rolls nothing", async () => {
    const { mandibles, combat, result } = await run(0);
    expect(mandibles.rollCalls).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(result.performed).toBe(false);
  });
  it("a partial pull spends the reaction (the creature moved) but the Strike does not reach, so none is rolled", async () => {
    const { mandibles, combat } = await run(1);
    expect(mandibles.rollCalls).toHaveLength(0);
    expect(combat.flags.reactionUsed).toEqual({ mantis: 1 });
  });
  it("an already adjacent target is not pulled", async () => {
    const { pullTokenToward, mandibles } = await run(0, 100);
    expect(pullTokenToward).not.toHaveBeenCalled();
    expect(mandibles.rollCalls).toHaveLength(1);
  });
});

describe("real-text pinning (#1403)", () => {
  it("exactly one real row is Deadly Mandibles; the other reactorGrabs rows are Fast Swallow (#1421)", () => {
    expect(auditRows.filter((r) => r.reaction === "Deadly Mandibles")).toHaveLength(1);
    const grabs = auditRows.filter((r) => r.trigger === "reactorGrabs");
    expect(grabs).toHaveLength(11);
    const classify = (row) =>
      classifyReactionItem({ id: "x", name: row.reaction, type: "action", system: { actionType: { value: "reaction" }, description: { value: row.html } } });
    for (const row of grabs) {
      const c = classify(row);
      expect(c.executable, `${row.creature}: ${row.reaction}`).toBe(row.reaction === "Deadly Mandibles" || row.reaction === "Fast Swallow");
    }
  });
  it("Fast Swallow is offered now (#1421; the swallow side is in dungeon-combat-fast-swallow.test.mjs)", () => {
    const swallows = auditRows.filter((r) => r.reaction === "Fast Swallow");
    expect(swallows.length).toBeGreaterThan(0);
    for (const row of swallows) {
      const defs = buildDerivedReactionDefs({
        items: [{ id: "x", name: row.reaction, type: "action", system: { actionType: { value: "reaction" }, description: { value: row.html } } }],
      });
      expect(defs, row.creature).toHaveLength(1);
      expect(defs[0].shape, row.creature).toBe("useAbility");
    }
  });
});

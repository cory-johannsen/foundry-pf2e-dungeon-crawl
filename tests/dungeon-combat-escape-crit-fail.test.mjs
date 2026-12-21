import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { collectEscapeCritFailOptions, handleEscapeCritFail, resolveReactions, executeCounterStrikeReaction } from "../scripts/dungeon-combat.mjs";
import { executeEscapeGrab } from "../scripts/escape-grab.mjs";
import { runEscapeCritFailReaction } from "../scripts/escape-crit-fail-reaction.mjs";
import { recordGrab } from "../scripts/dungeon-strike-riders.mjs";

// #1893: Savage and Tear Flesh strike a creature they hold that critically fails an Escape. Every reactor here
// carries a REAL pf2e 8.7.2 item (tests/fixtures/npc-skill-reactions-slice.json) that goes through the real
// reactionItemsFor / classifyReactionItem / override path; the grab records are written by the real recordGrab.

const GRID = 100;
let idCounter;

function installFoundryStubs() {
  idCounter = 0;
  const settings = { movementStepDelayMs: 0, agentServiceUrl: "", agentServiceApiKey: "k", dungeonRuns: {} };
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
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => settings[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: { Modifier: class { constructor(data) { Object.assign(this, data); } } },
  };
}

const d20 = (face) => ({ dice: [{ faces: 20, results: [{ result: face, active: true }] }] });

function strikeAction({ slug = "stinger", label = "Stinger", reach = null, outcome = "success", ready = true } = {}) {
  const rollCalls = [];
  return {
    type: "strike", ready, slug, label,
    traits: reach ? [{ name: `reach-${reach}` }] : [],
    item: { slug, isRanged: false, system: { attackEffects: { value: [] } } },
    rollCalls,
    variants: [{
      roll: async (args) => {
        rollCalls.push(args);
        game.messages.contents.push({
          id: `atk${game.messages.contents.length}`,
          flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, options: ["melee"] } } },
          rolls: [{ total: 25, ...d20(10) }],
        });
      },
    }],
    damage: async () => ({ total: 6 }),
    critical: async () => ({ total: 12 }),
  };
}

const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-skill-reactions-slice.json", import.meta.url), "utf8"));
const realItem = (hash) => {
  const r = slice.find((x) => x.descriptionHash === hash && x.system.actionType.value === "reaction");
  if (!r) throw new Error(`no fixture item ${hash}`);
  return { id: `item-${hash}`, type: "action", name: r.name, system: r.system };
};

/** A DelegatedCollection-shaped condition list (live `actor.conditions` iterates its VALUES). */
class ConditionCollection {
  constructor(slugs) { this.map = new Map(slugs.map((s, i) => [`c${i}`, { id: `c${i}`, slug: s, type: "condition" }])); }
  [Symbol.iterator]() { return this.map.values(); }
}

function npc({ id, x = 0, y = 0, disposition = -1, items = [], strikes = [], agentControlled = true, name = id, athleticsDc = null } = {}) {
  const flags = { agentControlled };
  return {
    id, name, tokenId: `${id}-token`, isDefeated: false,
    token: { id: `${id}-token`, x, y, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-actor`, uuid: `Actor.${id}`, type: "npc", items, attributes: { shield: null },
      skills: athleticsDc == null ? {} : { athletics: { dc: { value: athleticsDc } } },
      system: { actions: strikes, attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async () => {},
    },
  };
}

function pc({ id = "pc", x = 0, y = 0, conditions = ["grabbed"], liveShape = false } = {}) {
  const c = npc({ id, x, y, disposition: 1, agentControlled: false, name: "Hero" });
  c.actor.id = "pc-actor";
  c.actor.type = "character";
  c.actor.conditions = liveShape ? new ConditionCollection(conditions) : conditions.map((slug) => ({ slug }));
  return c;
}

function makeCombat({ combatants, round = 1, sceneId = "scene1" } = {}) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1", round, turn: 0, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null,
    scene: { id: sceneId, grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

const SAVAGE_ITEMS = [
  ["16d859475a3952", "Barbtongued Wyvern / Bloom Wyvern"],
  ["1898de4b39047a", "Minognos-Ushad"],
  ["049e55f869d466", "Bloodwing"],
];
const ALL_ITEMS = [...SAVAGE_ITEMS, ["180ba67c3b8ed1", "Wyvern"], ["198c6539078429", "Barnacle Ghoul"]];

/** The reactor holds the roller: the real recordGrab writes the grab record. */
async function scene(hash, { rollerConditions = ["grabbed"], liveShape = false, strike = strikeAction({ slug: hash === "198c6539078429" ? "claw" : "stinger" }), reactorX = 100, extra = {} } = {}) {
  const reactor = npc({ id: "holder", x: reactorX, items: [realItem(hash)], strikes: [strike], athleticsDc: 30, ...extra });
  const roller = pc({ conditions: rollerConditions, liveShape });
  const combat = makeCombat({ combatants: [roller, reactor] });
  await recordGrab(combat, reactor, roller, { limb: "jaws" });
  return { reactor, roller, combat, strike };
}

describe("collectEscapeCritFailOptions (#1893)", () => {
  beforeEach(() => installFoundryStubs());

  it.each(ALL_ITEMS)("offers the real item %s (%s) for a critical failure by the creature it holds", async (hash) => {
    const { reactor, roller, combat } = await scene(hash);
    const options = collectEscapeCritFailOptions(combat, roller, { outcome: "criticalFailure" });
    expect(options).toHaveLength(1);
    expect(options[0].reactor.id).toBe(reactor.id);
    expect(options[0].def.triggers).toEqual(["escapeCritFail"]);
    expect(options[0].ctx.actionSlug).toBe(hash === "198c6539078429" ? "claw" : "stinger");
    expect(options[0].ctx.item.id).toBe(`item-${hash}`);
  });

  it("reads a live-shaped condition collection (iterating yields the condition items) the same as an array", async () => {
    const { roller, combat } = await scene("16d859475a3952", { liveShape: true });
    expect(collectEscapeCritFailOptions(combat, roller, { outcome: "criticalFailure" })).toHaveLength(1);
  });

  it.each(["failure", "success", "criticalSuccess"])("offers nothing for a %s", async (outcome) => {
    const { roller, combat } = await scene("16d859475a3952");
    expect(collectEscapeCritFailOptions(combat, roller, { outcome })).toEqual([]);
  });

  it("offers nothing for a creature held by ANOTHER grabber, and only the holder of two reactors is offered", async () => {
    const holder = npc({ id: "holder", x: 100, items: [realItem("16d859475a3952")], strikes: [strikeAction()] });
    const other = npc({ id: "other", x: 0, y: 100, items: [{ ...realItem("1898de4b39047a"), id: "item-other" }], strikes: [strikeAction()] });
    const roller = pc();
    const combat = makeCombat({ combatants: [roller, holder, other] });
    await recordGrab(combat, holder, roller, { limb: "jaws" });
    expect(collectEscapeCritFailOptions(combat, roller, { outcome: "criticalFailure" }).map((o) => o.reactor.id)).toEqual(["holder"]);
    const lone = npc({ id: "lone", x: 100, items: [realItem("16d859475a3952")], strikes: [strikeAction()] });
    const c2 = makeCombat({ combatants: [roller, lone] });
    expect(collectEscapeCritFailOptions(c2, roller, { outcome: "criticalFailure" })).toEqual([]);
  });

  it("offers nothing once the reactor spent its reaction this round", async () => {
    const { roller, combat } = await scene("16d859475a3952");
    combat.flags.reactionUsed = { holder: 1 };
    expect(collectEscapeCritFailOptions(combat, roller, { outcome: "criticalFailure" })).toEqual([]);
  });

  it("offers nothing without a ready Strike of the item's limb in reach", async () => {
    const wrongLimb = await scene("16d859475a3952", { strike: strikeAction({ slug: "jaws", label: "Jaws" }) });
    expect(collectEscapeCritFailOptions(wrongLimb.combat, wrongLimb.roller, { outcome: "criticalFailure" })).toEqual([]);
    const notReady = await scene("16d859475a3952", { strike: strikeAction({ ready: false }) });
    expect(collectEscapeCritFailOptions(notReady.combat, notReady.roller, { outcome: "criticalFailure" })).toEqual([]);
    const far = await scene("16d859475a3952", { reactorX: 1000 });
    expect(collectEscapeCritFailOptions(far.combat, far.roller, { outcome: "criticalFailure" })).toEqual([]);
  });

  it("offers nothing for a defeated, player-controlled or same-side reactor", async () => {
    const a = await scene("16d859475a3952");
    a.reactor.isDefeated = true;
    expect(collectEscapeCritFailOptions(a.combat, a.roller, { outcome: "criticalFailure" })).toEqual([]);
    const b = await scene("16d859475a3952", { extra: { agentControlled: false } });
    expect(collectEscapeCritFailOptions(b.combat, b.roller, { outcome: "criticalFailure" })).toEqual([]);
    const c = await scene("16d859475a3952");
    c.reactor.token.disposition = 1;
    expect(collectEscapeCritFailOptions(c.combat, c.roller, { outcome: "criticalFailure" })).toEqual([]);
  });

  describe("Grabbed versus Restrained", () => {
    it("the Wyvern's text also covers a Restrained creature", async () => {
      const { roller, combat } = await scene("180ba67c3b8ed1", { rollerConditions: ["restrained"] });
      expect(collectEscapeCritFailOptions(combat, roller, { outcome: "criticalFailure" })).toHaveLength(1);
    });
    it.each([...SAVAGE_ITEMS, ["198c6539078429", "Barnacle Ghoul"]])("the Grabbed-only item %s (%s) does not cover a Restrained creature", async (hash) => {
      const { roller, combat } = await scene(hash, { rollerConditions: ["restrained"] });
      expect(collectEscapeCritFailOptions(combat, roller, { outcome: "criticalFailure" })).toEqual([]);
    });
    it("a held creature that lost both conditions is not held (stale record)", async () => {
      const { roller, combat } = await scene("180ba67c3b8ed1", { rollerConditions: [] });
      expect(collectEscapeCritFailOptions(combat, roller, { outcome: "criticalFailure" })).toEqual([]);
    });
  });

  describe("a card with no outcome of its own (an untargeted Escape): the degree comes from the roll against the grabber's Escape DC", () => {
    it("a roll 10 under the Athletics DC is a critical failure", async () => {
      const { roller, combat } = await scene("16d859475a3952"); // athletics DC 30
      expect(collectEscapeCritFailOptions(combat, roller, { roll: { total: 20, ...d20(8) } })).toHaveLength(1);
      expect(collectEscapeCritFailOptions(combat, roller, { roll: { total: 21, ...d20(8) } })).toEqual([]); // only a plain failure
    });
    it("a natural 1 lowers a failure to a critical failure", async () => {
      const { roller, combat } = await scene("16d859475a3952");
      expect(collectEscapeCritFailOptions(combat, roller, { roll: { total: 25, ...d20(1) } })).toHaveLength(1);
    });
    it("no outcome, no roll or no DC: nothing is offered (fails closed)", async () => {
      const { roller, combat } = await scene("16d859475a3952");
      expect(collectEscapeCritFailOptions(combat, roller, {})).toEqual([]);
      const noDc = await scene("16d859475a3952", { extra: { athleticsDc: null } });
      noDc.reactor.actor.skills = {};
      expect(collectEscapeCritFailOptions(noDc.combat, noDc.roller, { roll: { total: 1, ...d20(2) } })).toEqual([]);
    });
    it("a grab record's own Escape DC (an impaling grab) wins over the Athletics DC", async () => {
      const reactor = npc({ id: "holder", x: 100, items: [realItem("16d859475a3952")], strikes: [strikeAction()], athleticsDc: 10 });
      const roller = pc();
      const combat = makeCombat({ combatants: [roller, reactor] });
      await recordGrab(combat, reactor, roller, { limb: "tail", escapeDc: 40, impaled: true });
      expect(collectEscapeCritFailOptions(combat, roller, { roll: { total: 29, ...d20(8) } })).toHaveLength(1);
    });
  });
});

let cardCounter = 0;
function escapeCard({ outcome = "criticalFailure", options = ["action:escape", "action:escape:athletics", "item:trait:attack"], type = "skill-check", total = 5, natural = 3, id = `card${++cardCounter}`, action } = {}) {
  return {
    id,
    flags: { pf2e: { context: { type, options, domains: ["all", type, "athletics"], ...(outcome ? { outcome } : {}), ...(action ? { action } : {}) } } },
    speaker: { scene: "scene1", token: "pc-token", actor: "pc-actor" },
    rolls: [{ total, ...d20(natural) }],
  };
}

describe("handleEscapeCritFail (#1893)", () => {
  beforeEach(() => installFoundryStubs());

  it("a critically failed Escape: the holder Strikes, the reaction is spent and the chat says so", async () => {
    const { strike, combat } = await scene("16d859475a3952");
    await handleEscapeCritFail(escapeCard());
    expect(strike.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ holder: 1 });
    expect(ChatMessage.calls.at(-1).content).toContain("Savage");
  });

  it.each(ALL_ITEMS)("runs the real item %s (%s) end to end", async (hash) => {
    const { strike } = await scene(hash);
    await handleEscapeCritFail(escapeCard());
    expect(strike.rollCalls).toHaveLength(1);
  });

  it("the system Escape card (roll option action:escape, no context.action) and a context.action of escape both count", async () => {
    const a = await scene("16d859475a3952");
    await handleEscapeCritFail(escapeCard({ options: ["action:escape"] }));
    expect(a.strike.rollCalls).toHaveLength(1);
    installFoundryStubs();
    const b = await scene("16d859475a3952");
    await handleEscapeCritFail(escapeCard({ options: ["skill:athletics"], action: "escape" }));
    expect(b.strike.rollCalls).toHaveLength(1);
  });

  it.each([
    ["a non-Escape skill check", { options: ["action:trip"] }],
    ["a plain sheet skill roll", { options: ["skill:athletics"] }],
    ["an unarmed Escape (an attack roll, not a skill check)", { type: "attack-roll" }],
    ["a plain failure", { outcome: "failure" }],
    ["a success", { outcome: "success" }],
  ])("ignores %s", async (_n, over) => {
    const { strike } = await scene("16d859475a3952");
    await handleEscapeCritFail(escapeCard(over));
    expect(strike.rollCalls).toHaveLength(0);
  });

  it("an untargeted Escape card with no outcome is judged from the roll against the grabber's Escape DC", async () => {
    const hit = await scene("16d859475a3952"); // athletics DC 30
    await handleEscapeCritFail(escapeCard({ outcome: null, total: 15, natural: 8, id: "u1" }));
    expect(hit.strike.rollCalls).toHaveLength(1);
    installFoundryStubs();
    const miss = await scene("16d859475a3952");
    await handleEscapeCritFail(escapeCard({ outcome: null, total: 25, natural: 8, id: "u2" }));
    expect(miss.strike.rollCalls).toHaveLength(0);
  });

  // #3154 (refs #3135): an unlinked creature's Escape (or a base-actor roll from a script) carries speaker.actor and no speaker.token.
  it.each([[{ scene: "scene1", actor: "pc-actor", token: null, alias: "pc" }], [{ scene: "scene1", actor: "pc-actor" }]])("an unlinked roller's critically failed Escape (speaker %j) still gives the holder its Strike", async (speaker) => {
    const { strike, combat } = await scene("16d859475a3952");
    await handleEscapeCritFail({ ...escapeCard(), speaker });
    expect(strike.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ holder: 1 });
  });
  it("an unknown token, no actor, an empty speaker, or two combatants of the roller's actor does not", async () => {
    for (const speaker of [{ scene: "scene1", actor: "pc-actor", token: "elsewhere" }, { scene: "scene1", actor: null, token: null }, { scene: "scene1" }]) {
      installFoundryStubs();
      const { strike } = await scene("16d859475a3952");
      await handleEscapeCritFail({ ...escapeCard(), speaker });
      expect(strike.rollCalls).toHaveLength(0);
    }
    installFoundryStubs();
    const twin = await scene("16d859475a3952");
    const second = pc();
    second.tokenId = "pc2-token";
    second.id = "pc2";
    twin.combat.combatants.push(second);
    await handleEscapeCritFail({ ...escapeCard(), speaker: { scene: "scene1", actor: "pc-actor" } });
    expect(twin.strike.rollCalls).toHaveLength(0);
  });

  it("is a no-op off the active GM's client", async () => {
    const { strike } = await scene("16d859475a3952");
    game.users.activeGM = { isSelf: false };
    await handleEscapeCritFail(escapeCard());
    expect(strike.rollCalls).toHaveLength(0);
  });

  it("the reaction is spent once per round: a second critical failure the same round does not Strike again", async () => {
    const { strike, combat } = await scene("16d859475a3952");
    await handleEscapeCritFail(escapeCard({ id: "a" }));
    await handleEscapeCritFail(escapeCard({ id: "b" }));
    expect(strike.rollCalls).toHaveLength(1);
    combat.round = 2;
    await handleEscapeCritFail(escapeCard({ id: "c" }));
    expect(strike.rollCalls).toHaveLength(2);
  });

  it("the same card delivered twice is handled once", async () => {
    const { strike, combat } = await scene("16d859475a3952");
    await handleEscapeCritFail(escapeCard({ id: "dup" }));
    combat.round = 2;
    await handleEscapeCritFail(escapeCard({ id: "dup" }));
    expect(strike.rollCalls).toHaveLength(1);
  });

  it("a card from a creature that is not in a combat does nothing and never throws", async () => {
    await expect(handleEscapeCritFail({ ...escapeCard(), speaker: { scene: "elsewhere", token: "x" } })).resolves.toBeUndefined();
    await expect(handleEscapeCritFail({ id: "z", flags: {} })).resolves.toBeUndefined();
  });
});

describe("module.mjs wiring (#1893)", () => {
  it("imports handleEscapeCritFail once and registers it once on createChatMessage", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src.match(/^\s*handleEscapeCritFail,$/gm) ?? []).toHaveLength(1);
    expect(src.match(/Hooks\.on\("createChatMessage", handleEscapeCritFail\);/g) ?? []).toHaveLength(1);
  });
});

// #3505: the module's own (AI) Escape roll reaches the same reaction without a chat card. The real Barnacle Ghoul item, the real grab record,
// the real collector / resolver / counter-Strike executor; only the dice are fixed.
describe("an AI creature's own Escape critical failure (#3505)", () => {
  beforeEach(() => installFoundryStubs());
  const wire = (combat) => ({ onCritFail: (c) => runEscapeCritFailReaction(combat, c, { collect: collectEscapeCritFailOptions, resolve: resolveReactions, execute: executeCounterStrikeReaction }), say: async () => {} });
  const aiEscape = async (hash, degree, extra = {}) => {
    const sc = await scene(hash);
    sc.roller.actor.skills = { athletics: { mod: 5 }, acrobatics: { mod: 8 } };
    const result = await executeEscapeGrab(sc.combat, sc.roller, { type: "escapeGrab", grabberId: "holder" }, { rollSkill: async () => degree, ...wire(sc.combat), ...extra });
    return { ...sc, result };
  };

  it("Tear Flesh: the grabber Strikes the creature that critically failed, and spends its reaction", async () => {
    const { strike, combat, result } = await aiEscape("198c6539078429", "criticalFailure");
    expect(result).toMatchObject({ performed: true, freed: false });
    expect(strike.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ holder: 1 });
    expect(ChatMessage.calls.at(-1).content).toContain("Tear Flesh");
  });
  it.each(SAVAGE_ITEMS)("Savage item %s (%s) does the same", async (hash) => {
    const { strike } = await aiEscape(hash, "criticalFailure");
    expect(strike.rollCalls).toHaveLength(1);
  });
  it.each(["failure", "success", "criticalSuccess"])("a %s Escape triggers nothing", async (degree) => {
    const { strike } = await aiEscape("198c6539078429", degree);
    expect(strike.rollCalls).toHaveLength(0);
  });
  it("the unarmed Escape (an attack roll, not a skill check) triggers nothing", async () => {
    const sc = await scene("198c6539078429");
    sc.roller.actor.skills = {}; // no skill: the unarmed Strike is the only statistic
    sc.roller.actor.system = { actions: [{ type: "strike", slug: "fist", label: "Fist", totalModifier: 9, modifiers: [], weaponTraits: [{ name: "unarmed" }], item: { category: "unarmed", traits: new Set(["unarmed"]), system: { traits: { value: ["unarmed"] } } }, variants: [{ roll: async () => {} }] }] };
    const rolled = [];
    await executeEscapeGrab(sc.combat, sc.roller, { type: "escapeGrab", grabberId: "holder" }, { rollSkill: async (_c, slug) => { rolled.push(slug); return "criticalFailure"; }, ...wire(sc.combat) });
    expect(rolled).toEqual(["unarmed"]);
    expect(sc.strike.rollCalls).toHaveLength(0);
  });
  it("a reaction already spent this round does not fire again", async () => {
    const sc = await scene("198c6539078429");
    sc.roller.actor.skills = { athletics: { mod: 5 } };
    sc.combat.flags.reactionUsed = { holder: 1 };
    await executeEscapeGrab(sc.combat, sc.roller, { type: "escapeGrab", grabberId: "holder" }, { rollSkill: async () => "criticalFailure", ...wire(sc.combat) });
    expect(sc.strike.rollCalls).toHaveLength(0);
  });
});

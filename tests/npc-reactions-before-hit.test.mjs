import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectDefensiveReactionOptions, executeAcBonusReaction, attackReactionContext } from "../scripts/dungeon-combat.mjs";
import { REACTION_DEFS, reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { acBonusIntercept } from "../scripts/check-roll-intercept.mjs";
import { decideAcBonus } from "../scripts/reaction-intercept-core.mjs";

// #1887 Task 1: Retract Body and Shell Block (the Dragon Turtle's text) as hash-pinned AC-bonus rows. Every item is a
// REAL pf2e 8.7.2 action item (tests/fixtures/npc-before-hit-items.json, written by tools/audit-before-hit-reactions.mjs
// from the packs): the registry runs on each through the real reactionItemsFor and the real collector.
const ITEMS = JSON.parse(readFileSync(new URL("./fixtures/npc-before-hit-items.json", import.meta.url), "utf8"));
const named = (name) => ITEMS.filter((i) => i.name === name);
const GRID = 100;

/** The live shape of an NPC action item: type action, actionType reaction, description.value html. */
const liveItem = (row) => ({ id: `${row.creature}-${row.name}`, name: row.name, type: "action", system: structuredClone(row.system) });
const npcActor = (items) => ({ type: "npc", items });
const defIdsFor = (row) => reactionItemsFor(npcActor([liveItem(row)])).map((f) => f.def.id);

function install() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return d; }, getWhisperRecipients: () => [] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } } },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get: () => null },
    combats: { contents: [], get: () => null },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [] } },
    packs: { get: () => null },
    pf2e: { Modifier: class {} },
  };
}

function mk({ id, x, y = 0, disposition, type = "npc", items = [], agent = true }) {
  const flags = { agentControlled: agent };
  const actor = {
    id: `${id}-actor`, uuid: `Actor.${id}`, type, level: 3, items, conditions: [],
    hasCondition: () => false, attributes: {},
    system: { details: { level: { value: 3 } }, actions: [], attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  const token = { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition };
  return { id, name: id, tokenId: `${id}-token`, isDefeated: false, token, actor, getFlag: (_m, k) => flags[k] };
}

function combatOf(list) {
  const flags = { dungeonSlot: 1 };
  return {
    id: "c1", round: 1, turn: 0, started: true,
    combatants: Object.assign([...list], { get: (id) => list.find((c) => c.id === id) }),
    scene: { id: "s1", grid: { size: GRID, distance: 5 }, tokens: [], walls: { contents: [] }, regions: [] },
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
}

/** Attack-roll message shapes: a melee weapon Strike (item:melee), a ranged one (live: plain "ranged" + item:ranged),
 * and a spell attack (live 14.371: item:ranged, action:cast-a-spell, no action:strike). */
const MELEE = ["item:melee", "action:strike", "self:action:slug:strike"];
const RANGED = ["ranged", "item:ranged", "action:strike", "self:action:slug:strike"];
const SPELL = ["action:cast-a-spell", "item:ranged", "item:type:spell"];
const attackMessage = ({ options = MELEE, total = 16, dc = 15, outcome = "success", natural = 10, action = "strike" } = {}) => ({
  id: "m1",
  flags: { pf2e: { context: { type: "attack-roll", action, outcome, dc: { value: dc }, options } } },
  rolls: [{ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] }],
});
const ctxFor = (o) => attackReactionContext(attackMessage(o), o?.outcome ?? "success");

const dragonTurtle = () => liveItem(named("Shell Block").find((r) => r.creature === "Dragon Turtle"));
const retractBody = () => liveItem(named("Retract Body").find((r) => r.creature === "Conspirator Dragon (Adult)"));
const setup = (item, { attackerX = 100, agent = false } = {}) => {
  const reactor = mk({ id: "reactor", x: 0, disposition: -1, items: [item] });
  const attacker = mk({ id: "hero", x: attackerX, disposition: 1, type: "character", agent });
  return { reactor, attacker, combat: combatOf([reactor, attacker]) };
};
const collect = ({ reactor, attacker, combat }, o) => collectDefensiveReactionOptions(combat, reactor, attacker, "targetedByAttack", ctxFor(o));

describe("#1887 hash-pinned registry rows over every real item", () => {
  it("the fixture holds the real items (9 Retract Body, 5 Shell Block over three texts, 61 Nimble Dodge)", () => {
    expect(named("Retract Body")).toHaveLength(9);
    expect(named("Shell Block")).toHaveLength(5);
    expect(named("Nimble Dodge")).toHaveLength(61);
  });

  it("every real Retract Body item (both texts) matches the retract-body row and nothing else", () => {
    for (const row of named("Retract Body")) expect(defIdsFor(row), row.creature).toEqual(["retract-body"]);
  });

  it("the Dragon Turtle's Shell Block (3 items) matches shell-block; the Graveshell's and the Ledalusca's match no row", () => {
    const rows = named("Shell Block");
    const turtles = rows.filter((r) => /Dragon Turtle/.test(r.creature));
    expect(turtles).toHaveLength(3);
    for (const row of turtles) expect(defIdsFor(row), row.creature).toEqual(["shell-block"]);
    for (const row of rows.filter((r) => !/Dragon Turtle/.test(r.creature))) expect(defIdsFor(row), row.creature).toEqual([]);
  });

  it("a drifted text disables the pinned row", () => {
    for (const [name, creature] of [["Retract Body", "Conspirator Dragon (Adult)"], ["Shell Block", "Dragon Turtle"]]) {
      const item = liveItem(named(name).find((r) => r.creature === creature));
      item.system.description.value += "<p>The creature also gains resistance 5.</p>";
      expect(reactionItemsFor(npcActor([item])).map((f) => f.def.id)).toEqual([]);
    }
  });

  it("rows without descriptionHashes match by name as before: all 61 real Nimble Dodge items, the Drow Rogue's included", () => {
    for (const row of named("Nimble Dodge")) expect(defIdsFor(row), `${row.creature}`).toEqual(["nimble-dodge"]);
    expect(named("Nimble Dodge").some((r) => r.creature === "Drow Rogue")).toBe(true);
    expect(REACTION_DEFS.find((d) => d.id === "nimble-dodge").descriptionHashes).toBeUndefined();
  });

  it("every pinned row lists 14-hex-digit hashes", () => {
    for (const def of REACTION_DEFS.filter((d) => d.descriptionHashes)) {
      expect(def.descriptionHashes.length, def.id).toBeGreaterThan(0);
      for (const h of def.descriptionHashes) expect(h, def.id).toMatch(/^[0-9a-f]{14}$/);
    }
    expect(REACTION_DEFS.find((d) => d.id === "retract-body").descriptionHashes).toEqual(["1f4682f9e570b5", "034ffd766c9b11"]);
    expect(REACTION_DEFS.find((d) => d.id === "shell-block").descriptionHashes).toEqual(["01b33765f6e3a2"]);
  });
});

describe("#1887 the attack context knows a melee attack", () => {
  it("a melee Strike (item:melee) is melee; a ranged Strike and a spell attack are not; no marker fails closed", () => {
    expect(ctxFor({ options: MELEE }).isMelee).toBe(true);
    expect(ctxFor({ options: RANGED }).isMelee).toBe(false);
    expect(ctxFor({ options: SPELL }).isMelee).toBe(false);
    expect(ctxFor({ options: ["action:strike"] }).isMelee).toBe(false);
    expect(ctxFor({ options: ["item:melee", "item:ranged"] }).isMelee).toBe(false); // a thrown melee weapon is a ranged attack
  });
});

describe("#1887 Shell Block through the real collector", () => {
  beforeEach(install);

  it("is offered against a melee attack from an adjacent creature, for the Dragon Turtle's real item", () => {
    const options = collect(setup(dragonTurtle()));
    expect(options.map((o) => o.def.id)).toEqual(["shell-block"]);
    expect(options[0].def.policy(options[0].ctx)).toBe(true); // 16 vs AC 15 -> 17: a miss
  });

  it("is not offered against a ranged attack, a spell attack, or a melee attack from a creature that is not adjacent", () => {
    const s = setup(dragonTurtle());
    expect(collect(s, { options: RANGED })).toHaveLength(0);
    expect(collect(s, { options: SPELL })).toHaveLength(0);
    expect(collect(setup(dragonTurtle(), { attackerX: 300 }))).toHaveLength(0);
  });

  it("the Graveshell's and the Ledalusca's Shell Block items are never offered", () => {
    for (const row of named("Shell Block").filter((r) => !/Dragon Turtle/.test(r.creature))) {
      expect(collect(setup(liveItem(row))), row.creature).toHaveLength(0);
    }
  });
});

describe("#1887 Retract Body through the real collector and policy", () => {
  beforeEach(install);

  it("is offered against any attack the reactor can see, melee or ranged, adjacent or not", () => {
    for (const o of [{ options: MELEE }, { options: RANGED }, { options: SPELL, action: "cast-a-spell" }]) {
      expect(collect(setup(retractBody(), { attackerX: 600 }), o).map((x) => x.def.id), JSON.stringify(o.options)).toEqual(["retract-body"]);
    }
  });

  it("the policy: a hit the +2 turns into a miss yes; a hit it cannot change, a critical hit beyond +2 and a miss no", () => {
    const run = (o) => { const [c] = collect(setup(retractBody()), o); return c.def.policy(c.ctx); };
    expect(run({ total: 16, dc: 15 })).toBe(true);
    expect(run({ total: 17, dc: 15 })).toBe(false); // still hits AC 17
    expect(run({ total: 30, dc: 15, outcome: "criticalSuccess" })).toBe(false);
    expect(run({ total: 10, dc: 15, outcome: "failure" })).toBe(false);
  });

  it("the player-attack path (decideAcBonus) takes it, and runs it through executeAcBonusReaction (the damage roll is skipped)", async () => {
    const s = setup(retractBody());
    const event = ctxFor({ total: 16, dc: 15 });
    const options = collect(s);
    const decision = decideAcBonus(options, event);
    expect(decision.option.def.id).toBe("retract-body");
    expect(decision.newDegree).toBe("failure");
    const result = await executeAcBonusReaction(s.combat, options[0], s.attacker, null, { attackMessageId: "m1" });
    expect(result.turnedToMiss).toBe(true);
    expect(s.combat.flags.reactionAttackMisses.m1).toMatchObject({ reactorId: "reactor", defId: "retract-body" });
    expect(s.combat.flags.reactionUsed).toEqual({ reactor: 1 });
  });

  it("the player-attack path takes Shell Block against an adjacent melee Strike", () => {
    const s = setup(dragonTurtle());
    expect(decideAcBonus(collect(s), ctxFor({ total: 16, dc: 15 })).option.def.id).toBe("shell-block");
  });

  // #1887 verification: the pack text is "targets it with a melee attack ... +2 circumstance bonus to its AC against the
  // triggering attack" (a pre-roll trigger), so announcing before the Strike is text-correct. Once the roll is known the
  // policy takes it only when the +2 turns a hit into a miss, and it is spent exactly once.
  it("Shell Block policy: a hit the +2 turns into a miss yes; a hit it cannot change, a critical hit beyond +2 and a miss no", () => {
    const run = (o) => { const [c] = collect(setup(dragonTurtle()), o); return c.def.policy(c.ctx); };
    expect(run({ total: 16, dc: 15 })).toBe(true);
    expect(run({ total: 17, dc: 15 })).toBe(false);
    expect(run({ total: 30, dc: 15, outcome: "criticalSuccess" })).toBe(false);
    expect(run({ total: 10, dc: 15, outcome: "failure" })).toBe(false);
    expect(decideAcBonus(collect(setup(dragonTurtle())), ctxFor({ total: 17, dc: 15 }))).toBeFalsy();
  });

  it("Shell Block through executeAcBonusReaction is spent exactly once and the attack is recorded as a miss", async () => {
    const s = setup(dragonTurtle());
    const options = collect(s);
    const decision = decideAcBonus(options, ctxFor({ total: 16, dc: 15 }));
    expect(decision.option.def.id).toBe("shell-block");
    const result = await executeAcBonusReaction(s.combat, options[0], s.attacker, null, { attackMessageId: "m1" });
    expect(result.turnedToMiss).toBe(true);
    expect(s.combat.flags.reactionUsed).toEqual({ reactor: 1 });
    expect(s.combat.flags.reactionAttackMisses.m1).toMatchObject({ reactorId: "reactor", defId: "shell-block" });
  });
});

describe("#1887 a reaction that triggers on a hit is never spent before the roll", () => {
  beforeEach(install);

  const preRoll = async (item, extra = {}) => {
    const s = setup(item, extra);
    const commit = vi.fn(async () => {});
    const intercept = acBonusIntercept({
      getCombat: () => s.combat,
      collectOptions: (combat, target, attacker, ctxBase) => collectDefensiveReactionOptions(combat, target, attacker, "targetedByAttack", ctxBase),
      commit,
    });
    const out = await intercept({}, {
      type: "attack-roll", action: "strike", dc: { slug: "ac", value: 15 }, options: new Set(MELEE),
      target: { token: { id: s.reactor.tokenId } }, token: { id: s.attacker.tokenId },
    });
    return { out, commit };
  };

  it("Retract Body (trigger: is hit or critically hit) is not committed pre-roll", async () => {
    const { out, commit } = await preRoll(retractBody());
    expect(out).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it("the Drow Rogue's Nimble Dodge (same hit trigger) is not committed pre-roll; the Wererat's (targeted) is", async () => {
    const drow = liveItem(named("Nimble Dodge").find((r) => r.creature === "Drow Rogue"));
    expect((await preRoll(drow)).commit).not.toHaveBeenCalled();
    const wererat = liveItem(named("Nimble Dodge").find((r) => r.creature === "Wererat"));
    const { out, commit } = await preRoll(wererat);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(out.dc.value).toBe(17);
  });

  it("Shell Block (trigger: targets it with a melee attack) is committed pre-roll against an adjacent melee attacker", async () => {
    const { out, commit } = await preRoll(dragonTurtle());
    expect(commit).toHaveBeenCalledTimes(1);
    expect(out.dc.value).toBe(17);
  });
});

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  collectAllyProtectionOptions,
  collectDefensiveReactionOptions,
  offerReactiveStrikesAgainst,
  applyDamageWithAllyResistance,
  resolveAllyProtection,
} from "../scripts/dungeon-combat.mjs";
import { acBonusTurnsHitToMiss } from "../scripts/npc-reactions.mjs";

const GRID = 100;
let idCounter;

function installFoundryStubs() {
  idCounter = 0;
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
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    packs: { get: () => null },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
}

function strikeAction({ slug = "sword", outcome = "success" } = {}) {
  const rollCalls = [];
  return {
    type: "strike",
    ready: true,
    slug,
    label: slug,
    traits: [],
    item: { slug, isRanged: false, system: { attackEffects: { value: [] } } },
    rollCalls,
    variants: [
      {
        roll: async (args) => {
          rollCalls.push(args);
          game.messages.contents.push({
            id: `atk${game.messages.contents.length}`,
            flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 15 }, options: ["melee"] } } },
            rolls: [{ total: 25, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }],
          });
        },
      },
    ],
    damage: async () => ({ total: 6 }),
  };
}

const featItem = (name, type = "feat") => ({ type, name, system: { actionType: { value: "reaction" }, rules: [] } });

function creature({ id, x = 0, y = 0, disposition, type, items = [], strikes = [], shield = null, agentControlled = true, level = 5, conditions = [] }) {
  const flags = { agentControlled };
  const applyDamageCalls = [];
  const created = [];
  return {
    id,
    name: id,
    tokenId: `${id}-token`,
    isDefeated: false,
    token: { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-actor`,
      uuid: `Actor.${id}`,
      type,
      level,
      items,
      conditions: [],
      hasCondition: (slug) => conditions.includes(slug),
      attributes: { shield },
      system: { details: { level: { value: level } }, actions: strikes, attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async (args) => applyDamageCalls.push(args),
      createEmbeddedDocuments: async (_t, docs) => created.push(...docs),
    },
    applyDamageCalls,
    created,
  };
}

function makeCombat(combatants, round = 1) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1",
    round,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

const monster = (o = {}) => creature({ id: "orc", x: 200, disposition: -1, type: "npc", agentControlled: false, ...o });

describe("#962 character Reactive Strike (class-feat form)", () => {
  beforeEach(installFoundryStubs);

  it("an AI-controlled Fighter's Reactive Strike feat reacts to a monster's provoking action", async () => {
    const sword = strikeAction();
    const fighter = creature({ id: "fighter", x: 100, disposition: 1, type: "character", items: [featItem("Reactive Strike")], strikes: [sword] });
    const orc = monster({ x: 0 });
    const combat = makeCombat([orc, fighter]);
    await offerReactiveStrikesAgainst(combat, orc);
    expect(sword.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ fighter: 1 });
  });

  it("a human-controlled character never reacts, even with the feat", async () => {
    const sword = strikeAction();
    const fighter = creature({ id: "fighter", x: 100, disposition: 1, type: "character", items: [featItem("Reactive Strike")], strikes: [sword], agentControlled: false });
    const orc = monster({ x: 0 });
    const combat = makeCombat([orc, fighter]);
    await offerReactiveStrikesAgainst(combat, orc);
    expect(sword.rollCalls).toHaveLength(0);
  });
});

describe("#962 character Shield Block and Nimble Dodge", () => {
  beforeEach(installFoundryStubs);

  it("Shield Block as a feat is offered with a raised shield, and not with a lowered or broken one", () => {
    const mk = (shield) => creature({ id: "pal", x: 100, disposition: 1, type: "character", items: [featItem("Shield Block")], shield });
    const orc = monster();
    for (const [shield, expected] of [
      [{ raised: true, hardness: 5, name: "Shield" }, 1],
      [{ raised: false, hardness: 5 }, 0],
      [{ raised: true, hardness: 5, broken: true }, 0],
    ]) {
      const pal = mk(shield);
      const combat = makeCombat([orc, pal]);
      const options = collectDefensiveReactionOptions(combat, pal, orc, "damageIncoming", { incomingDamage: 9, damageTypes: ["slashing"] });
      expect(options).toHaveLength(expected);
    }
  });

  it("Nimble Dodge (+2 AC) is offered to an AI character and is used only when it turns a hit into a miss", () => {
    const thief = creature({ id: "thief", x: 100, disposition: 1, type: "character", items: [featItem("Nimble Dodge")] });
    const orc = monster();
    const combat = makeCombat([orc, thief]);
    const options = collectDefensiveReactionOptions(combat, thief, orc, "targetedByAttack", {});
    expect(options).toHaveLength(1);
    const { def } = options[0];
    expect(def.id).toBe("nimble-dodge");
    expect(def.acBonus).toBe(2);
    expect(def.policy({ rollTotal: 16, dcValue: 15, outcome: "success", natural: 10 })).toBe(true); // 16 vs 17 -> miss
    expect(def.policy({ rollTotal: 25, dcValue: 15, outcome: "success", natural: 10 })).toBe(false);
    expect(acBonusTurnsHitToMiss({ rollTotal: 17, dcValue: 15, outcome: "success", natural: 10 }, 2)).toBe(false);
  });

  it("Nimble Dodge is skipped when the character is encumbered, and for a human-controlled one", () => {
    const orc = monster();
    const heavy = creature({ id: "thief", x: 100, disposition: 1, type: "character", items: [featItem("Nimble Dodge")], conditions: ["encumbered"] });
    expect(collectDefensiveReactionOptions(makeCombat([orc, heavy]), heavy, orc, "targetedByAttack", {})).toHaveLength(0);
    const human = creature({ id: "thief2", x: 100, disposition: 1, type: "character", items: [featItem("Nimble Dodge")], agentControlled: false });
    expect(collectDefensiveReactionOptions(makeCombat([orc, human]), human, orc, "targetedByAttack", {})).toHaveLength(0);
  });
});

describe("#962 champion ally protection", () => {
  beforeEach(installFoundryStubs);

  function party({ championExtra = {}, allyX = 100, championX = 0 } = {}) {
    const sword = strikeAction();
    const paladin = creature({ id: "paladin", x: championX, y: 0, disposition: 1, type: "character", level: 5, items: [featItem("Retributive Strike", "action")], strikes: [sword], ...championExtra });
    const ally = creature({ id: "ally", x: allyX, y: 100, disposition: 1, type: "character", agentControlled: true });
    const orc = monster({ x: 100, y: 0 });
    return { paladin, ally, orc, sword };
  }

  it("Retributive Strike resists 2 + level against the triggering damage and Strikes the enemy in reach", async () => {
    const { paladin, ally, orc, sword } = party();
    const combat = makeCombat([orc, paladin, ally]);
    const { resistance } = await resolveAllyProtection(combat, orc, ally);
    expect(resistance).toBe(7);
    expect(sword.rollCalls).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ paladin: 1 });
  });

  it("the resistance covers one damage instance only -- the spent reaction gives nothing against the next hit", async () => {
    const { paladin, ally, orc } = party();
    const combat = makeCombat([orc, paladin, ally]);
    await resolveAllyProtection(combat, orc, ally);
    const second = await resolveAllyProtection(combat, orc, ally);
    expect(second.resistance).toBe(0);
    const plain = { applyDamage: vi.fn(async () => "ok") };
    await applyDamageWithAllyResistance(plain, { damage: { total: 10 } }, 0);
    expect(plain.applyDamage).toHaveBeenCalledWith({ damage: { total: 10 } });
  });

  it("no Strike when the enemy is out of reach, but the ally still resists", async () => {
    const { paladin, ally, orc, sword } = party();
    orc.token.x = 800; // 8 squares from the champion
    const combat = makeCombat([orc, paladin, ally]);
    const { resistance } = await resolveAllyProtection(combat, orc, ally);
    expect(resistance).toBe(7);
    expect(sword.rollCalls).toHaveLength(0);
  });

  it("requires both champion and ally inside the aura (15 feet by default)", () => {
    const { paladin, ally, orc } = party({ allyX: 600 });
    expect(collectAllyProtectionOptions(makeCombat([orc, paladin, ally]), orc, ally)).toHaveLength(0);
  });

  it("a human-controlled champion never reacts, nor does the damaged character protect itself", async () => {
    const human = party({ championExtra: { agentControlled: false } });
    expect(collectAllyProtectionOptions(makeCombat([human.orc, human.paladin, human.ally]), human.orc, human.ally)).toHaveLength(0);
    const self = party();
    expect(collectAllyProtectionOptions(makeCombat([self.orc, self.paladin, self.ally]), self.orc, self.paladin)).toHaveLength(0);
  });

  it("an NPC reactor never ally-protects (character scope)", () => {
    const { paladin, ally, orc } = party();
    paladin.actor.type = "npc";
    expect(collectAllyProtectionOptions(makeCombat([orc, paladin, ally]), orc, ally)).toHaveLength(0);
  });

  it("Flash of Grandeur resists and dazzles the attacker through a timed effect when Revealing Light resolves", async () => {
    const { paladin, ally, orc } = party({ championExtra: { items: [featItem("Flash of Grandeur", "action")] } });
    game.packs = { get: () => ({ getIndex: async () => [{ _id: "dz1", name: "Dazzled" }] }) };
    const combat = makeCombat([orc, paladin, ally]);
    const { resistance } = await resolveAllyProtection(combat, orc, ally);
    expect(resistance).toBe(7);
    expect(orc.created).toHaveLength(1);
    expect(orc.created[0]).toMatchObject({ type: "effect", system: { duration: { value: 1, unit: "rounds", expiry: "turn-end" } } });
    expect(orc.created[0].system.rules[0].uuid).toContain("dz1");
  });

  it("with both reactions the higher-priority Retributive Strike is used and only one resistance applies", async () => {
    const { paladin, ally, orc } = party({ championExtra: { items: [featItem("Retributive Strike", "action"), featItem("Flash of Grandeur", "action")] } });
    const combat = makeCombat([orc, paladin, ally]);
    const { resistance } = await resolveAllyProtection(combat, orc, ally);
    expect(resistance).toBe(7);
    expect(orc.created).toHaveLength(0);
  });
});

describe("applyDamageWithAllyResistance (#962)", () => {
  it("applies the untouched roll with a temporary Resistance effect, then removes it", async () => {
    const calls = [];
    const actor = {
      createEmbeddedDocuments: vi.fn(async (_t, src) => { calls.push(["create", src[0].system.rules[0].value]); return [{ id: "e1" }]; }),
      applyDamage: vi.fn(async () => { calls.push(["apply"]); }),
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { calls.push(["delete", ids]); }),
    };
    const roll = { total: 10 };
    await applyDamageWithAllyResistance(actor, { damage: roll }, 7);
    expect(calls).toEqual([["create", 7], ["apply"], ["delete", ["e1"]]]);
    expect(actor.applyDamage).toHaveBeenCalledWith({ damage: roll });
  });
  it("still applies damage (and cleans up) when creating the effect fails", async () => {
    const actor = {
      createEmbeddedDocuments: vi.fn(async () => { throw new Error("no"); }),
      applyDamage: vi.fn(async () => {}),
      deleteEmbeddedDocuments: vi.fn(),
    };
    await applyDamageWithAllyResistance(actor, { damage: { total: 3 } }, 5);
    expect(actor.applyDamage).toHaveBeenCalled();
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  rollAndApplyStrike,
  handleAttackRollForOtherReactions,
  executeSaveDamageReaction,
  collectOtherTriggeredOptions,
} from "../scripts/dungeon-combat.mjs";
import { buildDerivedReactionDefs } from "../scripts/npc-reaction-triggers.mjs";

// #1402: the save-damage shape -- Boiling Blood (cinder dragons) and Hell's Sting
// (diabolic dragons): a critical MELEE hit on the dragon makes the attacker take
// basic-save damage. DC and dice are read per creature from the real pf2e 8.7.2 text.

const GRID = 100;
const rows = JSON.parse(readFileSync(new URL("./fixtures/npc-other-reaction-audit.json", import.meta.url), "utf8")).afterEventReactions.rows;
const realHtml = (reaction, creature) => {
  const row = rows.find((r) => r.reaction === reaction && r.creature === creature);
  if (!row) throw new Error(`no fixture row ${creature}: ${reaction}`);
  return row.html;
};

let combatSeq = 0;
const BASE_DAMAGE = 28; // the stubbed (unscaled) roll total

function installFoundryStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => String(s) } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: `msg${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  // The pf2e DamageRoll: `alter(multiplier)` returns a new scaled roll.
  globalThis.CONFIG = {
    Dice: {
      rolls: [
        class DamageRoll {
          constructor(formula) {
            this.formula = formula;
            this.total = null;
          }
          async evaluate() {
            this.total = BASE_DAMAGE;
            return this;
          }
          async alter(multiplier) {
            const scaled = new DamageRoll(this.formula);
            scaled.total = Math.floor(BASE_DAMAGE * multiplier);
            scaled.multiplier = multiplier;
            return scaled;
          }
        },
      ],
    },
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : "") },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
}

function strikeAction({ slug = "claw", label = "Claw", outcome = "success", options = ["melee"], reach = null } = {}) {
  const rollCalls = [];
  return {
    type: "strike",
    ready: true,
    slug,
    label,
    traits: reach ? [{ name: `reach-${reach}` }] : [],
    item: { slug, isRanged: false, system: { attackEffects: { value: [] } } },
    rollCalls,
    variants: [
      {
        roll: async (args) => {
          rollCalls.push(args);
          game.messages.contents.push({
            id: `atk${game.messages.contents.length}`,
            flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, options } } },
            rolls: [{ total: 30, dice: [{ faces: 20, results: [{ result: 15, active: true }] }] }],
          });
        },
      },
    ],
    damage: async () => ({ total: 6 }),
    critical: async () => ({ total: 12 }),
  };
}

/** `degrees`: the Reflex/Will degree-of-success the save stub rolls (0 crit fail .. 3 crit success). */
function saveStub(degree) {
  return { roll: async () => ({ degreeOfSuccess: degree }) };
}

function npc({ id, gx, gy = 0, disposition = -1, items = [], strikes = [], agentControlled = true, holy = false, saveDegree = 1, name = id }) {
  const flags = { agentControlled };
  const applyDamageCalls = [];
  return {
    id,
    name,
    tokenId: `${id}-token`,
    isDefeated: false,
    token: { id: `${id}-token`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-actor`,
      uuid: `Actor.${id}`,
      type: agentControlled ? "npc" : "character",
      conditions: [],
      items,
      traits: new Set(holy ? ["holy"] : []),
      saves: { reflex: saveStub(saveDegree), will: saveStub(saveDegree), fortitude: saveStub(saveDegree) },
      attributes: { shield: null },
      system: { actions: strikes, attributes: { hp: { value: 60, max: 60 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async (args) => applyDamageCalls.push(args),
    },
    applyDamageCalls,
  };
}

function makeCombat(combatants) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `combat${++combatSeq}`,
    round: 1,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => {
      flags[key] = value;
    },
    flags,
  };
  for (const c of combatants) c.parent = combat;
  game.combats.contents.push(combat);
  return combat;
}

const reactionItem = (id, name, html) => ({ id, type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } });

function dragonWith(reaction, creature, over = {}) {
  return npc({ id: "dragon", gx: 1, disposition: 1, items: [reactionItem("dragon-r", reaction, realHtml(reaction, creature))], strikes: [strikeAction({ slug: "jaws", label: "Jaws", reach: 15 })], ...over });
}

/** The `chosen` option executeSaveDamageReaction receives, built from the real item. */
function chosenFor(reactor, itemId = "dragon-r") {
  const def = buildDerivedReactionDefs(reactor.actor).find((d) => d.itemId === itemId);
  if (!def) throw new Error("no def");
  return { reactor, def, ctx: { item: reactor.actor.items.find((i) => i.id === itemId), outcome: "criticalSuccess" } };
}

/** A save roller seam: returns the given outcome and records every descriptor. */
function rollSaveReturning(outcome) {
  const calls = [];
  const fn = async (combatant, target, item, descriptor) => {
    calls.push({ combatant, target, item, descriptor });
    return { outcome };
  };
  fn.calls = calls;
  return fn;
}

async function runExecutor({ reaction, creature, outcome, holy = false, mutateHtml = null }) {
  const dragon = dragonWith(reaction, creature);
  if (mutateHtml) dragon.actor.items[0].system.description.value = mutateHtml(dragon.actor.items[0].system.description.value);
  const attacker = npc({ id: "hero", gx: 0, disposition: -1, holy });
  const combat = makeCombat([attacker, dragon]);
  const rollSave = rollSaveReturning(outcome);
  const result = await executeSaveDamageReaction(combat, chosenFor(dragon), attacker, null, { rollSave });
  return { dragon, attacker, combat, rollSave, result };
}

describe("#1402 executeSaveDamageReaction: Boiling Blood basic-save damage by degree", () => {
  beforeEach(() => installFoundryStubs());
  const cases = [
    ["failure", 1, BASE_DAMAGE],
    ["criticalFailure", 2, BASE_DAMAGE * 2],
    ["success", 0.5, BASE_DAMAGE / 2],
  ];
  for (const [outcome, multiplier, total] of cases) {
    it(`${outcome}: damage x${multiplier} as a fire roll on the attacker`, async () => {
      const { attacker, combat, rollSave, result } = await runExecutor({ reaction: "Boiling Blood", creature: "Cinder Dragon (Adult)", outcome });
      expect(result).toMatchObject({ performed: true, outcome });
      expect(attacker.applyDamageCalls).toHaveLength(1);
      expect(attacker.applyDamageCalls[0].damage.total).toBe(total);
      expect(attacker.applyDamageCalls[0].damage.formula).toBe("8d6[fire]");
      expect(attacker.applyDamageCalls[0].token).toBe(attacker.token);
      expect(rollSave.calls[0].descriptor).toMatchObject({ save: "reflex", dc: 34 });
      expect(combat.flags.reactionUsed).toEqual({ dragon: 1 });
    });
  }

  it("criticalSuccess: no damage, the reaction is still spent", async () => {
    const { attacker, combat, result } = await runExecutor({ reaction: "Boiling Blood", creature: "Cinder Dragon (Adult)", outcome: "criticalSuccess" });
    expect(result).toMatchObject({ performed: true, outcome: "criticalSuccess" });
    expect(attacker.applyDamageCalls).toHaveLength(0);
    expect(combat.flags.reactionUsed).toEqual({ dragon: 1 });
  });

  it("the DC and dice come from the item: Young 6d6 DC 29, Ancient 10d6 DC 41, Archdragon 12d6 DC 45", async () => {
    for (const [creature, formula, dc] of [["Cinder Dragon (Young)", "6d6[fire]", 29], ["Cinder Dragon (Ancient)", "10d6[fire]", 41], ["Cinder Archdragon", "12d6[fire]", 45]]) {
      installFoundryStubs();
      const { attacker, rollSave } = await runExecutor({ reaction: "Boiling Blood", creature, outcome: "failure" });
      expect(attacker.applyDamageCalls[0].damage.formula, creature).toBe(formula);
      expect(rollSave.calls[0].descriptor.dc, creature).toBe(dc);
    }
  });

  it("a holy attacker gets no worse outcome from Boiling Blood", async () => {
    const { attacker } = await runExecutor({ reaction: "Boiling Blood", creature: "Cinder Dragon (Adult)", outcome: "success", holy: true });
    expect(attacker.applyDamageCalls[0].damage.total).toBe(BASE_DAMAGE / 2);
  });

  it("an unreadable DC or damage formula runs nothing and leaves the reaction available", async () => {
    for (const strip of [(h) => h.replace(/@Check\[[^\]]*\]/, "a save"), (h) => h.replace(/@Damage\[[^\]]*\]\]/, "some damage")]) {
      installFoundryStubs();
      const { attacker, combat, rollSave, result } = await runExecutor({ reaction: "Boiling Blood", creature: "Cinder Dragon (Adult)", outcome: "failure", mutateHtml: strip });
      expect(result).toEqual({ performed: false });
      expect(rollSave.calls).toHaveLength(0);
      expect(attacker.applyDamageCalls).toHaveLength(0);
      expect(combat.flags.reactionUsed).toBeUndefined();
    }
  });

  it("a failing save roll never throws", async () => {
    const dragon = dragonWith("Boiling Blood", "Cinder Dragon (Adult)");
    const attacker = npc({ id: "hero", gx: 0 });
    const combat = makeCombat([attacker, dragon]);
    const result = await executeSaveDamageReaction(combat, chosenFor(dragon), attacker, null, { rollSave: async () => { throw new Error("boom"); } });
    expect(result.performed).toBe(false);
  });
});

describe("#1402 executeSaveDamageReaction: Hell's Sting shifts a holy attacker's outcome one degree worse", () => {
  beforeEach(() => installFoundryStubs());
  const run = (outcome, holy) => runExecutor({ reaction: "Hell's Sting", creature: "Diabolic Dragon (Adult)", outcome, holy });

  it("reads the Will save, 8d6 mental, DC 36", async () => {
    const { attacker, rollSave } = await run("failure", false);
    expect(rollSave.calls[0].descriptor).toMatchObject({ save: "will", dc: 36 });
    expect(attacker.applyDamageCalls[0].damage.formula).toBe("8d6[mental]");
  });

  it("a non-holy attacker keeps the rolled outcome", async () => {
    for (const [outcome, total] of [["criticalSuccess", null], ["success", BASE_DAMAGE / 2], ["failure", BASE_DAMAGE], ["criticalFailure", BASE_DAMAGE * 2]]) {
      installFoundryStubs();
      const { attacker, result } = await run(outcome, false);
      expect(result.outcome, outcome).toBe(outcome);
      expect(attacker.applyDamageCalls[0]?.damage.total ?? null, outcome).toBe(total);
    }
  });

  it("a holy attacker: critical success -> success, success -> failure, failure -> critical failure, critical failure stays", async () => {
    for (const [rolled, shifted, total] of [
      ["criticalSuccess", "success", BASE_DAMAGE / 2],
      ["success", "failure", BASE_DAMAGE],
      ["failure", "criticalFailure", BASE_DAMAGE * 2],
      ["criticalFailure", "criticalFailure", BASE_DAMAGE * 2],
    ]) {
      installFoundryStubs();
      const { attacker, result } = await run(rolled, true);
      expect(result.outcome, rolled).toBe(shifted);
      expect(attacker.applyDamageCalls[0].damage.total, rolled).toBe(total);
    }
  });
});

// --- the attack-triggered dispatch -------------------------------------------

function seamSetup({ reaction = "Boiling Blood", creature = "Cinder Dragon (Adult)", attackOutcome = "criticalSuccess", options = ["melee"], saveDegree = 1, holy = false } = {}) {
  const dragon = dragonWith(reaction, creature);
  const attacker = npc({ id: "gob", gx: 0, disposition: -1, strikes: [strikeAction({ outcome: attackOutcome, options })], saveDegree, holy });
  const combat = makeCombat([attacker, dragon]);
  const jaws = dragon.actor.system.actions[0];
  return { dragon, attacker, combat, jaws };
}
const selfDamage = (attacker) => attacker.applyDamageCalls.filter((c) => c.damage?.formula);

describe("#1402 an AI attacker's critical melee hit on the dragon triggers the save-damage reaction", () => {
  beforeEach(() => installFoundryStubs());

  it("Boiling Blood runs as a save-damage, never as a counter-Strike; a failed save deals the full fire damage", async () => {
    const { dragon, attacker, combat, jaws } = seamSetup({ saveDegree: 1 });
    await rollAndApplyStrike(combat, attacker, dragon);
    expect(jaws.rollCalls).toHaveLength(0);
    expect(selfDamage(attacker)).toHaveLength(1);
    expect(selfDamage(attacker)[0].damage.formula).toBe("8d6[fire]");
    expect(selfDamage(attacker)[0].damage.total).toBe(BASE_DAMAGE);
    expect(combat.flags.reactionUsed).toEqual({ dragon: 1 });
  });

  it("Hell's Sting through the seam: a holy attacker that succeeds takes the failure damage", async () => {
    const { dragon, attacker, combat } = seamSetup({ reaction: "Hell's Sting", creature: "Diabolic Dragon (Adult)", saveDegree: 2, holy: true });
    await rollAndApplyStrike(combat, attacker, dragon);
    expect(selfDamage(attacker)[0].damage.formula).toBe("8d6[mental]");
    expect(selfDamage(attacker)[0].damage.total).toBe(BASE_DAMAGE);
  });

  it("a non-critical hit does not trigger it", async () => {
    const { dragon, attacker, combat } = seamSetup({ attackOutcome: "success" });
    await rollAndApplyStrike(combat, attacker, dragon);
    expect(selfDamage(attacker)).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("a ranged critical hit does not trigger it", async () => {
    const { dragon, attacker, combat } = seamSetup({ options: ["ranged"] });
    await rollAndApplyStrike(combat, attacker, dragon);
    expect(selfDamage(attacker)).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("a critical hit on someone else does not trigger it", async () => {
    const { dragon, attacker, combat } = seamSetup();
    const ally = npc({ id: "ally", gx: 0, gy: 1, disposition: 1 });
    combat.combatants.push(ally);
    await rollAndApplyStrike(combat, attacker, ally);
    expect(selfDamage(attacker)).toHaveLength(0);
    expect(dragon.actor.system.actions[0].rollCalls).toHaveLength(0);
  });

  it("a spent reaction does not trigger it", async () => {
    const { dragon, attacker, combat } = seamSetup();
    combat.flags.reactionUsed = { dragon: 1 };
    await rollAndApplyStrike(combat, attacker, dragon);
    expect(selfDamage(attacker)).toHaveLength(0);
  });

  it("collectOtherTriggeredOptions offers a save-damage option even when the dragon has no Strike in reach", () => {
    const { dragon, attacker, combat } = seamSetup();
    dragon.actor.system.actions = [];
    const message = { flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome: "criticalSuccess", dc: { value: 20 }, options: ["melee"] } } }, rolls: [{ total: 30 }] };
    const options = collectOtherTriggeredOptions(combat, attacker, dragon, message, "criticalSuccess");
    expect(options).toHaveLength(1);
    expect(options[0].def.shape).toBe("saveDamage");
  });

  it("the same AI attack also seen by the player-roll chat handler fires once", async () => {
    const { dragon, attacker, combat } = seamSetup();
    await rollAndApplyStrike(combat, attacker, dragon);
    const message = game.messages.contents.find((m) => m.flags?.pf2e?.context?.type === "attack-roll");
    message.speaker = { scene: "scene1", token: attacker.tokenId };
    message.flags.pf2e.context.target = { token: `Scene.scene1.Token.${dragon.tokenId}` };
    await handleAttackRollForOtherReactions(message);
    expect(selfDamage(attacker)).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ dragon: 1 });
  });
});

describe("#1402 a player's critical melee hit on the dragon (the chat-message path)", () => {
  beforeEach(() => installFoundryStubs());

  function playerAttack(dragon, { outcome = "criticalSuccess", options = ["melee", "item:type:weapon"] } = {}) {
    const attack = {
      id: "attack1",
      speaker: { scene: "scene1", token: "hero-token" },
      flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, target: { token: `Scene.scene1.Token.${dragon.tokenId}` }, options } } },
      rolls: [{ total: 30, dice: [{ faces: 20, results: [{ result: 15, active: true }] }] }],
    };
    game.messages.contents.push(attack);
    return attack;
  }
  const setup = () => {
    const dragon = dragonWith("Boiling Blood", "Cinder Dragon (Adult)", { disposition: -1 }); // the party is disposition 1
    const hero = npc({ id: "hero", gx: 0, disposition: 1, agentControlled: false, saveDegree: 2 });
    hero.actor.id = "pc-actor";
    const combat = makeCombat([hero, dragon]);
    return { dragon, hero, combat };
  };

  it("deals the half damage of a successful save, once, even when the message is handled twice", async () => {
    const { dragon, hero, combat } = setup();
    const attack = playerAttack(dragon);
    await handleAttackRollForOtherReactions(attack);
    await handleAttackRollForOtherReactions(attack);
    expect(selfDamage(hero)).toHaveLength(1);
    expect(selfDamage(hero)[0].damage.total).toBe(BASE_DAMAGE / 2);
    expect(combat.flags.reactionUsed).toEqual({ dragon: 1 });
  });

  it("a non-critical or ranged hit does nothing", async () => {
    for (const args of [{ outcome: "success" }, { options: ["ranged", "item:type:weapon"] }]) {
      installFoundryStubs();
      const { dragon, hero } = setup();
      await handleAttackRollForOtherReactions(playerAttack(dragon, args));
      expect(selfDamage(hero)).toHaveLength(0);
    }
  });
});

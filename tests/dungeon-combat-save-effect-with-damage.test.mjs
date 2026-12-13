import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { executeSaveEffectWithDamageReaction, collectOtherTriggeredOptions, rollAndApplyStrike } from "../scripts/dungeon-combat.mjs";
import { buildDerivedReactionDefs } from "../scripts/npc-reaction-triggers.mjs";

// #1888: Trip Up (Gimmerling, Werendegar) -- the saveEffectWithDamage executor. The items are the REAL pf2e 8.7.2
// ability items (tests/fixtures/trip-up-items.json, dumped from the pack JSON): `system.actionType.value`
// "reaction" (pf2e.mjs action model), `system.traits.value` an Array (LaxArrayField, pf2e.mjs:122635),
// `system.description.value` an HTML string. The save result is the shape `rollNpcAbilitySaveDetailed` returns
// (`{ outcome: "criticalSuccess" | "success" | "failure" | "criticalFailure" }`, dungeon-combat.mjs
// rollNpcAbilitySaveDetailed), the same one executeSaveDamageReaction consumes. A live condition is added with
// `actor.increaseCondition(slug)` after `actor.getCondition(slug)` (applyNpcAbilityCondition).

const GRID = 100;
const items = JSON.parse(readFileSync(new URL("./fixtures/trip-up-items.json", import.meta.url), "utf8"));
const realItem = (creature, name = "Trip Up") => {
  const row = items.find((r) => r.creature === creature && r.name === name);
  if (!row) throw new Error(`no fixture ${creature}: ${name}`);
  return { id: `${creature}-item`, name: row.name, type: row.type, system: structuredClone(row.system) };
};

let combatSeq = 0;
const BASE_DAMAGE = 11;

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
        },
      ],
    },
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [] },
    combats: { contents: [], get() { return null; } },
    settings: { get: () => "" },
    actors: { party: { members: [] } },
  };
}

function npc({ id, gx, gy = 0, disposition = -1, items: its = [] }) {
  const flags = { agentControlled: true };
  const applyDamageCalls = [];
  const added = [];
  return {
    id,
    name: id,
    tokenId: `${id}-token`,
    isDefeated: false,
    token: { id: `${id}-token`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-actor`,
      uuid: `Actor.${id}`,
      type: "npc",
      items: its,
      conditions: [],
      traits: new Set(),
      attributes: { shield: null },
      system: { actions: [], attributes: { hp: { value: 60, max: 60 } } },
      getCondition: () => null,
      increaseCondition: async (slug) => {
        const made = { slug, setFlag: async () => {} };
        added.push(slug);
        return made;
      },
      applyDamage: async (args) => applyDamageCalls.push(args),
    },
    applyDamageCalls,
    added,
  };
}

function makeCombat(combatants) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `combat${++combatSeq}`,
    round: 3,
    turn: 1,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    turns: combatants,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => {
      flags[key] = value;
    },
    flags,
  };
  for (const c of combatants) c.parent = combat;
  return combat;
}

function chosenFor(reactor, item) {
  const def = buildDerivedReactionDefs(reactor.actor).find((d) => d.itemId === item.id);
  if (!def) throw new Error("no derived def");
  return { reactor, def, ctx: { item, actionSlug: null, outcome: "criticalFailure" } };
}

function rollSaveReturning(outcome) {
  const calls = [];
  const fn = async (combatant, target, item, descriptor) => {
    calls.push({ combatant, target, item, descriptor });
    return { outcome };
  };
  fn.calls = calls;
  return fn;
}

async function run({ creature, outcome, mutate = null, deps = {} }) {
  const item = realItem(creature);
  const reactor = npc({ id: "gimmerling", gx: 1, disposition: 1, items: [item] });
  const target = npc({ id: "hero", gx: 0 });
  const combat = makeCombat([target, reactor]);
  const rollSave = rollSaveReturning(outcome);
  // the def is derived from the real (hash-matching) text; the executor then sees the item text mutated
  const chosen = chosenFor(reactor, item);
  if (mutate) item.system.description.value = mutate(item.system.description.value);
  const result = await executeSaveEffectWithDamageReaction(combat, chosen, target, null, { rollSave, ...deps });
  return { reactor, target, combat, rollSave, result };
}

const CREATURES = [
  ["Gimmerling", 32, "2d10[bludgeoning]"],
  ["Werendegar", 44, "3d10[bludgeoning]"],
];

describe("#1888 executeSaveEffectWithDamageReaction: each degree, both creatures", () => {
  beforeEach(() => installFoundryStubs());

  for (const [creature, dc, formula] of CREATURES) {
    describe(creature, () => {
      it("critical success: nothing happens, the reaction is still spent", async () => {
        const { target, combat, result, rollSave } = await run({ creature, outcome: "criticalSuccess" });
        expect(result).toMatchObject({ performed: true, outcome: "criticalSuccess" });
        expect(target.applyDamageCalls).toHaveLength(0);
        expect(target.added).toEqual([]);
        expect(rollSave.calls[0].descriptor).toMatchObject({ save: "reflex", dc, area: false });
        expect(combat.flags.reactionUsed).toEqual({ gimmerling: 3 });
        expect(combat.flags.npcAbilityExpiry).toBeUndefined();
      });

      it("success: Off-Guard until the start of its next turn, no damage", async () => {
        const { target, combat, result } = await run({ creature, outcome: "success" });
        expect(result).toMatchObject({ performed: true, outcome: "success" });
        expect(target.applyDamageCalls).toHaveLength(0);
        expect(target.added).toEqual(["off-guard"]);
        expect(combat.flags.npcAbilityExpiry).toEqual([
          expect.objectContaining({ targetId: "hero", conditionSlug: "off-guard", expiry: { untilRoundTurn: { round: 4, turn: 1 } }, source: "Trip Up" }),
        ]);
      });

      it("failure: the damage and Off-Guard, no Prone", async () => {
        const { target, result } = await run({ creature, outcome: "failure" });
        expect(result).toMatchObject({ performed: true, outcome: "failure" });
        expect(target.applyDamageCalls).toHaveLength(1);
        expect(target.applyDamageCalls[0].damage.formula).toBe(formula);
        expect(target.applyDamageCalls[0].damage.total).toBe(BASE_DAMAGE);
        expect(target.applyDamageCalls[0].token).toBe(target.token);
        expect(target.added).toEqual(["off-guard"]);
      });

      it("critical failure: the damage, Off-Guard and Prone; only Off-Guard is timed", async () => {
        const { target, combat, result } = await run({ creature, outcome: "criticalFailure" });
        expect(result).toMatchObject({ performed: true, outcome: "criticalFailure" });
        expect(target.applyDamageCalls).toHaveLength(1);
        expect(target.applyDamageCalls[0].damage.formula).toBe(formula);
        expect(target.added.sort()).toEqual(["off-guard", "prone"]);
        expect(combat.flags.npcAbilityExpiry.map((e) => e.conditionSlug)).toEqual(["off-guard"]);
        expect(combat.flags.reactionUsed).toEqual({ gimmerling: 3 });
      });
    });
  }

  it("the damage is applied before the conditions", async () => {
    const order = [];
    const { target } = await run({
      creature: "Gimmerling",
      outcome: "failure",
      deps: { applyCondition: async (_actor, { slug }) => { order.push(`cond:${slug}`); return true; } },
    });
    // damage was recorded by the actor stub; conditions came after (the seam ran last)
    expect(target.applyDamageCalls).toHaveLength(1);
    expect(order).toEqual(["cond:off-guard"]);
  });

  it("an Off-Guard the target already had from another source is not scheduled for removal", async () => {
    const { combat, target } = await run({ creature: "Gimmerling", outcome: "success", deps: { applyCondition: async () => false } });
    expect(target.added).toEqual([]);
    expect(combat.flags.npcAbilityExpiry).toBeUndefined();
  });

  it("an unreadable DC or damage formula runs nothing and spends nothing", async () => {
    for (const strip of [(h) => h.replace(/@Check\[[^\]]*\]/, "a save"), (h) => h.replace(/@Damage\[[^\]]*\]\]/, "some damage")]) {
      installFoundryStubs();
      const { target, combat, rollSave, result } = await run({ creature: "Gimmerling", outcome: "failure", mutate: strip });
      expect(result).toEqual({ performed: false });
      expect(rollSave.calls).toHaveLength(0);
      expect(target.applyDamageCalls).toHaveLength(0);
      expect(target.added).toEqual([]);
      expect(combat.flags.reactionUsed).toBeUndefined();
    }
  });

  it("live-shape: system.traits.value as a Set (a derived collection) or an Array both reach the save descriptor", async () => {
    for (const make of [(arr) => arr, (arr) => new Set(arr)]) {
      installFoundryStubs();
      const item = realItem("Gimmerling");
      item.system.traits.value = make(["primal"]);
      const reactor = npc({ id: "gimmerling", gx: 1, disposition: 1, items: [item] });
      const target = npc({ id: "hero", gx: 0 });
      const combat = makeCombat([target, reactor]);
      const rollSave = rollSaveReturning("success");
      await executeSaveEffectWithDamageReaction(combat, chosenFor(reactor, item), target, null, { rollSave });
      expect(rollSave.calls[0].descriptor.traits).toEqual(["primal"]);
    }
  });

  it("a failing save roll never throws", async () => {
    const item = realItem("Gimmerling");
    const reactor = npc({ id: "gimmerling", gx: 1, disposition: 1, items: [item] });
    const target = npc({ id: "hero", gx: 0 });
    const combat = makeCombat([target, reactor]);
    const result = await executeSaveEffectWithDamageReaction(combat, chosenFor(reactor, item), target, null, { rollSave: async () => { throw new Error("boom"); } });
    expect(result.performed).toBe(false);
  });

  it("posts one chat line naming the outcome, the DC and what was applied", async () => {
    await run({ creature: "Werendegar", outcome: "criticalFailure" });
    expect(ChatMessage.calls).toHaveLength(1);
    expect(ChatMessage.calls[0].content).toContain("criticalFailure");
    expect(ChatMessage.calls[0].content).toContain("DC 44");
    expect(ChatMessage.calls[0].content).toContain("Prone");
  });
});

// --- Task 2: the critical-failure trigger ---------------------------------------------------------
// REAL SHAPES. `collectOtherTriggeredOptions(combat, attacker, target, attackMessage, outcome)` is called by
// applyOtherTriggeredReactions (AI Strike, dungeon-combat.mjs: `acOutcome` = the attack ChatMessage's
// `flags.pf2e.context.outcome`, possibly adjusted by applyTargetedByAttackReactions) and by
// handleAttackRollForOtherReactions (a player's Strike: `context.outcome`). `outcome` is the PF2e degree string
// ("criticalFailure"), `attacker`/`target` are Combatant documents, the message carries
// `flags.pf2e.context.{type:"attack-roll", action:"strike", outcome, dc:{value}, options:[..."melee"|"ranged"]}` and
// `rolls[0]` (the d20 roll). These tests feed exactly that, and also run the whole AI Strike seam.

function strikeAction({ outcome = "criticalFailure", options = ["melee"] } = {}) {
  return {
    type: "strike",
    ready: true,
    slug: "claw",
    label: "Claw",
    traits: [],
    item: { slug: "claw", isRanged: false, system: { attackEffects: { value: [] } } },
    variants: [
      {
        roll: async () => {
          game.messages.contents.push({
            id: `atk${game.messages.contents.length}`,
            flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, options } } },
            rolls: [{ total: 5, dice: [{ faces: 20, results: [{ result: 1, active: true }] }] }],
          });
        },
      },
    ],
    damage: async () => ({ total: 6 }),
    critical: async () => ({ total: 12 }),
  };
}

function attackMessage({ outcome, options = ["melee"] }) {
  return {
    id: "m1",
    flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, options } } },
    rolls: [{ total: 5, dice: [{ faces: 20, results: [{ result: 1, active: true }] }] }],
  };
}

function tripUpScene({ creature = "Gimmerling", saveDegree = 1, strikes = [] } = {}) {
  const item = realItem(creature);
  const reactor = npc({ id: "gimmerling", gx: 1, disposition: 1, items: [item] });
  const attacker = npc({ id: "gob", gx: 0, disposition: -1 });
  attacker.actor.system.actions = strikes;
  attacker.actor.saves = { reflex: { roll: async () => ({ degreeOfSuccess: saveDegree }) } };
  const combat = makeCombat([attacker, reactor]);
  game.combats.contents = [combat];
  return { reactor, attacker, combat, item };
}

describe("#1888 the critical-failure trigger (collectOtherTriggeredOptions)", () => {
  beforeEach(() => installFoundryStubs());

  it("a critically failed melee attack on the reactor offers it, with the attacker as the save's target", () => {
    const { reactor, attacker, combat } = tripUpScene();
    const options = collectOtherTriggeredOptions(combat, attacker, reactor, attackMessage({ outcome: "criticalFailure" }), "criticalFailure");
    expect(options).toHaveLength(1);
    expect(options[0].reactor).toBe(reactor);
    expect(options[0].def).toMatchObject({ shape: "saveEffectWithDamage", label: "Trip Up" });
    expect(options[0].ctx).toMatchObject({ outcome: "criticalFailure", actionSlug: null });
  });

  it.each(["failure", "success", "criticalSuccess"])("a %s attack offers nothing", (outcome) => {
    const { reactor, attacker, combat } = tripUpScene();
    expect(collectOtherTriggeredOptions(combat, attacker, reactor, attackMessage({ outcome }), outcome)).toEqual([]);
  });

  it("a critically failed RANGED attack offers nothing", () => {
    const { reactor, attacker, combat } = tripUpScene();
    expect(collectOtherTriggeredOptions(combat, attacker, reactor, attackMessage({ outcome: "criticalFailure", options: ["ranged"] }), "criticalFailure")).toEqual([]);
  });

  it("a critical failure against someone else offers nothing", () => {
    const { attacker, combat } = tripUpScene();
    const ally = npc({ id: "ally", gx: 0, gy: 1, disposition: 1 });
    combat.combatants.push(ally);
    expect(collectOtherTriggeredOptions(combat, attacker, ally, attackMessage({ outcome: "criticalFailure" }), "criticalFailure")).toEqual([]);
  });

  it("a spent reaction, an unseen attacker and a non-agent reactor offer nothing (the existing gates)", () => {
    {
      const { reactor, attacker, combat } = tripUpScene();
      combat.flags.reactionUsed = { gimmerling: combat.round };
      expect(collectOtherTriggeredOptions(combat, attacker, reactor, attackMessage({ outcome: "criticalFailure" }), "criticalFailure")).toEqual([]);
    }
    {
      const { reactor, attacker, combat } = tripUpScene();
      reactor.getFlag = () => false;
      reactor.actor.type = "character";
      expect(collectOtherTriggeredOptions(combat, attacker, reactor, attackMessage({ outcome: "criticalFailure" }), "criticalFailure")).toEqual([]);
    }
  });

  it("end to end through an AI Strike: a critical failure runs the save, damage and conditions; a plain miss does not", async () => {
    {
      const { reactor, attacker, combat } = tripUpScene({ saveDegree: 0, strikes: [strikeAction({ outcome: "criticalFailure" })] });
      await rollAndApplyStrike(combat, attacker, reactor);
      expect(attacker.applyDamageCalls.filter((c) => c.damage?.formula)).toHaveLength(1);
      expect(attacker.applyDamageCalls.find((c) => c.damage?.formula).damage.formula).toBe("2d10[bludgeoning]");
      expect(attacker.added.sort()).toEqual(["off-guard", "prone"]);
      expect(combat.flags.reactionUsed).toEqual({ gimmerling: 3 });
    }
    {
      installFoundryStubs();
      const { reactor, attacker, combat } = tripUpScene({ saveDegree: 0, strikes: [strikeAction({ outcome: "failure" })] });
      await rollAndApplyStrike(combat, attacker, reactor);
      expect(attacker.added).toEqual([]);
      expect(combat.flags.reactionUsed).toBeUndefined();
    }
  });
});

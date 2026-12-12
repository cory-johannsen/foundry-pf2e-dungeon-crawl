// tests/dungeon-combat-npc-move-riders.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  applyAgentDecision,
  computeChargeDistance,
  resolveChargeRider,
  rollStrikeDamageOverride,
  applyPushOnHit,
  applyPounceHidden,
  executePostMoveSave,
  clearPounceDeferral,
} from "../scripts/dungeon-combat.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";

// #972: movement-ability riders (charge, push on hit, Pounce, post-move
// save). Descriptions are real compendium text.

const BOAR_CHARGE = "<p>The boar Strides twice and then makes a tusk Strike. As long as it moved at least 20 feet, it gains a +2 circumstance bonus to its attack roll.</p>";
const POWERFUL_CHARGE = "<p>The gorgon Strides twice, then makes a horn Strike. If it moved at least 20 feet from its starting position, the Strike's damage is increased to 3d12+12.</p>";
const SHIELD_PUSH = "<p>The arboreal warden Strides and then makes a shield Strike. If the attack hits, the target is pushed 10 feet.</p>";
const POUNCE = "<p>The lion Strides and makes a Strike at the end of that movement. If the lion began this action @UUID[Compendium.pf2e.conditionitems.Item.Hidden], it remains hidden until after this ability's Strike.</p>";
const IMPALING_CHARGE = "<p>The narwhal Swims twice and makes a tusk Strike. If it moved at least 20 feet from its starting position, the narwhal deals an extra 1d10 damage on this Strike.</p>\n<p>A target damaged by Impaling Charge is @UUID[Compendium.pf2e.conditionitems.Item.Grabbed] until the start of the narwhal's next turn unless it @UUID[Compendium.pf2e.actionspf2e.Item.Escape]{Escapes} before then (DC 20).</p>\n<p>The narwhal can't Grapple to extend the duration of this grab.</p>";
const SKITTERING_ASSAULT = "<p>The gogiteth Strides three times. Once per Stride, it can attempt a leg Strike against a creature in its reach at any point during the Stride; it must make each attack against a different creature, but it doesn't apply its multiple attack penalty until after making all its Strikes. If any of the Strikes result in a critical failure, Skittering Assault ends.</p>";
const DISPLAY = "<p>The giant frilled lizard Strides. If it ends that Stride adjacent to at least one other creature, it suddenly displays its colorful neck frills and issues a frightening hiss. Each adjacent creature must succeed at a @Check[will|dc:21] save or become @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 2} (or @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 3} on a critical failure).</p>\n<p>The creature is then temporarily immune to Intimidating Display for 1 minute.</p>";

const MASSIVE_RUSH = "<p>The hulk Strides and makes a claw Strike with a +4 circumstance bonus to damage. If the strike hits, the hulk automatically pushes the target 10 feet.</p>";
const RHINO_CHARGE = "<p>The rhinoceros Strides twice, then makes a horn Strike. As long as the rhinoceros moved at least 20 feet, the Strike's damage increases to @Damage[(3d8+6)[piercing]] damage. A Medium or smaller creature struck by this attack must succeed at a @Check[reflex|dc:21] save or be automatically @UUID[Compendium.pf2e.actionspf2e.Item.Shove]{Shoved} back 5 feet and knocked @UUID[Compendium.pf2e.conditionitems.Item.Prone] by the force of the blow.</p>";
const DAEODON_CHARGE = "<p>The daeodon Strides twice and then makes a tusk Strike. As long as it moved at least 20 feet, it gains a +2 circumstance bonus to its attack roll. A Medium or smaller creature struck by this attack must succeed at a @Check[reflex|dc:19] save or be knocked @UUID[Compendium.pf2e.conditionitems.Item.Prone] by the force of the blow.</p>";

function ability({ id = "ab1", name, description, cost = 2 }) {
  return {
    id,
    name,
    slug: null,
    type: "action",
    system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: [] }, frequency: null, description: { value: description } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

/** A Strike whose attack roll posts a chat message with `outcome`. */
function strikeWithOutcome(slug, outcome) {
  const strike = makeStrike(makeWeapon({ id: `${slug}-w`, slug }));
  for (const variant of strike.variants) {
    variant.roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
    });
  }
  return strike;
}

function setup({ item, opponents, strikes, width = 20, picks }) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], actions: strikes, speed: 30 });
  const combat = makeCombat(mover, opponents, { picks, width, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, ...opponents];
  return { mover, combat };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } };
});

describe("charge rider helpers", () => {
  it("pathLength counts the squares walked; straightLine the start-to-end distance, not the path", () => {
    const steps = [{ gx: 0, gy: 0 }, { gx: 0, gy: 1 }, { gx: 1, gy: 1 }, { gx: 2, gy: 1 }];
    expect(computeChargeDistance({ steps, measure: "pathLength", gridDistanceFt: 5 })).toBe(20);
    expect(computeChargeDistance({ steps, start: { gx: 0, gy: 0 }, end: { gx: 2, gy: 1 }, measure: "straightLine", gridDistanceFt: 5 })).toBe(10);
  });

  it("applies the attack bonus as a circumstance modifier only when the distance gate is met", () => {
    const charge = { minFeet: 20, measure: "pathLength", attackBonus: 2, damageOverride: null };
    const met = resolveChargeRider(charge, 20);
    expect(met.applied).toBe(true);
    expect(met.extras.modifiers[0]).toMatchObject({ slug: "charge", modifier: 2, type: "circumstance" });
    expect(met.note).toBe("charged 20 ft (+2 to hit)");
    const notMet = resolveChargeRider(charge, 15);
    expect(notMet).toMatchObject({ applied: false, extras: {} });
    expect(notMet.note).toBe("charge not met (15 of 20 ft)");
  });
});

describe("rollStrikeDamageOverride", () => {
  function installDamageRoll() {
    const instances = [];
    globalThis.CONFIG.Dice.rolls = [
      class DamageRoll {
        constructor(formula) { this.formula = formula; instances.push(this); }
        async evaluate() { this.total = 20; return this; }
        async alter(multiplier) { const doubled = new DamageRoll(`${this.formula}x${multiplier}`); doubled.total = 40; return doubled; }
        toMessage = vi.fn(async () => {});
      },
    ];
    return instances;
  }

  it("rolls (formula)[type] once, using the Strike's own damage type when none is stated", async () => {
    const instances = installDamageRoll();
    const strike = { label: "horn", item: { system: { damageRolls: { a: { damage: "2d8", damageType: "piercing" } } } } };
    const roll = await rollStrikeDamageOverride(strike, { formula: "3d12+12", type: null }, "success");
    expect(instances).toHaveLength(1);
    expect(roll.formula).toBe("(3d12+12)[piercing]");
    expect(roll.total).toBe(20);
  });

  it("doubles it on a critical hit", async () => {
    installDamageRoll();
    const roll = await rollStrikeDamageOverride({ label: "horn" }, { formula: "3d8+6", type: "piercing" }, "criticalSuccess");
    expect(roll.total).toBe(40);
  });

  it("#1430: does not double a critical hit against a target immune to critical hits", async () => {
    installDamageRoll();
    const target = { actor: { attributes: { immunities: [{ type: "critical-hits" }] } } };
    const roll = await rollStrikeDamageOverride({ label: "horn" }, { formula: "3d8+6", type: "piercing" }, "criticalSuccess", null, target);
    expect(roll.total).toBe(20);
  });
});

describe("applyPushOnHit", () => {
  const target = { name: "Fighter", token: {}, isDefeated: false };
  it("pushes feet/gridDistance squares after a hit, never after a miss", async () => {
    const push = vi.fn(async () => {});
    expect(await applyPushOnHit({}, {}, target, { feet: 10, automatic: false }, "failure", 5, { push })).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(await applyPushOnHit({}, {}, target, { feet: 10, automatic: true }, "success", 5, { push })).toBe("pushed Fighter 10 ft");
    expect(push).toHaveBeenCalledWith({}, {}, target, 2);
  });
});

describe("Pounce deferral", () => {
  function combatWith(matrix) {
    const flags = { detection: matrix };
    return {
      combatants: [{ id: "lion", name: "lion", actor: { id: "lion" } }],
      getFlag: (_m, key) => flags[key],
      setFlag: vi.fn(async (_m, key, value) => { flags[key] = value; }),
      flags,
    };
  }

  it("is set only when the mover starts hidden from someone, and is always cleared", async () => {
    const hidden = combatWith({ lion: { goblin: "hidden" } });
    expect(await applyPounceHidden(hidden, { id: "lion" })).toEqual({ wasHidden: true });
    expect(hidden.flags.stealthBreakDeferred).toEqual({ combatantId: "lion" });
    await clearPounceDeferral(hidden, { id: "lion" });
    expect(hidden.flags.stealthBreakDeferred).toBeNull();
    // The deferred reveal runs after the Strike: hidden becomes observed-by-attack.
    expect(hidden.flags.detection.lion.goblin).not.toBe("unnoticed");

    const observed = combatWith({ lion: { goblin: "observed" } });
    expect(await applyPounceHidden(observed, { id: "lion" })).toEqual({ wasHidden: false });
    expect(observed.setFlag).not.toHaveBeenCalled();
    expect(await applyPounceHidden(combatWith(undefined), { id: "lion" })).toEqual({ wasHidden: false });
  });
});

describe("npcMove riders end to end", () => {
  it("Boar Charge: 20+ ft walked gives the +2 circumstance bonus to the Strike", async () => {
    const tusk = strikeWithOutcome("tusk", "failure");
    const item = ability({ name: "Boar Charge", description: BOAR_CHARGE });
    const goblin = makeCombatant({ id: "gob", gx: 6, gy: 1, disposition: 1 });
    const { combat } = setup({ item, opponents: [goblin], strikes: [tusk], picks: [{ type: "npcMove", slug: "boar-charge", targetId: "gob" }] });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");
    const call = tusk.variants[0].roll.mock.calls[0][0];
    expect(call.modifiers[0]).toMatchObject({ slug: "charge", modifier: 2 });
    const record = combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1);
    expect(record.result.text).toContain("charged 25 ft (+2 to hit)");
  });

  it("Boar Charge: a short run gets no bonus and says so", async () => {
    const tusk = strikeWithOutcome("tusk", "failure");
    const item = ability({ name: "Boar Charge", description: BOAR_CHARGE });
    const goblin = makeCombatant({ id: "gob", gx: 3, gy: 1, disposition: 1 });
    const { combat } = setup({ item, opponents: [goblin], strikes: [tusk], picks: [{ type: "npcMove", slug: "boar-charge", targetId: "gob" }] });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");
    expect(tusk.variants[0].roll.mock.calls[0][0].modifiers).toBeUndefined();
    expect(combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result.text).toContain("charge not met (10 of 20 ft)");
  });

  it("Powerful Charge: the override damage is rolled and applied exactly once, in place of strike.damage()", async () => {
    const horn = strikeWithOutcome("horn", "success");
    const item = ability({ name: "Powerful Charge", description: POWERFUL_CHARGE });
    const goblin = makeCombatant({ id: "gob", gx: 6, gy: 1, disposition: 1 });
    const { combat } = setup({ item, opponents: [goblin], strikes: [horn], picks: [{ type: "npcMove", slug: "powerful-charge", targetId: "gob" }] });
    const evaluated = [];
    globalThis.CONFIG.Dice.rolls = [
      class DamageRoll {
        constructor(formula) { this.formula = formula; evaluated.push(this); }
        async evaluate() { this.total = 30; return this; }
        toMessage = vi.fn(async () => {});
      },
    ];
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");
    expect(horn.damage).not.toHaveBeenCalled();
    expect(evaluated.map((r) => r.formula)).toEqual(["(3d12+12)[untyped]"]);
    expect(goblin.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(goblin.actor.applyDamage.mock.calls[0][0]).toMatchObject({ outcome: "success" });
  });

  it("Impaling Charge (#1038): a hit past 20 ft adds the extra damage and grabs; a miss does neither", async () => {
    for (const [outcome, hit] of [["success", true], ["failure", false]]) {
      const tusk = strikeWithOutcome("tusk", outcome);
      const item = ability({ name: "Impaling Charge", description: IMPALING_CHARGE });
      const goblin = makeCombatant({ id: "gob", gx: 6, gy: 1, disposition: 1 });
      goblin.actor.increaseCondition = vi.fn(async () => {});
      const { mover, combat } = setup({ item, opponents: [goblin], strikes: [tusk], picks: [{ type: "npcMove", slug: "impaling-charge", targetId: "gob" }] });
      mover.actor.system.movement.speeds.swim = { value: 30 };
      const evaluated = [];
      globalThis.CONFIG.Dice.rolls = [
        class DamageRoll {
          constructor(formula) { this.formula = formula; evaluated.push(this); }
          async evaluate() { this.total = 4; return this; }
          toMessage = vi.fn(async () => {});
        },
      ];
      await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");
      if (!hit) {
        expect(goblin.actor.increaseCondition).not.toHaveBeenCalled();
        expect(evaluated).toHaveLength(0);
        continue;
      }
      expect(evaluated.map((r) => r.formula)).toContain("(1d10)[untyped]");
      expect(goblin.actor.increaseCondition).toHaveBeenCalledWith("grabbed");
      expect(combat.getFlag("pf2e-dungeon-crawl", "grabs").npc.targets[0]).toMatchObject({ targetId: "gob", expiresOnGrabberTurn: true, escapeDc: 20 });
    }
  });

  it("Skittering Assault (#1038): a Strike per Stride at distinct creatures, all at the turn's MAP, counted afterwards", async () => {
    const leg = strikeWithOutcome("leg", "success");
    const item = ability({ name: "Skittering Assault", description: SKITTERING_ASSAULT });
    const a = makeCombatant({ id: "a", gx: 4, gy: 1, disposition: 1 });
    const b = makeCombatant({ id: "b", gx: 10, gy: 1, disposition: 1 });
    const { combat } = setup({ item, opponents: [a, b], strikes: [leg], picks: [{ type: "npcMove", slug: "skittering-assault", targetId: "b" }] });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:b", "r");
    const record = combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1);
    expect(leg.variants[0].roll).toHaveBeenCalledTimes(2);
    expect(leg.variants[1].roll).not.toHaveBeenCalled();
    expect(record.result.text).toContain("2 Strikes at a, b");
  });

  it("Skittering Assault (#1038): a critical failure ends the ability", async () => {
    const leg = strikeWithOutcome("leg", "criticalFailure");
    const item = ability({ name: "Skittering Assault", description: SKITTERING_ASSAULT });
    const a = makeCombatant({ id: "a", gx: 4, gy: 1, disposition: 1 });
    const b = makeCombatant({ id: "b", gx: 10, gy: 1, disposition: 1 });
    const { combat } = setup({ item, opponents: [a, b], strikes: [leg], picks: [{ type: "npcMove", slug: "skittering-assault", targetId: "b" }] });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:b", "r");
    expect(leg.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result.text).toContain("a critical failure ended it");
  });

  it("Shield Push: pushes the target after a hit only", async () => {
    for (const [outcome, pushed] of [["success", true], ["failure", false]]) {
      const shield = strikeWithOutcome("shield", outcome);
      const item = ability({ name: "Shield Push", description: SHIELD_PUSH });
      const goblin = makeCombatant({ id: "gob", gx: 5, gy: 1, disposition: 1 });
      const { combat } = setup({ item, opponents: [goblin], strikes: [shield], picks: [{ type: "npcMove", slug: "shield-push", targetId: "gob" }] });
      await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");
      const text = combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result.text;
      expect(text.includes("pushed gob 10 ft")).toBe(pushed);
    }
  });

  it("Pounce: the deferral flag is cleared after the Strike", async () => {
    const claw = strikeWithOutcome("claw", "failure");
    const item = ability({ name: "Pounce", description: POUNCE });
    const goblin = makeCombatant({ id: "gob", gx: 5, gy: 1, disposition: 1 });
    const { mover, combat } = setup({ item, opponents: [goblin], strikes: [claw], picks: [{ type: "npcMove", slug: "pounce", targetId: "gob" }] });
    const flags = { npc: { gob: "hidden" } };
    const getFlag = combat.getFlag;
    combat.getFlag = (m, key) => (key === "detection" ? flags : getFlag(m, key));
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");
    expect(claw.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(getFlag("pf2e-dungeon-crawl", "stealthBreakDeferred")).toBeNull();
    expect(mover.token.x).toBe(4 * G);
  });

  it("Intimidating Display: adjacent opponents at the end of the move roll the save and take the degree", async () => {
    const item = ability({ name: "Intimidating Display", description: DISPLAY });
    const near = makeCombatant({ id: "near", gx: 5, gy: 1, disposition: 1 });
    const far = makeCombatant({ id: "far", gx: 12, gy: 3, disposition: 1 });
    const { combat } = setup({ item, opponents: [near, far], picks: [{ type: "npcMove", slug: "intimidating-display", targetId: "near" }] });
    // 30 ft Speed = 6 squares: the mover stops at gx 4, beside "near" (gx 5).
    near.actor.saves = { will: { roll: vi.fn(async () => ({ degreeOfSuccess: 0 })) } };
    far.actor.saves = { will: { roll: vi.fn(async () => ({ degreeOfSuccess: 3 })) } };
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:near", "r");
    expect(near.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(far.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(near.actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 3 });
    expect(combat.getFlag("pf2e-dungeon-crawl", "npcAbilityImmunity").ab1.near).toBe(1000 + 60);
    expect(turnState(combat).actionsRemaining).toBe(1);
  });
});

describe("movement rider variants end to end (#1345)", () => {
  const dmgRolls = () => {
    const evaluated = [];
    globalThis.CONFIG.Dice.rolls = [
      class DamageRoll {
        constructor(formula) { this.formula = formula; evaluated.push(this); }
        async evaluate() { this.total = 4; return this; }
        async alter() { this.total = 8; return this; }
        toMessage = vi.fn(async () => {});
      },
    ];
    return evaluated;
  };
  const reflex = (degree) => ({ reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: degree })) } });
  const run = async (combat, slug, id = "gob") => {
    await applyAgentDecision(combat, "npc", `npcMove:ab1:approach:${id}`, "r");
    return combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result;
  };

  it("Massive Rush adds the +4 damage on a hit with no distance gate, and still pushes", async () => {
    const claw = strikeWithOutcome("claw", "success");
    const item = ability({ name: "Massive Rush", description: MASSIVE_RUSH, cost: 2 });
    const goblin = makeCombatant({ id: "gob", gx: 3, gy: 1, disposition: 1 });
    const { combat } = setup({ item, opponents: [goblin], strikes: [claw], picks: [{ type: "npcMove", slug: "massive-rush", targetId: "gob" }] });
    const evaluated = dmgRolls();
    const result = await run(combat);
    expect(evaluated.map((r) => r.formula)).toContain("(4)[untyped]");
    expect(result.text).toContain("bonus damage");
    expect(result.text).toContain("pushed gob 10 ft");
  });

  it("Massive Rush on a critical hit doubles the bonus; on a miss adds nothing", async () => {
    for (const [outcome, count] of [["criticalSuccess", 1], ["failure", 0]]) {
      const claw = strikeWithOutcome("claw", outcome);
      const item = ability({ name: "Massive Rush", description: MASSIVE_RUSH });
      const goblin = makeCombatant({ id: "gob", gx: 3, gy: 1, disposition: 1 });
      const { combat } = setup({ item, opponents: [goblin], strikes: [claw], picks: [{ type: "npcMove", slug: "massive-rush", targetId: "gob" }] });
      const evaluated = dmgRolls();
      const result = await run(combat);
      expect(evaluated.filter((r) => r.formula === "(4)[untyped]")).toHaveLength(count);
      if (count) expect(result.text).toContain("+8 bonus damage");
    }
  });

  it("Rhinoceros Charge: a hit on a Medium target that fails the Reflex save is shoved and knocked Prone", async () => {
    const horn = strikeWithOutcome("horn", "success");
    const item = ability({ name: "Rhinoceros Charge", description: RHINO_CHARGE });
    const goblin = makeCombatant({ id: "gob", gx: 6, gy: 1, disposition: 1 });
    goblin.actor.saves = reflex(0);
    const { combat } = setup({ item, opponents: [goblin], strikes: [horn], picks: [{ type: "npcMove", slug: "rhinoceros-charge", targetId: "gob" }] });
    dmgRolls();
    const result = await run(combat);
    expect(goblin.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(goblin.actor.saves.reflex.roll.mock.calls[0][0].dc).toEqual({ value: 21 });
    expect(goblin.actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(result.text).toContain("Reflex DC 21: failed");
    expect(goblin.token.x).toBeGreaterThan(6 * G);
  });

  it("Rhinoceros Charge: a miss rolls no save, no Prone", async () => {
    for (const outcome of ["failure", "criticalFailure"]) {
      const horn = strikeWithOutcome("horn", outcome);
      const item = ability({ name: "Rhinoceros Charge", description: RHINO_CHARGE });
      const goblin = makeCombatant({ id: "gob", gx: 6, gy: 1, disposition: 1 });
      goblin.actor.saves = reflex(0);
      const { combat } = setup({ item, opponents: [goblin], strikes: [horn], picks: [{ type: "npcMove", slug: "rhinoceros-charge", targetId: "gob" }] });
      dmgRolls();
      await run(combat);
      expect(goblin.actor.saves.reflex.roll).not.toHaveBeenCalled();
      expect(goblin.actor.increaseCondition).not.toHaveBeenCalled();
    }
  });

  it("Rhinoceros Charge: a Large target gets no save and the note says too large", async () => {
    const horn = strikeWithOutcome("horn", "success");
    const item = ability({ name: "Rhinoceros Charge", description: RHINO_CHARGE });
    const goblin = makeCombatant({ id: "gob", gx: 6, gy: 1, disposition: 1 });
    goblin.actor.system.traits.size = { value: "lg" };
    goblin.actor.saves = reflex(0);
    const { combat } = setup({ item, opponents: [goblin], strikes: [horn], picks: [{ type: "npcMove", slug: "rhinoceros-charge", targetId: "gob" }] });
    dmgRolls();
    const result = await run(combat);
    expect(goblin.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(result.text).toContain("too large");
  });

  it("Rhinoceros Charge: an already-Prone target and a throwing condition never break the move", async () => {
    const horn = strikeWithOutcome("horn", "success");
    const item = ability({ name: "Rhinoceros Charge", description: RHINO_CHARGE });
    const goblin = makeCombatant({ id: "gob", gx: 6, gy: 1, disposition: 1 });
    goblin.actor.saves = reflex(1);
    goblin.actor.increaseCondition = vi.fn(async () => { throw new Error("boom"); });
    const { combat } = setup({ item, opponents: [goblin], strikes: [horn], picks: [{ type: "npcMove", slug: "rhinoceros-charge", targetId: "gob" }] });
    dmgRolls();
    const result = await run(combat);
    expect(result.text).toMatch(/^moved; hit/);
  });

  it("a throwing post-hit save becomes 'trailing effect failed' and the move completes", async () => {
    const horn = strikeWithOutcome("horn", "success");
    const item = ability({ name: "Rhinoceros Charge", description: RHINO_CHARGE });
    const goblin = makeCombatant({ id: "gob", gx: 6, gy: 1, disposition: 1 });
    goblin.actor.saves = { reflex: { roll: vi.fn(async () => { throw new Error("no dice"); }) } };
    const { combat } = setup({ item, opponents: [goblin], strikes: [horn], picks: [{ type: "npcMove", slug: "rhinoceros-charge", targetId: "gob" }] });
    dmgRolls();
    const result = await run(combat);
    expect(result.text).toMatch(/^moved; hit/);
    expect(result.text).toContain("trailing effect failed");
  });

  it("Daeodon Charge: charge not met (under 20 ft) still rolls the post-hit save on a hit", async () => {
    const tusk = strikeWithOutcome("tusk", "success");
    const item = ability({ name: "Daeodon Charge", description: DAEODON_CHARGE });
    const goblin = makeCombatant({ id: "gob", gx: 3, gy: 1, disposition: 1 });
    goblin.actor.saves = reflex(0);
    const { combat } = setup({ item, opponents: [goblin], strikes: [tusk], picks: [{ type: "npcMove", slug: "daeodon-charge", targetId: "gob" }] });
    dmgRolls();
    const result = await run(combat);
    expect(result.text).toContain("charge not met");
    expect(goblin.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(goblin.actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(result.text).not.toContain("shoved");
  });
});

describe("executePostMoveSave targets every adjacent creature (#1345)", () => {
  const descriptor = { save: "will", dc: 21, traits: [], rollOptions: [], immuneSeconds: 60, degrees: { failure: { conditions: [{ slug: "frightened", value: 2 }] }, criticalFailure: { conditions: [{ slug: "frightened", value: 3 }] }, success: { none: true, conditions: [] }, criticalSuccess: { none: true, conditions: [] } } };
  const item = ability({ name: "Intimidating Display", description: DISPLAY });
  const saves = (degree = 0) => ({ will: { roll: vi.fn(async () => ({ degreeOfSuccess: degree })) } });
  const build = (others) => {
    const mover = makeCombatant({ id: "npc", gx: 4, gy: 1, disposition: -1 });
    mover.actor.saves = saves();
    const combat = makeCombat(mover, others, { width: 20, actionsRemaining: 3, mapIncrement: 0 });
    combat.turns = [mover, ...others];
    return { mover, combat };
  };

  it("includes an adjacent ally (same disposition) as well as an opponent", async () => {
    const ally = makeCombatant({ id: "ally", gx: 5, gy: 1, disposition: -1 });
    const foe = makeCombatant({ id: "foe", gx: 3, gy: 1, disposition: 1 });
    ally.actor.saves = saves();
    foe.actor.saves = saves();
    const { mover, combat } = build([ally, foe]);
    const out = await executePostMoveSave(combat, mover, item, descriptor);
    expect(out.results.map((r) => r.targetId).sort()).toEqual(["ally", "foe"]);
    expect(ally.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });

  it("never makes the mover save against itself", async () => {
    const ally = makeCombatant({ id: "ally", gx: 5, gy: 1, disposition: -1 });
    ally.actor.saves = saves();
    const { mover, combat } = build([ally]);
    await executePostMoveSave(combat, mover, item, descriptor);
    expect(mover.actor.saves.will.roll).not.toHaveBeenCalled();
  });

  it("skips a defeated adjacent ally", async () => {
    const ally = makeCombatant({ id: "ally", gx: 5, gy: 1, disposition: -1 });
    ally.actor.saves = saves();
    ally.isDefeated = true;
    const { mover, combat } = build([ally]);
    const out = await executePostMoveSave(combat, mover, item, descriptor);
    expect(out.results).toEqual([]);
    expect(ally.actor.saves.will.roll).not.toHaveBeenCalled();
  });

  it("still honors immunity for an ally inside its window", async () => {
    const ally = makeCombatant({ id: "ally", gx: 5, gy: 1, disposition: -1 });
    ally.actor.saves = saves();
    const { mover, combat } = build([ally]);
    await combat.setFlag("pf2e-dungeon-crawl", "npcAbilityImmunity", { ab1: { ally: 1000 + 600 } });
    const out = await executePostMoveSave(combat, mover, item, descriptor);
    expect(out.results).toEqual([{ targetId: "ally", text: "immune" }]);
    expect(ally.actor.saves.will.roll).not.toHaveBeenCalled();
  });

  it("still skips combatants without a token and ones out of reach", async () => {
    const tokenless = makeCombatant({ id: "nt", gx: 5, gy: 1, disposition: -1 });
    tokenless.token = null;
    const far = makeCombatant({ id: "far", gx: 9, gy: 1, disposition: -1 });
    far.actor.saves = saves();
    const { mover, combat } = build([tokenless, far]);
    const out = await executePostMoveSave(combat, mover, item, descriptor);
    expect(out.results).toEqual([]);
    expect(far.actor.saves.will.roll).not.toHaveBeenCalled();
  });
});

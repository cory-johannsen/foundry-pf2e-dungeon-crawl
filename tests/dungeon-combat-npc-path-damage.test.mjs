// tests/dungeon-combat-npc-path-damage.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, applyPathDamage, computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { G, installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

// #1037: path-damage movement abilities. The description is real compendium
// text (Spine Rake, pathfinder-monster-core).

const SPINE_RAKE =
  "<p>The sea serpent extends the spines along its back and Swims or Strides. Each creature the serpent is adjacent to at any point during its movement takes @Damage[(4d6+8)[slashing]] damage (@Check[reflex|dc:32|basic] save).</p>";

function ability() {
  return {
    id: "ab1",
    name: "Spine Rake",
    slug: null,
    type: "action",
    system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: SPINE_RAKE } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

/** A creature whose reflex save rolls `degree` (0 crit fail .. 3 crit success). */
function withSave(c, degree) {
  const outcome = ["criticalFailure", "failure", "success", "criticalSuccess"][degree];
  c.actor.saves = {
    reflex: {
      roll: vi.fn(async () => {
        globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
        return { degreeOfSuccess: degree };
      }),
    },
  };
  return c;
}

let damageRolls;

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  damageRolls = [];
  globalThis.CONFIG.Dice.rolls = [
    class DamageRoll {
      constructor(formula) { this.formula = formula; this.total = 20; damageRolls.push(this); }
      async evaluate() { return this; }
      async alter(multiplier) { const r = new DamageRoll(`${this.formula}x${multiplier}`); r.total = 20 * multiplier; return r; }
      toMessage = vi.fn(async () => {});
    },
  ];
  globalThis.ChatMessage.getSpeaker ??= () => ({});
});

function setup(others, { picks } = {}) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [ability()], speed: 30 });
  const target = makeCombatant({ id: "gob", gx: 12, gy: 1, disposition: 1 });
  const combat = makeCombat(mover, [target, ...others], { picks, width: 20, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, target, ...others];
  return { mover, combat, target };
}

describe("Spine Rake through the move executor (#1037)", () => {
  it("rolls the damage once; each creature passed rolls its own save and takes its own degree, allies included", async () => {
    const hit = withSave(makeCombatant({ id: "hit", gx: 3, gy: 1, disposition: 1 }), 0); // crit fail: double
    const behind = withSave(makeCombatant({ id: "behind", gx: 0, gy: 2, disposition: 1 }), 2); // adjacent to the START only: half
    const ally = withSave(makeCombatant({ id: "ally", gx: 4, gy: 0, disposition: -1 }), 3); // crit success: none
    const far = withSave(makeCombatant({ id: "far", gx: 3, gy: 2, disposition: 1 }), 1);
    const { combat } = setup([hit, behind, ally, far], { picks: [{ type: "npcMove", slug: "spine-rake", targetId: "gob" }] });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");

    expect(damageRolls[0].formula).toBe("(4d6+8)[slashing]");
    expect(damageRolls.filter((r) => !r.formula.includes("x"))).toHaveLength(1);
    expect(hit.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(behind.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(ally.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(far.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(hit.actor.applyDamage.mock.calls[0][0].damage.total).toBe(40);
    expect(behind.actor.applyDamage.mock.calls[0][0].damage.total).toBe(10);
    expect(ally.actor.applyDamage).not.toHaveBeenCalled();
    expect(far.actor.applyDamage).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(1);
  });

  it("does nothing when nobody is within reach of the path", async () => {
    const far = withSave(makeCombatant({ id: "far", gx: 3, gy: 2, disposition: 1 }), 1);
    const { combat } = setup([far], { picks: [{ type: "npcMove", slug: "spine-rake", targetId: "gob" }] });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");
    expect(damageRolls).toHaveLength(0);
    expect(far.actor.saves.reflex.roll).not.toHaveBeenCalled();
  });
});

describe("applyPathDamage roll options (#3385)", () => {
  const base = { feet: "adjacent", save: "reflex", dc: 20, formula: "2d6", type: "fire" };
  const run = async (pathDamage) => {
    const c1 = withSave(makeCombatant({ id: "c1", gx: 1, gy: 0, disposition: 1 }), 1);
    const mover = makeCombatant({ id: "m", gx: 0, gy: 0, disposition: -1 });
    const combat = { combatants: [mover, c1], scene: { grid: { size: G, distance: 5 } } };
    await applyPathDamage(combat, mover, { pathDamage }, [{ gx: 0, gy: 0 }]);
    return c1.actor.applyDamage.mock.calls[0][0].rollOptions;
  };
  it("a rider carrying the area-damage option hands it to applyDamage as a Set", async () => {
    const opts = await run({ ...base, rollOptions: ["area-damage"] });
    expect(opts).toBeInstanceOf(Set);
    expect([...opts]).toEqual(["area-damage"]);
  });
  it("a rider with no option (Spine Rake / Flaming Strafe: the pack's @Damage has none) passes none", async () => {
    expect(await run(base)).toBeUndefined();
  });
  it("the parsed Spine Rake (pack text: @Damage[(4d6+8)[slashing]] has no options:area-damage) passes none", async () => {
    const hit = withSave(makeCombatant({ id: "hit", gx: 3, gy: 1, disposition: 1 }), 1);
    const { combat } = setup([hit], { picks: [{ type: "npcMove", slug: "spine-rake", targetId: "gob" }] });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");
    expect(hit.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(hit.actor.applyDamage.mock.calls[0][0].rollOptions).toBeUndefined();
  });
});

describe("applyPathDamage (#1037)", () => {
  const plan = { pathDamage: { feet: "adjacent", save: "reflex", dc: 20, formula: "2d6", type: "fire" } };

  it("does nothing when the plan carries no pathDamage rider", async () => {
    expect(await applyPathDamage({ combatants: [] }, { id: "m1", token: {} }, {}, [])).toBeUndefined();
  });

  it("one creature's critical failure never changes another's degree or damage", async () => {
    const c1 = withSave(makeCombatant({ id: "c1", gx: 1, gy: 0, disposition: 1 }), 0);
    const c2 = withSave(makeCombatant({ id: "c2", gx: 1, gy: 1, disposition: 1 }), 1);
    const mover = makeCombatant({ id: "m", gx: 0, gy: 0, disposition: -1 });
    const combat = { combatants: [mover, c1, c2], scene: { grid: { size: G, distance: 5 } } };
    const out = await applyPathDamage(combat, mover, plan, [{ gx: 0, gy: 0 }]);
    expect(out.results.map((r) => r.outcome)).toEqual(["criticalFailure", "failure"]);
    expect(c1.actor.applyDamage.mock.calls[0][0].damage.total).toBe(40);
    expect(c2.actor.applyDamage.mock.calls[0][0].damage.total).toBe(20);
  });

  it("reports a failed damage roll for hand resolution instead of throwing", async () => {
    globalThis.CONFIG.Dice.rolls = [];
    const c1 = withSave(makeCombatant({ id: "c1", gx: 1, gy: 0, disposition: 1 }), 1);
    const mover = makeCombatant({ id: "m", gx: 0, gy: 0, disposition: -1 });
    const combat = { combatants: [mover, c1], scene: { grid: { size: G, distance: 5 } } };
    const out = await applyPathDamage(combat, mover, plan, [{ gx: 0, gy: 0 }]);
    expect(out.results).toEqual([]);
    expect(out.lines[0]).toContain("resolve it by hand");
    expect(c1.actor.saves.reflex.roll).not.toHaveBeenCalled();
  });
});

describe("per-option hit counts (#1388)", () => {
  const entryFor = (combat, mover, target) => computeNpcMoveEntries(combat, mover, [target], 3).find((e) => e.slug === "spine-rake");
  const approach = (entry) => entry.validPostures.find((o) => o.posture === "approach");

  it("counts the enemies adjacent to the walked path", () => {
    const bystander = makeCombatant({ id: "by", gx: 3, gy: 1, disposition: 1 });
    const { combat, mover, target } = setup([bystander]);
    const opt = approach(entryFor(combat, mover, target));
    expect(opt.hits.enemies).toBe(1);
    expect(opt.hits.allies).toBe(0);
  });

  it("counts an ally on the path as an ally", () => {
    const ally = makeCombatant({ id: "al", gx: 3, gy: 1, disposition: -1 });
    const { combat, mover, target } = setup([ally]);
    const opt = approach(entryFor(combat, mover, target));
    expect(opt.hits.allies).toBe(1);
  });

  it("an ability without pathDamage gets no hits and no validPostures in a terrain-free scene", () => {
    const gallop = { ...ability(), name: "Gallop", system: { ...ability().system, description: { value: "<p>The horse Strides twice.</p>" } } };
    const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [gallop], speed: 30 });
    const target = makeCombatant({ id: "gob", gx: 12, gy: 1, disposition: 1 });
    const combat = makeCombat(mover, [target], { picks: [], width: 20, actionsRemaining: 3, mapIncrement: 0 });
    const entries = computeNpcMoveEntries(combat, mover, [target], 3);
    for (const e of entries) {
      expect(e.validPostures).toBeUndefined();
    }
  });
});

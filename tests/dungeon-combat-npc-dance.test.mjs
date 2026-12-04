// tests/dungeon-combat-npc-dance.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";

// #1388: Dance of Burning War (caldera oni), real compendium text.
const DANCE =
  '<p><strong>Frequency</strong> once per minute</p>\n<hr />\n<p><strong>Effect</strong> The oni\'s heat becomes overwhelming, causing them to breathe out superheated ash and dance across the battlefield. The caldera oni Strides, then makes a melee Strike. If the Strike hits, the oni can Stride again and Strike again, repeating this until they have either missed with a Strike or made three Strikes total.</p>\n<p>The oni then finishes the dance by calling down volcanic lightning through the cloud of ash. Each creature hit by a Strike during the dance takes @Damage[3d6[fire],3d6[electricity]]{3d6 fire damage and 3d6 electricity damage} with a @Check[reflex|dc:34|basic] save.</p>';

function dance({ uses = 1 } = {}) {
  return {
    id: "dance1",
    name: "Dance of Burning War",
    slug: null,
    type: "action",
    system: { actionType: { value: "action" }, actions: { value: 3 }, traits: { value: [] }, frequency: { value: uses, max: 1, per: "PT1M" }, description: { value: DANCE } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

/** A melee Strike whose successive attack rolls (any MAP variant) post the queued outcomes. */
function scriptedStrike(outcomes) {
  const strike = makeStrike(makeWeapon({ id: "fist-w", slug: "fist" }));
  const queue = [...outcomes];
  strike.variants.forEach((variant, index) => {
    variant.roll = vi.fn(async () => {
      strike.rolledVariants.push(index);
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: queue.shift() ?? "failure" } } }, rolls: [] });
    });
  });
  strike.rolledVariants = [];
  return strike;
}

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
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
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

function setup({ item = dance(), foes, strikes, width = 24 }) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], actions: strikes, speed: 30 });
  const combat = makeCombat(mover, foes, { picks: [{ type: "npcMove", slug: "dance-of-burning-war", targetId: foes[0].id }], width, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, ...foes];
  return { mover, combat, item };
}
const run = (combat, id = "a") => applyAgentDecision(combat, "npc", `npcMove:dance1:approach:${id}`, "r");
const record = (combat) => combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1);

describe("Dance of Burning War: offering (#1388)", () => {
  it("is offered with a ready melee Strike and an enemy reachable by Stride then Strike", () => {
    const a = makeCombatant({ id: "a", gx: 5, gy: 1, disposition: 1 });
    const { combat, mover } = setup({ foes: [a], strikes: [scriptedStrike([])] });
    const entry = computeNpcMoveEntries(combat, mover, [a], 3).find((e) => e.slug === "dance-of-burning-war");
    expect(entry.kind).toBe("move");
    expect(entry.validPostures).toEqual([{ posture: "approach", targetId: "a" }]);
  });

  it("is not offered out of reach, with no uses left, or with no melee Strike", () => {
    const far = makeCombatant({ id: "a", gx: 20, gy: 1, disposition: 1 });
    const out = setup({ foes: [far], strikes: [scriptedStrike([])] });
    expect(computeNpcMoveEntries(out.combat, out.mover, [far], 3)).toHaveLength(0);
    const near = makeCombatant({ id: "a", gx: 5, gy: 1, disposition: 1 });
    const spent = setup({ item: dance({ uses: 0 }), foes: [near], strikes: [scriptedStrike([])] });
    expect(computeNpcMoveEntries(spent.combat, spent.mover, [near], 3)).toHaveLength(0);
    const unarmed = setup({ foes: [near], strikes: [] });
    expect(computeNpcMoveEntries(unarmed.combat, unarmed.mover, [near], 3)).toHaveLength(0);
  });
});

describe("Dance of Burning War: execution (#1388)", () => {
  it("a miss on the first Strike: one Strike, no damage roll, no save, frequency spent", async () => {
    const strike = scriptedStrike(["failure"]);
    const a = withSave(makeCombatant({ id: "a", gx: 5, gy: 1, disposition: 1 }), 1);
    const { combat, item } = setup({ foes: [a], strikes: [strike] });
    await run(combat);
    expect(strike.rolledVariants).toEqual([0]);
    expect(damageRolls).toHaveLength(0);
    expect(a.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    expect(record(combat).result.text).toContain("no creature hit");
    expect(turnState(combat).actionsRemaining).toBe(0);
  });

  it("hitting one creature twice then missing: one damage roll, that creature saves once; MAP accumulates", async () => {
    const strike = scriptedStrike(["success", "criticalSuccess", "failure"]);
    const a = withSave(makeCombatant({ id: "a", gx: 5, gy: 1, disposition: 1 }), 1);
    const { combat } = setup({ foes: [a], strikes: [strike] });
    await run(combat);
    expect(strike.rolledVariants).toEqual([0, 1, 2]);
    expect(damageRolls.filter((r) => !r.formula.includes("x"))).toHaveLength(1);
    expect(a.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });

  it("two different creatures hit: one roll carrying both types, two independent saves", async () => {
    const strike = scriptedStrike(["success", "success", "failure"]);
    const a = withSave(makeCombatant({ id: "a", gx: 5, gy: 1, disposition: 1 }), 0); // crit fail: double
    const b = withSave(makeCombatant({ id: "b", gx: 9, gy: 1, disposition: 1 }), 2); // success: half
    const { combat } = setup({ foes: [a, b], strikes: [strike] });
    await run(combat);
    expect(damageRolls[0].formula).toBe("{(3d6)[fire],(3d6)[electricity]}");
    expect(damageRolls.filter((r) => !r.formula.includes("x"))).toHaveLength(1);
    expect(a.actor.applyDamage.mock.calls[0][0].damage.total).toBe(40);
    expect(b.actor.applyDamage.mock.calls[0][0].damage.total).toBe(10);
    expect(record(combat).result.text).toContain("3 Strikes at a, b");
  });

  it("a disrupted first Stride spends the frequency but rolls no damage", async () => {
    const strike = scriptedStrike(["success"]);
    const a = withSave(makeCombatant({ id: "a", gx: 5, gy: 1, disposition: 1 }), 1);
    const { combat, mover, item } = setup({ foes: [a], strikes: [strike] });
    mover.actor.items = [];
    mover.token.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); mover.isDefeated = true; });
    await run(combat);
    expect(item.update).toHaveBeenCalled();
    expect(damageRolls).toHaveLength(0);
    expect(strike.rolledVariants).toEqual([]);
  });

  it("when the first Stride cannot begin at execution, nothing is spent", async () => {
    const strike = scriptedStrike(["success"]);
    const a = makeCombatant({ id: "a", gx: 20, gy: 1, disposition: 1 });
    const { combat, item } = setup({ foes: [a], strikes: [strike] });
    await run(combat);
    expect(item.update).not.toHaveBeenCalled();
    expect(strike.rolledVariants).toEqual([]);
  });
});

// #1859: Coordinated Charge's allies' half -- "If your Strike hits and damages
// an enemy, each ally within 60 feet who saw you hit can use a reaction to
// Stride, but they each must end their Stride closer to the creature you hit
// than where they started." Raised from the strike step's own result through
// the reaction framework (resolveReactions); the Stride is the module's own
// stepToward.
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  collectCoordinatedChargeOptions,
  executeCoordinatedChargeReaction,
  coordinatedChargeTriggered,
  raiseCoordinatedCharge,
  promptEffectText,
  getReactionUsed,
  markReactionUsed,
} from "../scripts/dungeon-combat.mjs";
import { REACTION_TRIGGERS, REACTION_DEFS, COORDINATED_CHARGE_REACTION_DEF } from "../scripts/npc-reactions.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

const cell = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });
const cheb = (a, b) => Math.max(Math.abs(cell(a).gx - cell(b).gx), Math.abs(cell(a).gy - cell(b).gy));

/** The user at (0,5), the struck enemy at (10,5), allies given by `allies`. */
function scenario(allies = [], { walls = [], width = 40 } = {}) {
  const user = makeCombatant({ id: "user", gx: 9, gy: 5, disposition: -1, type: "character" });
  const struck = makeCombatant({ id: "foe", gx: 10, gy: 5, disposition: 1 });
  const list = allies.map((a) => {
    const c = makeCombatant({ id: a.id, gx: a.gx, gy: a.gy, disposition: -1, type: a.player ? "character" : "npc", speed: a.speed ?? 30 });
    if (a.player) c.getFlag = () => undefined;
    return c;
  });
  const combat = makeCombat(user, [struck, ...list], { picks: [], width });
  combat.scene.height = 20 * G;
  combat.scene.walls.contents = walls;
  combat.turns = [user, struck, ...list];
  for (const c of combat.combatants) c.parent = combat;
  return { user, struck, allies: list, combat };
}
const hit = (over = {}) => ({ performed: true, attacks: 1, strikeOutcomes: ["success"], strikeDamaged: [true], steps: [{ kind: "stride", started: true }, { kind: "strike", started: true }], ...over });

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
});

describe("the trigger gate (#1859)", () => {
  it("a Strike that hit and damaged an enemy raises it, success and critical success", () => {
    const { user, struck } = scenario();
    expect(coordinatedChargeTriggered(user, struck, hit())).toBe(true);
    expect(coordinatedChargeTriggered(user, struck, hit({ strikeOutcomes: ["criticalSuccess"] }))).toBe(true);
  });

  it("a miss, a critical miss and a hit that dealt 0 damage raise nothing", () => {
    const { user, struck } = scenario();
    expect(coordinatedChargeTriggered(user, struck, hit({ strikeOutcomes: ["failure"], strikeDamaged: [false] }))).toBe(false);
    expect(coordinatedChargeTriggered(user, struck, hit({ strikeOutcomes: ["criticalFailure"], strikeDamaged: [false] }))).toBe(false);
    expect(coordinatedChargeTriggered(user, struck, hit({ strikeDamaged: [false] }))).toBe(false);
    expect(coordinatedChargeTriggered(user, struck, hit({ strikeDamaged: [] }))).toBe(false);
  });

  it("a hit on an ally raises nothing", () => {
    const { user, struck } = scenario();
    const friend = makeCombatant({ id: "friend", gx: 8, gy: 5, disposition: -1 });
    expect(coordinatedChargeTriggered(user, friend, hit())).toBe(false);
    expect(coordinatedChargeTriggered(user, struck, hit())).toBe(true);
  });

  it("the Stride (first step) failing leaves no Strike result, so nothing is raised", () => {
    const { user, struck } = scenario();
    const failed = { performed: false, attacks: 0, strikeOutcomes: [], steps: [{ kind: "stride", started: false }] };
    expect(coordinatedChargeTriggered(user, struck, failed)).toBe(false);
    expect(coordinatedChargeTriggered(user, struck, null)).toBe(false);
  });

  it("a defeated or removed user raises nothing", () => {
    const { user, struck } = scenario();
    user.isDefeated = true;
    expect(coordinatedChargeTriggered(user, struck, hit())).toBe(false);
  });
});

describe("who is offered the reaction (#1859)", () => {
  it("offers each qualifying ally and never the user, in a Stride that can end closer", () => {
    const { user, struck, combat } = scenario([
      { id: "a1", gx: 3, gy: 5 },
      { id: "a2", gx: 5, gy: 9 },
    ]);
    const options = collectCoordinatedChargeOptions(combat, user, struck);
    expect(options.map((o) => o.reactor.id)).toEqual(["a1", "a2"]);
    expect(options.every((o) => o.def === COORDINATED_CHARGE_REACTION_DEF && o.ctx.struck === struck)).toBe(true);
    expect(options.some((o) => o.reactor.id === "user")).toBe(false);
  });

  it("an ally 65 ft from the user is not offered; one at exactly 60 ft is", () => {
    const { user, struck, combat } = scenario([
      { id: "far", gx: 9, gy: 18 },
      { id: "edge", gx: 9, gy: 17 },
    ]);
    expect(collectCoordinatedChargeOptions(combat, user, struck).map((o) => o.reactor.id)).toEqual(["edge"]);
  });

  it("an ally with no line of sight to the user is not offered", () => {
    // A wall column between x=4 and x=5 (pixel 500) spanning the whole scene.
    const wall = { c: [500, 0, 500, 2000], door: 0, ds: 0, move: 20, sight: 20 };
    const { user, struck, combat } = scenario([{ id: "behind", gx: 3, gy: 5 }, { id: "seen", gx: 6, gy: 7 }], { walls: [wall] });
    expect(collectCoordinatedChargeOptions(combat, user, struck).map((o) => o.reactor.id)).toEqual(["seen"]);
  });

  it("an ally whose reaction is spent this round is not offered", async () => {
    const { user, struck, combat } = scenario([{ id: "used", gx: 3, gy: 5 }, { id: "ready", gx: 4, gy: 5 }]);
    await markReactionUsed(combat, "used", combat.round);
    expect(collectCoordinatedChargeOptions(combat, user, struck).map((o) => o.reactor.id)).toEqual(["ready"]);
  });

  it("an ally with no reachable space closer to the struck creature is not offered", () => {
    // Adjacent already (cannot get closer) and one boxed in by walls on every side.
    const box = [
      { c: [200, 0, 200, 700], door: 0, ds: 0, move: 20, sight: 0 },
      { c: [200, 700, 500, 700], door: 0, ds: 0, move: 20, sight: 0 },
      { c: [500, 0, 500, 700], door: 0, ds: 0, move: 20, sight: 0 },
      { c: [200, 0, 500, 0], door: 0, ds: 0, move: 20, sight: 0 },
    ];
    const { user, struck, combat } = scenario(
      [
        { id: "adjacent", gx: 10, gy: 6 },
        { id: "boxed", gx: 3, gy: 3 },
        { id: "free", gx: 4, gy: 9 },
      ],
      { walls: box },
    );
    expect(collectCoordinatedChargeOptions(combat, user, struck).map((o) => o.reactor.id)).toEqual(["free"]);
  });

  it("a defeated ally and an unconscious character are not offered", () => {
    const { user, struck, allies, combat } = scenario([{ id: "dead", gx: 3, gy: 5 }, { id: "down", gx: 4, gy: 5 }, { id: "ok", gx: 5, gy: 5 }]);
    allies[0].isDefeated = true;
    allies[1].actor.type = "character";
    allies[1].actor.conditions = [{ slug: "unconscious" }];
    expect(collectCoordinatedChargeOptions(combat, user, struck).map((o) => o.reactor.id)).toEqual(["ok"]);
  });

  it("an enemy is never offered the reaction", () => {
    const { user, struck, combat } = scenario();
    const enemy = makeCombatant({ id: "enemy2", gx: 4, gy: 5, disposition: 1 });
    combat.combatants.push(enemy);
    expect(collectCoordinatedChargeOptions(combat, user, struck)).toEqual([]);
  });
});

describe("the allies' reaction Stride (#1859)", () => {
  it("an AI ally takes it: ends strictly closer to the struck creature, spends its reaction, cannot react again that round", async () => {
    const { user, struck, allies, combat } = scenario([{ id: "a1", gx: 2, gy: 5 }]);
    const [a1] = allies;
    const before = cheb(a1, struck);
    const ran = await raiseCoordinatedCharge(combat, user, struck, hit());
    expect(ran).toHaveLength(1);
    expect(cheb(a1, struck)).toBeLessThan(before);
    expect(getReactionUsed(combat, "a1", combat.round)).toBe(true);
    expect(collectCoordinatedChargeOptions(combat, user, struck).map((o) => o.reactor.id)).not.toContain("a1");
    const again = await raiseCoordinatedCharge(combat, user, struck, hit());
    expect(again).toEqual([]);
  });

  it("two allies both react once, in initiative order", async () => {
    const { user, struck, allies, combat } = scenario([
      { id: "late", gx: 3, gy: 5 },
      { id: "early", gx: 3, gy: 8 },
    ]);
    combat.turns = [user, allies[1], struck, allies[0]];
    const ran = await raiseCoordinatedCharge(combat, user, struck, hit());
    expect(ran.map((r) => r.reactor.id)).toEqual(["early", "late"]);
    for (const a of allies) {
      expect(getReactionUsed(combat, a.id, combat.round)).toBe(true);
      expect(a.token.move).toHaveBeenCalled();
    }
    // a second Coordinated Charge the same round re-offers nothing: both reactions are spent
    expect(await raiseCoordinatedCharge(combat, user, struck, hit())).toEqual([]);
  });

  it("a miss or an ally target raises nothing and moves nobody", async () => {
    const { user, struck, allies, combat } = scenario([{ id: "a1", gx: 2, gy: 5 }]);
    const [a1] = allies;
    expect(await raiseCoordinatedCharge(combat, user, struck, hit({ strikeOutcomes: ["failure"], strikeDamaged: [false] }))).toEqual([]);
    expect(await raiseCoordinatedCharge(combat, user, struck, hit({ strikeDamaged: [false] }))).toEqual([]);
    expect(a1.token.move).not.toHaveBeenCalled();
    expect(getReactionUsed(combat, "a1", combat.round)).toBe(false);
  });

  it("a hit on an ally (by the combat's own sides) raises nothing", async () => {
    const { user, allies, combat } = scenario([{ id: "a1", gx: 2, gy: 5 }, { id: "friend", gx: 8, gy: 5 }]);
    expect(await raiseCoordinatedCharge(combat, user, allies[1], hit())).toEqual([]);
    expect(allies[0].token.move).not.toHaveBeenCalled();
  });

  it("a Stride the mover cannot make (no route) spends nothing and does not throw", async () => {
    const { user, struck, allies, combat } = scenario([{ id: "a1", gx: 2, gy: 5 }]);
    const result = await executeCoordinatedChargeReaction(combat, { reactor: allies[0], def: COORDINATED_CHARGE_REACTION_DEF, ctx: { struck } }, struck);
    expect(result.performed).toBe(true); // legal here; now wall it in and ask again
    const { user: u2, struck: s2, allies: [b], combat: c2 } = scenario([{ id: "b", gx: 2, gy: 5 }], {
      walls: [{ c: [300, 0, 300, 2000], door: 0, ds: 0, move: 20, sight: 0 }],
    });
    const none = await executeCoordinatedChargeReaction(c2, { reactor: b, def: COORDINATED_CHARGE_REACTION_DEF, ctx: { struck: s2 } }, s2);
    expect(none.performed).toBe(false);
    expect(b.token.move).not.toHaveBeenCalled();
    expect(getReactionUsed(c2, "b", c2.round)).toBe(false);
    void user;
    void u2;
  });

  it("a Stride that throws mid-walk is contained: no throw, nothing spent (a disrupted Stride is stepToward's own \"disrupted\" result)", async () => {
    const { struck, allies, combat } = scenario([{ id: "a1", gx: 2, gy: 5 }]);
    const [a1] = allies;
    a1.token.move = vi.fn(async () => {
      throw new Error("stopped");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await executeCoordinatedChargeReaction(combat, { reactor: a1, def: COORDINATED_CHARGE_REACTION_DEF, ctx: { struck } }, struck);
    expect(result).toEqual({ performed: false });
    expect(getReactionUsed(combat, "a1", combat.round)).toBe(false);
  });
});

describe("player-character allies (#1859)", () => {
  const owner = { id: "p1", active: true, isGM: false };
  const ownersFor = () => [owner];

  it("get exactly one prompt naming the struck creature; Use runs the Stride and spends the reaction", async () => {
    const { user, struck, allies, combat } = scenario([{ id: "pc", gx: 2, gy: 5, player: true }]);
    const [pc] = allies;
    const before = cheb(pc, struck);
    const prompt = vi.fn(async (_c, _r, _o, { candidates, options }) => {
      expect(options).toHaveLength(1);
      expect(options[0].ctx.summary).toContain(struck.name);
      return { choiceId: candidates[0].id, source: "player" };
    });
    const ran = await raiseCoordinatedCharge(combat, user, struck, hit(), { ownersFor, requestPlayerDecisionFor: prompt });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(ran).toHaveLength(1);
    expect(cheb(pc, struck)).toBeLessThan(before);
    expect(getReactionUsed(combat, "pc", combat.round)).toBe(true);
  });

  it("Decline and timeout do nothing and leave the reaction unspent", async () => {
    for (const answer of [{ choiceId: null, source: "declined" }, { choiceId: null, source: "timeout" }]) {
      const { user, struck, allies, combat } = scenario([{ id: "pc", gx: 2, gy: 5, player: true }]);
      const prompt = vi.fn(async () => answer);
      const ran = await raiseCoordinatedCharge(combat, user, struck, hit(), { ownersFor, requestPlayerDecisionFor: prompt });
      expect(ran).toEqual([]);
      expect(allies[0].token.move).not.toHaveBeenCalled();
      expect(getReactionUsed(combat, "pc", combat.round)).toBe(false);
    }
  });

  it("no connected owner means no prompt and no reaction", async () => {
    const { user, struck, combat } = scenario([{ id: "pc", gx: 2, gy: 5, player: true }]);
    const prompt = vi.fn(async () => ({ choiceId: "x", source: "player" }));
    expect(collectCoordinatedChargeOptions(combat, user, struck, { ownersFor: () => [] })).toEqual([]);
    const ran = await raiseCoordinatedCharge(combat, user, struck, hit(), { ownersFor: () => [], requestPlayerDecisionFor: prompt });
    expect(ran).toEqual([]);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("an AI ally never gets a prompt", async () => {
    const { user, struck, combat } = scenario([{ id: "ai", gx: 2, gy: 5 }]);
    const prompt = vi.fn(async () => ({ choiceId: null, source: "declined" }));
    const ran = await raiseCoordinatedCharge(combat, user, struck, hit(), { ownersFor, requestPlayerDecisionFor: prompt });
    expect(ran).toHaveLength(1);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("the prompt card's effect line and label name the struck creature", () => {
    const { user, struck, combat } = scenario([{ id: "pc", gx: 2, gy: 5, player: true }]);
    const [option] = collectCoordinatedChargeOptions(combat, user, struck, { ownersFor });
    expect(option.def.label).toBe("Coordinated Charge");
    expect(promptEffectText(option)).toBe("Stride toward foe, ending closer to it.");
  });
});

describe("the registry (#1859)", () => {
  it("coordinatedCharge is a reaction trigger and the def is event-granted (not an item-matched registry row)", () => {
    expect(REACTION_TRIGGERS).toContain("coordinatedCharge");
    expect(COORDINATED_CHARGE_REACTION_DEF).toMatchObject({ id: "coordinated-charge", kind: "allyStride", triggers: ["coordinatedCharge"] });
    expect(COORDINATED_CHARGE_REACTION_DEF.policy({})).toBe(true);
    expect(REACTION_DEFS.some((d) => d.id === "coordinated-charge")).toBe(false);
  });
});

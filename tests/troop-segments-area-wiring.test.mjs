import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, executePointAreaSave } from "../scripts/dungeon-combat.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { T } from "./helpers/strike-plus-texts.mjs";
import { G } from "./helpers/feat-execution-fixture.mjs";
import { troopCombatant, makeCombat, stubGlobals } from "./helpers/troop-fixture.mjs";
import { segmentLabel, segmentViews } from "../scripts/troop-segments.mjs";

// #2530 wiring: the real area executors (executePointAreaSave, the Wind Strike emanation executor reached through
// applyAgentDecision) against live-shaped troops (the combatant's own token repeated in `tokens`, one segment actor
// per segment token) must roll one save per caught segment, apply one damage result per caught segment, label each
// result with its segment and leave a segment outside the area alone.

const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/** Grafts the live troop shape onto a fixture combatant: segment tokens (2x2) with their own actors, `tokens` repeating the own one. */
function makeTroop(c, cells, { saveOutcome = "failure" } = {}) {
  const troopId = `troop-${c.id}`;
  c.token.id ??= `t-${c.id}`; // the fixture token has no id; a live token always does
  c.actor.system.traits = { ...c.actor.system.traits, value: ["animal", "troop"] };
  c.actor.system.attributes.hp = { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] };
  c.flags = { pf2e: { troop: troopId } };
  const segActors = [];
  const tokens = cells.map(([gx, gy], i) => {
    const own = i === 0;
    const actor = own ? c.actor : {
      ...c.actor,
      id: `${c.id}-s${i}`, uuid: `Actor.${c.id}-s${i}`,
      system: { ...c.actor.system, attributes: { ...c.actor.system.attributes } },
      increaseCondition: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}), applyDamage: vi.fn(async () => {}),
      getCondition: () => null, conditions: [],
    };
    if (!own) {
      const save = { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(saveOutcome) })) };
      actor.saves = { fortitude: save, reflex: save, will: save };
    }
    segActors.push(actor);
    const token = own ? c.token : { ...c.token, id: `${c.token.id}-s${i}` };
    token.x = gx * G; token.y = gy * G; token.width = 2; token.height = 2; token.actor = actor;
    token.flags = { pf2e: { troop: { id: troopId, linked: false } } };
    return token;
  });
  Object.defineProperty(c, "tokens", { get: () => [tokens[0], ...tokens] });
  return { tokens, segActors };
}

describe("emanation executor (Wind Strike) against a troop", () => {
  beforeEach(() => installStrikeGlobals());
  afterEach(() => vi.restoreAllMocks());

  it("a troop with three segments in the 20-ft emanation and one outside: three saves (one per segment actor), a prone result for each, none for the fourth", async () => {
    const ranseur = strike("ranseur");
    const item = ability({ name: "Wind Strike", description: T.windStrikeInline, cost: 2 });
    const pc = opponent("pc", 2, 1);
    const ant = opponent("ant", 2, 2, { disposition: -1 });
    const { segActors } = makeTroop(ant, [[2, 2], [4, 2], [2, 4], [8, 4]]);
    const { combat } = setup({ item, strikes: [ranseur], opponents: [pc], allies: [ant], picks: [{ type: "npcStrike", slug: "wind-strike", targetId: "pc" }] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(segActors[0].saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(segActors[1].saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(segActors[2].saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(segActors[3].saves.fortitude.roll).not.toHaveBeenCalled();
    for (const i of [0, 1, 2]) expect(segActors[i].increaseCondition).toHaveBeenCalledWith("prone");
    expect(segActors[3].increaseCondition).not.toHaveBeenCalled();
  });

  it("a troop user: an enemy near only the third segment saves once", async () => {
    const ranseur = strike("ranseur");
    const item = ability({ name: "Wind Strike", description: T.windStrikeInline, cost: 2 });
    const pc = opponent("pc", 3, 1);
    const pc2 = opponent("pc2", 4, 9);
    const { npc, combat } = setup({ item, strikes: [ranseur], opponents: [pc, pc2], picks: [{ type: "npcStrike", slug: "wind-strike", targetId: "pc" }] });
    makeTroop(npc, [[1, 1], [1, 3], [1, 5]]);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc2.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(pc.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
  });
});

describe("executePointAreaSave against a troop", () => {
  const center = (gx, gy) => ({ x: gx * G, y: gy * G, width: 1, height: 1 });
  beforeEach(() => {
    stubGlobals();
    globalThis.CONFIG = { PF2E: { actionTraits: {} }, Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; this.total = 20; } async evaluate() { return this; } async toMessage() {} async alter(m) { return { total: Math.floor(this.total * m), mult: m }; } }] } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("three caught segments: three saves through the segment actors, three damage results on the troop's own actor (fallback), three labelled result lines, none for the segment outside", async () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0], [6, 0]], { outcome: "failure" });
    const caster = { id: "cas", name: "Caster", isDefeated: false, actor: { name: "Caster", type: "npc", uuid: "Actor.cas" }, token: { id: "t-cas", x: 20 * G, y: 20 * G, width: 1, height: 1, disposition: 1 }, getFlag: () => undefined };
    const combat = makeCombat([caster, ant.combatant], [caster.token, ...ant.tokens]);
    const out = await executePointAreaSave(combat, caster, { name: "Blast", system: { traits: { value: [] } } }, { center: center(3, 0), shape: "burst", feet: 10, formula: "4d6", save: "reflex", dc: 20, damageType: "fire" });
    expect(ant.actors.map((a) => a.rolls.length)).toEqual([1, 1, 1, 0]);
    const own = ant.actors[0].applyDamage;
    expect(own).toHaveBeenCalledTimes(3); // unverified live: the single pool is the combatant's own actor
    expect(ant.actors[1].applyDamage).not.toHaveBeenCalled();
    expect(ant.actors[3].applyDamage).not.toHaveBeenCalled();
    expect(out.results).toHaveLength(3);
    expect(out.results.map((r) => r.text)).toEqual(["segment 1 of 4: failure", "segment 2 of 4: failure", "segment 3 of 4: failure"]);
    expect(out.results.every((r) => r.targetId === "ant")).toBe(true);
  });

  it("a non-troop result text is exactly the old one", async () => {
    const plain = troopCombatant("solo", [[0, 0]]); // a single segment is a plain combatant for the area code
    const caster = { id: "cas", name: "Caster", isDefeated: false, actor: { name: "Caster", type: "npc", uuid: "Actor.cas" }, token: { id: "t-cas", x: 20 * G, y: 20 * G, width: 1, height: 1, disposition: 1 }, getFlag: () => undefined };
    const combat = makeCombat([caster, plain.combatant], [caster.token, ...plain.tokens]);
    const out = await executePointAreaSave(combat, caster, { name: "Blast", system: { traits: { value: [] } } }, { center: center(0, 0), shape: "burst", feet: 10, formula: "4d6", save: "reflex", dc: 20, damageType: "fire" });
    expect(out.results.map((r) => r.text)).toEqual(["failure"]);
  });
});

describe("segmentLabel", () => {
  it("'segment i of n: ' for a view, '' for anything else", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    const views = segmentViews(ant.combatant);
    expect(views.map(segmentLabel)).toEqual(["segment 1 of 3: ", "segment 2 of 3: ", "segment 3 of 3: "]);
    expect(segmentLabel(ant.combatant)).toBe("");
    expect(segmentLabel(null)).toBe("");
    expect(segmentLabel({ id: "x" })).toBe("");
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, executePointAreaSave } from "../scripts/dungeon-combat.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { T } from "./helpers/strike-plus-texts.mjs";
import { G } from "./helpers/feat-execution-fixture.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals } from "./helpers/troop-fixture.mjs";

// #4190 wiring (added after the implementation: the unit tests of the finders and the builder came first): the real area executors append the
// geometry lines to their GM lines and so to the GM note and the AI log; with no troop nothing changes; a failing note never stops the saves.
const breakMeasure = vi.hoisted(() => ({ on: false }));
vi.mock("../scripts/area-geometry-note.mjs", async (importActual) => {
  const actual = await importActual();
  return { ...actual, geometryLines: (combat, area, caught, deps) => actual.geometryLines(combat, area, caught, breakMeasure.on ? { ...deps, measure: () => { throw new Error("boom"); } } : deps) };
});
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

function makeTroop(c, cells, { saveOutcome = "failure" } = {}) {
  const troopId = `troop-${c.id}`;
  c.token.id ??= `t-${c.id}`;
  c.actor.system.traits = { ...c.actor.system.traits, value: ["animal", "troop"] };
  c.actor.system.attributes.hp = { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] };
  c.flags = { pf2e: { troop: troopId } };
  const tokens = cells.map(([gx, gy], i) => {
    const own = i === 0;
    const actor = own ? c.actor : { ...c.actor, id: `${c.id}-s${i}`, uuid: `Actor.${c.id}-s${i}`, system: { ...c.actor.system, attributes: { ...c.actor.system.attributes } }, increaseCondition: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}), applyDamage: vi.fn(async () => {}), getCondition: () => null, conditions: [] };
    if (!own) { const save = { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(saveOutcome) })) }; actor.saves = { fortitude: save, reflex: save, will: save }; }
    const token = own ? c.token : { ...c.token, id: `${c.token.id}-s${i}` };
    token.x = gx * G; token.y = gy * G; token.width = 2; token.height = 2; token.actor = actor;
    token.flags = { pf2e: { troop: { id: troopId, linked: false } } };
    return token;
  });
  Object.defineProperty(c, "tokens", { get: () => [tokens[0], ...tokens] });
  return { tokens };
}

describe("the emanation executor (Wind Strike) writes the geometry into the GM note", () => {
  beforeEach(() => installStrikeGlobals());
  afterEach(() => vi.restoreAllMocks());
  const run = async ({ troopUser }) => {
    const item = ability({ name: "Wind Strike", description: T.windStrikeInline, cost: 2 });
    const pc = opponent("pc", 3, 1);
    const far = opponent("far", 4, 14);
    const { npc, combat } = setup({ item, strikes: [strike("ranseur")], opponents: [pc, far], picks: [{ type: "npcStrike", slug: "wind-strike", targetId: "pc" }] });
    if (troopUser) makeTroop(npc, [[1, 1], [1, 3], [1, 5]]);
    const writes = [];
    const set = combat.setFlag;
    combat.setFlag = async (m, k, v) => { writes.push([k, JSON.stringify(v)]); return set ? set.call(combat, m, k, v) : undefined; };
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    return { writes, pc, far };
  };
  it("a troop user: the AI action record carries the emanation heading and a row for the far hero, and no result text carries them", async () => {
    const { writes } = await run({ troopUser: true });
    const log = writes.filter(([k]) => k === "agentLog").map(([, v]) => v).join("");
    expect(log).toContain("20 ft emanation from");
    expect(log).toContain("out of range by");
    expect(log).toContain("nearest segment");
  });
  it("no troop: no geometry anywhere in the AI record", async () => {
    const { writes } = await run({ troopUser: false });
    const log = writes.map(([, v]) => v).join("");
    expect(log).not.toContain("emanation from");
    expect(log).not.toContain("out of range by");
  });
  it("a throwing measurement helper is swallowed: the saves still roll and no line is added", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    breakMeasure.on = true;
    try {
      const { writes, pc } = await run({ troopUser: true });
      expect(pc.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls.some((c) => String(c[0]).includes("#4190"))).toBe(true);
      expect(writes.filter(([k]) => k === "agentLog").map(([, v]) => v).join("")).not.toContain("emanation from");
    } finally { breakMeasure.on = false; }
  });
});

describe("executePointAreaSave writes the geometry into its GM lines", () => {
  const center = (gx, gy) => ({ x: gx * G, y: gy * G, width: 1, height: 1 });
  beforeEach(() => {
    stubGlobals();
    globalThis.CONFIG = { PF2E: { actionTraits: {} }, Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; this.total = 20; } async evaluate() { return this; } async toMessage() {} async alter() { return this; } }] } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());
  const caster = () => ({ id: "cas", name: "Caster", isDefeated: false, actor: { name: "Caster", type: "npc", uuid: "Actor.cas" }, token: { id: "t-cas", x: 20 * G, y: 20 * G, width: 1, height: 1, disposition: 1 } });
  const cast = (combat, c, args) => executePointAreaSave(combat, c, { name: "Blast", system: { traits: { value: [] } } }, { center: center(3, 0), shape: "burst", feet: 10, formula: "4d6", save: "reflex", dc: 20, damageType: "fire", ...args });

  it("a burst against a troop: the GM lines name the centre, the caught segments and the segment out of range; results are unchanged", async () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0], [12, 0]], { outcome: "failure" });
    const c = caster();
    const combat = makeCombat([c, ant.combatant], [c.token, ...ant.tokens]);
    const out = await cast(combat, c, {});
    expect(out.results.map((r) => r.text)).toEqual(["segment 1 of 4: failure", "segment 2 of 4: failure", "segment 3 of 4: failure"]);
    expect(out.gmLines[0]).toBe("Blast: centre D1, 10 ft burst.");
    expect(out.gmLines.some((l) => l.includes("segment 4 of 4") === false && l.includes("caught"))).toBe(true);
    expect(out.gmLines.join("\n")).not.toContain("segment 4 of 4: failure");
  });
  it("no troop: the GM lines are exactly what they were (empty)", async () => {
    const plain = plainCombatant("p", 3, 0);
    plain.actor.saves = { reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: 1 })) } };
    const c = caster();
    const combat = makeCombat([c, plain], [c.token, plain.token]);
    const out = await cast(combat, c, {});
    expect(out.gmLines).toEqual([]);
  });
  it("a troop target out of range of the burst: a note, no saves", async () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0]]);
    const c = caster();
    const combat = makeCombat([c, ant.combatant], [c.token, ...ant.tokens]);
    const out = await cast(combat, c, { center: center(25, 25) });
    expect(out.results).toEqual([]);
    expect(out.gmLines.join("\n")).toContain("out of range by");
  });
});

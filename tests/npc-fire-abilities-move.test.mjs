import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { validateFireTable, setFireTable } from "../scripts/npc-fire-abilities.mjs";
import { G, installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

// #1591: the Totum Font's Brilliance of Flame (the real item): "The font flies 30 feet and explodes in a fiery
// Elemental Eruption", through the reviewed table, the plain-move path and the free Eruption after it.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-fire-abilities-slice.json").entries;
const TABLE = validateFireTable(load("data/npc-fire-abilities.json")).entries;
const dataOf = (name) => SLICE.find((e) => e.name === name).item;

function item(name, id, { cost } = {}) {
  const data = structuredClone(dataOf(name));
  return { ...data, id, slug: null, type: "action", system: { ...data.system, frequency: null, ...(cost ? { actions: { value: cost } } : {}) }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}

let applied;
beforeEach(() => {
  installGlobals();
  setFireTable(TABLE);
  applied = [];
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 30; return this; }
    async alter(mult) { const r = new this.constructor(this.formula); r.total = Math.floor(30 * mult); r.mult = mult; return r; }
  }];
});
afterEach(() => { setFireTable(null); });

function foe(id, gx, outcome = 1) {
  const f = makeCombatant({ id, gx, gy: 1, disposition: 1 });
  f.actor.saves = { reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: outcome })) } };
  f.actor.applyDamage = vi.fn(async ({ damage }) => { applied.push({ id, formula: damage.formula, mult: damage.mult }); });
  return f;
}

function setup({ options = ["elemental-attunement:fire"], flySpeed = 30, withEruption = true, foes, picks = [{ type: "npcMove", slug: "brilliance-of-flame", targetId: "f1", rationale: "x" }] } = {}) {
  const brilliance = item("Brilliance of Flame", "bf1");
  const eruption = item("Elemental Eruption", "eru1");
  const items = withEruption ? [brilliance, eruption] : [brilliance];
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: items, speed: 0 });
  if (flySpeed) mover.actor.system.movement.speeds.fly = { value: flySpeed };
  if (options !== null) mover.actor.getRollOptions = () => options;
  mover.actor.items = Object.assign([...items], { get: (id) => items.find((i) => i.id === id) });
  const combat = makeCombat(mover, foes, { picks, width: 24, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, ...foes];
  return { mover, combat, brilliance, eruption };
}
const offered = (w) => computeNpcMoveEntries(w.combat, w.mover, w.combat.combatants.filter((c) => c.id !== "npc"), 3).filter((e) => e.name === "Brilliance of Flame");

describe("Brilliance of Flame is offered only to a fire-attuned font with a fly Speed (#1591)", () => {
  it("is offered as a 2-action 30 ft fly move", () => {
    const out = offered(setup({ foes: [foe("f1", 10)] }));
    expect(out).toEqual([expect.objectContaining({ kind: "move", cost: 2, mode: "fly", feet: 30 })]);
  });
  it("is not offered unattuned, attuned to water, with unreadable options, or with no fly Speed", () => {
    expect(offered(setup({ options: [], foes: [foe("f1", 10)] }))).toEqual([]);
    expect(offered(setup({ options: ["elemental-attunement:water"], foes: [foe("f1", 10)] }))).toEqual([]);
    expect(offered(setup({ options: null, foes: [foe("f1", 10)] }))).toEqual([]);
    expect(offered(setup({ flySpeed: 0, foes: [foe("f1", 10)] }))).toEqual([]);
  });
  it("is not offered for a changed description", () => {
    const w = setup({ foes: [foe("f1", 10)] });
    w.brilliance.system.description = { value: w.brilliance.system.description.value.replace("30 feet", "40 feet") };
    expect(offered(w)).toEqual([]);
  });
  it("the summary says the free Eruption follows", () => {
    const w = setup({ foes: [foe("f1", 10)] });
    expect(computeNpcMoveEntries(w.combat, w.mover, [w.combat.combatants[1]], 3)).toHaveLength(1);
  });
});

describe("using Brilliance of Flame (#1591)", () => {
  it("flies 30 feet, then the Eruption hits only the opponent within 20 ft of the new position, as fire", async () => {
    const f1 = foe("f1", 10);
    const f2 = foe("f2", 11);
    const w = setup({ foes: [f1, f2] });
    await applyAgentDecision(w.combat, "npc", "npcMove:bf1:approach:f1", "r");
    expect(w.mover.token.x).toBe(6 * G);
    expect(f1.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(f2.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(applied).toEqual([{ id: "f1", formula: "(9d6)[fire]", mult: undefined }]);
    expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 1 });
    const record = w.combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1);
    expect(record.result.riders?.join(" ") ?? JSON.stringify(record)).toMatch(/Elemental Eruption/);
  });
  it("the Eruption's own save uses DC 36 (read from its text)", async () => {
    const f1 = foe("f1", 10);
    const w = setup({ foes: [f1] });
    await applyAgentDecision(w.combat, "npc", "npcMove:bf1:approach:f1", "r");
    expect(f1.actor.saves.reflex.roll.mock.calls[0][0]).toMatchObject({ dc: { value: 36 } });
  });
  it("a creature that was never in range means no Eruption roll, and the move stands", async () => {
    const f1 = foe("f1", 20);
    const w = setup({ foes: [f1] });
    await applyAgentDecision(w.combat, "npc", "npcMove:bf1:approach:f1", "r");
    expect(w.mover.token.x).toBe(6 * G);
    expect(f1.actor.saves.reflex.roll).not.toHaveBeenCalled();
  });
  it("without the Eruption item the move stands and a GM note says so", async () => {
    const f1 = foe("f1", 10);
    const w = setup({ foes: [f1], withEruption: false });
    await applyAgentDecision(w.combat, "npc", "npcMove:bf1:approach:f1", "r");
    expect(w.mover.token.x).toBe(6 * G);
    expect(f1.actor.saves.reflex.roll).not.toHaveBeenCalled();
    const record = w.combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1);
    expect(JSON.stringify(record)).toMatch(/by hand/);
  });
  it("a changed Eruption text is not guessed at", async () => {
    const f1 = foe("f1", 10);
    const w = setup({ foes: [f1] });
    w.eruption.system.description = { value: "<p>The font explodes.</p>" };
    await applyAgentDecision(w.combat, "npc", "npcMove:bf1:approach:f1", "r");
    expect(f1.actor.saves.reflex.roll).not.toHaveBeenCalled();
  });
});

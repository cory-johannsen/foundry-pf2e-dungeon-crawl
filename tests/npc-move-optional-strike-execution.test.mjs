import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcMoveCandidate } from "../scripts/dungeon-combat.mjs";
import { describeAgentAction } from "../scripts/agent-action-display.mjs";
import { validateMoveSaveTable, setMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { takeOptionalEndStrike } from "../scripts/npc-optional-end-strike.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #2809: the executor makes the optional end Strike after the plain move and its effects (the real executeNpcMoveCandidate, the
// real MAP and the real Strike through executeNpcMoveStrike; dice and saves stubbed). Wailing Dive's fly-over Will saves run
// whether the Strike is taken or skipped. Text: the unedited pf2e 8.7.2 Kongamato item (tests/fixtures/npc-move-save-slice.json).
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const diveItem = () => { const f = slice.find((s) => s.name === "Wailing Dive" && s.actor === "Kongamato"); return Object.assign(structuredClone({ ...f.item, id: "ab1" }), { slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) }); };

class DamageRoll {
  constructor(formula) { this.formula = formula; }
  async evaluate() { this.total = 7; return this; }
  async alter() { return { total: 14 }; }
}
// live shape: the Strike action's slug is the item slug, label the item name
const beak = (reach) => {
  const s = makeStrike(makeWeapon({ id: "beak-w", slug: "beak" }), reach ? { reach } : {});
  s.label = "Beak";
  s.item.system.damageRolls = { a: { damage: "1d8", damageType: "piercing" } };
  for (const v of s.variants) v.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [] }); });
  return s;
};
const rolls = (s) => s.variants.map((v) => v.roll.mock.calls.length);
const foe = (id, gx, gy) => { const c = makeCombatant({ id, gx, gy, disposition: 1 }); c.token.elevation = 0; c.actor.saves = { will: { roll: vi.fn(async () => ({ degreeOfSuccess: 1 })) } }; return c; };

function setup({ strikes, foes, mapIncrement = 0 }) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 0, disposition: -1, action: [diveItem()], actions: strikes });
  mover.actor.system.movement.speeds = { fly: { value: 30 } };
  mover.token.elevation = 0;
  const combat = makeCombat(mover, foes, { picks: [{ type: "npcMove", slug: "wailing-dive", targetId: "t" }], width: 20, actionsRemaining: 3, mapIncrement });
  combat.scene.height = 100; // a one-row corridor: the route to the target passes through whoever stands in it (as the #2380 seam test)
  combat.turns = [mover, ...foes];
  combat.combatants = Object.assign([mover, ...foes], { get: (id) => [mover, ...foes].find((c) => c.id === id) });
  return { mover, combat };
}
// the executor's result, and the card text the agent log would show for it
let LAST = null;
const last = () => LAST;
const run = async (combat, mover) => { LAST = await executeNpcMoveCandidate(combat, mover, { itemId: "ab1", posture: "approach", targetId: "t", cost: 2 }); return LAST; };
const card = (result) => describeAgentAction({ type: "npcMove", kind: "move", name: "Wailing Dive", targetId: "t" }, result, { nameOf: (id) => id }).result.text;

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  setMoveSaveTable(entries);
});
afterEach(() => { setMoveSaveTable(null); vi.restoreAllMocks(); });

describe("Wailing Dive with a target in reach at the end", () => {
  it("rolls the fly-over save AND makes the beak Strike once, at the turn's MAP, with its damage", async () => {
    const mid = foe("mid", 3, 0), t = foe("t", 8, 0);
    const strike = beak(15);
    const { combat, mover } = setup({ strikes: [strike], foes: [mid, t] });
    await run(combat, mover);
    expect(mover.token.move).toHaveBeenCalled();
    expect(mid.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(rolls(strike)).toEqual([1, 0, 0]); // the first MAP variant, once
    expect(strike.damage).toHaveBeenCalledTimes(1); // the hit rolled its damage, once
    const r = last();
    expect(r.attacks).toBe(1);
    expect(r.strikeOutcomes).toHaveLength(1);
    expect(r.strikeSkipped).toBeNull();
    expect(r.riders.join(" ")).toMatch(/will save: .*mid/i); // the card keeps the save line next to the Strike
    expect(card(r)).toMatch(/hit/i);
  });
  it("the Strike takes the multiple attack penalty the turn already has (one earlier attack: the second variant)", async () => {
    const mid = foe("mid", 3, 0), t = foe("t", 8, 0);
    const strike = beak(15);
    const { combat, mover } = setup({ strikes: [strike], foes: [mid, t], mapIncrement: 1 });
    await run(combat, mover);
    expect(rolls(strike)).toEqual([0, 1, 0]);
  });
});

describe("Wailing Dive with nothing in reach at the end", () => {
  it("the saves still run, no Strike is rolled, and the card says why", async () => {
    const mid = foe("mid", 3, 0), t = foe("t", 14, 0);
    const strike = beak(null);
    const { combat, mover } = setup({ strikes: [strike], foes: [mid, t] });
    await run(combat, mover);
    expect(mid.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(rolls(strike)).toEqual([0, 0, 0]);
    expect(strike.damage).not.toHaveBeenCalled();
    const r = last();
    expect(r.strikeSkipped).toBe("no target in reach");
    expect(r.attacks).toBe(0);
    expect(card(r)).toContain("no Strike (no target in reach)");
    expect(card(r)).toMatch(/mid/); // the fly-over save line is still on the card
  });
  it("with no ready beak at all the saves still run and the card says 'no ready Strike'", async () => {
    const mid = foe("mid", 3, 0), t = foe("t", 8, 0);
    const { combat, mover } = setup({ strikes: [], foes: [mid, t] });
    await run(combat, mover);
    expect(mid.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(card(last())).toContain("no Strike (no ready Strike)");
  });
});

describe("takeOptionalEndStrike (the call-through)", () => {
  const ctx = (over = {}) => ({ combat: {}, combatant: { isDefeated: false, token: {} }, candidate: {}, planned: { optionalStrike: { action: { slug: "beak" } }, start: { gx: 0, gy: 0 } }, plan: { strike: { limbs: ["beak"], timing: "end", optional: true } }, result: { moveStatus: "moved", riders: ["will save: mid"], strikeOutcomes: [] }, target: {}, walk: { disrupted: false }, gridSize: 100, gridDistanceFt: 5, suppressReactions: false, ...over });
  const deps = (strike) => ({ strike, tokenCell: () => ({ gx: 4, gy: 1 }) });
  it("calls the executor once with a kind: strike plan from where the mover stands, keeps moveStatus and the earlier riders", async () => {
    const strike = vi.fn(async (_c, _m, _cand, planned, _plan, result) => { result.attacks = 1; result.riders = ["hit"]; return result; });
    const c = ctx();
    await takeOptionalEndStrike(deps(strike), c);
    expect(strike).toHaveBeenCalledTimes(1);
    expect(strike.mock.calls[0][3]).toMatchObject({ kind: "strike", steps: [], start: { gx: 4, gy: 1 }, action: { slug: "beak" }, retreatSquares: 0 });
    expect(c.result.moveStatus).toBe("moved");
    expect(c.result.riders).toEqual(["will save: mid", "hit"]);
  });
  it("a disrupted or defeated mover takes no Strike and says so", async () => {
    for (const over of [{ walk: { disrupted: true } }, { combatant: { isDefeated: true, token: {} } }]) {
      const strike = vi.fn();
      const c = ctx(over);
      await takeOptionalEndStrike(deps(strike), c);
      expect(strike).not.toHaveBeenCalled();
      expect(c.result.strikeSkipped).toBe(over.walk ? "move disrupted" : "mover defeated");
    }
  });
  it("a strikeSkipped plan only copies its reason onto the result and rolls nothing", async () => {
    const strike = vi.fn();
    const c = ctx({ planned: { strikeSkipped: "no target in reach" } });
    await takeOptionalEndStrike(deps(strike), c);
    expect(strike).not.toHaveBeenCalled();
    expect(c.result.strikeSkipped).toBe("no target in reach");
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { planNpcMove, npcMoveDescriptorFor } from "../scripts/combat-leaves-4.mjs";
import { validateMoveSaveTable, setMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { optionalEndStrikePlan, requiredEndStrike, isOptionalEndStrike } from "../scripts/npc-optional-end-strike.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #2809: planNpcMove for a move with an OPTIONAL end Strike (Wailing Dive, pf2e 8.7.2 0d209b26a2d71c): it plans as a plain move
// (so #2380's fly-over saves still run) and adds `optionalStrike` when a ready Strike reaches the target from the last step, else
// `strikeSkipped`. A REQUIRED end Strike (the Sudden Charge wording) keeps failing with out-of-reach / no-ready-strike.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const diveItem = () => { const f = slice.find((s) => s.name === "Wailing Dive" && s.actor === "Kongamato"); return Object.assign(structuredClone({ ...f.item, id: "ab1" }), { slug: null }); };
const chargeItem = () => ({ id: "ab2", name: "Charge", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 2 }, description: { value: "<p>The troll Strides. If they end their movement within melee reach of at least one enemy, they can make a melee Strike against that enemy.</p>" } } });
// live shape: a Strike action's slug is the item slug, label its name; a token's elevation is a number
const beak = (reach) => { const s = makeStrike(makeWeapon({ id: "beak-w", slug: "beak" }), reach ? { reach } : {}); s.label = "Beak"; return s; };
const hero = (id, gx, gy) => { const c = makeCombatant({ id, gx, gy, disposition: 1 }); c.token.elevation = 0; return c; };

function setup(item, { strikes = [], target = hero("t", 8, 1), others = [], speeds = { fly: { value: 30 }, land: { value: 30 } } } = {}) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], actions: strikes });
  mover.actor.system.movement.speeds = speeds;
  mover.token.elevation = 0;
  const combat = makeCombat(mover, [target, ...others], { picks: [], width: 20, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, target, ...others];
  return { mover, combat, target, descriptor: npcMoveDescriptorFor(combat, mover, item) };
}

beforeEach(() => { installGlobals(); setMoveSaveTable(entries); });
afterEach(() => { setMoveSaveTable(null); vi.restoreAllMocks(); });

describe("an optional end Strike (Wailing Dive)", () => {
  it("the descriptor really carries the optional flag (the live item shape)", () => {
    const { descriptor } = setup(diveItem());
    expect(descriptor.plan.strike).toEqual({ limbs: ["beak"], timing: "end", optional: true });
    expect(isOptionalEndStrike(descriptor.plan)).toBe(true);
    expect(requiredEndStrike(descriptor.plan)).toBeNull();
  });
  it("a target in reach of the beak from the last step: a plain move plan carrying optionalStrike { action }", () => {
    const { mover, combat, target, descriptor } = setup(diveItem(), { strikes: [beak(15)] }); // 15 ft beak: 3 squares
    const planned = planNpcMove(combat, mover, descriptor, "approach", target);
    expect(planned).toMatchObject({ ok: true, kind: "move", optionalStrike: { action: { slug: "beak" } } });
    expect(planned.strikeSkipped).toBeUndefined();
    expect(planned.walk.waypoint.steps.length).toBeGreaterThan(0);
    expect(planned.budget).toBeTruthy();
  });
  it("no target in reach at the last step: still ok, the plain move, strikeSkipped says why", () => {
    const { mover, combat, target, descriptor } = setup(diveItem(), { strikes: [beak(null)], target: hero("t", 14, 1) }); // 5 ft beak, 6 squares of flight, 8 away
    const planned = planNpcMove(combat, mover, descriptor, "approach", target);
    expect(planned).toMatchObject({ ok: true, kind: "move", strikeSkipped: "no target in reach" });
    expect(planned.optionalStrike).toBeUndefined();
  });
  it("no ready beak Strike: ok, the plain move, strikeSkipped 'no ready Strike'", () => {
    const { mover, combat, target, descriptor } = setup(diveItem(), { strikes: [] });
    const planned = planNpcMove(combat, mover, descriptor, "approach", target);
    expect(planned).toMatchObject({ ok: true, kind: "move", strikeSkipped: "no ready Strike" });
  });
  it("a target already beside the mover at the start: the plain approach's own 'blocked', unchanged by the Strike clause", () => {
    const { mover, combat, target, descriptor } = setup(diveItem(), { strikes: [beak(null)], target: hero("t", 1, 1) });
    expect(planNpcMove(combat, mover, descriptor, "approach", target)).toMatchObject({ ok: false, reason: "blocked" });
  });
  it("a retreat plans as the plain move with no Strike clause", () => {
    const { mover, combat, target, descriptor } = setup(diveItem(), { strikes: [beak(15)] });
    const planned = planNpcMove(combat, mover, descriptor, "retreat", target);
    expect(planned.ok).toBe(true);
    expect(planned.optionalStrike).toBeUndefined();
    expect(planned.strikeSkipped).toBeUndefined();
  });
  it("a plain move that is itself impossible (no Speed) fails as a plain move does", () => {
    const { mover, combat, target, descriptor } = setup(diveItem(), { strikes: [beak(15)], speeds: { land: { value: 30 } } });
    expect(planNpcMove(combat, mover, descriptor, "approach", target)).toEqual({ ok: false, reason: "no-speed" });
  });
});

describe("a REQUIRED end Strike (the Sudden Charge wording) is unchanged", () => {
  it("parses as a required Strike (no optional flag) and fails out-of-reach when nothing is in reach", () => {
    const { mover, combat, target, descriptor } = setup(chargeItem(), { strikes: [beak(null)], target: hero("t", 14, 1) });
    expect(descriptor.plan.strike).toEqual({ limbs: [], timing: "end" });
    expect(requiredEndStrike(descriptor.plan)).toEqual({ limbs: [], timing: "end" });
    expect(planNpcMove(combat, mover, descriptor, "approach", target)).toEqual({ ok: false, reason: "out-of-reach" });
  });
  it("fails no-ready-strike without a ready Strike, and is a kind: strike plan when the target is reached", () => {
    const none = setup(chargeItem(), { strikes: [] });
    expect(planNpcMove(none.combat, none.mover, none.descriptor, "approach", none.target)).toEqual({ ok: false, reason: "no-ready-strike" });
    const near = setup(chargeItem(), { strikes: [beak(null)], target: hero("t", 4, 1) });
    expect(planNpcMove(near.combat, near.mover, near.descriptor, "approach", near.target)).toMatchObject({ ok: true, kind: "strike" });
  });
});

describe("optionalEndStrikePlan (the pure decision)", () => {
  const action = { slug: "beak", label: "Beak", reachSquares: 3 };
  it("none ready -> no ready Strike; a reaching Strike -> optionalStrike; none reaching -> no target in reach", () => {
    expect(optionalEndStrikePlan({ actions: [], strikeAt: () => action, from: { gx: 1, gy: 1 } })).toEqual({ strikeSkipped: "no ready Strike" });
    expect(optionalEndStrikePlan({ actions: [action], strikeAt: () => action, from: { gx: 1, gy: 1 } })).toEqual({ optionalStrike: { action } });
    expect(optionalEndStrikePlan({ actions: [action], strikeAt: () => null, from: { gx: 1, gy: 1 } })).toEqual({ strikeSkipped: "no target in reach" });
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { planNpcTrample, computeNpcTrampleEntry } from "../scripts/combat-leaves-4.mjs";
import { installGlobals, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #4460: is Trample offered against a line of Large creatures, plain or a troop? LIVE SHAPE: a troop is ONE combatant (`token` = the lead), `tokens` =
// [lead, lead, other], each segment token has its own synthetic actor and they SHARE the base actor's id.
const G = 100;
const plan = { kind: "trample", speedFactor: 2, maxSize: "lg", limb: "foot", mode: "land", save: { type: "reflex", dc: 26, basic: true } };
const descriptor = { plan };

function mover(gx, gy) {
  const item = makeWeapon({ id: "w-foot", slug: "foot" });
  const strike = makeStrike(item);
  strike.label = "Foot";
  const actor = { id: "tri", type: "npc", system: { actions: [strike], movement: { speeds: { land: { value: 40 } } }, traits: { size: { value: "huge" }, value: [] } }, getCondition: () => null, conditions: [], itemTypes: { effect: [] }, items: [] };
  return { id: "cb-tri", name: "Triceratops", isDefeated: false, actor, token: { id: "t-tri", x: gx * G, y: gy * G, width: 2, height: 2, disposition: -1 } };
}
const opponentActor = (id, size) => ({ id, type: "npc", system: { traits: { size: { value: size }, value: [] } }, getCondition: () => null, conditions: [], itemTypes: { effect: [] }, items: [] });
function plain(id, gx, gy, size = "lg") {
  return { id: `cb-${id}`, name: id, isDefeated: false, actor: opponentActor(id, size), token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 2, height: 2, disposition: 1 } };
}
function troop(id, lead, other, size = "lg") {
  const mk = (tid, [gx, gy]) => ({ id: tid, x: gx * G, y: gy * G, width: 2, height: 2, disposition: 1, actor: { ...opponentActor("base-troop", size), system: { traits: { size: { value: size }, value: ["troop"] }, attributes: { hp: { value: 90, max: 90, thresholds: [{ hp: 90, segments: 2 }] } } } } });
  const a = mk(`${id}-a`, lead);
  const b = mk(`${id}-b`, other);
  const c = { id: `cb-${id}`, name: id, isDefeated: false, actor: a.actor, token: a };
  Object.defineProperty(c, "tokens", { get: () => [a, a, b], configurable: true });
  return c;
}
const combatOf = (...combatants) => ({ id: "c1", getFlag: () => undefined, scene: { grid: { size: G, distance: 5 }, walls: { contents: [] } }, combatants: Object.assign(combatants, { filter: Array.prototype.filter }) });

beforeEach(() => { installGlobals(); globalThis.game.settings = { get: () => undefined }; });

describe("Trample against a line (#4460)", () => {
  it("control: two plain Large foes on the row, a far target: offered", () => {
    const tri = mover(0, 7);
    const o1 = plain("o1", 6, 7);
    const o2 = plain("o2", 9, 7);
    const far = plain("far", 14, 7);
    const combat = combatOf(tri, o1, o2, far);
    const planned = planNpcTrample(combat, tri, descriptor, far);
    expect(planned.ok, planned.reason).toBe(true);
    expect(computeNpcTrampleEntry(combat, tri, descriptor, { name: "Trample" }, [o1, o2, far])?.trampleOptions?.length).toBeGreaterThan(0);
  });
  it("a two-segment troop on the row (both segments on the line) and a far target", () => {
    const tri = mover(0, 7);
    const t = troop("sq", [6, 7], [9, 7]);
    const far = plain("far", 14, 7);
    const combat = combatOf(tri, t, far);
    const planned = planNpcTrample(combat, tri, descriptor, far);
    expect(planned.ok, planned.reason).toBe(true);
    expect(planned.trampleIds).toContain("cb-sq");
  });
  it("a troop whose segments are OFF the line (as a squad is spread): not offered by this troop, but the far target is still run toward when another creature is on the line", () => {
    const tri = mover(0, 7);
    const t = troop("sq", [6, 4], [9, 10]);
    const o1 = plain("o1", 6, 7);
    const far = plain("far", 14, 7);
    const planned = planNpcTrample(combatOf(tri, t, o1, far), tri, descriptor, far);
    expect(planned.ok, planned.reason).toBe(true);
  });
  it("the troop IS the target (its lead is the far end of the line)", () => {
    const tri = mover(0, 7);
    const t = troop("sq", [8, 7], [11, 7]);
    const planned = planNpcTrample(combatOf(tri, t), tri, descriptor, t);
    expect(planned.ok, planned.reason).toBe(true);
  });
  // RAW (Triceratops, Trample "Large or smaller"): the pack's troops are Gargantuan (92 of 95), so a troop is neither run over nor passed through: it blocks the Stride.
  it("a Gargantuan troop on the row (the pack's size) is never trampled: it blocks the Stride, as a plain Gargantuan creature does", () => {
    const tri = mover(0, 7);
    const far = plain("far", 14, 7);
    const t = troop("sq", [6, 7], [9, 7], "grg");
    const viaTroop = planNpcTrample(combatOf(tri, t, far), tri, descriptor, far);
    expect(viaTroop.trampleIds ?? []).not.toContain("cb-sq");
    const big = plain("big", 6, 7, "grg");
    const viaBig = planNpcTrample(combatOf(tri, big, far), tri, descriptor, far);
    expect(viaBig.trampleIds ?? []).not.toContain("cb-big");
    expect(viaTroop.trampleIds ?? []).toEqual(viaBig.trampleIds ?? []);
    // nothing but the Gargantuan troop to run over: not offered at all
    const only = planNpcTrample(combatOf(tri, t), tri, descriptor, t);
    expect(only.ok).toBe(false);
  });
});

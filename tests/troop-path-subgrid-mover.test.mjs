// #4459: the live Whilring Slice numbers (verifier comment 8263408190): grid 100, a two-segment troop whose segments are 2x2 at x1000 and x1200 (y700), a SUB-GRID mover (0.5 x 0.5, the Augur) at x1800 y700,
// and a forced route (17..13, 7) that ends inside the second segment. The path set must catch the near segment (the live gate said "catches no enemy"). Live shape as tests/troop-path-segments.test.mjs.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { pathSet } from "../scripts/npc-move-save.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

const G = 100;
const saveRoll = vi.fn(async () => {
  globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } }, rolls: [] });
  return { degreeOfSuccess: 1 };
});
function troopActor(size) {
  return { name: "Squad", type: "npc", items: [], itemTypes: { effect: [], action: [], feat: [], weapon: [] }, conditions: [], skills: {}, attributes: { immunities: [] },
    system: { attributes: { hp: { value: 100, max: 100, thresholds: [{ hp: 100, segments: 2 }] } }, traits: { size: { value: size }, value: ["troop"] } }, saves: { reflex: { roll: saveRoll } }, applyDamage: vi.fn() };
}
function squad(size = "grg") {
  const own = troopActor(size);
  const second = troopActor(size);
  own.otherSegments = [second]; second.otherSegments = [own];
  const t1 = { id: "ta", x: 1000, y: 700, width: 2, height: 2, disposition: -1, actor: own };
  const t2 = { id: "tb", x: 1200, y: 700, width: 2, height: 2, disposition: -1, actor: second };
  const c = { id: "troop", name: "Squad", isDefeated: false, token: t1, actor: own };
  Object.defineProperty(c, "tokens", { get: () => [t1, t1, t2], configurable: true });
  return c;
}
const augur = { id: "augur", name: "Augur", isDefeated: false, token: { id: "tm", x: 1800, y: 700, width: 0.5, height: 0.5, disposition: 1 }, actor: { id: "augur" } };
const cell = (gx, gy) => ({ gx, gy });
const route = [18, 17, 16, 15, 14, 13].map((gx) => cell(gx, 7));
beforeEach(() => { installGlobals(); globalThis.game.settings = { get: () => undefined }; });

describe("pathSet with a sub-grid mover and 2x2 troop segments (live numbers)", () => {
  const combatOf = (...cs) => ({ combatants: cs, scene: { grid: { size: G, distance: 5 } } });
  it("a route ending inside the near segment catches it", () => {
    expect(pathSet(combatOf(squad(), augur), augur, route, { gridSize: G }).map((c) => c.segmentTokenId)).toEqual(["tb"]);
  });
  it("with the reviewed row's passThroughMaxSize grg (Gargantuan troop passes the cap)", () => {
    expect(pathSet(combatOf(squad("grg"), augur), augur, route, { gridSize: G, passThroughMaxSize: "grg" }).map((c) => c.segmentTokenId)).toEqual(["tb"]);
  });
});
import { affectedCreaturesAlongPath } from "../scripts/npc-move-parse.mjs";
describe("affectedCreaturesAlongPath: a sub-grid token occupies one whole square, as mover and as target", () => {
  const cb = (...cs) => ({ combatants: cs, scene: { grid: { size: G, distance: 5 } } });
  const at = (gx, gy) => [cell(gx, gy)];
  it("a 0.5 mover on a cell inside a segment's footprint is caught-in (feet 0), and one next to it is not", () => {
    expect(affectedCreaturesAlongPath(cb(squad(), augur), augur, at(13, 7), { feet: 0, gridSize: G }).map((c) => c.segmentTokenId)).toEqual(["tb"]);
    expect(affectedCreaturesAlongPath(cb(squad(), augur), augur, at(14, 7), { feet: 0, gridSize: G })).toEqual([]);
    expect(affectedCreaturesAlongPath(cb(squad(), augur), augur, at(14, 7), { feet: "adjacent", gridSize: G }).map((c) => c.segmentTokenId)).toEqual(["tb"]);
  });
  it("a 0.5 TARGET entered by a full-size mover is caught (the same rule from the other side)", () => {
    const tiny = { id: "tiny", name: "Tiny", isDefeated: false, token: { id: "tt", x: 500, y: 300, width: 0.5, height: 0.5, disposition: -1 }, actor: { id: "tiny" } };
    const big = { id: "big", name: "Big", isDefeated: false, token: { id: "tg", x: 100, y: 300, width: 1, height: 1, disposition: 1 }, actor: { id: "big" } };
    expect(affectedCreaturesAlongPath(cb(tiny, big), big, at(5, 3), { feet: 0, gridSize: G }).map((c) => c.id)).toEqual(["tiny"]);
    expect(affectedCreaturesAlongPath(cb(tiny, big), big, at(4, 3), { feet: 0, gridSize: G })).toEqual([]);
  });
});

import { applyPathDamage } from "../scripts/dungeon-combat.mjs";
import { footprint } from "../scripts/placement.mjs";
import { trampleSetAlong } from "../scripts/npc-trample.mjs";

describe("the affected families on a 0.5 mover and a 0.5 target, and the whole-square baseline", () => {
  const scene = { grid: { size: G, distance: 5 } };
  const lone = (id, gx, gy, w) => ({ id, name: id, isDefeated: false, token: { id: `tk-${id}`, x: gx * G, y: gy * G, width: w, height: w, disposition: -1 }, actor: { id, type: "npc", system: { traits: { value: [], size: { value: "med" } }, attributes: { hp: { value: 10, max: 10 } } }, items: [], itemTypes: { effect: [], action: [], feat: [], weapon: [] }, conditions: [], skills: {}, attributes: { immunities: [] }, saves: { reflex: { roll: saveRoll } }, applyDamage: vi.fn(async () => {}) } });
  const mover = (gx, gy, w) => ({ id: "m", name: "m", isDefeated: false, token: { id: "tk-m", x: gx * G, y: gy * G, width: w, height: w, disposition: 1 }, actor: { id: "m" } });
  beforeEach(() => {
    globalThis.CONFIG.Dice.rolls = [class DamageRoll {
      constructor(formula) { this.formula = formula; this.total = 5; }
      async evaluate() { return this; }
      async alter(m) { const r = new DamageRoll(`${this.formula}x${m}`); r.total = 5 * m; return r; }
      toMessage = vi.fn(async () => {});
    }];
    globalThis.ChatMessage.getSpeaker ??= () => ({});
  });
  const base = { feet: 0, save: "reflex", dc: 20, formula: "1d6", type: "slashing" };
  it("applyPathDamage: a 0.5 mover entering a squad segment's square damages it; a 0.5 foe on the path's square is damaged", async () => {
    const sq = squad();
    const m = mover(18, 7, 0.5);
    const hit = await applyPathDamage({ combatants: [m, sq], scene }, m, { pathDamage: base }, route);
    expect(hit.results.map((r) => r.targetId)).toEqual(["troop"]);
    const tiny = lone("tiny", 5, 3, 0.5);
    const big = mover(2, 3, 1);
    const hit2 = await applyPathDamage({ combatants: [big, tiny], scene }, big, { pathDamage: base }, [cell(2, 3), cell(3, 3), cell(4, 3), cell(5, 3)]);
    expect(hit2.results.map((r) => r.targetId)).toEqual(["tiny"]);
  });
  it("the move-save sets (Devour All, Choking Swoop, Whilring Slice) use the same rule: a 0.5 foe on the path is in the path set", () => {
    const tiny = lone("tiny", 5, 3, 0.5);
    const big = mover(2, 3, 1);
    expect(pathSet({ combatants: [big, tiny], scene }, big, [cell(2, 3), cell(3, 3), cell(4, 3), cell(5, 3)], { gridSize: G }).map((c) => c.id)).toEqual(["tiny"]);
    expect(pathSet({ combatants: [big, tiny], scene }, big, [cell(2, 3), cell(3, 3), cell(4, 3)], { gridSize: G })).toEqual([]);
  });
  it("Trample was already whole-square for sub-grid tokens: its footprint rounds up to 1x1 (unchanged)", () => {
    expect(footprint({ x: 500, y: 300, width: 0.5, height: 0.5 }, G)).toEqual({ gx: 5, gy: 3, gw: 1, gh: 1 });
    expect(trampleSetAlong([cell(5, 3)], { gw: 1, gh: 1 }, [{ id: "tiny", footprint: footprint({ x: 500, y: 300, width: 0.5, height: 0.5 }, G) }])).toEqual(["tiny"]);
  });
  it("whole-square baseline unchanged: a 1x1 mover beside a 1x1 foe is not 'within 0 ft', on the same square it is; a 2x2 foe's far column is reached from its edge", () => {
    const foe = lone("foe", 5, 3, 1);
    const at = (gx, gy) => affectedCreaturesAlongPath({ combatants: [mover(0, 0, 1), foe], scene }, mover(0, 0, 1), [cell(gx, gy)], { feet: 0, gridSize: G }).map((c) => c.id);
    expect(at(4, 3)).toEqual([]);
    expect(at(5, 3)).toEqual(["foe"]);
    const wide = lone("wide", 5, 3, 2);
    const atWide = (gx, gy) => affectedCreaturesAlongPath({ combatants: [mover(0, 0, 1), wide], scene }, mover(0, 0, 1), [cell(gx, gy)], { feet: 0, gridSize: G }).map((c) => c.id);
    expect(atWide(6, 4)).toEqual(["wide"]);
    expect(atWide(7, 4)).toEqual([]);
  });
});

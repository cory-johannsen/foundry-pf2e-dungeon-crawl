// #4441 (part 3): burst centre, the Irabel-style two-Strike OFFER gate and Vicious Swing measure a troop foe from the NEAREST segment on each end. Layout in every case: the primary segment is OUT of
// range, a later segment IN. Real Giant Ant Army pack actor via the troop fixture; both live token shapes (`combatant.tokens` holding every segment; holding ONE entry with the rest via
// `actor.otherSegments`, #3047); the real chebyshevSquares / hasLineOfSight.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { npcBurstCenters } from "../scripts/combat-leaves-4.mjs";
import { nearestPair } from "../scripts/troop-reach.mjs";
import { twoStrikeEntries } from "../scripts/npc-two-strike.mjs";
import { chebyshevSquares, hasLineOfSight } from "../scripts/combat-leaves.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

beforeEach(() => stubGlobals());
const oneEntry = (ant) => {
  ant.actors.forEach((a, i) => { a.token = ant.tokens[i]; });
  Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0]], configurable: true });
  return ant;
};
const SHAPES = [["tokens holds every segment", (a) => a], ["tokens holds ONE entry (otherSegments)", oneEntry]];
const wall = (gx, gyLo, gyHi) => ({ move: 20, door: 0, ds: 0, c: [gx * G, gyLo * G, gx * G, gyHi * G] });

describe("nearestPair (pure)", () => {
  it("the closest seen pair within range, the primary first on a tie; null when none", () => {
    const pc = plainCombatant("pc", 0, 0);
    const ant = troopCombatant("ant", [[14, 0], [10, 0]]);
    const opts = { gridSize: G, measure: chebyshevSquares, seesFrom: () => true, squares: 12 };
    const p = nearestPair(pc, ant.combatant, opts);
    expect(p.to.id).toBe("t-ant-1");
    expect(p.from).toBe(pc.token);
    expect(nearestPair(pc, ant.combatant, { ...opts, squares: 5 })).toBeNull();
  });
  it("equidistant segments: the earlier (the primary) wins", () => {
    const pc = plainCombatant("pc", 0, 0);
    const ant = troopCombatant("ant", [[10, 0], [0, 10]]);
    expect(nearestPair(pc, ant.combatant, { gridSize: G, measure: chebyshevSquares, squares: 12 }).to.id).toBe("t-ant-0");
  });
});

describe("npcBurstCenters: a burst with a 60 ft (12 square) range against a troop, primary 14 cells away, later segment 10", () => {
  for (const [shape, arrange] of SHAPES) {
    it(`${shape}: the offer exists and the burst is CENTRED on the later segment`, () => {
      const zoaem = plainCombatant("zoaem", 0, 0, { disposition: -1 });
      const ant = arrange(troopCombatant("ant", [[14, 0], [10, 0]], { disposition: 1 }));
      const combat = makeCombat([zoaem, ant.combatant], [zoaem.token, ...ant.tokens]);
      const centers = npcBurstCenters(combat, zoaem, [ant.combatant], 12, G);
      expect(centers).toHaveLength(1);
      expect(centers[0]).toMatchObject({ centerType: "opponent", centerId: "ant" });
      expect(centers[0].originToken.id).toBe("t-ant-1");
    });
    it(`${shape}: no segment in range: no centre (the baseline)`, () => {
      const zoaem = plainCombatant("zoaem", 0, 0, { disposition: -1 });
      const ant = arrange(troopCombatant("ant", [[14, 0], [14, 4]], { disposition: 1 }));
      const combat = makeCombat([zoaem, ant.combatant], [zoaem.token, ...ant.tokens]);
      expect(npcBurstCenters(combat, zoaem, [ant.combatant], 12, G)).toEqual([]);
    });
  }
  it("the nearer in-range segment is walled off: the centre is the seen one", () => {
    const zoaem = plainCombatant("zoaem", 0, 0, { disposition: -1 });
    const ant = troopCombatant("ant", [[14, 0], [10, 0], [11, 6]], { disposition: 1 });
    const combat = makeCombat([zoaem, ant.combatant], [zoaem.token, ...ant.tokens], { walls: [wall(5, -1, 2)] });
    expect(npcBurstCenters(combat, zoaem, [ant.combatant], 12, G).map((c) => c.originToken.id)).toEqual(["t-ant-2"]);
  });
  it("a non-troop foe: its own token, as before", () => {
    const zoaem = plainCombatant("zoaem", 0, 0, { disposition: -1 });
    const ogre = plainCombatant("ogre", 6, 0, { disposition: 1 });
    const combat = makeCombat([zoaem, ogre], [zoaem.token, ogre.token]);
    expect(npcBurstCenters(combat, zoaem, [ogre], 12, G)[0].originToken).toBe(ogre.token);
  });
});

describe("twoStrikeEntries (Irabel's Flurry of Blows offer gate) against a troop: primary 3 cells away, later segment adjacent", () => {
  const entry = { cost: 1, stanceRider: null };
  const item = { id: "i1", name: "Flurry of Blows", system: {} };
  const makeCore = (combat) => ({
    detectableOpponents: (_c, who) => combat.combatants.filter((c) => c !== who),
    hasLineOfSight: (c, a, b) => hasLineOfSight(c, a, b), chebyshevSquares,
    unarmedStrikeActionFor: (_actor, squares) => (squares <= 1 + 1e-6 ? { slug: "fist" } : null),
    isAbilityRecharged: () => true, actionItemSlug: () => "flurry-of-blows", featGatingTraits: () => [],
  });
  for (const [shape, arrange] of SHAPES) {
    it(`${shape}: the troop is offered, once`, () => {
      const irabel = plainCombatant("irabel", 0, 0, { disposition: -1 });
      const ant = arrange(troopCombatant("ant", [[4, 0], [1, 0]], { disposition: 1 }));
      const combat = makeCombat([irabel, ant.combatant], [irabel.token, ...ant.tokens]);
      const rows = twoStrikeEntries(combat, irabel, item, entry, 3, makeCore(combat));
      expect(rows.map((r) => r.targetId)).toEqual(["ant"]);
    });
  }
  it("no segment in reach: nothing offered (the baseline)", () => {
    const irabel = plainCombatant("irabel", 0, 0, { disposition: -1 });
    const ant = troopCombatant("ant", [[4, 0], [4, 4]], { disposition: 1 });
    const combat = makeCombat([irabel, ant.combatant], [irabel.token, ...ant.tokens]);
    expect(twoStrikeEntries(combat, irabel, item, entry, 3, makeCore(combat))).toEqual([]);
  });
});

describe("source pins (Vicious Swing needs a whole movement/chat harness)", () => {
  const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("Vicious Swing measures reach to the nearest segment and rolls against it", () => {
    const src = read("vicious-swing.mjs");
    expect(src).toMatch(/const nearest = rollTargetToken\(mover\.token, target, \{ gridSize, measure: d\.chebyshevSquares \}\);/);
    expect(src).toMatch(/const targetToken = rollTargetToken\(mover\.token, target, \{ squares: d\.actionReachSquares\(strike, gridDistanceFt\)/);
    expect(src).toMatch(/const targetRef = \{ document: targetToken \};/);
    expect(src).not.toMatch(/const targetRef = \{ document: target\.token \};/);
  });
});

describe("a per-segment view is one segment (#4441 part 3b)", () => {
  it("nearestSquares from a segment view measures that segment only, not the whole troop", async () => {
    const { nearestSquares } = await import("../scripts/troop-reach.mjs");
    const { segmentViews } = await import("../scripts/troop-segments.mjs");
    const pc = plainCombatant("pc", 0, 0);
    const ant = troopCombatant("ant", [[10, 0], [1, 0]], { disposition: 1 });
    const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
    const [far, near] = segmentViews(ant.combatant);
    expect(nearestSquares(pc, far, G, chebyshevSquares)).toBe(chebyshevSquares(pc.token, far.token, G));
    expect(nearestSquares(pc, near, G, chebyshevSquares)).toBe(chebyshevSquares(pc.token, near.token, G));
    expect(nearestSquares(pc, far, G, chebyshevSquares)).toBeGreaterThan(nearestSquares(pc, near, G, chebyshevSquares));
    expect(nearestSquares(pc, ant.combatant, G, chebyshevSquares)).toBe(nearestSquares(pc, near, G, chebyshevSquares));
    void combat;
  });
});

// #4441 (part 1): the NPC-ability / feat target builders measure a troop's reach, range, distance and line of sight from the NEAREST segment on each end (Troop Defenses: "measure flanking,
// cover, and the like using the center of any segment"; the same rule #4435 applied to Strikes). Real Giant Ant Army pack actor via the troop fixture; both live token shapes
// (`combatant.tokens` holding every segment, and holding ONE entry with the others via `actor.otherSegments`, #3047).
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { hiddenOpponentFacts, spellstrikeFoes } from "../scripts/combat-leaves-4.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

const wall = (gx, gyLo, gyHi) => ({ move: 20, door: 0, ds: 0, c: [gx * G, gyLo * G, gx * G, gyHi * G] });
beforeEach(() => stubGlobals());
const oneEntry = (ant) => {
  ant.actors.forEach((a, i) => { a.token = ant.tokens[i]; });
  Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0]], configurable: true });
  return ant;
};
const SHAPES = [["tokens holds every segment", (a) => a], ["tokens holds ONE entry (otherSegments)", oneEntry]];

describe("hiddenOpponentFacts against a troop (primary 8 squares away, a later segment 6)", () => {
  for (const [shape, arrange] of SHAPES) {
    it(`${shape}: distance, feet and sight come from the nearest segment`, () => {
      const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
      const ant = arrange(troopCombatant("ant", [[8, 0], [6, 0]]));
      const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
      const { summaries, featTargets } = hiddenOpponentFacts(combat, pc, [ant.combatant], { gridSize: G, gridDistanceFt: 5 });
      expect(summaries[0].distanceSquares).toBe(6);
      expect(featTargets[0].distanceSquares).toBe(6);
      expect(featTargets[0].distanceFeet).toBe(30);
      expect(summaries[0].hasLineOfSight).toBe(true);
    });
  }
  it("a wall hides the primary only: sight is true through the later segment", () => {
    const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
    const ant = troopCombatant("ant", [[8, 0], [6, 4]]);
    const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens], { walls: [wall(4, -1, 2)] });
    expect(hiddenOpponentFacts(combat, pc, [ant.combatant], { gridSize: G, gridDistanceFt: 5 }).summaries[0].hasLineOfSight).toBe(true);
  });
  it("a TROOP source measures from its own nearest segment too", () => {
    const pc = plainCombatant("pc", 0, 0, { disposition: -1 });
    const ant = troopCombatant("ant", [[8, 0], [3, 0]], { disposition: 1 });
    const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
    expect(hiddenOpponentFacts(combat, ant.combatant, [pc], { gridSize: G, gridDistanceFt: 5 }).summaries[0].distanceSquares).toBe(3);
  });
  it("a non-troop pair is unchanged", () => {
    const a = plainCombatant("a", 0, 0, { disposition: 1 });
    const b = plainCombatant("b", 4, 0, { disposition: -1 });
    const combat = makeCombat([a, b], [a.token, b.token]);
    const f = hiddenOpponentFacts(combat, a, [b], { gridSize: G, gridDistanceFt: 5 });
    expect(f.summaries[0].distanceSquares).toBe(4);
    expect(f.featTargets[0].distanceFeet).toBe(20);
  });
});

describe("spellstrikeFoes against a troop", () => {
  for (const [shape, arrange] of SHAPES) {
    it(`${shape}: distance (squares and feet) and sight from the nearest segment`, () => {
      const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
      const ant = arrange(troopCombatant("ant", [[8, 0], [6, 0]]));
      const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
      const [row] = spellstrikeFoes(combat, pc);
      expect(row.distanceSquares).toBe(6);
      expect(row.distanceFeet).toBe(30);
      expect(row.hasLineOfSight).toBe(true);
    });
  }
});

describe("sight and distance come from the same pair of segments", () => {
  it("the nearest segment (6 squares) is behind a wall and a farther one (8 squares) is seen: the SEEN pair's distance and sight", () => {
    const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
    const ant = troopCombatant("ant", [[6, 0], [8, 6]]);
    const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens], { walls: [wall(4, -1, 2)] });
    const [row] = spellstrikeFoes(combat, pc);
    expect(row.hasLineOfSight).toBe(true);
    expect(row.distanceSquares).toBe(8);
    const f = hiddenOpponentFacts(combat, pc, [ant.combatant], { gridSize: G, gridDistanceFt: 5 });
    expect(f.summaries[0].distanceSquares).toBe(8);
    expect(f.summaries[0].hasLineOfSight).toBe(true);
  });
});

describe("the remaining named sites measure through nearestSquares (source pins; their callers need a whole combat)", () => {
  const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("the burst-origin gate, the split/whirlwind reach gate, the gunslinger feat target, the ability-gate printout and the unarmed twin read the nearest segment", () => {
    const l4 = read("combat-leaves-4.mjs");
    expect(l4).toMatch(/const centers = npcBurstCenters\(combat, combatant, rawOpponents, npcAbilityRangeSquares\(ability\.rangeFeet\), gridSize\);/); // #4441 part 3: the centre is the nearest in-range segment (tests/troop-within-feet-sites.test.mjs)
    expect(l4).toMatch(/nearestSquares\(combatant, target, gridSize, chebyshevSquares\) > ownReachFeet \/ gridDistanceFt \+ REACH_EPSILON/);
    expect(l4).not.toMatch(/chebyshevSquares\(combatant\.token, o\.token, gridSize\) <= rangeSquares/);
    const npc = read("combat-npc-abilities.mjs");
    expect(npc).toMatch(/const squares = nearestSquares\(combatant, target, gridSize, chebyshevSquares\);/);
    expect(npc).toMatch(/const feet = nearestSquares\(combatant, target, gridSize, \(a, b, g\) => pf2eDistanceFeet\(a, b, g, gridDistanceFt\)\);/);
    expect(read("npc-ability-gates.mjs")).toMatch(/distanceSquares: nearestSquares\(combatant, c, gridSize, chebyshevSquares\)/);
    const ex = read("combat-strike-executors.mjs");
    expect(ex).toMatch(/const distance = nearestSquares\(combatant, target, gridSize, chebyshevSquares\);\n  const action = unarmedStrikeActionFor/);
  });
});

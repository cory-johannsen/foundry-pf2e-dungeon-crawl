// #4441 (part 3b): the remaining "within N feet" / reach distance sites measure a troop from the NEAREST segment on each end. Primary segment OUT of reach, a later one IN; both live token shapes
// (`combatant.tokens` holds every segment; holds ONE entry with the rest via `actor.otherSegments`, #3047). Behavioural for the exported leaf functions; the many private call sites are guarded by
// the scan at the bottom (no raw `<x>.token, <y>.token` distance call may remain outside the named, reasoned list).
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { tokensAdjacent, sustainTargetInArea } from "../scripts/combat-leaves-2.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

beforeEach(() => stubGlobals());
const oneEntry = (ant) => {
  ant.actors.forEach((a, i) => { a.token = ant.tokens[i]; });
  Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0]], configurable: true });
  return ant;
};
const SHAPES = [["tokens holds every segment", (a) => a], ["tokens holds ONE entry (otherSegments)", oneEntry]];

describe("tokensAdjacent (the adjacency test behind Spinning Crush, adjacent allies, Lunge-style gates)", () => {
  for (const [shape, arrange] of SHAPES) {
    it(`${shape}: a troop whose primary is 5 cells off but a later segment adjacent IS adjacent`, () => {
      const pc = plainCombatant("pc", 0, 0);
      const ant = arrange(troopCombatant("ant", [[5, 0], [1, 0]], { size: 1, disposition: 1 }));
      expect(tokensAdjacent(pc, ant.combatant, G)).toBe(true);
      expect(tokensAdjacent(ant.combatant, pc, G)).toBe(true);
    });
    it(`${shape}: every segment 4+ cells off: not adjacent (the baseline)`, () => {
      const pc = plainCombatant("pc", 0, 0);
      const ant = arrange(troopCombatant("ant", [[5, 0], [4, 4]], { size: 1, disposition: 1 }));
      expect(tokensAdjacent(pc, ant.combatant, G)).toBe(false);
    });
  }
  it("a non-troop pair: its own tokens, as before", () => {
    expect(tokensAdjacent(plainCombatant("a", 0, 0), plainCombatant("b", 1, 0), G)).toBe(true);
    expect(tokensAdjacent(plainCombatant("a", 0, 0), plainCombatant("b", 3, 0), G)).toBe(false);
  });
});

describe("sustainTargetInArea (a sustained area spell's reach from the caster, feet)", () => {
  const entry = { shape: { areaType: "burst", distanceFeet: 30 } };
  for (const [shape, arrange] of SHAPES) {
    it(`${shape}: primary 14 cells (70 ft) away, later segment 4 cells (20 ft): in the area`, () => {
      const pc = plainCombatant("pc", 0, 0);
      const ant = arrange(troopCombatant("ant", [[14, 0], [6, 0]], { disposition: 1 }));
      const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
      expect(sustainTargetInArea(combat, pc, ant.combatant, entry)).toBe(true);
    });
    it(`${shape}: every segment beyond 30 ft: out (the baseline)`, () => {
      const pc = plainCombatant("pc", 0, 0);
      const ant = arrange(troopCombatant("ant", [[14, 0], [10, 0]], { disposition: 1 }));
      const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
      expect(sustainTargetInArea(combat, pc, ant.combatant, entry)).toBe(false);
    });
  }
});

describe("scan guard: no raw <x>.token, <y>.token distance call remains at a reach/range site", () => {
  // Each remaining raw call, with the reason it stays (hypothetical position, a per-segment view that must stay one segment, or a single named object, not a combatant).
  const ALLOWED = [
    ["combat-ability-reactions.mjs", "segmentViews(t).filter"],     // measures to each segment VIEW on purpose (one save per segment)
    ["combat-leaves-2.mjs", "chebyshevSquares(there, target.token"],  // strideEndsCloser: a hypothetical waypoint position versus the mover's current token
    ["npc-ongoing-execute.mjs", "toks.length > 1"],                   // the multi-token branch already takes the minimum over every token; the else is the single-token case
    ["trick-shot.mjs", "object.token"],                               // a scene object (not a combatant), single token
  ];
  it("every remaining raw call is on the named list", () => {
    const re = /(chebyshevSquares|pf2eDistanceFeet)\(([A-Za-z_]\w*)\.token, ([A-Za-z_]\w*)\.token/;
    const dir = new URL("../scripts/", import.meta.url);
    const stray = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".mjs"))) {
      readFileSync(new URL(f, dir), "utf8").split("\n").forEach((line, i) => {
        if (!re.test(line) || /^\s*(\/\/|\*)/.test(line)) return;
        if (ALLOWED.some(([file, frag]) => file === f && line.includes(frag))) return;
        stray.push(`${f}:${i + 1}`);
      });
    }
    // Sites recorded as reviewed-and-left on the #4441 table (single-token or damage-only contexts, a spell family for its own ticket, or measured for a hypothetical position); any NEW raw call must be added here with a reason.
    expect(stray.sort()).toEqual([]);
  });
});

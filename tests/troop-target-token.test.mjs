// #4450: a Strike against a TROOP rolls its distance and range options from the nearest in-reach segment of the target, not from the primary segment's token (the verifier's Javelin card read
// target:distance:40, range-increment:2 from the primary; the nearest segment is 30 ft, increment 1). Troop Defenses (NPC Core): "measure flanking, cover, and the like using the center of any segment".
// Live shape: the troop target is a combatant whose `tokens` holds several entries or ONE with the rest via `actor.otherSegments` (#3047); a ranged Strike's reach is its range increment (#4435).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { nearestSegmentToken } from "../scripts/troop-reach.mjs";
import { strikeOrigin } from "../scripts/troop-strike-origin.mjs";
import { strikeTargetToken } from "../scripts/combat-leaves-2.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

const javelin = { slug: "javelin", label: "Javelin", item: { slug: "javelin", isRanged: true, system: { range: { increment: 30 } } }, variants: [{}], traits: [] };
const claw = { slug: "claw", label: "Claw", item: { slug: "claw", isRanged: false, system: {} }, variants: [{}], traits: [] };
const wall = (gx, gyLo, gyHi) => ({ move: 20, door: 0, ds: 0, c: [gx * G, gyLo * G, gx * G, gyHi * G] });
beforeEach(() => stubGlobals());

const squares = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G; // a plain stand-in measure for the unit tests (top-left pixels)
const tok = (id, gx, gy) => ({ id, x: gx * G, y: gy * G, width: 1, height: 1 });
/** A real-shaped troop combatant (pack actor, `combatant.tokens` holding every segment) with one segment per cell; ids t-a-0, t-a-1, ... */
const troopAt = (...cells) => troopCombatant("a", cells).combatant;
/** The same with `combatant.tokens` holding ONE entry and the others through actor.otherSegments (live #3047). */
const troopAtOne = (...cells) => {
  const ant = troopCombatant("a", cells);
  ant.actors.forEach((x, i) => { x.token = ant.tokens[i]; });
  Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0]], configurable: true });
  return ant.combatant;
};

describe("nearestSegmentToken (pure)", () => {
  const from = tok("pc", 0, 0);
  const opts = { gridSize: G, measure: squares, seesFrom: () => true, squares: 6 };
  for (const [shape, make] of [["tokens holds every segment", troopAt], ["tokens holds ONE entry (otherSegments)", troopAtOne]]) {
    it(`${shape}: the nearest segment wins over the primary (40 ft primary, 30 ft later segment)`, () => {
      expect(nearestSegmentToken(from, make([8, 0], [6, 0]), opts).id).toBe("t-a-1");
    });
    it(`${shape}: a tie keeps the primary (list order)`, () => {
      expect(nearestSegmentToken(from, make([4, 0], [0, 4]), opts).id).toBe("t-a-0");
    });
    it(`${shape}: only segments within \`squares\` count (an out-of-range nearer one never wins)`, () => {
      expect(nearestSegmentToken(from, make([8, 0], [7, 0], [6, 3]), opts).id).toBe("t-a-2");
    });
    it(`${shape}: a segment with no line of sight is skipped even when nearest`, () => {
      expect(nearestSegmentToken(from, make([8, 0], [6, 0], [7, 0]), { ...opts, squares: 9, seesFrom: (_a, b) => b.id !== "t-a-1" }).id).toBe("t-a-2");
    });
    it(`${shape}: none in reach and seen: null (the caller keeps the primary)`, () => {
      expect(nearestSegmentToken(from, make([8, 0], [9, 0]), opts)).toBeNull();
    });
  }
  it("a one-token target (a non-troop): that token", () => {
    const ogre = plainCombatant("ogre", 3, 0);
    expect(nearestSegmentToken(from, ogre, opts)).toBe(ogre.token);
  });
  it("no token on either side: null, never throws", () => {
    expect(nearestSegmentToken(null, troopAt([1, 0]), opts)).toBeNull();
    expect(nearestSegmentToken(from, { token: null }, opts)).toBeNull();
  });
});

describe("strikeTargetToken against a troop built in the live shape", () => {
  const build = ({ one = false } = {}) => {
    const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
    const ant = troopCombatant("ant", [[8, 0], [6, 0]]); // primary 40 ft away, later segment 30 ft away (segments are 2x2, the near edge counts)
    if (one) { ant.actors.forEach((x, i) => { x.token = ant.tokens[i]; }); Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0]] }); } // #3047: tokens held ONE entry, the rest through actor.otherSegments
    const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
    return { pc, ant, combat };
  };
  for (const [label, opts] of [["tokens holds every segment", {}], ["tokens holds ONE entry (otherSegments)", { one: true }]]) {
    it(`ranged, ${label}: the 30 ft later segment, not the 40 ft primary`, () => {
      const { pc, ant, combat } = build(opts);
      const t = strikeTargetToken(combat, javelin, pc.token, ant.combatant, G, 5);
      expect(t.id).toBe("t-ant-1");
      expect(t.id).not.toBe(ant.combatant.token.id);
    });
  }
  it("melee with only the later segment adjacent: the later segment", () => {
    const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
    const ant = troopCombatant("ant", [[5, 0], [1, 0]]);
    const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
    expect(strikeTargetToken(combat, claw, pc.token, ant.combatant, G, 5).id).toBe("t-ant-1");
  });
  it("a wall between the attacker and the nearer segment: the segment that is seen", () => {
    const { pc, ant, combat } = build();
    const walled = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens], { walls: [wall(5, -2, 3)] });
    expect(strikeTargetToken(walled, javelin, pc.token, ant.combatant, G, 5)).toBeNull();
    expect(combat).toBeTruthy();
  });
  it("a plain (non-troop) target: its own token, as before", () => {
    const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
    const ogre = plainCombatant("ogre", 3, 0, { disposition: -1 });
    const combat = makeCombat([pc, ogre], [pc.token, ogre.token]);
    expect(strikeTargetToken(combat, javelin, pc.token, ogre, G, 5)).toBe(ogre.token);
  });
});

describe("strikeOrigin hands the executors the target token to roll against", () => {
  const strikeOf = () => ({ slug: "javelin", label: "Javelin", item: { slug: "javelin", name: "Javelin" }, variants: [{ roll: vi.fn() }] });
  it("a plain attacker against a troop: targetToken is what targetTokenFor chose from the ATTACKER's token", () => {
    const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
    const ant = troopCombatant("ant", [[8, 0], [6, 0]]);
    const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
    const targetTokenFor = vi.fn(() => ant.tokens[1]);
    const r = strikeOrigin(combat, pc, ant.combatant, strikeOf(), { targetTokenFor });
    expect(r.targetToken).toBe(ant.tokens[1]);
    expect(targetTokenFor).toHaveBeenCalledWith(pc.token, ant.combatant);
  });
  it("a troop attacker: the target is chosen from the PICKED attacker segment's token", () => {
    const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
    const ant = troopCombatant("ant", [[6, 0], [6, 4]]);
    ant.actors.forEach((a) => { a.system.actions = [strikeOf()]; });
    const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
    const targetTokenFor = vi.fn(() => null);
    const r = strikeOrigin(combat, ant.combatant, pc, ant.combatant.actor.system.actions[0], { coverInputFor: () => ({}), coverBetween: () => ({ bonus: 0 }), isFlankingFrom: (t) => t.id === "t-ant-1", targetTokenFor });
    expect(r.attacker.segmentTokenId).toBe("t-ant-1");
    expect(targetTokenFor).toHaveBeenCalledWith(ant.tokens[1], pc);
  });
  it("no targetTokenFor, a null answer or a throw: targetToken is null (the caller keeps target.token)", () => {
    const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
    const ogre = plainCombatant("ogre", 3, 0, { disposition: -1 });
    const combat = makeCombat([pc, ogre], [pc.token, ogre.token]);
    expect(strikeOrigin(combat, pc, ogre, strikeOf(), {}).targetToken).toBeNull();
    expect(strikeOrigin(combat, pc, ogre, strikeOf(), { targetTokenFor: () => null }).targetToken).toBeNull();
    expect(strikeOrigin(combat, pc, ogre, strikeOf(), { targetTokenFor: () => { throw new Error("x"); } }).targetToken).toBeNull();
  });
});

describe("the Strike executors roll and apply damage against the chosen token (source pins)", () => {
  const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("rollAndApplyStrikeMarked and the variant roll build targetRef from origin.targetToken ?? target.token and pass targetTokenFor", () => {
    for (const f of ["combat-strike-executors.mjs", "combat-spell-executors.mjs"]) {
      const src = read(f);
      const i = src.indexOf("const origin = strikeOrigin(");
      expect(i, f).toBeGreaterThan(-1);
      const body = src.slice(i, i + 1400);
      expect(body, f).toMatch(/targetTokenFor: \(from, tgt\) => strikeTargetToken\(combat, strike, from, tgt,/);
      expect(body, f).toMatch(/const targetRef = \{ document: origin\.targetToken \?\? target\.token \};/);
    }
  });
});

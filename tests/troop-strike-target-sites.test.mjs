// #4441 (part 2): the player-driven Strike flows (Flurry of Blows, Triangle Shot, Defensive Advance) pick their Strike's reach from, and roll against, the NEAREST segment of a troop target, not the primary
// segment's token (the same rule #4450 gave the strike executors). Layout in every case: the primary segment is OUT of reach/range, a later segment is IN. Real Giant Ant Army pack actor via the troop
// fixture; both live token shapes (`combatant.tokens` holding every segment; holding ONE entry with the rest via `actor.otherSegments`, #3047); the real chebyshevSquares and actionReachSquares.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { onFlurryCard } from "../scripts/flurry-of-blows.mjs";
import { onTriangleShotCard } from "../scripts/triangle-shot.mjs";
import { rollTargetToken } from "../scripts/troop-reach.mjs";
import { chebyshevSquares, actionReachSquares } from "../scripts/combat-leaves.mjs";
import { TRACKER_NAMESPACE } from "../scripts/defensive-advance-logic.mjs";
import { troopCombatant, plainCombatant, stubGlobals, G } from "./helpers/troop-fixture.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
beforeEach(() => stubGlobals());
const oneEntry = (ant) => {
  ant.actors.forEach((a, i) => { a.token = ant.tokens[i]; });
  Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0]], configurable: true });
  return ant;
};
const SHAPES = [["tokens holds every segment", (a) => a], ["tokens holds ONE entry (otherSegments)", oneEntry]];

function strike({ reach = 1, ranged = false, label = "fist" } = {}) {
  const calls = [];
  const variants = [0, 1, 2].map(() => ({ roll: vi.fn(async (args) => { calls.push(args?.target?.document?.id); return { degreeOfSuccess: 2 }; }) }));
  return {
    type: "strike", ready: true, label, slug: label, totalModifier: 7, reach, variants, calls, traits: [],
    item: { slug: label, system: ranged ? { category: "martial", group: "bow", range: { increment: reach * 5 } } : { category: "unarmed" }, isMelee: !ranged, isRanged: ranged },
  };
}

function world(ant, strikeObj, { featSlug }) {
  const moverTok = { id: "t-pc", x: 0, y: 0, width: 1, height: 1 };
  const mover = {
    id: "c1", tokenId: "t-pc", isDefeated: false, token: moverTok,
    getFlag: (m, k) => (m === MODULE_ID && k === "agentControlled" ? false : undefined),
    flags: { [TRACKER_NAMESPACE]: { log: [{ msgId: "m1" }] } },
    actor: { system: { actions: [strikeObj] }, itemTypes: { effect: [{ slug: "stance-monastic-archer-stance", name: "Stance: Monastic Archer Stance" }] }, items: [], rollOptions: { all: { "stance:monastic-archer-stance": true } }, getRollData: () => ({}) },
  };
  const combat = {
    id: "k1", round: 2, started: true, scene: { id: "s1", grid: { size: G, distance: 5 }, tokens: [moverTok, ...ant.tokens], walls: { contents: [] } },
    combatant: mover, combatants: { find: (fn) => [mover, ant.combatant].find(fn), get: (id) => [mover, ant.combatant].find((c) => c.id === id), contents: [mover, ant.combatant] },
  };
  const targets = new Set([{ id: ant.tokens[0].id, document: { id: ant.tokens[0].id } }]);
  const game = { user: { id: "u1", targets }, combats: { contents: [combat], get: () => combat } };
  return { mover, combat, game };
}
const card = (slug) => ({ id: "m1", author: { id: "u1" }, speaker: { scene: "s1", token: "t-pc" }, flags: { pf2e: { origin: { type: "feat", rollOptions: [`origin:item:slug:${slug}`] } } } });
const deps = (w, over = {}) => ({
  game: w.game, log: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() }, notify: vi.fn(), sleepFn: vi.fn(async () => {}), isModuleCombat: () => true, areHostile: () => true,
  chebyshevSquares, actionReachSquares, withDialogsSuppressed: async (_g, fn) => fn(),
  rollStrikeDamage: vi.fn(async (_s, { target, outcome }) => ({ total: 6, outcome, target })), postDamage: vi.fn(async () => {}),
  wouldDefeat: () => false, wouldDefeatHeld: () => false, isFlourish: () => false, pickTargets: vi.fn(async (_e, d) => d), announceTargets: vi.fn(async () => {}), applyBleed: vi.fn(async () => {}),
  ...over,
});

describe("rollTargetToken (pure)", () => {
  const from = { id: "pc", x: 0, y: 0, width: 1, height: 1 };
  const opts = { squares: 6, gridSize: G, measure: chebyshevSquares };
  it("a non-troop target in reach: its own token; out of reach: its own token too (the caller's old behaviour)", () => {
    const ogre = plainCombatant("ogre", 3, 0);
    expect(rollTargetToken(from, ogre, opts)).toBe(ogre.token);
    expect(rollTargetToken(from, plainCombatant("far", 20, 0), opts)).not.toBeNull();
  });
  it("a troop: the nearest in-reach segment; none in reach: the primary's token", () => {
    const ant = troopCombatant("ant", [[8, 0], [6, 0]]);
    expect(rollTargetToken(from, ant.combatant, opts).id).toBe("t-ant-1");
    expect(rollTargetToken(from, troopCombatant("far", [[9, 0], [10, 0]]).combatant, opts).id).toBe("t-far-0");
  });
  it("no from token: the target's own token", () => {
    const ant = troopCombatant("ant", [[8, 0], [6, 0]]);
    expect(rollTargetToken(null, ant.combatant, opts)).toBe(ant.combatant.token);
  });
});

for (const [shape, arrange] of SHAPES) {
  describe(`Flurry of Blows against a troop, ${shape}`, () => {
    it("the primary is 6 squares away, a later segment adjacent: the Strikes are found and both roll against the adjacent segment", async () => {
      const ant = arrange(troopCombatant("ant", [[6, 0], [1, 0]]));
      const st = strike({ reach: 1 });
      const w = world(ant, st, { featSlug: "flurry-of-blows" });
      const d = deps(w);
      await onFlurryCard(card("flurry-of-blows"), d);
      expect(d.notify).not.toHaveBeenCalled();
      expect(st.calls).toEqual(["t-ant-1", "t-ant-1"]);
      for (const c of d.rollStrikeDamage.mock.calls) expect(c[1].target.document.id).toBe("t-ant-1");
    });
  });
  describe(`Triangle Shot against a troop, ${shape}`, () => {
    it("the primary is 8 squares away (out of a 6-square bow), a later segment 6: the bow is found and the three Strikes roll against the later segment", async () => {
      const ant = arrange(troopCombatant("ant", [[8, 0], [6, 0]]));
      const st = strike({ reach: 6, ranged: true, label: "shortbow" });
      const w = world(ant, st, { featSlug: "triangle-shot" });
      const d = deps(w);
      await onTriangleShotCard(card("triangle-shot"), d);
      expect(d.notify.mock.calls).toEqual([]);
      expect(st.calls.length).toBeGreaterThan(0);
      for (const id of st.calls) expect(id).toBe("t-ant-1");
    });
  });
}

describe("source pins for the sites a whole movement/combat harness is needed for", () => {
  const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("Defensive Advance measures the Strike's reach from the move's end to the nearest segment and rolls against it", () => {
    const src = read("defensive-advance.mjs");
    expect(src).toMatch(/const targetToken = rollTargetToken\(endPosition, target, \{ squares: d\.actionReachSquares\(strike, gridDistanceFt\)/);
    expect(src).toMatch(/const targetRef = \{ document: targetToken \};/);
    expect(src).not.toMatch(/const targetRef = \{ document: target\.token \};/);
  });
});

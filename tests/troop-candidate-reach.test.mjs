// #4435: the Strike candidates a troop is offered (and offered AGAINST) measure reach, range and line of sight from the nearest segment on each end. Integration: the real
// getPendingAgentTurn through the real candidate builders, with the real Giant Ant Army data and both live token shapes. The verifier's repro: an Ogre adjacent ONLY to a later segment.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

const clawOf = () => ({ type: "strike", ready: true, slug: "claw", label: "Claw", traits: [], variants: [{}], item: { slug: "claw", isRanged: false, system: {} } });
const wall = (gx, gyLo, gyHi) => ({ move: 20, door: 0, ds: 0, c: [gx * G, gyLo * G, gx * G, gyHi * G] });
const turnFlags = (c) => { const flags = { agentControlled: true }; c.getFlag = vi.fn((_m, k) => flags[k]); };
function withClaw(c) {
  const actors = c.actors ?? [c.actor];
  actors.forEach((a) => { a.system.actions = [clawOf()]; });
}
function build({ attacker, target, walls = [], troopAttacker = null }) {
  const combat = makeCombat([attacker, target], [attacker.token, target.token, ...(troopAttacker?.tokens ?? [])], { walls });
  combat.combatant = attacker;
  combat.getFlag = (_m, k) => ({ dungeonSlot: "slot-1" })[k];
  return combat;
}
/** The live #3047 shape: combatant.tokens holds ONE entry, the others only through actor.otherSegments (with their own tokens). */
function oneEntryShape(ant) {
  ant.actors.forEach((a, i) => { a.token = ant.tokens[i]; });
  Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0]], configurable: true });
}
beforeEach(() => stubGlobals());

describe("a troop attacker (#4435)", () => {
  for (const [shape, arrange] of [["every segment on combatant.tokens", () => {}], ["combatant.tokens holding ONE entry (live #3047)", oneEntryShape]]) {
    describe(shape, () => {
      it("an Ogre adjacent ONLY to a later segment is offered the Strike (the verifier's repro), at distance 1", async () => {
        const ant = troopCombatant("ant", [[0, 0], [5, 0]]);
        arrange(ant);
        withClaw(ant); turnFlags(ant.combatant);
        const ogre = plainCombatant("ogre", 7, 0, { disposition: 1 });
        const turn = await getPendingAgentTurn(build({ attacker: ant.combatant, target: ogre, troopAttacker: ant }));
        expect(turn.candidates.map((c) => c.id)).toContain("strike:claw:ogre");
        expect(turn.context.opponents.find((o) => o.id === "ogre")).toMatchObject({ distanceSquares: 1, hasLineOfSight: true });
      });
      it("an Ogre adjacent to the PRIMARY segment is still offered (unchanged)", async () => {
        const ant = troopCombatant("ant", [[0, 0], [5, 0]]);
        arrange(ant);
        withClaw(ant); turnFlags(ant.combatant);
        const ogre = plainCombatant("ogre", 2, 0, { disposition: 1 });
        const turn = await getPendingAgentTurn(build({ attacker: ant.combatant, target: ogre, troopAttacker: ant }));
        expect(turn.candidates.map((c) => c.id)).toContain("strike:claw:ogre");
      });
      it("an Ogre out of reach of EVERY segment is not offered", async () => {
        const ant = troopCombatant("ant", [[0, 0], [5, 0]]);
        arrange(ant);
        withClaw(ant); turnFlags(ant.combatant);
        const ogre = plainCombatant("ogre", 12, 0, { disposition: 1 });
        const turn = await getPendingAgentTurn(build({ attacker: ant.combatant, target: ogre, troopAttacker: ant }));
        expect(turn.candidates.map((c) => c.id)).not.toContain("strike:claw:ogre");
      });
      it("a wall between the near segment and the Ogre: not offered (line of sight is per segment too)", async () => {
        const ant = troopCombatant("ant", [[0, 0], [5, 0]]);
        arrange(ant);
        withClaw(ant); turnFlags(ant.combatant);
        const ogre = plainCombatant("ogre", 7, 0, { disposition: 1 });
        const combat = build({ attacker: ant.combatant, target: ogre, troopAttacker: ant, walls: [wall(7, 0, 2)] });
        const turn = await getPendingAgentTurn(combat);
        expect(turn.candidates.map((c) => c.id)).not.toContain("strike:claw:ogre");
        expect(turn.context.opponents.find((o) => o.id === "ogre").hasLineOfSight).toBe(false);
      });
    });
  }
});

describe("a RANGED Strike of a troop (#4435)", () => {
  const bowOf = () => ({ type: "strike", ready: true, slug: "javelin", label: "Javelin", traits: [], variants: [{}], item: { slug: "javelin", isRanged: true, system: { range: { increment: 30 } } } });
  it("the primary is OUT of range (9 squares) and a later segment is IN range (2 squares): offered, at the nearer distance", async () => {
    const ant = troopCombatant("ant", [[0, 0], [8, 0]]);
    ant.actors.forEach((a) => { a.system.actions = [bowOf()]; });
    turnFlags(ant.combatant);
    const ogre = plainCombatant("ogre", 11, 0, { disposition: 1 }); // seg0 cells 0-1: 10 away (>6); seg1 cells 8-9: 2 away
    const turn = await getPendingAgentTurn(build({ attacker: ant.combatant, target: ogre, troopAttacker: ant }));
    expect(turn.candidates.map((c) => c.id)).toContain("strike:javelin:ogre");
    expect(turn.context.opponents.find((o) => o.id === "ogre").distanceSquares).toBe(2);
  });
  it("out of range of every segment: not offered", async () => {
    const ant = troopCombatant("ant", [[0, 0], [8, 0]]);
    ant.actors.forEach((a) => { a.system.actions = [bowOf()]; });
    turnFlags(ant.combatant);
    const ogre = plainCombatant("ogre", 20, 0, { disposition: 1 });
    const turn = await getPendingAgentTurn(build({ attacker: ant.combatant, target: ogre, troopAttacker: ant }));
    expect(turn.candidates.map((c) => c.id)).not.toContain("strike:javelin:ogre");
  });
});

describe("a troop TARGET (#4435)", () => {
  it("a plain attacker is offered the Strike against a troop whose later segment is adjacent", async () => {
    const goblin = plainCombatant("goblin", 0, 0, { disposition: -1 });
    withClaw({ actor: goblin.actor }); turnFlags(goblin);
    const ant = troopCombatant("ant", [[9, 0], [1, 0]], { disposition: 1 });
    const turn = await getPendingAgentTurn(build({ attacker: goblin, target: ant.combatant, troopAttacker: ant }));
    expect(turn.candidates.map((c) => c.id)).toContain("strike:claw:ant");
    expect(turn.context.opponents.find((o) => o.id === "ant").distanceSquares).toBe(1);
  });
});

describe("no combatant.token measurement is left in the agent-turn candidate gates (#4435)", () => {
  const src = readFileSync(new URL("../scripts/combat-agent-turn.mjs", import.meta.url), "utf8");
  it("every `chebyshevSquares(combatant.token, ...)` comparison of the agent turn goes through the nearest-segment measure", () => {
    expect(src.match(/chebyshevSquares\(combatant\.token,/g) ?? []).toEqual([]);
  });
  it("the line-of-sight read of the opponents is per segment", () => {
    expect(src).toMatch(/anySegmentSees\(/);
  });
});

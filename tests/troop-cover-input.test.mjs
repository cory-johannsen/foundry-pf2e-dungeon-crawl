import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { coverInputFor, withCoverBonus } from "../scripts/dungeon-combat.mjs";
import { coverBetween } from "../scripts/cover-calc.mjs";
import { segmentViews } from "../scripts/troop-segments.mjs";
import { troopCombatant, plainCombatant, makeCombat, makeToken, makeActor, stubGlobals, G } from "./helpers/troop-fixture.mjs";

// #2530: pack text: "You can measure flanking, cover, and the like using the center of any segment." The attacker (the
// measuring creature) may use any segment of a troop on either side, so the pair giving the LEAST cover is used (owner
// decision relayed by the dispatcher; COVER_PICK in troop-cover.mjs is the one-line switch to the "best cover" reading).
// Real path: coverInputFor (the input every cover roll and the AI's cover read go through) and withCoverBonus.

beforeEach(() => {
  stubGlobals();
  globalThis.fromUuid = vi.fn(async () => ({ toObject: () => ({ _id: "I9lfZUiCwMiGogVi", name: "Effect: Cover", type: "effect", system: { rules: [{ key: "ChoiceSet", flag: "cover", choices: [] }, { key: "FlatModifier", selector: "ac" }] } }) }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const pcCombatant = (id, gx, gy) => plainCombatant(id, gx, gy, { disposition: 1 });
const bonusOf = (input) => coverBetween(input).bonus;

/** attacker at (0,0); a two-segment troop at (6,0) [A, the combatant's own token] and (6,4) [B]; a blocker creature at (3,0) on the line to A only. */
function scene({ walls = [] } = {}) {
  const attacker = pcCombatant("pc", 0, 0);
  const ant = troopCombatant("ant", [[6, 0], [6, 4]]);
  const blocker = plainCombatant("blk", 3, 0);
  const combat = makeCombat([attacker, ant.combatant, blocker], [attacker.token, ...ant.tokens, blocker.token], { walls });
  return { combat, attacker, ant, blocker };
}

describe("coverInputFor: non-troop pair is unchanged", () => {
  it("returns exactly the old input shape", () => {
    const attacker = pcCombatant("pc", 0, 0);
    const target = plainCombatant("t", 4, 0);
    const mid = plainCombatant("mid", 2, 0);
    const combat = makeCombat([attacker, target, mid], [attacker.token, target.token, mid.token]);
    const input = coverInputFor(combat, attacker, target);
    expect(input).toEqual({
      attacker: { gx: 0, gy: 0, id: "t-pc", size: "med" },
      target: { gx: 4, gy: 0, id: "t-t", size: "med" },
      creatures: [{ gx: 2, gy: 0, id: "t-mid", size: "med", cells: [{ gx: 2, gy: 0 }] }],
      coverCells: expect.any(Array),
      targetEffectLevel: null,
      lineBlocked: false,
    });
  });
  it("a pseudo attacker { token } works against a plain target and against a troop", () => {
    const origin = makeToken("__area-origin__", 0, 0, null);
    const target = plainCombatant("t", 4, 0);
    const combat = makeCombat([target], [target.token]);
    expect(coverInputFor(combat, { token: origin }, target).attacker).toMatchObject({ gx: 0, gy: 0 });
    const { combat: c2, ant } = scene();
    expect(() => coverInputFor(c2, { token: origin }, ant.combatant)).not.toThrow();
  });
});

describe("coverInputFor: a troop target", () => {
  it("uses the segment with the least cover (B), not the combatant's own token (A, behind a blocker)", () => {
    const { combat, attacker, ant } = scene();
    const input = coverInputFor(combat, attacker, ant.combatant);
    expect(input.target).toMatchObject({ id: "t-ant-1", gx: 6, gy: 4 });
    expect(bonusOf(input)).toBe(0);
  });
  it("the creatures list holds none of the troop's segment tokens", () => {
    const { combat, attacker, ant } = scene();
    const ids = coverInputFor(combat, attacker, ant.combatant).creatures.map((c) => c.id);
    expect(ids).toEqual(["t-blk"]);
    expect(ids).not.toContain("t-ant-0");
    expect(ids).not.toContain("t-ant-1");
  });
  it("a troop's other segment is never cover to itself (a segment between attacker and the other segment)", () => {
    const attacker = pcCombatant("pc", 0, 0);
    const ant = troopCombatant("ant", [[2, 0], [4, 0]]); // segment 0 sits on the line to segment 1
    const combat = makeCombat([attacker, ant.combatant], [attacker.token, ...ant.tokens]);
    const input = coverInputFor(combat, attacker, ant.combatant);
    expect(input.creatures).toEqual([]);
    expect(bonusOf(input)).toBe(0);
  });
  it("a caught segment view is measured as that segment only (a save's cover)", () => {
    const { combat, attacker, ant } = scene();
    const [viewA, viewB] = segmentViews(ant.combatant);
    expect(coverInputFor(combat, attacker, viewA).target.id).toBe("t-ant-0");
    expect(coverInputFor(combat, attacker, viewA).creatures.map((c) => c.id)).toEqual(["t-blk"]); // the troop's other segment is not cover
    expect(bonusOf(coverInputFor(combat, attacker, viewA))).toBe(1);
    expect(coverInputFor(combat, attacker, viewB).target.id).toBe("t-ant-1");
  });
  it("a segment with a blocked line is not picked while another has a clear line", () => {
    const wall = { move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0, c: [4 * G, 3 * G, 8 * G, 3 * G] }; // between rows 2 and 3: blocks the path to B
    const { combat, attacker, ant } = scene({ walls: [wall] });
    const input = coverInputFor(combat, attacker, ant.combatant);
    expect(input.lineBlocked).toBe(false);
    expect(input.target.id).toBe("t-ant-0");
  });
  it("every segment blocked: lineBlocked is reported", () => {
    const wall = { move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0, c: [5 * G, -5 * G, 5 * G, 10 * G] };
    const { combat, attacker, ant } = scene({ walls: [wall] });
    expect(coverInputFor(combat, attacker, ant.combatant).lineBlocked).toBe(true);
  });
});

describe("coverInputFor: a troop attacker", () => {
  it("picks the attacking segment with the least cover and excludes its own segments from creatures", () => {
    const ant = troopCombatant("ant", [[0, 0], [0, 4]]); // own token (0,0); the blocker sits on the line from it
    const target = pcCombatant("pc", 6, 0);
    const blocker = plainCombatant("blk", 3, 0);
    const combat = makeCombat([ant.combatant, target, blocker], [...ant.tokens, target.token, blocker.token]);
    const input = coverInputFor(combat, ant.combatant, target);
    expect(input.attacker).toMatchObject({ id: "t-ant-1", gx: 0, gy: 4 });
    expect(input.creatures.map((c) => c.id)).toEqual(["t-blk"]);
  });
  it("a defeated troop-mate token set is read from the live combatants, not from segments", () => {
    const ant = troopCombatant("ant", [[0, 0], [0, 4]]);
    const target = pcCombatant("pc", 6, 0);
    const dead = plainCombatant("dead", 3, 0, { defeated: true });
    const combat = makeCombat([ant.combatant, target, dead], [...ant.tokens, target.token, dead.token]);
    expect(coverInputFor(combat, ant.combatant, target).creatures).toEqual([]);
  });
});

describe("withCoverBonus end to end (the real cover roll path)", () => {
  it("an attack against a troop whose own token is behind a blocker gets no cover (another segment is open)", async () => {
    const { combat, attacker, ant } = scene();
    await withCoverBonus(combat, attacker, ant.combatant, async () => "ok");
    expect(ant.combatant.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("with every segment behind a blocker the effect is applied", async () => {
    const attacker = pcCombatant("pc", 0, 0);
    const ant = troopCombatant("ant", [[6, 0], [6, 2]]);
    const b1 = plainCombatant("b1", 3, 0);
    const b2 = plainCombatant("b2", 3, 1);
    const combat = makeCombat([attacker, ant.combatant, b1, b2], [attacker.token, ...ant.tokens, b1.token, b2.token]);
    await withCoverBonus(combat, attacker, ant.combatant, async () => "ok");
    expect(ant.combatant.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
});

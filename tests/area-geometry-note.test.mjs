import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { describeAreaGeometry, geometryLines, cellLabel } from "../scripts/area-geometry-note.mjs";
import { creaturesInEmanation, creaturesInShapeAt, measuresOf, areaDistanceSquares } from "../scripts/combat-leaves-2.mjs";
import { hasLineOfSight } from "../scripts/combat-leaves.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

// #4190: the pure note builder. Live troop shape (own token repeated in `tokens`) beside plain tokens; the real finders feed it.
beforeEach(() => { stubGlobals(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

const deps = { measure: areaDistanceSquares, measuresOf, los: hasLineOfSight };
const centre = (gx, gy) => ({ x: gx * G, y: gy * G, width: 1, height: 1 });
const burstOf = (combat, c, feet, extra = {}) => {
  const caught = creaturesInShapeAt(combat, c, { feet, shape: "burst" });
  return { area: { kind: "burst", feet, name: "Eclipse Burst", centre: c, placedBy: "ai", ...extra }, caught };
};

describe("cellLabel", () => {
  it("columns are letters, rows count from 1", () => {
    expect(cellLabel({ gx: 0, gy: 0 })).toBe("A1");
    expect(cellLabel({ gx: 1, gy: 6 })).toBe("B7");
    expect(cellLabel({ gx: 26, gy: 0 })).toBe("AA1");
  });
});

describe("describeAreaGeometry: a burst against a troop", () => {
  it("heading states centre, radius and who placed it once; a caught segment and a far hero each get a row", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [8, 0]]);
    const caster = troopCombatant("cast", [[0, 20], [2, 20]]);
    const hero = plainCombatant("hero", 20, 0, { name: "Hero" });
    const combat = makeCombat([ant.combatant, hero, caster.combatant], [...ant.tokens, hero.token, ...caster.tokens]);
    const { area, caught } = burstOf(combat, centre(1, 4), 20, { user: caster.combatant });
    const lines = describeAreaGeometry(combat, area, caught, deps);
    expect(lines[0]).toBe("Eclipse Burst: centre B5, 20 ft burst, placed by the AI.");
    expect(lines.filter((l) => l.includes("placed by"))).toHaveLength(1);
    expect(lines.some((l) => /^Giant Ant Army: cell B5 to segment \d of 3 at \d+ ft \(any part in the area, reach 20 ft\): caught\.$/.test(l))).toBe(true);
    expect(lines.some((l) => /^Hero: cell B5 at \d+ ft \(any part in the area, reach 20 ft\): out of range by \d+ ft\.$/.test(l))).toBe(true);
  });
  it("a troop target only (a plain caster): the troop is listed, a plain far hero is not", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0]]);
    const hero = plainCombatant("hero", 20, 0, { name: "Hero" });
    const combat = makeCombat([ant.combatant, hero], [...ant.tokens, hero.token]);
    const { area, caught } = burstOf(combat, centre(1, 6), 20);
    const lines = describeAreaGeometry(combat, area, caught, deps);
    expect(lines.some((l) => l.startsWith("Hero"))).toBe(false);
    expect(lines.some((l) => l.startsWith("Giant Ant Army"))).toBe(true);
  });
  it("a caster's own token is named as the placer", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0]]);
    const combat = makeCombat([ant.combatant], ant.tokens);
    const { area, caught } = burstOf(combat, centre(0, 0), 10, { placedBy: "caster" });
    expect(describeAreaGeometry(combat, area, caught, deps)[0]).toBe("Eclipse Burst: centre A1, 10 ft burst, placed on the caster's token.");
  });
  it("a hero behind a wall is 'blocked line', not 'out of range'", () => {
    const ant = troopCombatant("ant", [[0, 8], [2, 8]]);
    const hero = plainCombatant("hero", 6, 0, { name: "Hero" });
    const wall = { c: [3 * G, -2 * G, 3 * G, 3 * G], move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0 };
    const combat = makeCombat([ant.combatant, hero], [...ant.tokens, hero.token], { walls: [wall] });
    const area = { kind: "burst", feet: 40, name: "Eclipse Burst", centre: centre(0, 0), placedBy: "ai", user: ant.combatant };
    const lines = describeAreaGeometry(combat, area, [], deps);
    expect(lines.some((l) => l.startsWith("Hero:") && l.endsWith("blocked line."))).toBe(true);
    expect(lines.some((l) => l.startsWith("Hero:") && l.includes("out of range"))).toBe(false);
  });
});

describe("describeAreaGeometry: an emanation", () => {
  it("a troop user: the row names the measuring segment of the user", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    const pc = plainCombatant("pc", 7, 0, { name: "Hero" });
    const combat = makeCombat([ant.combatant, pc], [...ant.tokens, pc.token]);
    const caught = creaturesInEmanation(combat, ant.combatant, { area: { distanceFeet: 10 }, subjectFilter: null });
    const lines = describeAreaGeometry(combat, { kind: "emanation", feet: 10, name: "Wind Strike", user: ant.combatant }, caught, deps);
    expect(lines).toEqual([
      "Wind Strike: 10 ft emanation from Giant Ant Army.",
      "Hero: nearest segment 3 of 3 of Giant Ant Army at 10 ft (any part in the area, reach 10 ft): caught.",
    ]);
  });
  it("a segment half inside is 'half inside, segment rule' and is not caught", () => {
    const me = plainCombatant("me", 0, 0, { name: "Caster" });
    const ant = troopCombatant("ant", [[4, 0], [12, 0]]);
    const combat = makeCombat([me, ant.combatant], [me.token, ...ant.tokens]);
    const caught = creaturesInEmanation(combat, me, { area: { distanceFeet: 20 }, subjectFilter: null });
    expect(caught).toEqual([]);
    const lines = describeAreaGeometry(combat, { kind: "emanation", feet: 20, name: "Wind Strike", user: me }, caught, deps);
    expect(lines.some((l) => l.includes("segment 1 of 2") && l.endsWith("half inside, segment rule."))).toBe(true);
  });
  it("a far hero beside a troop caster is listed with the nearest pair and 'out of range by N ft'", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0]]);
    const hero = plainCombatant("hero", 12, 0, { name: "Hero" });
    const combat = makeCombat([ant.combatant, hero], [...ant.tokens, hero.token]);
    const lines = describeAreaGeometry(combat, { kind: "emanation", feet: 10, name: "Wind Strike", user: ant.combatant }, [], deps);
    expect(lines[1]).toBe("Hero: nearest segment 2 of 2 of Giant Ant Army at 45 ft (any part in the area, reach 10 ft): out of range by 35 ft.");
  });
});

describe("added late, after the implementation (mutants M1 and M17 survived)", () => {
  it("a caught enemy within reach of two segments names the NEAREST one", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    const pc = plainCombatant("pc", 3, 2, { name: "Hero" });
    const combat = makeCombat([ant.combatant, pc], [...ant.tokens, pc.token]);
    const caught = creaturesInEmanation(combat, ant.combatant, { area: { distanceFeet: 30 }, subjectFilter: null });
    expect(measuresOf(caught).get(caught[0])).toMatchObject({ fromLabel: "segment 2 of 3 of Giant Ant Army", feet: 5 });
  });
  it("a hero exactly at the reach behind a wall is 'blocked line' (the reach itself is in range)", () => {
    const ant = troopCombatant("ant", [[0, 8], [2, 8]]);
    const hero = plainCombatant("hero", 6, 0, { name: "Hero" });
    const wall = { c: [3 * G, -2 * G, 3 * G, 3 * G], move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0 };
    const combat = makeCombat([ant.combatant, hero], [...ant.tokens, hero.token], { walls: [wall] });
    const lines = describeAreaGeometry(combat, { kind: "burst", feet: 30, name: "E", centre: centre(0, 0), placedBy: "ai", user: ant.combatant }, [], deps);
    expect(lines.some((l) => l.startsWith("Hero:") && l.endsWith("blocked line."))).toBe(true);
  });
});

describe("describeAreaGeometry: no troop, caps, safety", () => {
  it("no troop on either side: nothing", () => {
    const me = plainCombatant("me", 0, 0);
    const a = plainCombatant("a", 2, 0);
    const combat = makeCombat([me, a], [me.token, a.token]);
    const caught = creaturesInEmanation(combat, me, { area: { distanceFeet: 10 }, subjectFilter: null });
    expect(describeAreaGeometry(combat, { kind: "emanation", feet: 10, name: "X", user: me }, caught, deps)).toEqual([]);
    expect(describeAreaGeometry(combat, burstOf(combat, centre(0, 0), 10).area, [a], deps)).toEqual([]);
  });
  it("13 touched combatants: the heading, 12 rows and '+1 more'", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0]]);
    const heroes = Array.from({ length: 13 }, (_v, i) => plainCombatant(`h${i}`, 3 + i, 8, { name: `H${i}` }));
    const combat = makeCombat([ant.combatant, ...heroes], [...ant.tokens, ...heroes.map((h) => h.token)]);
    const lines = describeAreaGeometry(combat, { kind: "emanation", feet: 10, name: "Wind Strike", user: ant.combatant }, [], deps);
    expect(lines).toHaveLength(14);
    expect(lines[13]).toBe("+1 more");
  });
  it("a defeated combatant and an excluded id are not listed", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0]]);
    const dead = plainCombatant("dead", 3, 0, { defeated: true });
    const skip = plainCombatant("skip", 3, 2, { name: "Skip" });
    const combat = makeCombat([ant.combatant, dead, skip], [...ant.tokens, dead.token, skip.token]);
    const lines = describeAreaGeometry(combat, { kind: "emanation", feet: 10, name: "W", user: ant.combatant, exclude: ["skip"] }, [], deps);
    expect(lines).toEqual([]);
    const live = plainCombatant("live", 3, 4, { name: "Live" });
    const lines2 = describeAreaGeometry(makeCombat([ant.combatant, dead, skip, live], [...ant.tokens, dead.token, skip.token, live.token]), { kind: "emanation", feet: 10, name: "W", user: ant.combatant, exclude: ["skip"] }, [], deps);
    expect(lines2).toHaveLength(2);
    expect(lines2[1].startsWith("Live:")).toBe(true);
  });
  it("geometryLines swallows a throwing dependency: no lines, no throw", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0]]);
    const hero = plainCombatant("hero", 6, 0);
    const combat = makeCombat([ant.combatant, hero], [...ant.tokens, hero.token]);
    const boom = { ...deps, measure: () => { throw new Error("boom"); } };
    expect(geometryLines(combat, { kind: "emanation", feet: 10, name: "W", user: ant.combatant }, [], boom)).toEqual([]);
    expect(geometryLines(null, null, null, null)).toEqual([]);
  });
});

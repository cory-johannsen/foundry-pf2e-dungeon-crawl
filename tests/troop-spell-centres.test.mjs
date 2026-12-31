// #4486 (refs #4441): spells an AI casts at a troop are centred, and aimed, on the NEAREST in-range, seen segment, not the primary segment's token. Layout: primary 14 cells away, a later segment 10 (spell range
// 60 ft = 12 squares); the segments' synthetic actors share the base actor id, so a centre is keyed by the segment TOKEN id. Both live token shapes (`combatant.tokens` holds every segment; holds ONE entry with the
// rest via `actor.otherSegments`, #3047). Real Giant Ant Army pack actor through the troop fixture; the real chebyshevSquares / hasLineOfSight.
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { areaSpellCenters } from "../scripts/combat-leaves-4.mjs";
import { buildAreaSpellCandidates } from "../scripts/agent-candidates.mjs";
import { saveAreaFor, spellTargetToken } from "../scripts/combat-leaves-2.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

beforeEach(() => stubGlobals());
const oneEntry = (ant) => {
  ant.actors.forEach((a, i) => { a.token = ant.tokens[i]; });
  Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0]], configurable: true });
  return ant;
};
const SHAPES = [["tokens holds every segment", (a) => a], ["tokens holds ONE entry (otherSegments)", oneEntry]];
const burst = (feet) => ({ system: { range: { value: feet }, area: { type: "burst", value: 10 } } });
const wall = (gx, gyLo, gyHi) => ({ move: 20, door: 0, ds: 0, c: [gx * G, gyLo * G, gx * G, gyHi * G] });

describe("areaSpellCenters: an area spell with a 60 ft range against a troop", () => {
  for (const [shape, arrange] of SHAPES) {
    it(`${shape}: centred on the later (in-range) segment, keyed by its token id`, () => {
      const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
      const ant = arrange(troopCombatant("ant", [[14, 0], [10, 0]], { disposition: 1 }));
      const combat = makeCombat([caster, ant.combatant], [caster.token, ...ant.tokens]);
      const centers = areaSpellCenters(combat, caster, burst("60 feet"), [ant.combatant], 5, G);
      expect(centers).toHaveLength(1);
      expect(centers[0]).toMatchObject({ centerType: "opponent", centerId: "ant", centerTokenId: "t-ant-1" });
      expect(centers[0].originToken.id).toBe("t-ant-1");
    });
    it(`${shape}: every segment beyond the range: no centre (the baseline; the old code centred on the primary anyway)`, () => {
      const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
      const ant = arrange(troopCombatant("ant", [[14, 0], [14, 4]], { disposition: 1 }));
      const combat = makeCombat([caster, ant.combatant], [caster.token, ...ant.tokens]);
      expect(areaSpellCenters(combat, caster, burst("60 feet"), [ant.combatant], 5, G)).toEqual([]);
    });
  }
  it("a range the module cannot read (null): no range cap, still the nearest seen segment", () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    const ant = troopCombatant("ant", [[30, 0], [20, 0]], { disposition: 1 });
    const combat = makeCombat([caster, ant.combatant], [caster.token, ...ant.tokens]);
    expect(areaSpellCenters(combat, caster, { system: { range: { value: "" } } }, [ant.combatant], 5, G)[0].originToken.id).toBe("t-ant-1");
  });
  it("the nearer segment is walled off: the centre is the seen one", () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    const ant = troopCombatant("ant", [[14, 0], [10, 0], [11, 6]], { disposition: 1 });
    const combat = makeCombat([caster, ant.combatant], [caster.token, ...ant.tokens], { walls: [wall(5, -1, 2)] });
    expect(areaSpellCenters(combat, caster, burst("60 feet"), [ant.combatant], 5, G).map((c) => c.originToken.id)).toEqual(["t-ant-2"]);
  });
  it("a non-troop foe in range: its own token; out of range: no centre", () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    const near = plainCombatant("near", 6, 0, { disposition: 1 });
    const far = plainCombatant("far", 20, 0, { disposition: 1 });
    const combat = makeCombat([caster, near, far], [caster.token, near.token, far.token]);
    const centers = areaSpellCenters(combat, caster, burst("60 feet"), [near, far], 5, G);
    expect(centers.map((c) => c.centerId)).toEqual(["near"]);
    expect(centers[0].originToken).toBe(near.token);
  });
});

describe("what the AI does when a foe has NO centre (every segment, or the plain foe, out of range)", () => {
  it("a plain foe IN range keeps its centre, one OUT of range gets none, and with no centre there is no area candidate (the chooser falls to its other options, as it does today when no placement catches anyone)", () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    const near = plainCombatant("near", 6, 0, { disposition: 1 });
    const far = plainCombatant("far", 20, 0, { disposition: 1 });
    const combat = makeCombat([caster, near, far], [caster.token, near.token, far.token]);
    const centers = areaSpellCenters(combat, caster, burst("60 feet"), [near, far], 5, G);
    expect(centers.map((c) => c.centerId)).toEqual(["near"]);
    const farOnly = areaSpellCenters(combat, caster, burst("60 feet"), [far], 5, G);
    expect(farOnly).toEqual([]);
    const spell = { id: "s", slug: "burst", label: "Burst", cost: 2, save: "reflex", basic: true, entryId: "e", placements: farOnly.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: [{ id: c.centerId, name: c.centerId }], affectedAllies: [] })) };
    expect(buildAreaSpellCandidates({ readyAreaSpells: [spell], actionsRemaining: 3 })).toEqual([]);
  });
});

describe("saveAreaFor reads the placement's centre TOKEN, so the save's cover origin matches the burst", () => {
  it("a centerTokenId names the later segment's cell; with none, the primary's (as before)", () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    const ant = troopCombatant("ant", [[14, 0], [10, 0]], { disposition: 1 });
    const combat = makeCombat([caster, ant.combatant], [caster.token, ...ant.tokens]);
    const primary = saveAreaFor(combat, caster, "burst", { centerType: "opponent", centerId: "ant" });
    const later = saveAreaFor(combat, caster, "burst", { centerType: "opponent", centerId: "ant", centerTokenId: "t-ant-1" });
    expect(primary.origin).not.toEqual(later.origin);
    expect(later.origin).toEqual(saveAreaFor(combat, caster, "burst", { centerType: "opponent", centerId: "ant", centerTokenId: "t-ant-1" }).origin);
    expect(saveAreaFor(combat, caster, "burst", { centerType: "opponent", centerId: "ant", centerTokenId: "nope" }).origin).toEqual(primary.origin);
  });
});

describe("spellTargetToken: the segment a single-target spell (Spellstrike's cast, a save or attack spell) is aimed at", () => {
  for (const [shape, arrange] of SHAPES) {
    it(`${shape}: the nearest seen segment, not the primary`, () => {
      const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
      const ant = arrange(troopCombatant("ant", [[14, 0], [2, 0]], { disposition: 1 }));
      const combat = makeCombat([caster, ant.combatant], [caster.token, ...ant.tokens]);
      expect(spellTargetToken(combat, caster.token, ant.combatant).id).toBe("t-ant-1");
    });
  }
  it("the nearest segment is walled off: the nearest SEEN one", () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    const ant = troopCombatant("ant", [[14, 0], [10, 0], [11, 6]], { disposition: 1 });
    const combat = makeCombat([caster, ant.combatant], [caster.token, ...ant.tokens], { walls: [wall(5, -1, 2)] });
    expect(spellTargetToken(combat, caster.token, ant.combatant).id).toBe("t-ant-2");
  });
  it("a non-troop target: its own token", () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    const ogre = plainCombatant("ogre", 4, 0, { disposition: 1 });
    const combat = makeCombat([caster, ogre], [caster.token, ogre.token]);
    expect(spellTargetToken(combat, caster.token, ogre)).toBe(ogre.token);
  });
});

describe("source pins (the agent turn and the cast executors need a whole combat)", () => {
  const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("the three area-spell centre sites use areaSpellCenters, none passes the primary token", () => {
    const src = read("combat-agent-turn.mjs");
    expect(src.match(/areaSpellCenters\(combat, combatant, spell, rawOpponents, gridDistanceFt, gridSize\)/g)).toHaveLength(3);
    expect(src).not.toMatch(/originToken: o\.token/);
  });
  it("the candidates and the loop carry centerTokenId", () => {
    expect(read("agent-candidates.mjs").match(/centerTokenId: best\.centerTokenId/g)?.length).toBeGreaterThanOrEqual(3);
    expect(read("combat-agent-loop.mjs").match(/centerTokenId: candidate\.centerTokenId/g)?.length).toBeGreaterThanOrEqual(3);
    expect(read("combat-leaves.mjs")).toMatch(/centerTokenId: centers\[i\]\.centerTokenId/);
  });
  it("Spellstrike and the single-target cast sites aim at spellTargetToken", () => {
    const src = read("combat-self-and-casts.mjs");
    expect(src.match(/spellTarget(Token|View)\(/g)?.length).toBeGreaterThanOrEqual(4); // #4486 follow-up: the two single-target save/attack executors aim at spellTargetView
    expect(src).not.toMatch(/\{ target: \{ document: targets\[0\]\.token \}/);
  });
});

// #1856: a pending extendRange spellshape (Reach Spell) widens the range the spell
// candidate builders check, before they run (buildCandidateList).
import { describe, it, expect } from "vitest";
import { buildCandidateList, initAgentTurnState } from "../scripts/agent-candidates.mjs";
import { readyRange } from "../scripts/spellshape-pending.mjs";

const REACH = { kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } };
const record = { slug: "reach-spell", modification: REACH, setAtAction: 1 };
const withReach = () => ({ ...initAgentTurnState(), pendingSpellshape: record });
const spell = (over = {}) => ({ id: "s1", slug: "burn", label: "Burn", cost: 2, rangeSquares: 6, save: "reflex", basic: true, entryId: "e1", ...over });
const ray = (over = {}) => ({ id: "r1", slug: "ray", label: "Ray", cost: 2, rangeSquares: 6, entryId: "e1", ...over });
const foe = (squares) => [{ id: "o1", name: "Orc", hasLineOfSight: true, distanceSquares: squares }];
const ids = (list) => list.map((c) => c.id).filter((id) => /^cast/.test(id));
const build = (extra, turnState) => buildCandidateList({ readyActions: [], turnState, ...extra });

describe("Reach Spell widens the candidate range (#1856)", () => {
  it("a 30 ft spell and a target at 40 ft: a candidate only with Reach Spell pending, summary suffixed", () => {
    expect(ids(build({ readySpells: [spell()], opponents: foe(8) }, initAgentTurnState()))).toEqual([]);
    const out = build({ readySpells: [spell()], opponents: foe(8) }, withReach());
    expect(ids(out)).toEqual(["cast:burn:o1"]);
    expect(out.find((c) => c.id === "cast:burn:o1").summary).toBe("Burn vs Orc [Reach Spell: +30 ft range]");
  });
  it("a target at 65 ft (13 squares) is never offered, and 60 ft (12 squares) is the limit", () => {
    expect(ids(build({ readySpells: [spell()], opponents: foe(13) }, withReach()))).toEqual([]);
    expect(ids(build({ readySpells: [spell()], opponents: foe(12) }, withReach()))).toEqual(["cast:burn:o1"]);
  });
  it("an attack spell widens too", () => {
    expect(ids(build({ readyAttackSpells: [ray()], opponents: foe(8) }, initAgentTurnState()))).toEqual([]);
    expect(ids(build({ readyAttackSpells: [ray()], opponents: foe(8) }, withReach()))).toEqual(["castAttack:ray:o1"]);
  });
  it("a touch spell and a target at 25 ft: a candidate only with Reach Spell; at 35 ft never", () => {
    const touch = spell({ touch: true, rangeSquares: 1 });
    expect(ids(build({ readySpells: [touch], opponents: foe(5) }, initAgentTurnState()))).toEqual([]);
    expect(ids(build({ readySpells: [touch], opponents: foe(5) }, withReach()))).toEqual(["cast:burn:o1"]);
    expect(ids(build({ readySpells: [touch], opponents: foe(7) }, withReach()))).toEqual([]);
    expect(ids(build({ readySpells: [touch], opponents: foe(6) }, withReach()))).toEqual(["cast:burn:o1"]);
  });
  it("line of sight is unchanged", () => {
    const blocked = [{ id: "o1", name: "Orc", hasLineOfSight: false, distanceSquares: 8 }];
    expect(ids(build({ readySpells: [spell()], opponents: blocked }, withReach()))).toEqual([]);
  });
  it("the grid distance is honoured", () => {
    expect(ids(build({ readySpells: [spell({ rangeSquares: 3 })], opponents: foe(5), gridDistanceFt: 10 }, withReach()))).toEqual(["cast:burn:o1"]);
    expect(ids(build({ readySpells: [spell({ rangeSquares: 3 })], opponents: foe(7), gridDistanceFt: 10 }, withReach()))).toEqual([]);
  });
  it("a burst centred on a creature stays offered and a self emanation (no range) is not", () => {
    const placements = (type) => [{ centerType: type, centerId: type === "opponent" ? "o1" : null, affected: foe(8), affectedAllies: [] }];
    const area = (type) => ({ id: `a-${type}`, slug: `a-${type}`, label: "Area", cost: 2, save: "reflex", basic: true, entryId: "e1", placements: placements(type) });
    const out = build({ readyAreaSpells: [area("opponent"), area("self")], opponents: foe(8) }, withReach());
    expect(ids(out)).toEqual(["castArea:a-opponent:opponent:o1"]);
  });
  it("without a record nothing changes: the same candidates as before the feature", () => {
    const a = build({ readySpells: [spell()], opponents: foe(4) }, initAgentTurnState());
    const b = build({ readySpells: [spell()], opponents: foe(4) }, { ...initAgentTurnState(), pendingSpellshape: null });
    expect(b).toEqual(a);
  });
});

describe("readyRange", () => {
  it("is the feet range, or a touch entry only while an extendRange record is pending, or null", () => {
    expect(readyRange("30 feet", 5, REACH)).toEqual({ rangeSquares: 6 });
    expect(readyRange("30 feet", 5, null)).toEqual({ rangeSquares: 6 });
    expect(readyRange("touch", 5, REACH)).toEqual({ rangeSquares: 1, touch: true });
    expect(readyRange("touch", 5, null)).toBeNull();
    expect(readyRange("Touch", 5, { kind: "extraDice", dice: "1d6", damageType: "fire" })).toBeNull();
    expect(readyRange("", 5, REACH)).toBeNull();
    expect(readyRange("120 feet", 10, REACH)).toEqual({ rangeSquares: 12 });
  });
});

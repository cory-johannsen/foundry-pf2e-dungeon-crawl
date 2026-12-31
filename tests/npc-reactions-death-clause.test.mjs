import { describe, it, expect } from "vitest";
import { REACTION_DEFS } from "../scripts/npc-reactions.mjs";
import { subjectMatches, firstFailingSubjectClause } from "../scripts/npc-reactions-death.mjs";

// #4514: the clause-naming twin of subjectMatches. The truth table must not change.
const FACTS = { isSelf: false, sameSide: false, subjectAlive: true, squares: 1, distanceFt: 5, canSee: true, canSense: true, killedByReactor: true, subjectLevel: 5, reactorLevel: 5, wasLiving: true };

describe("firstFailingSubjectClause names the clause that fails (#4514)", () => {
  it.each([
    [{ relation: "self" }, { isSelf: false }, "relation"],
    [{ relation: "ally" }, { sameSide: false }, "relation"],
    [{ relation: "enemy" }, { sameSide: true }, "relation"],
    [{ relation: "any", alive: true }, { subjectAlive: false }, "alive"],
    [{ relation: "any", killedByReactor: true }, { killedByReactor: false }, "killedByReactor"],
    [{ relation: "any", levelAtLeast: 15 }, { subjectLevel: 14 }, "levelAtLeast"],
    [{ relation: "any", levelAtLeastReactor: true }, { subjectLevel: 4, reactorLevel: 5 }, "levelAtLeastReactor"],
    [{ relation: "any", wasLiving: true }, { wasLiving: false }, "wasLiving"],
    [{ relation: "any", within: "adjacent" }, { squares: 2 }, "within"],
    [{ relation: "any", within: { feet: 30 } }, { distanceFt: 35 }, "within"],
    [{ relation: "any", perception: "see" }, { canSee: false }, "perception"],
    [{ relation: "any", perception: "sense" }, { canSense: false }, "perception"],
  ])("%j with %j fails %s", (filter, over, clause) => {
    expect(firstFailingSubjectClause(filter, { ...FACTS, ...over })).toBe(clause);
  });
  it("a filter that passes returns null; no filter fails as `no subject filter`", () => {
    expect(firstFailingSubjectClause({ relation: "enemy", killedByReactor: true, levelAtLeastReactor: true }, FACTS)).toBeNull();
    expect(firstFailingSubjectClause(null, FACTS)).toBe("no subject filter");
  });
  it("the truth table is unchanged: for every registry row's filter and every single-fact flip, subjectMatches === (clause === null)", () => {
    const flips = [{}, { isSelf: true }, { sameSide: true }, { subjectAlive: false }, { squares: 9 }, { distanceFt: 90 }, { canSee: false }, { canSense: false }, { killedByReactor: false }, { subjectLevel: 1 }, { subjectLevel: 20 }, { wasLiving: false }];
    let checked = 0;
    for (const d of REACTION_DEFS) {
      if (!d.subject) continue;
      for (const f of flips) {
        const facts = { ...FACTS, ...f };
        expect(subjectMatches(d.subject, facts), `${d.id} ${JSON.stringify(f)}`).toBe(firstFailingSubjectClause(d.subject, facts) === null);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});

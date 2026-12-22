// #3356: the board side of allyEvent. Live shape: the combat flag `creatureEvents` { [combatantId]: { current, previous, heldHpAtTurnEnd } },
// combatants with token dispositions (combatantAllies' side test), striker actors carrying system.traits.value as an Array.
import { describe, it, expect } from "vitest";
import { allyEventMatches, requiredCombatants } from "../scripts/ally-event-targets.mjs";

const mk = (id, disposition, traits = []) => ({ id, name: id, token: { id: `t-${id}`, disposition }, actor: { id: `a-${id}`, system: { traits: { value: traits } } }, isDefeated: false });
const ev = (round, turn, targetId, outcome = "success") => ({ round, index: 0, worldTime: 0, kind: "strike", name: "jaws", outcome, targetIds: [targetId], damagedIds: [targetId], turnKey: { round, turn } });
function board({ logs = {}, round = 4, turn = 2 } = {}) {
  const combatants = [mk("stooge", 1), mk("a1", 1, ["fey", "wild-hunt"]), mk("a2", 1), mk("foe", -1), mk("foe2", -1)];
  const flag = Object.fromEntries(Object.entries(logs).map(([id, current]) => [id, { current, previous: [], heldHpAtTurnEnd: {} }]));
  return { round, turn, combatants, getFlag: (_m, k) => (k === "creatureEvents" ? flag : undefined) };
}
const P = { type: "allyEvent", kind: "strike", outcome: "hit", subject: "striker" };

describe("allyEventMatches", () => {
  it("returns the striker and target combatants for an ally's hit on a foe in the window", () => {
    const combat = board({ logs: { a1: [ev(4, 1, "foe")] } });
    const out = allyEventMatches(combat, combat.combatants[0], P);
    expect(out.map((m) => [m.striker.id, m.target.id])).toEqual([["a1", "foe"]]);
  });
  it("an opponent's Strike, the actor's own Strike, and an out-of-window hit match nothing", () => {
    const combat = board({ logs: { foe: [ev(4, 1, "a1")], stooge: [ev(4, 1, "foe")], a2: [ev(2, 1, "foe")] } });
    expect(allyEventMatches(combat, combat.combatants[0], P)).toEqual([]);
  });
  it("traitOfStriker reads the live trait Array of the striker's actor", () => {
    const combat = board({ logs: { a1: [ev(4, 1, "foe", "criticalSuccess")], a2: [ev(4, 1, "foe2", "criticalSuccess")] } });
    const p = { ...P, outcome: "criticalHit", subject: "target", traitOfStriker: "wild-hunt" };
    expect(allyEventMatches(combat, combat.combatants[0], p).map((m) => m.target.id)).toEqual(["foe"]);
  });
  it("a defeated ally's log is not read; an unreadable board matches nothing and never throws", () => {
    const combat = board({ logs: { a1: [ev(4, 1, "foe")] } });
    combat.combatants[1].isDefeated = true;
    expect(allyEventMatches(combat, combat.combatants[0], P)).toEqual([]);
    expect(allyEventMatches(null, { id: "x" }, P)).toEqual([]);
    expect(allyEventMatches({ combatants: null }, { id: "x" }, P)).toEqual([]);
  });
});

describe("requiredCombatants", () => {
  it("is the striker or the target by subject, each once", () => {
    const combat = board({ logs: { a1: [ev(4, 1, "foe"), ev(4, 1, "foe2")], a2: [ev(4, 1, "foe")] } });
    const self = combat.combatants[0];
    expect(requiredCombatants(combat, self, P).map((c) => c.id)).toEqual(["a1", "a2"]);
    expect(requiredCombatants(combat, self, { ...P, subject: "target" }).map((c) => c.id)).toEqual(["foe", "foe2"]);
  });
});

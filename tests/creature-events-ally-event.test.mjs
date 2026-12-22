// #3356: the allyEvent predicate and the turn key on logged events. Live shape: combat flag per combatant { current: Event[], previous: Event[],
// heldHpAtTurnEnd }, events as buildEvent writes them (combatant ids in targetIds, outcome "success"/"criticalSuccess") plus turnKey { round, turn }.
import { describe, it, expect } from "vitest";
import { allyEvents, buildEvent, predicateProblems, PREDICATE_TYPES } from "../scripts/creature-events.mjs";

const ev = (round, turn, targetId, outcome = "success", over = {}) => ({ round, index: 0, worldTime: 0, kind: "strike", name: "jaws", outcome, targetIds: [targetId], damagedIds: [targetId], turnKey: { round, turn }, ...over });
const log = (current = [], previous = []) => ({ current, previous, heldHpAtTurnEnd: {} });
const P = { type: "allyEvent", kind: "strike", outcome: "hit", subject: "striker" };
const base = (over = {}) => ({ selfId: "stooge", sideIds: ["stooge", "a1", "a2"], now: { round: 4, turn: 2 }, traitsOf: () => [], ...over });

describe("allyEvents window and filters", () => {
  it("an ally's hit on an opponent after (round-1, turn) matches, naming striker and target", () => {
    const out = allyEvents({ a1: log([ev(4, 1, "foe")]) }, P, base());
    expect(out.map((m) => [m.strikerId, m.targetId])).toEqual([["a1", "foe"]]);
  });
  it("round-1 later in the order matches; the same slot one round earlier and anything older do not", () => {
    expect(allyEvents({ a1: log([], [ev(3, 3, "foe")]) }, P, base())).toHaveLength(1);
    expect(allyEvents({ a1: log([], [ev(3, 2, "foe")]) }, P, base())).toHaveLength(0);
    expect(allyEvents({ a1: log([], [ev(2, 5, "foe")]) }, P, base())).toHaveLength(0);
  });
  it("an event in the future of now does not match", () => expect(allyEvents({ a1: log([ev(4, 3, "foe")]) }, P, base())).toHaveLength(0));
  it("a miss, a Strike by the stooge itself, an opponent's Strike, and a Strike on an ally do not match", () => {
    expect(allyEvents({ a1: log([ev(4, 1, "foe", "failure")]) }, P, base())).toHaveLength(0);
    expect(allyEvents({ stooge: log([ev(4, 1, "foe")]) }, P, base())).toHaveLength(0);
    expect(allyEvents({ foe: log([ev(4, 1, "a1")]) }, P, base())).toHaveLength(0);
    expect(allyEvents({ a1: log([ev(4, 1, "a2")]) }, P, base())).toHaveLength(0); // "against an opponent"
  });
  it("only creatures on the actor's side count as strikers, even for a target subject", () => {
    const p = { ...P, outcome: "criticalHit", subject: "target" };
    expect(allyEvents({ foe: log([ev(4, 1, "a1", "criticalSuccess")]) }, p, base())).toEqual([]);
  });
  it("outcome criticalHit matches only a critical success; hit matches both", () => {
    const logs = { a1: log([ev(4, 1, "foe", "success"), ev(4, 1, "foe2", "criticalSuccess")]) };
    expect(allyEvents(logs, { ...P, outcome: "criticalHit" }, base()).map((m) => m.targetId)).toEqual(["foe2"]);
    expect(allyEvents(logs, P, base()).map((m) => m.targetId)).toEqual(["foe", "foe2"]);
  });
  it("traitOfStriker needs the striker's trait list (Array) to hold it", () => {
    const logs = { a1: log([ev(4, 1, "foe", "criticalSuccess")]), a2: log([ev(4, 1, "foe3", "criticalSuccess")]) };
    const p = { ...P, outcome: "criticalHit", subject: "target", traitOfStriker: "wild-hunt" };
    const out = allyEvents(logs, p, base({ traitsOf: (id) => (id === "a2" ? ["fey", "wild-hunt"] : ["fey"]) }));
    expect(out.map((m) => m.strikerId)).toEqual(["a2"]);
    expect(allyEvents(logs, p, base({ traitsOf: () => null }))).toHaveLength(0);
  });
  it("subject target does not require an opponent target, only not the actor itself", () => {
    const p = { ...P, outcome: "criticalHit", subject: "target" };
    const logs = { a1: log([ev(4, 1, "a2", "criticalSuccess"), ev(4, 1, "stooge", "criticalSuccess")]) };
    expect(allyEvents(logs, p, base()).map((m) => m.targetId)).toEqual(["a2"]);
  });
  it("closed world: no logs, a non-Strike event, an event without a turnKey, or a malformed log never matches and never throws", () => {
    expect(allyEvents(null, P, base())).toEqual([]);
    expect(allyEvents({ a1: null, a2: { current: "x" } }, P, base())).toEqual([]);
    expect(allyEvents({ a1: log([ev(4, 1, "foe", "success", { kind: "move" })]) }, P, base())).toEqual([]);
    expect(allyEvents({ a1: log([ev(4, 1, "foe", "success", { turnKey: undefined })]) }, P, base())).toEqual([]);
    expect(allyEvents({ a1: log([ev(4, 1, "foe", "success", { turnKey: { round: "4" } })]) }, P, base())).toEqual([]);
    expect(allyEvents({ a1: log([ev(4, 1, "foe")]) }, P, { selfId: "stooge", sideIds: ["stooge", "a1"] })).toEqual([]); // no `now`
    expect(allyEvents({ a1: log([ev(4, 1, "foe")]) }, P, base({ now: { round: 4 } }))).toEqual([]);
  });
});

describe("buildEvent turnKey", () => {
  const strike = { type: "strike" };
  const rec = [{ slug: "jaws", targetId: "foe", outcome: "success" }];
  it("carries { round, turn } when the caller passes a turn, and none otherwise", () => {
    expect(buildEvent(strike, {}, { round: 3, turn: 2, strikeRecords: rec }).turnKey).toEqual({ round: 3, turn: 2 });
    expect(buildEvent(strike, {}, { round: 3, strikeRecords: rec })).not.toHaveProperty("turnKey");
    expect(buildEvent(strike, {}, { round: 3, turn: "2", strikeRecords: rec })).not.toHaveProperty("turnKey");
    expect(buildEvent({ type: "stride" }, "moved", { round: 3, turn: 1, move: { mode: "land", feet: 25 } }).turnKey).toEqual({ round: 3, turn: 1 });
  });
});

describe("predicateProblems for allyEvent", () => {
  it("is in the closed set and accepts the two shapes", () => {
    expect(PREDICATE_TYPES).toContain("allyEvent");
    expect(predicateProblems(P)).toEqual([]);
    expect(predicateProblems({ ...P, outcome: "criticalHit", subject: "target", traitOfStriker: "wild-hunt" })).toEqual([]);
  });
  it("rejects an unknown outcome or subject, a missing kind, a bad trait and an extra field", () => {
    expect(predicateProblems({ ...P, outcome: "miss" })).not.toEqual([]);
    expect(predicateProblems({ ...P, subject: "ally" })).not.toEqual([]);
    expect(predicateProblems({ type: "allyEvent", outcome: "hit", subject: "striker" })).not.toEqual([]);
    expect(predicateProblems({ ...P, traitOfStriker: "" })).not.toEqual([]);
    expect(predicateProblems({ ...P, extra: 1 })).not.toEqual([]);
  });
});

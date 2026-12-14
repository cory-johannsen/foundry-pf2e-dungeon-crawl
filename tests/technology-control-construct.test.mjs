import { describe, it, expect } from "vitest";
import { controlMarkerOf, controlPenaltyFor, withControlExtras, controlDc, withTechnologyControl } from "../scripts/technology-control-combat.mjs";

// #2340 Task 2: a construct's marker narrows its candidates to the chosen creature, and takes -2 to its Strike attack rolls and the
// save DCs it sets against that creature. Shapes: marker a plain object flag (getFlag), combat.combatants a Collection beside an
// Array, tokens by `.id`, `game.time.worldTime` the hazard clock.
const MID = "pf2e-dungeon-crawl";
class Coll extends Map {
  constructor(docs) { super(docs.map((d) => [d.id, d])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return [...this.values()]; }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
}
class Modifier { constructor(d) { Object.assign(this, d); } }
const marker = (over = {}) => ({ chosenActorUuid: "Actor.pc", chosenTokenId: "pTok", sourceActorUuid: "Actor.kh", combatId: "cb", round: 2, expiresWorldTime: null, until: { round: 3, turn: 2 }, ...over });
function build({ m = marker(), round = 2, turn = 1, collection = true } = {}) {
  const flags = m ? { technologyControl: m } : {};
  const conActor = { uuid: "Actor.con", getFlag: (mod, k) => (mod === MID ? flags[k] : undefined) };
  const pcActor = { uuid: "Actor.pc", getFlag: () => undefined };
  const otherActor = { uuid: "Actor.other", getFlag: () => undefined };
  const mk = (id, tid, actor) => ({ id, name: id, token: { id: tid }, actor, isDefeated: false });
  const con = mk("con", "cTok", conActor), pc = mk("pc", "pTok", pcActor), other = mk("other", "oTok", otherActor);
  const all = [con, pc, other];
  const combat = { id: "cb", round, turn, combatants: collection ? new Coll(all) : all };
  return { combat, con, pc, other, conActor };
}
const withGame = (fn) => { const prev = globalThis.game; globalThis.game = { ...(prev ?? {}), time: { worldTime: 100 }, pf2e: { Modifier } }; try { return fn(); } finally { globalThis.game = prev; } };

describe("controlMarkerOf / controlPenaltyFor", () => {
  it("reads the live marker off the actor; an expired, foreign-combat or absent marker is none", () => withGame(() => {
    const w = build();
    expect(controlMarkerOf(w.combat, w.con)).toEqual(marker());
    expect(controlMarkerOf(build({ turn: 2, round: 3 }).combat, build({ turn: 2, round: 3 }).con)).toBeNull();
    const a = build({ m: null });
    expect(controlMarkerOf(a.combat, a.con)).toBeNull();
    const b = build({ m: marker({ combatId: "old" }) });
    expect(controlMarkerOf(b.combat, b.con)).toBeNull();
  }));
  it("the penalty applies against the chosen creature only, matched by token id or actor uuid", () => withGame(() => {
    const w = build();
    expect(controlPenaltyFor(w.combat, w.con, w.pc)).toBe(true);
    expect(controlPenaltyFor(w.combat, w.con, w.other)).toBe(false);
    const byActor = build({ m: marker({ chosenTokenId: null }) });
    expect(controlPenaltyFor(byActor.combat, byActor.con, byActor.pc)).toBe(true);
    expect(controlPenaltyFor(w.combat, w.pc, w.con)).toBe(false);
    expect(controlPenaltyFor(w.combat, null, w.pc)).toBe(false);
    expect(controlPenaltyFor(w.combat, w.con, null)).toBe(false);
  }));
  it("a caller passing the actor, not the combatant, is read the same", () => withGame(() => {
    const w = build();
    expect(controlPenaltyFor(w.combat, w.conActor, w.pc)).toBe(true);
  }));
});

describe("withControlExtras", () => {
  it("adds the -2 circumstance Modifier to the caller's own, only against the chosen creature", () => withGame(() => {
    const w = build();
    const own = { label: "x" };
    const out = withControlExtras(w.combat, w.con, w.pc, { modifiers: [own], other: 1 });
    expect(out.other).toBe(1);
    expect(out.modifiers[0]).toBe(own);
    expect(out.modifiers[1]).toMatchObject({ modifier: -2, type: "circumstance", slug: "technology-control" });
    expect(withControlExtras(w.combat, w.con, w.pc, null).modifiers).toHaveLength(1);
    const notChosen = { modifiers: [own] };
    expect(withControlExtras(w.combat, w.con, w.other, notChosen)).toBe(notChosen);
    expect(withControlExtras(w.combat, w.con, w.other, null)).toBeNull();
  }));
  it("is the extras untouched when the system Modifier class is missing", () => {
    const prev = globalThis.game;
    globalThis.game = { time: { worldTime: 100 } };
    try {
      const w = build();
      const e = { modifiers: [] };
      expect(withControlExtras(w.combat, w.con, w.pc, e)).toBe(e);
    } finally { globalThis.game = prev; }
  });
});

describe("controlDc", () => {
  it("lowers a DC the construct sets against the chosen creature by 2, and leaves every other DC", () => withGame(() => {
    const w = build();
    expect(controlDc(w.combat, w.con, w.pc, 20)).toBe(18);
    expect(controlDc(w.combat, w.con, w.other, 20)).toBe(20);
    expect(controlDc(w.combat, w.pc, w.con, 20)).toBe(20);
    expect(controlDc(w.combat, w.con, w.pc, null)).toBeNull();
    expect(controlDc(w.combat, w.con, w.pc, undefined)).toBeUndefined();
  }));
});

describe("withTechnologyControl", () => {
  const list = [
    { id: "strike:pc", type: "strike", targetId: "pc", cost: 1 },
    { id: "strike:other", type: "strike", targetId: "other", cost: 1 },
    { id: "spell:area", type: "spell", targetIds: ["other", "pc"], cost: 2 },
    { id: "spell:away", type: "spell", targetIds: ["other"], cost: 2 },
    { id: "move", type: "move", cost: 1 },
    { id: "end", type: "endTurn", cost: 0 },
  ];
  it("keeps the strikes and spells that include the chosen creature, and everything not aimed at a creature", () => withGame(() => {
    const w = build();
    expect(withTechnologyControl(list, w.combat, w.con).map((c) => c.id)).toEqual(["strike:pc", "spell:area", "move", "end"]);
  }));
  it("is the list unchanged without a live marker, and for a creature without one", () => withGame(() => {
    const none = build({ m: null });
    expect(withTechnologyControl(list, none.combat, none.con)).toBe(list);
    const w = build();
    expect(withTechnologyControl(list, w.combat, w.pc)).toBe(list);
    const gone = build({ turn: 2, round: 3 });
    expect(withTechnologyControl(list, gone.combat, gone.con)).toBe(list);
  }));
  it("a defeated or absent chosen creature releases the construct (the list is unchanged)", () => withGame(() => {
    const w = build();
    w.pc.isDefeated = true;
    expect(withTechnologyControl(list, w.combat, w.con)).toBe(list);
    const arr = build({ collection: false });
    arr.combat.combatants = arr.combat.combatants.filter((c) => c.id !== "pc");
    expect(withTechnologyControl(list, arr.combat, arr.con)).toBe(list);
  }));
  it("never throws on a bad combat", () => {
    expect(withTechnologyControl(list, null, null)).toBe(list);
  });
});

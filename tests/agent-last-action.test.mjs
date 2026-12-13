import { describe, it, expect } from "vitest";
import {
  initAgentTurnState,
  damageTypesForStrike,
  lastActionTypeOf,
  recordLastAction,
  liveExtraActions,
  extraActionPermits,
} from "../scripts/agent-candidates.mjs";

// #978: the turn-state's last-action record and restricted extra actions.

describe("initAgentTurnState (#978)", () => {
  it("starts a turn with no last action and no extra actions", () => {
    expect(initAgentTurnState()).toMatchObject({ lastAction: null, extraActions: [] });
  });
});

describe("damageTypesForStrike (#978)", () => {
  it("reads a PC weapon's damage types from the Strike's own static data", () => {
    expect(damageTypesForStrike({ item: { system: { damage: { damageType: "slashing", damageType2: "fire" } } } })).toEqual(["slashing", "fire"]);
  });
  it("reads an NPC attack's damageRolls", () => {
    const item = { system: { damageRolls: { a: { damage: "1d8", damageType: "piercing" }, b: { damage: "1d6", damageType: "acid" } } } };
    expect(damageTypesForStrike({ item })).toEqual(["piercing", "acid"]);
  });
  it("is empty (never guessed) with no weapon data", () => {
    expect(damageTypesForStrike({ item: { system: {} } })).toEqual([]);
    expect(damageTypesForStrike(null)).toEqual([]);
  });
});

describe("recordLastAction (#978)", () => {
  const base = initAgentTurnState();
  it("derives hit/degree from the returned outcome and keeps the weapon's damage types", () => {
    const next = recordLastAction(base, { type: "strike", strikeRecords: [{ slug: "fist", targetId: "pc", outcome: "criticalSuccess", damageTypes: ["fire"] }] });
    expect(next.lastAction).toEqual({
      type: "strike",
      index: 0,
      strike: { limb: "fist", targetId: "pc", hit: true, degree: "criticalSuccess", dealtDamage: true, damageTypes: ["fire"], anyHit: true, allHit: true },
    });
  });
  it("a miss is not a hit and dealt no damage", () => {
    const next = recordLastAction(base, { type: "strike", strikeRecords: [{ slug: "fist", targetId: "pc", outcome: "failure", damageTypes: ["fire"] }] });
    expect(next.lastAction.strike).toMatchObject({ hit: false, dealtDamage: false, degree: "failure" });
  });
  it("a multi-Strike records its final Strike plus anyHit/allHit", () => {
    const next = recordLastAction(base, {
      type: "multiStrike",
      strikeRecords: [
        { slug: "claw", targetId: "pc", outcome: "success", damageTypes: [] },
        { slug: "claw", targetId: "pc", outcome: "failure", damageTypes: [] },
      ],
    });
    expect(next.lastAction.strike).toMatchObject({ hit: false, anyHit: true, allHit: false });
  });
  it("a non-Strike action records no strike and indexes the turn's actions", () => {
    const one = recordLastAction(base, { type: "strike", strikeRecords: [{ slug: "a", targetId: "x", outcome: "success" }] });
    const two = recordLastAction(one, { type: "stride" });
    expect(two.lastAction).toEqual({ type: "stride", index: 1, strike: null });
  });
});

describe("lastActionTypeOf (#978)", () => {
  it("maps candidates onto the record's types", () => {
    expect(lastActionTypeOf({ type: "strike" })).toBe("strike");
    expect(lastActionTypeOf({ type: "npcMove", kind: "strike" })).toBe("npcStrike");
    expect(lastActionTypeOf({ type: "npcMove", kind: "move" })).toBe("stride");
    expect(lastActionTypeOf({ type: "castArea" })).toBe("cast");
    expect(lastActionTypeOf({ type: "seek" })).toBe("other");
  });
});

describe("restricted extra actions (#978)", () => {
  it("drops an entry whose expiresAt has passed and malformed entries", () => {
    const entries = [
      { count: 1, restrictTo: ["strike"], expiresAt: { round: 1, turn: 0 } },
      { count: 1, restrictTo: ["strike"], expiresAt: { round: 1, turn: 2 } },
      { count: 0 },
      null,
    ];
    expect(liveExtraActions(entries, { round: 1, turn: 1 })).toEqual([entries[1]]);
    expect(liveExtraActions(undefined)).toEqual([]);
  });
  it("only a candidate type inside restrictTo may spend it", () => {
    const quick = { count: 1, restrictTo: ["strike", "stride"] };
    expect(extraActionPermits(quick, { type: "strike", cost: 1 })).toBe(true);
    expect(extraActionPermits(quick, { type: "stride", cost: 1 })).toBe(true);
    expect(extraActionPermits(quick, { type: "maneuver", cost: 1 })).toBe(false);
    expect(extraActionPermits(quick, { type: "castAttack", cost: 1 })).toBe(false);
    expect(extraActionPermits(quick, { type: "strike", cost: 2 })).toBe(false);
    expect(extraActionPermits({ count: 1 }, { type: "maneuver", cost: 1 })).toBe(true);
  });
});

import { buildCandidateList, applyCandidateToTurnState } from "../scripts/agent-candidates.mjs";

describe("extraActions in the candidate list and the turn-state transition (#978)", () => {
  const quick = { count: 1, restrictTo: ["strike", "stride"], expiresAt: { round: 1, turn: 0 } };
  const opponents = [{ id: "pc", name: "pc", distanceSquares: 1, hasLineOfSight: true }, { id: "far", name: "far", distanceSquares: 6, hasLineOfSight: true }];
  const readyActions = [{ slug: "fist", label: "fist", variantCount: 3, reachSquares: 1 }];
  const readySpells = [{ itemId: "s", entryId: "e", slug: "zap", label: "zap", cost: 1, rangeSquares: 12, save: "reflex", spellLevel: 1, damageFormula: "1d6", damageType: "fire" }];
  const maneuverVocabulary = [{ slug: "trip", name: "Trip", cost: 1, targetIds: ["pc"] }];
  const base = { opponents, readyActions, readySpells, maneuverVocabulary, maneuverPicks: [{ slug: "trip", targetId: "pc" }] };

  it("with no normal action left and no extra action, only end turn", () => {
    const list = buildCandidateList({ ...base, turnState: { ...initAgentTurnState(), actionsRemaining: 0 } });
    expect(list.map((c) => c.type)).toEqual(["endTurn"]);
  });

  it("a Strike/Stride-restricted extra action offers Strike and Stride candidates and nothing else (never a maneuver or spell)", () => {
    const list = buildCandidateList({ ...base, turnState: { ...initAgentTurnState(), actionsRemaining: 0, extraActions: [quick] } });
    const types = new Set(list.map((c) => c.type));
    expect(types).toEqual(new Set(["strike", "stride", "endTurn"]));
  });

  it("an extra action with no restriction lets any cost-1 candidate through", () => {
    const list = buildCandidateList({ ...base, turnState: { ...initAgentTurnState(), actionsRemaining: 0, extraActions: [{ count: 1 }] } });
    expect(list.some((c) => c.type === "castSpell" || c.type === "cast" || c.type === "maneuver")).toBe(true);
  });

  it("a Strike spends the restricted extra action first, leaving the normal budget alone", () => {
    const next = applyCandidateToTurnState({ ...initAgentTurnState(), actionsRemaining: 2, extraActions: [quick] }, { type: "strike", cost: 1 });
    expect(next).toMatchObject({ actionsRemaining: 2, mapIncrement: 1, extraActions: [] });
  });

  it("a candidate type outside restrictTo spends a normal action and keeps the extra action", () => {
    const next = applyCandidateToTurnState({ ...initAgentTurnState(), actionsRemaining: 2, extraActions: [quick] }, { type: "maneuver", slug: "trip", cost: 1 });
    expect(next).toMatchObject({ actionsRemaining: 1, extraActions: [quick] });
  });
});

// #1967: Chaotic Spawning's extra action can only be spent on a named ability (Ravenous Bites). Live shape of the
// candidate: an ability candidate carries the item's own `name` string and a numeric `cost`; the extra action record
// is a plain Array entry in turnState.extraActions with an Array `restrictToActions`.
describe("extraActionPermits with restrictToActions (#1967)", () => {
  const named = { count: 1, restrictToActions: ["Ravenous Bites"], expiresAt: { round: 2, turn: 1 } };
  const bites = { type: "npcAbility", name: "Ravenous Bites", cost: 1 };
  it("permits a cost-1 candidate named on the list, whatever its type", () => {
    expect(extraActionPermits(named, bites)).toBe(true);
    expect(extraActionPermits(named, { type: "npcSelf", name: "Ravenous Bites", cost: 1 })).toBe(true);
    expect(extraActionPermits(named, { type: "npcStrike", name: "Ravenous Bites", cost: 1 })).toBe(true);
  });
  it("refuses a Strike, a Stride, another cost-1 ability, a cost-2 ability of the same name and a nameless candidate", () => {
    expect(extraActionPermits(named, { type: "strike", cost: 1 })).toBe(false);
    expect(extraActionPermits(named, { type: "stride", cost: 1 })).toBe(false);
    expect(extraActionPermits(named, { type: "npcAbility", name: "Claw", cost: 1 })).toBe(false);
    expect(extraActionPermits(named, { ...bites, cost: 2 })).toBe(false);
    expect(extraActionPermits(named, { type: "npcAbility", cost: 1 })).toBe(false);
  });
  it("with both lists, both must permit; an empty restrictToActions is no name restriction", () => {
    const both = { count: 1, restrictTo: ["npcAbility"], restrictToActions: ["Ravenous Bites"] };
    expect(extraActionPermits(both, bites)).toBe(true);
    expect(extraActionPermits({ ...both, restrictTo: ["strike"] }, bites)).toBe(false);
    expect(extraActionPermits({ ...both, restrictToActions: ["Claw"] }, bites)).toBe(false);
    expect(extraActionPermits({ count: 1, restrictToActions: [] }, { type: "stride", cost: 1 })).toBe(true);
    expect(extraActionPermits({ count: 1, restrictTo: ["strike", "stride"] }, { type: "stride", cost: 1 })).toBe(true);
  });
  it("Ravenous Bites spends the named extra action first; a Stride spends a normal action and keeps it", () => {
    const state = { ...initAgentTurnState(), actionsRemaining: 2, extraActions: [named] };
    expect(applyCandidateToTurnState(state, bites)).toMatchObject({ actionsRemaining: 2, extraActions: [] });
    expect(applyCandidateToTurnState(state, { type: "stride", cost: 1 })).toMatchObject({ actionsRemaining: 1, extraActions: [named] });
  });
});

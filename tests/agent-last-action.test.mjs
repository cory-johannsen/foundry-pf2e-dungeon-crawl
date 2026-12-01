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

import { describe, it, expect } from "vitest";
import { isDivineSlotCast, divineSlotCastRecorded } from "../scripts/agent-feature-state.mjs";
import { initAgentTurnState, buildFeatVocabulary, applyCandidateToTurnState, recordLastAction } from "../scripts/agent-candidates.mjs";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";

const entry = (tradition, type) => ({ id: "e1", system: { tradition: { value: tradition }, prepared: { value: type } } });
const spell = (traits = []) => ({ id: "s1", system: { traits: { value: traits } } });

describe("isDivineSlotCast (#1343)", () => {
  it("divine prepared and spontaneous slot spells count", () => {
    expect(isDivineSlotCast(entry("divine", "prepared"), spell())).toBe(true);
    expect(isDivineSlotCast(entry("divine", "spontaneous"), spell())).toBe(true);
  });
  it("cantrips do not", () => {
    expect(isDivineSlotCast(entry("divine", "prepared"), spell(["cantrip"]))).toBe(false);
    expect(isDivineSlotCast(entry("divine", "prepared"), { isCantrip: true })).toBe(false);
  });
  it("focus, innate, charges, ritual do not", () => {
    for (const t of ["focus", "innate", "charges", "ritual"]) expect(isDivineSlotCast(entry("divine", t), spell())).toBe(false);
  });
  it("other traditions do not", () => {
    for (const t of ["arcane", "occult", "primal"]) expect(isDivineSlotCast(entry(t, "prepared"), spell())).toBe(false);
  });
  it("missing data does not", () => {
    expect(isDivineSlotCast(null, spell())).toBe(false);
    expect(isDivineSlotCast(entry("divine", "prepared"), undefined)).toBe(false);
    expect(isDivineSlotCast({ system: {} }, spell())).toBe(false);
  });
});

describe("turn-state field", () => {
  it("defaults false", () => expect(initAgentTurnState().divineSlotCastThisTurn).toBe(false));
  it("survives applyCandidateToTurnState and recordLastAction", () => {
    const ts = { ...initAgentTurnState(), divineSlotCastThisTurn: true };
    const next = recordLastAction(applyCandidateToTurnState(ts, { type: "strike", cost: 1 }), { type: "strike" });
    expect(next.divineSlotCastThisTurn).toBe(true);
  });
});

describe("divineSlotCastRecorded", () => {
  const actor = (e, s) => ({ spellcasting: { contents: [{ ...e, spells: { contents: [s] } }] } });
  const cand = { type: "castArea", entryId: "e1", spellId: "s1" };
  const base = { divineSlotCastThisTurn: false };
  it("records a resolved divine slot cast and reports the flip", () => {
    const r = divineSlotCastRecorded({ candidate: cand, executionResult: {}, actor: actor(entry("divine", "prepared"), spell()), turnState: base });
    expect(r).toEqual({ divineSlotCastThisTurn: true, offerChanged: true });
  });
  it("a null result (helper returned an outcome of null) still counts as resolved", () => {
    expect(divineSlotCastRecorded({ candidate: cand, executionResult: null, actor: actor(entry("divine", "spontaneous"), spell()), turnState: base }).divineSlotCastThisTurn).toBe(true);
  });
  it("second cast keeps it true without a new offer", () => {
    const r = divineSlotCastRecorded({ candidate: cand, executionResult: {}, actor: actor(entry("divine", "prepared"), spell()), turnState: { divineSlotCastThisTurn: true } });
    expect(r).toEqual({ divineSlotCastThisTurn: true, offerChanged: false });
  });
  it("cantrip, focus, innate, arcane do not set it", () => {
    for (const [e, s] of [[entry("divine", "prepared"), spell(["cantrip"])], [entry("divine", "focus"), spell()], [entry("divine", "innate"), spell()], [entry("arcane", "prepared"), spell()]])
      expect(divineSlotCastRecorded({ candidate: cand, executionResult: {}, actor: actor(e, s), turnState: base }).divineSlotCastThisTurn).toBe(false);
  });
  it("unperformed or non-executed casts do not", () => {
    const a = actor(entry("divine", "prepared"), spell());
    for (const executionResult of [undefined, { performed: false }, { skipped: "x" }])
      expect(divineSlotCastRecorded({ candidate: cand, executionResult, actor: a, turnState: base }).divineSlotCastThisTurn).toBe(false);
  });
  it("non-cast candidates do not set it and never clear it", () => {
    const a = actor(entry("divine", "prepared"), spell());
    expect(divineSlotCastRecorded({ candidate: { type: "strike" }, executionResult: {}, actor: a, turnState: base }).divineSlotCastThisTurn).toBe(false);
    expect(divineSlotCastRecorded({ candidate: { type: "feat" }, executionResult: {}, actor: a, turnState: base }).divineSlotCastThisTurn).toBe(false);
    expect(divineSlotCastRecorded({ candidate: { type: "strike" }, executionResult: {}, actor: a, turnState: { divineSlotCastThisTurn: true } }).divineSlotCastThisTurn).toBe(true);
  });
});

describe("Divine Weapon gate", () => {
  const gated = { itemId: "i", slug: "divine-weapon:w1", name: "Divine Weapon", cost: 0, traits: [], requiresDivineSlotCast: true };
  const plain = { itemId: "j", slug: "other", name: "Other", cost: 1, traits: [] };
  it("is allowlisted with the gate", () => expect(CHOICE_EFFECT_ALLOWLIST["divine-weapon"].requiresDivineSlotCast).toBe(true));
  it("absent without a cast, present after", () => {
    const names = (turnState) => buildFeatVocabulary({ selfEffectEntries: [gated, plain], turnState }).map((e) => e.name);
    expect(names(null)).toEqual(["Other"]);
    expect(names({ divineSlotCastThisTurn: false })).toEqual(["Other"]);
    expect(names({ divineSlotCastThisTurn: true })).toEqual(["Divine Weapon", "Other"]);
  });
});

import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { isDivineSlotCast, divineSlotCastRecorded, markLastActionDivineCast } from "../scripts/agent-feature-state.mjs";
import { initAgentTurnState, buildFeatVocabulary, applyCandidateToTurnState, recordLastAction } from "../scripts/agent-candidates.mjs";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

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

// #3213 Prayer-Touched Weapon: "Your most recent action was to cast a non-cantrip divine spell". The turn's `lastAction` carries
// `divineSlotCast: true` only when the latest action was such a cast (LIVE SHAPE of lastAction: { type, index, strike, spellstrike? },
// agent-candidates.mjs recordLastAction; a cast records type "cast" and says nothing about divinity, so the flag is added).
describe("lastAction divineSlotCast (#3213)", () => {
  const actor = (e, s) => ({ spellcasting: { contents: [{ ...e, spells: { contents: [s] } }] } });
  const cast = { type: "castArea", entryId: "e1", spellId: "s1" };
  const mark = (candidate, e, s, executionResult = {}) =>
    markLastActionDivineCast({ lastAction: { type: "cast", index: 0, strike: null }, candidate, executionResult, actor: actor(e, s) });
  it("marks a resolved divine slot cast", () => {
    expect(mark(cast, entry("divine", "prepared"), spell())).toEqual({ type: "cast", index: 0, strike: null, spellCast: { cantrip: false, rank: null }, divineSlotCast: true }); // #3335: every resolved cast also carries the spellCast stamp
  });
  it("does not mark a cantrip, a focus, innate or non-divine cast, or an unperformed cast", () => {
    for (const [e, s] of [[entry("divine", "prepared"), spell(["cantrip"])], [entry("divine", "focus"), spell()], [entry("divine", "innate"), spell()], [entry("arcane", "prepared"), spell()]])
      expect(mark(cast, e, s).divineSlotCast).toBeUndefined();
    const a = actor(entry("divine", "prepared"), spell());
    for (const r of [undefined, { performed: false }, { skipped: "x" }])
      expect(markLastActionDivineCast({ lastAction: { type: "cast", index: 0, strike: null }, candidate: cast, executionResult: r, actor: a }).divineSlotCast).toBeUndefined();
  });
  it("does not mark a Strike or a feat action (the latest action replaces the record, so it clears)", () => {
    const a = actor(entry("divine", "prepared"), spell());
    for (const type of ["strike", "feat"]) {
      const out = markLastActionDivineCast({ lastAction: { type: "strike", index: 1, strike: null }, candidate: { type }, executionResult: {}, actor: a });
      expect(out.divineSlotCast).toBeUndefined();
    }
  });
  it("a null lastAction stays null; the input is never mutated", () => {
    expect(markLastActionDivineCast({ lastAction: null, candidate: cast, executionResult: {}, actor: actor(entry("divine", "prepared"), spell()) })).toBeNull();
    const la = { type: "cast", index: 0, strike: null };
    mark(cast, entry("divine", "prepared"), spell());
    expect(la.divineSlotCast).toBeUndefined();
  });
  it("survives into the next recordLastAction only when that action is also marked (a Strike afterwards drops it)", () => {
    const ts = { ...initAgentTurnState(), divineSlotCastThisTurn: true };
    const afterCast = recordLastAction(applyCandidateToTurnState(ts, { type: "castArea", cost: 2 }), { type: "cast" });
    const marked = { ...afterCast, lastAction: markLastActionDivineCast({ lastAction: afterCast.lastAction, candidate: cast, executionResult: {}, actor: actor(entry("divine", "prepared"), spell()) }) };
    const afterStrike = recordLastAction(applyCandidateToTurnState(marked, { type: "strike", cost: 1 }), { type: "strike" });
    expect(marked.lastAction.divineSlotCast).toBe(true);
    expect(afterStrike.lastAction.divineSlotCast).toBeUndefined();
  });
});

describe("Prayer-Touched Weapon gate (#3213)", () => {
  const gated = { itemId: "i", slug: "prayer-touched-weapon:w1", name: "Prayer-Touched Weapon", cost: 0, traits: [], requiresDivineSlotCast: true, requiresLastActionDivineCast: true };
  const names = (turnState) => buildFeatVocabulary({ selfEffectEntries: [gated], turnState }).map((e) => e.name);
  it("is allow-listed with both gates", () => {
    expect(CHOICE_EFFECT_ALLOWLIST["prayer-touched-weapon"]).toMatchObject({ requiresDivineSlotCast: true, requiresLastActionDivineCast: true, equippedOnly: true });
  });
  it("is offered only when the latest action was the divine slot cast", () => {
    const base = initAgentTurnState();
    expect(names(null)).toEqual([]);
    expect(names(base)).toEqual([]); // turn start
    expect(names({ ...base, divineSlotCastThisTurn: true, lastAction: { type: "cast", index: 0, strike: null } })).toEqual([]); // cantrip or non-divine cast after the divine one
    expect(names({ ...base, divineSlotCastThisTurn: true, lastAction: { type: "strike", index: 1, strike: null } })).toEqual([]); // cast, then a Strike
    expect(names({ ...base, divineSlotCastThisTurn: true, lastAction: { type: "cast", index: 0, strike: null, divineSlotCast: true } })).toEqual(["Prayer-Touched Weapon"]);
  });
});

// #3213: the three call sites that wire the allow-list fields into the turn (source pins; the leaves are too heavy to import here).
describe("owned-item call sites (#3213)", () => {
  const read = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("the turn's lastAction is marked right after the cast is recorded", () => {
    expect(read("dungeon-combat.mjs")).toContain("nextTurnState.lastAction = markLastActionDivineCast({ lastAction: nextTurnState.lastAction, candidate, executionResult, actor: combatant.actor });");
  });
  it("the self-effect entry carries requiresLastActionDivineCast and legalChoices receives the entry's config", () => {
    const src = read("combat-leaves-2.mjs");
    expect(src).toContain("...(config.requiresLastActionDivineCast ? { requiresLastActionDivineCast: true } : {})");
    expect(src).toContain("const legal = legalChoices(source, actor, localizeKey, config);");
  });
});

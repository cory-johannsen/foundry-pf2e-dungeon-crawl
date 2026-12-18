import { describe, it, expect, vi } from "vitest";
import { forcedStrikeOn, forcedStrikeCandidates, withForcedStrikeFlag, withRolledDuration, FORCED_STRIKE_FLAG, FORCED_STRIKE_TEXT } from "../scripts/forced-strike.mjs";

// #2835: Stoke the Fervent's "Affected creatures must use at least one of their actions to Strike each round, if they're able
// (even if it means attacking an ally, object, or thin air)": the pure half (the marker and the candidate narrowing).
const MODULE_ID = "pf2e-dungeon-crawl";
const strike = (id, targetId) => ({ id: `strike:claw:${id}`, type: "strike", actionSlug: "claw", targetId, cost: 1 });
const stride = { id: "stride:approach:e1", type: "stride", targetId: "e1", cost: 1 };
const cast = { id: "cast:x:e1", type: "castAttack", targetId: "e1", cost: 2 };
const end = { id: "endTurn", type: "endTurn", cost: 0, summary: "End turn" };
const ready = { forced: true, agentControlled: true, actionsRemaining: 1, attackActionUsed: false, hasReadyStrike: true };
const combatant = { name: "Brute" };
const none = () => [];
const deps = (over = {}) => ({ allyStrikeCandidates: none, report: vi.fn(), ...over });

describe("forcedStrikeOn: the marker read from the actor's effects (#2835)", () => {
  // live shape: itemTypes.effect is an Array of effect items, the flag sits under flags[module id]
  const effect = (flags) => ({ id: "fx1", name: "Effect: Stoke the Fervent", flags });
  const actorWith = (...effects) => ({ itemTypes: { effect: effects } });
  it("reads the source off the flagged effect", () => {
    const marker = { source: "Stoke the Fervent", sourceId: "ab1" };
    expect(forcedStrikeOn(actorWith(effect({ [MODULE_ID]: { [FORCED_STRIKE_FLAG]: marker } })))).toEqual(marker);
  });
  it("is null with no flagged effect, no effects, an unreadable actor and a malformed marker", () => {
    expect(forcedStrikeOn(actorWith(effect({})))).toBeNull();
    expect(forcedStrikeOn(actorWith(effect({ [MODULE_ID]: { [FORCED_STRIKE_FLAG]: true } })))).toBeNull();
    expect(forcedStrikeOn(actorWith())).toBeNull();
    expect(forcedStrikeOn({})).toBeNull();
    expect(forcedStrikeOn(null)).toBeNull();
  });
});

describe("withForcedStrikeFlag and withRolledDuration (#2835)", () => {
  it("adds the marker under the module flags and keeps the flags already there", () => {
    const out = withForcedStrikeFlag({ name: "e", flags: { [MODULE_ID]: { agentSelfEffect: true }, other: 1 } }, { name: "Stoke the Fervent", id: "ab1" });
    expect(out.flags[MODULE_ID]).toEqual({ agentSelfEffect: true, [FORCED_STRIKE_FLAG]: { source: "Stoke the Fervent", sourceId: "ab1" } });
    expect(out.flags.other).toBe(1);
  });
  it("sets the rounds on the effect's own duration and keeps its expiry", () => {
    const source = { system: { duration: { value: 5, unit: "rounds", expiry: "turn-start", sustained: false } } };
    expect(withRolledDuration(source, 6).system.duration).toEqual({ value: 6, unit: "rounds", expiry: "turn-start", sustained: false });
    expect(source.system.duration.value).toBe(5);
  });
});

describe("forcedStrikeCandidates (#2835)", () => {
  it("is unchanged with no marker, for a player-controlled creature, with two actions left, after a Strike, and with no ready Strike", () => {
    const list = [stride, strike("e1", "e1"), end];
    for (const over of [{ forced: false }, { agentControlled: false }, { actionsRemaining: 2 }, { actionsRemaining: 3 }, { attackActionUsed: true }, { hasReadyStrike: false }]) {
      expect(forcedStrikeCandidates(list, combatant, { ...ready, ...over }, deps()), JSON.stringify(over)).toBe(list);
    }
  });
  it("on its last action without a Strike narrows to the Strikes, enemies in their given order", () => {
    const list = [stride, cast, strike("e2", "e2"), strike("e1", "e1"), end];
    expect(forcedStrikeCandidates(list, combatant, ready, deps()).map((c) => c.id)).toEqual(["strike:claw:e2", "strike:claw:e1"]);
  });
  it("with no enemy Strike takes a Strike against an ally the creature can reach", () => {
    const allyStrikeCandidates = vi.fn(() => [strike("a1", "a1")]);
    const report = vi.fn();
    expect(forcedStrikeCandidates([stride, end], combatant, ready, { allyStrikeCandidates, report }).map((c) => c.targetId)).toEqual(["a1"]);
    expect(report).not.toHaveBeenCalled();
  });
  it("never builds the ally Strikes while an enemy Strike exists", () => {
    const allyStrikeCandidates = vi.fn(() => [strike("a1", "a1")]);
    forcedStrikeCandidates([strike("e1", "e1"), end], combatant, ready, { allyStrikeCandidates, report: vi.fn() });
    expect(allyStrikeCandidates).not.toHaveBeenCalled();
  });
  it("with nothing to Strike it spends the action: only End turn, one GM line naming the creature", () => {
    const report = vi.fn();
    const out = forcedStrikeCandidates([stride, cast, end], combatant, ready, { allyStrikeCandidates: none, report });
    expect(out).toEqual([end]);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][0]).toContain("Brute");
    expect(report.mock.calls[0][0]).toContain("nothing to Strike");
  });
  it("builds End turn itself when the list has none", () => {
    const out = forcedStrikeCandidates([stride], combatant, ready, deps());
    expect(out.map((c) => c.type)).toEqual(["endTurn"]);
  });
  it("never throws on an unreadable list or a failing ally builder", () => {
    expect(forcedStrikeCandidates(null, combatant, ready, deps())).toBeNull();
    const out = forcedStrikeCandidates([stride, end], combatant, ready, deps({ allyStrikeCandidates: () => { throw new Error("x"); } }));
    expect(out.map((c) => c.type)).toEqual(["endTurn"]);
  });
  it("quotes the rules text for the GM note", () => {
    expect(FORCED_STRIKE_TEXT).toContain("must use at least one of their actions to Strike each round");
  });
});

import { describe, it, expect } from "vitest";
import {
  isDefensiveAdvanceMessage, createPendingStore, armPending, peekPending, consumePending,
  clearPendingWhere, resolveTargetToken, validateTarget, pickMeleeStrike, countMapAttacks,
  mapVariantIndex, logHasMessage, activityHasMoveChild, degreeToOutcome,
} from "../scripts/defensive-advance-logic.mjs";

const featCard = (over = {}) => ({
  flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:defensive-advance"] } } },
  ...over,
});

describe("isDefensiveAdvanceMessage", () => {
  it("accepts the feat card", () => expect(isDefensiveAdvanceMessage(featCard())).toBe(true));
  it("rejects another feat's card", () => {
    const m = featCard();
    m.flags.pf2e.origin.rollOptions = ["origin:item:slug:devoted-guardian"];
    expect(isDefensiveAdvanceMessage(m)).toBe(false);
  });
  it("rejects a roll made by the feat (has a context)", () => {
    const m = featCard();
    m.flags.pf2e.context = { type: "attack-roll" };
    expect(isDefensiveAdvanceMessage(m)).toBe(false);
  });
  it("rejects a non-feat origin and junk input", () => {
    const m = featCard();
    m.flags.pf2e.origin.type = "action";
    expect(isDefensiveAdvanceMessage(m)).toBe(false);
    expect(isDefensiveAdvanceMessage(null)).toBe(false);
    expect(isDefensiveAdvanceMessage({})).toBe(false);
  });
});

describe("pending store", () => {
  const entry = (over = {}) => ({ tokenId: "t1", combatId: "k1", combatantId: "c1", round: 1, featMessageId: "m1", ...over });
  it("arms, peeks without consuming, then consumes once", () => {
    const s = createPendingStore();
    armPending(s, entry());
    expect(peekPending(s, "t1")).toEqual(entry());
    expect(peekPending(s, "t1")).toEqual(entry());
    expect(consumePending(s, "t1")).toEqual(entry());
    expect(consumePending(s, "t1")).toBeNull();
    expect(peekPending(s, "t1")).toBeNull();
  });
  it("a second arm for the same token replaces the first", () => {
    const s = createPendingStore();
    armPending(s, entry({ featMessageId: "old" }));
    armPending(s, entry({ featMessageId: "new" }));
    expect(peekPending(s, "t1").featMessageId).toBe("new");
    expect(s.size).toBe(1);
  });
  it("clearPendingWhere removes matching entries only and reports the count", () => {
    const s = createPendingStore();
    armPending(s, entry({ tokenId: "a", combatId: "k1" }));
    armPending(s, entry({ tokenId: "b", combatId: "k1" }));
    armPending(s, entry({ tokenId: "c", combatId: "k2" }));
    expect(clearPendingWhere(s, (e) => e.combatId === "k1")).toBe(2);
    expect([...s.keys()]).toEqual(["c"]);
  });
});

describe("resolveTargetToken", () => {
  it("none", () => expect(resolveTargetToken(new Set())).toEqual({ ok: false, reason: "none" }));
  it("many", () => expect(resolveTargetToken(new Set([{}, {}]))).toEqual({ ok: false, reason: "many" }));
  it("exactly one", () => {
    const tok = { id: "x" };
    expect(resolveTargetToken(new Set([tok]))).toEqual({ ok: true, token: tok });
  });
  it("tolerates null/undefined", () => {
    expect(resolveTargetToken(undefined)).toEqual({ ok: false, reason: "none" });
    expect(resolveTargetToken(null)).toEqual({ ok: false, reason: "none" });
  });
});

describe("validateTarget", () => {
  const mover = { id: "c1" };
  it("accepts a living hostile other combatant", () =>
    expect(validateTarget({ targetCombatant: { id: "c2", isDefeated: false }, moverCombatant: mover, hostile: true })).toEqual({ ok: true }));
  it("rejects a target that is not in the combat", () =>
    expect(validateTarget({ targetCombatant: undefined, moverCombatant: mover, hostile: false })).toEqual({ ok: false, reason: "not-in-combat" }));
  it("rejects the mover itself", () =>
    expect(validateTarget({ targetCombatant: { id: "c1" }, moverCombatant: mover, hostile: false })).toEqual({ ok: false, reason: "self" }));
  it("rejects a defeated target", () =>
    expect(validateTarget({ targetCombatant: { id: "c2", isDefeated: true }, moverCombatant: mover, hostile: true })).toEqual({ ok: false, reason: "defeated" }));
  it("rejects an ally", () =>
    expect(validateTarget({ targetCombatant: { id: "c2", isDefeated: false }, moverCombatant: mover, hostile: false })).toEqual({ ok: false, reason: "not-hostile" }));
});

describe("pickMeleeStrike", () => {
  const strike = (name, mod, over = {}) => ({ type: "strike", ready: true, totalModifier: mod, name, ...over });
  const opts = { reachOf: (a) => a.reach ?? 1, isMelee: (a) => !a.ranged };
  it("picks the highest modifier among melee strikes in reach", () => {
    const actions = [strike("fist", 5), strike("sword", 9), strike("bow", 12, { ranged: true })];
    expect(pickMeleeStrike(actions, 1, opts).name).toBe("sword");
  });
  it("skips strikes that are not ready or not strikes", () => {
    const actions = [strike("sheathed", 20, { ready: false }), { type: "action", totalModifier: 30 }, strike("fist", 5)];
    expect(pickMeleeStrike(actions, 1, opts).name).toBe("fist");
  });
  it("honours a longer reach and excludes a target out of reach", () => {
    const actions = [strike("fist", 5), strike("glaive", 3, { reach: 2 })];
    expect(pickMeleeStrike(actions, 2, opts).name).toBe("glaive");
    expect(pickMeleeStrike(actions, 3, opts)).toBeNull();
  });
  it("returns null with no usable strike or bad input", () => {
    expect(pickMeleeStrike([strike("bow", 9, { ranged: true })], 1, opts)).toBeNull();
    expect(pickMeleeStrike(undefined, 1, opts)).toBeNull();
  });
});

describe("MAP from the tracker log", () => {
  const atk = (over = {}) => ({ msgId: "a", isMapRelevant: true, type: "action", ...over });
  it("counts no prior attacks as variant 0", () => {
    expect(countMapAttacks([])).toBe(0);
    expect(mapVariantIndex([])).toBe(0);
  });
  it("counts map-relevant top-level entries, ignoring reactions and deferMAP", () => {
    expect(countMapAttacks([atk(), atk({ type: "reaction" }), atk({ actionModifiers: ["deferMAP"] }), { msgId: "s", isMapRelevant: false }])).toBe(1);
  });
  it("counts an activity's children, including the doubled mapIncrease2", () => {
    const activity = { msgId: "f", isMapRelevant: false, ComplexActionState: { orderedActivityChildActions: [atk({ actionModifiers: ["mapIncrease2"] })] } };
    expect(countMapAttacks([activity])).toBe(2);
  });
  // #1754: the tracker (pf2e-auto-action-tracker main.js, Tt) strips `deferMAP` from an activity's children once the
  // activity is completed (ComplexActionState.completedBy), so a finished Flurry / Triangle Shot counts its Strikes.
  // Child entries copy the activity leaf's `modifiers` into `actionModifiers` (main.js ~2896).
  const child = (mods, over = {}) => ({ msgId: "c", isMapRelevant: true, type: "attack", actionModifiers: mods, ...over });
  const activity = (slug, children, completedBy) => ({
    msgId: "act", isMapRelevant: false,
    ComplexActionState: { slug, orderedActivityChildActions: children, ...(completedBy ? { completedBy } : {}) },
  });
  it("counts a COMPLETED Flurry's two deferMAP Strikes, but not an unfinished one's", () => {
    const strikes = [child(["deferMAP"]), child(["deferMAP"])];
    expect(countMapAttacks([activity("flurry-of-blows", strikes)])).toBe(0);
    expect(countMapAttacks([activity("flurry-of-blows", strikes, "msg2")])).toBe(2);
    expect(mapVariantIndex([activity("flurry-of-blows", strikes, "msg2")])).toBe(2);
  });
  it("counts a COMPLETED Triangle Shot's three Strikes (fixedMAP2, deferMAP, combineDamage)", () => {
    const mods = ["fixedMAP2", "deferMAP", "combineDamage"];
    const strikes = [child(mods), child(mods), child(mods)];
    expect(countMapAttacks([activity("triangle-shot", strikes)])).toBe(0);
    expect(countMapAttacks([activity("triangle-shot", strikes, "msg3")])).toBe(3);
    expect(mapVariantIndex([activity("triangle-shot", strikes, "msg3")])).toBe(2);
  });
  it("a completed activity adds to the attacks made before it, and keeps its other modifiers", () => {
    const mods = ["fixedMAP2", "deferMAP", "combineDamage"];
    const log = [atk(), activity("triangle-shot", [child(mods), child(mods), child(mods)], "m")];
    expect(countMapAttacks(log)).toBe(4);
    expect(mods).toEqual(["fixedMAP2", "deferMAP", "combineDamage"]); // the log entry is not mutated
  });
  it("a completed activity's non-deferMAP and mapIncrease2 children are unchanged", () => {
    expect(countMapAttacks([activity("x", [child([]), child(["mapIncrease2"])], "m")])).toBe(3);
  });
  it("clamps the variant index to 2", () => {
    expect(mapVariantIndex([atk(), atk(), atk(), atk()])).toBe(2);
    expect(mapVariantIndex([atk()])).toBe(1);
  });
});

describe("tracker log predicates", () => {
  it("logHasMessage", () => {
    expect(logHasMessage([{ msgId: "m1" }], "m1")).toBe(true);
    expect(logHasMessage([{ msgId: "m1" }], "m2")).toBe(false);
    expect(logHasMessage(undefined, "m1")).toBe(false);
  });
  const activity = (leaves) => [{ msgId: "f", ComplexActionState: { leaves } }];
  it("activityHasMoveChild is true only once the move leaf has a claimed child", () => {
    expect(activityHasMoveChild(activity({ a: { type: "action", childActions: [{}] }, b: { type: "move", childActions: [] } }), "f")).toBe(false);
    expect(activityHasMoveChild(activity({ b: { type: "move", childActions: [{ msgId: "x" }] } }), "f")).toBe(true);
  });
  it("activityHasMoveChild is false for a missing entry or activity", () => {
    expect(activityHasMoveChild([], "f")).toBe(false);
    expect(activityHasMoveChild([{ msgId: "f" }], "f")).toBe(false);
    expect(activityHasMoveChild(undefined, "f")).toBe(false);
  });
});

describe("degreeToOutcome", () => {
  it("maps hits and crits, nothing else", () => {
    expect(degreeToOutcome(3)).toBe("criticalSuccess");
    expect(degreeToOutcome(2)).toBe("success");
    expect(degreeToOutcome(1)).toBeNull();
    expect(degreeToOutcome(0)).toBeNull();
    expect(degreeToOutcome(undefined)).toBeNull();
  });
});

import { summarizeTrackerLog } from "../scripts/defensive-advance-logic.mjs";
describe("summarizeTrackerLog (#1278 diagnostics)", () => {
  it("reports each entry and the activity leaves' satisfied/closed state", () => {
    const rows = summarizeTrackerLog([
      { msgId: "m1", slug: "defensive-advance", label: "DA", cost: 2, ComplexActionState: { activitySlug: "defensive-advance", leaves: { a: { type: "action", subtype: "raise-a-shield", satisfied: false, isClosed: false, childActions: [] }, b: { type: "move", subtype: "stride", satisfied: true, isClosed: true, childActions: [{}] } } } },
      { msgId: "m2", slug: "stride", cost: 1 },
    ]);
    expect(rows[0]).toMatchObject({ msgId: "m1", activity: "defensive-advance", completedBy: null });
    expect(rows[0].leaves.a).toEqual({ type: "action", subtype: "raise-a-shield", satisfied: false, closed: false, children: 0 });
    expect(rows[0].leaves.b.children).toBe(1);
    expect(rows[1]).toMatchObject({ msgId: "m2", cost: 1 });
    expect(summarizeTrackerLog(undefined)).toBeNull();
  });
});

import { describeChatMessage } from "../scripts/defensive-advance-logic.mjs";
describe("describeChatMessage (#1278 diagnostics)", () => {
  it("summarises a chat message without leaking its whole body", () => {
    const row = describeChatMessage({
      id: "m9", style: 1, whisper: [], speaker: { token: "t1", actor: "a1", scene: "s1", alias: "Herman" },
      flavor: `<h4 class="action"><strong>Raise a Shield</strong><span class="action-glyph">1</span></h4>${"x".repeat(500)}`,
      content: "<p>Herman raises their shield.</p>", flags: { pf2e: { origin: { type: "feat" } }, other: {} },
    });
    expect(row).toMatchObject({ id: "m9", speakerToken: "t1", speakerActor: "a1", hasGlyph: true, originType: "feat", flagKeys: ["pf2e", "other"] });
    expect(row.flavor.length).toBeLessThanOrEqual(240);
    expect(describeChatMessage(null)).toBeNull();
  });
});

import { activityHasRaiseChild, isShieldRaiseCard } from "../scripts/defensive-advance-logic.mjs";
describe("activityHasRaiseChild / isShieldRaiseCard (#1278)", () => {
  const log = (children) => [{ msgId: "m1", ComplexActionState: { leaves: { "0": { type: "action", subtype: "raise-a-shield", childActions: children }, "2": { type: "move", subtype: "stride", childActions: [{}] } } } }];
  it("sees a claimed Raise a Shield on the feat's activity only", () => {
    expect(activityHasRaiseChild(log([{ msgId: "r1" }]), "m1")).toBe(true);
    expect(activityHasRaiseChild(log([]), "m1")).toBe(false);
    expect(activityHasRaiseChild(log([{ msgId: "r1" }]), "other")).toBe(false);
    expect(activityHasRaiseChild(undefined, "m1")).toBe(false);
  });
  const row = (o = {}) => ({ hasGlyph: true, whisper: 0, speakerToken: "t1", speakerActor: "a1", flavor: '<h4 class="action"><strong>Raise a Shield</strong>', ...o });
  it("recognises pf2e's own card by token (or by actor when no token) and rejects the rest", () => {
    const who = { tokenId: "t1", actorId: "a1" };
    expect(isShieldRaiseCard(row(), who)).toBe(true);
    expect(isShieldRaiseCard(row({ speakerToken: null }), who)).toBe(true);
    expect(isShieldRaiseCard(row({ speakerToken: "t9" }), who)).toBe(false);
    expect(isShieldRaiseCard(row({ hasGlyph: false }), who)).toBe(false);
    expect(isShieldRaiseCard(row({ whisper: 1 }), who)).toBe(false);
    expect(isShieldRaiseCard(row({ flavor: "<h4 class=\"action\"><strong>Stride</strong>" }), who)).toBe(false);
    expect(isShieldRaiseCard(null, who)).toBe(false);
  });
});

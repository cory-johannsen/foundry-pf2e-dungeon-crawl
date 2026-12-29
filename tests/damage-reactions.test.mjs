// #4236 Task 2: offerEnemyDamageReactions, the shared seam that lets an NPC / AI reactor answer an enemy creature's ability damage. Injected collaborators; made-up names.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { offerEnemyDamageReactions, setDamageReactionsCore } from "../scripts/damage-reactions.mjs";

const rollOf = (total) => ({ total, formula: "2d6" });
function world({ applyResult = "applied" } = {}) {
  const calls = [];
  const protection = { resistance: 3, negate: false, after: vi.fn(async () => { calls.push("after"); }) };
  const core = {
    resolveAllyProtection: vi.fn(async (...a) => { calls.push("resolve"); return protection; }),
    applyDamageWithProtection: vi.fn(async (actor, args, p) => { calls.push("protected"); return applyResult; }),
  };
  const attacker = { id: "atk", name: "fake-brute", actor: { type: "npc", traits: new Set(["beast"]) }, token: { id: "t1" } };
  const target = { id: "tgt", name: "fake-reactor", actor: { type: "npc", traits: ["humanoid"], applyDamage: vi.fn(async () => { calls.push("plain"); return "plain-result"; }) }, token: { id: "t2" } };
  return { core, protection, attacker, target, calls, combat: { id: "c1" } };
}
let errSpy;
beforeEach(() => {
  setDamageReactionsCore(null);
  errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("offerEnemyDamageReactions", () => {
  it("resolves protection with allowNpc and allowPlayers and the incoming total (a DamageRoll shape), then applies through the protection and returns its result", async () => {
    const w = world();
    setDamageReactionsCore(w.core);
    const args = { damage: rollOf(14), token: w.target.token, outcome: "failure" };
    const r = await offerEnemyDamageReactions(w.combat, w.attacker, w.target, args);
    expect(r).toBe("applied");
    expect(w.core.resolveAllyProtection).toHaveBeenCalledWith(w.combat, w.attacker, w.target, { allowNpc: true, allowPlayers: true, incomingDamage: 14 });
    expect(w.core.applyDamageWithProtection).toHaveBeenCalledWith(w.target.actor, args, w.protection);
    expect(w.target.actor.applyDamage).not.toHaveBeenCalled();
    expect(w.calls).toEqual(["resolve", "protected"]); // the resistance resolves before the damage lands; `after` is run by applyDamageWithProtection
  });
  it("a plain number damage is the incoming total; an unreadable damage is 0", async () => {
    const w = world();
    setDamageReactionsCore(w.core);
    await offerEnemyDamageReactions(w.combat, w.attacker, w.target, { damage: 9, token: null });
    expect(w.core.resolveAllyProtection.mock.calls[0][3].incomingDamage).toBe(9);
    await offerEnemyDamageReactions(w.combat, w.attacker, w.target, { damage: undefined });
    expect(w.core.resolveAllyProtection.mock.calls[1][3].incomingDamage).toBe(0);
    await offerEnemyDamageReactions(w.combat, w.attacker, w.target, { damage: { total: "x" } });
    expect(w.core.resolveAllyProtection.mock.calls[2][3].incomingDamage).toBe(0);
  });
  it("a negated protection (a Repent) is passed straight to applyDamageWithProtection, which applies no damage and runs no after", async () => {
    const w = world({ applyResult: null });
    w.protection.negate = true;
    setDamageReactionsCore(w.core);
    expect(await offerEnemyDamageReactions(w.combat, w.attacker, w.target, { damage: rollOf(5) })).toBeNull();
    expect(w.target.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("passes allowNpc for an NPC attacker and for an AI-controlled character attacker alike", async () => {
    const w = world();
    setDamageReactionsCore(w.core);
    await offerEnemyDamageReactions(w.combat, { ...w.attacker, actor: { type: "character" } }, w.target, { damage: rollOf(1) });
    expect(w.core.resolveAllyProtection.mock.calls[0][3]).toMatchObject({ allowNpc: true, allowPlayers: true });
  });
});

describe("it never loses the damage: any failure falls back to exactly one plain applyDamage", () => {
  it("a throw in resolveAllyProtection", async () => {
    const w = world();
    w.core.resolveAllyProtection = vi.fn(async () => { throw new Error("boom"); });
    setDamageReactionsCore(w.core);
    const args = { damage: rollOf(5), token: w.target.token };
    expect(await offerEnemyDamageReactions(w.combat, w.attacker, w.target, args)).toBe("plain-result");
    expect(w.target.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.target.actor.applyDamage).toHaveBeenCalledWith(args);
    expect(w.core.applyDamageWithProtection).not.toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalledTimes(1);
  });
  it("a throw in applyDamageWithProtection", async () => {
    const w = world();
    w.core.applyDamageWithProtection = vi.fn(async () => { throw new Error("boom"); });
    setDamageReactionsCore(w.core);
    expect(await offerEnemyDamageReactions(w.combat, w.attacker, w.target, { damage: rollOf(5) })).toBe("plain-result");
    expect(w.target.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("no core set", async () => {
    const w = world();
    expect(await offerEnemyDamageReactions(w.combat, w.attacker, w.target, { damage: rollOf(5) })).toBe("plain-result");
    expect(w.target.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("an incomplete core (a missing function) and a missing attacker, combat or target token", async () => {
    const w = world();
    setDamageReactionsCore({ resolveAllyProtection: w.core.resolveAllyProtection });
    await offerEnemyDamageReactions(w.combat, w.attacker, w.target, { damage: rollOf(5) });
    expect(w.target.actor.applyDamage).toHaveBeenCalledTimes(1);
    setDamageReactionsCore(w.core);
    await offerEnemyDamageReactions(w.combat, null, w.target, { damage: rollOf(5) });
    expect(w.target.actor.applyDamage).toHaveBeenCalledTimes(2);
    expect(w.core.resolveAllyProtection).not.toHaveBeenCalled();
    await offerEnemyDamageReactions(null, w.attacker, w.target, { damage: rollOf(5) });
    expect(w.target.actor.applyDamage).toHaveBeenCalledTimes(3);
  });
  it("a throw in the fallback propagates, as a plain call would", async () => {
    const w = world();
    w.target.actor.applyDamage = vi.fn(async () => { throw new Error("plain failed"); });
    await expect(offerEnemyDamageReactions(w.combat, w.attacker, w.target, { damage: rollOf(5) })).rejects.toThrow("plain failed");
  });
  it("a missing target actor throws like the plain call (nothing to fall back to)", async () => {
    const w = world();
    setDamageReactionsCore(w.core);
    await expect(offerEnemyDamageReactions(w.combat, w.attacker, { id: "x" }, { damage: rollOf(5) })).rejects.toThrow();
  });
});

describe("deps override the module core (the test seam)", () => {
  it("uses deps when given", async () => {
    const w = world();
    const r = await offerEnemyDamageReactions(w.combat, w.attacker, w.target, { damage: rollOf(2) }, w.core);
    expect(r).toBe("applied");
    expect(w.core.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });
});

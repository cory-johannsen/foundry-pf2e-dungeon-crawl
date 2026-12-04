import { describe, it, expect, vi, beforeEach } from "vitest";
import fixtures from "./fixtures/breath-message-shapes.json";
import { classifyBreathMessage, loseAirRound, dropToZero, handleBreathMessage, resetBreathState } from "../scripts/breath-hooks.mjs";

// #1095: critical air loss, spell casts and the shared drop-to-zero path.

const MODULE = "pf2e-dungeon-crawl";
const msg = (key, id = "m1") => ({ id, ...structuredClone(fixtures[key]) });

function makeSubject({ air = 5, holding = true, name = "Victim" } = {}) {
  const effects = holding
    ? [{ id: "air", flags: { [MODULE]: { saveOutcome: { kind: "remainingAir" } } }, system: { badge: { value: air } }, update: vi.fn(async function (d) { this.system.badge.value = d["system.badge.value"]; }) }]
    : [];
  const actor = {
    id: "T1",
    name,
    itemTypes: { effect: effects },
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) effects.splice(effects.findIndex((e) => e.id === id), 1);
    }),
  };
  return { id: "c1", name, actor };
}

function makeDeps(subject, over = {}) {
  return {
    isActiveGm: () => true,
    resolveSubject: vi.fn(() => subject),
    startSuffocating: vi.fn(async () => {}),
    announce: vi.fn(async () => {}),
    ...over,
  };
}

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetBreathState();
});

describe("classifyBreathMessage", () => {
  it("classifies each fixture", () => {
    expect(classifyBreathMessage(msg("criticalHit"))).toMatchObject({ kind: "criticalHit", tokenUuid: "Scene.S1.Token.tgt" });
    expect(classifyBreathMessage(msg("criticalSaveFailureDamaging"))).toMatchObject({ kind: "criticalSaveFailure", tokenId: "vic" });
    expect(classifyBreathMessage(msg("spellCast"))).toMatchObject({ kind: "spellCast", tokenId: "cst" });
    expect(classifyBreathMessage(msg("spellCastContext"))).toMatchObject({ kind: "spellCast" });
  });
  it("ignores non-critical hits, non-damaging saves and junk", () => {
    expect(classifyBreathMessage(msg("normalHit")).kind).toBeNull();
    expect(classifyBreathMessage(msg("criticalSaveFailureNonDamaging")).kind).toBeNull();
    expect(classifyBreathMessage(null).kind).toBeNull();
    expect(classifyBreathMessage({}).kind).toBeNull();
  });
  it("treats a damaging item as damaging even without the roll option", () => {
    const m = msg("criticalSaveFailureNonDamaging");
    m.item = { system: { damage: { fire: { formula: "2d6" } } } };
    expect(classifyBreathMessage(m).kind).toBe("criticalSaveFailure");
  });
});

describe("handleBreathMessage", () => {
  it("a critical hit on a breath-holder loses exactly one round; a normal hit does nothing", async () => {
    const s = makeSubject({ air: 5 });
    const deps = makeDeps(s);
    await handleBreathMessage(msg("criticalHit"), deps);
    expect(s.actor.itemTypes.effect[0].system.badge.value).toBe(4);
    await handleBreathMessage(msg("normalHit", "m2"), deps);
    expect(s.actor.itemTypes.effect[0].system.badge.value).toBe(4);
  });
  it("a critical hit on a non-holder, or an unresolved target, does nothing", async () => {
    const s = makeSubject({ holding: false });
    const deps = makeDeps(s);
    await handleBreathMessage(msg("criticalHit"), deps);
    expect(deps.startSuffocating).not.toHaveBeenCalled();
    await handleBreathMessage(msg("criticalHit", "m2"), makeDeps(null));
  });
  it("a critical save failure loses a round only against a damaging effect", async () => {
    const s = makeSubject({ air: 3 });
    const deps = makeDeps(s);
    await handleBreathMessage(msg("criticalSaveFailureNonDamaging"), deps);
    expect(s.actor.itemTypes.effect[0].system.badge.value).toBe(3);
    await handleBreathMessage(msg("criticalSaveFailureDamaging", "m2"), deps);
    expect(s.actor.itemTypes.effect[0].system.badge.value).toBe(2);
  });
  it("de-duplicates by message id", async () => {
    const s = makeSubject({ air: 5 });
    const deps = makeDeps(s);
    await handleBreathMessage(msg("criticalHit"), deps);
    await handleBreathMessage(msg("criticalHit"), deps);
    expect(s.actor.itemTypes.effect[0].system.badge.value).toBe(4);
  });
  it("dropping to 0 starts suffocating once; a second source the same turn is a no-op", async () => {
    const s = makeSubject({ air: 1 });
    const deps = makeDeps(s);
    await handleBreathMessage(msg("criticalHit"), deps);
    await handleBreathMessage(msg("spellCast", "m2"), deps);
    expect(deps.startSuffocating).toHaveBeenCalledTimes(1);
    expect(deps.announce).toHaveBeenCalledTimes(1);
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("runs out of air"));
  });
  it("concurrent drops start suffocating once", async () => {
    const s = makeSubject({ air: 5 });
    const deps = makeDeps(s);
    await Promise.all([dropToZero(s, deps), dropToZero(s, deps)]);
    expect(deps.startSuffocating).toHaveBeenCalledTimes(1);
  });
  it("a spell cast zeros the air and starts suffocating", async () => {
    const s = makeSubject({ air: 5 });
    const deps = makeDeps(s);
    await handleBreathMessage(msg("spellCastContext"), deps);
    expect(s.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["air"]);
    expect(deps.startSuffocating).toHaveBeenCalledWith(s);
  });
  it("non-GM clients ignore everything", async () => {
    const s = makeSubject({ air: 5 });
    const deps = makeDeps(s, { isActiveGm: () => false });
    await handleBreathMessage(msg("spellCast"), deps);
    expect(deps.resolveSubject).not.toHaveBeenCalled();
    expect(s.actor.itemTypes.effect).toHaveLength(1);
  });
  it("a thrown error is caught and logged", async () => {
    const deps = makeDeps(null, { resolveSubject: () => { throw new Error("boom"); } });
    await expect(handleBreathMessage(msg("criticalHit"), deps)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});

describe("loseAirRound", () => {
  it("reports decremented / dropped / none", async () => {
    expect(await loseAirRound(makeSubject({ air: 5 }), makeDeps(null))).toBe("decremented");
    expect(await loseAirRound(makeSubject({ air: 1 }), makeDeps(null))).toBe("dropped");
    expect(await loseAirRound(makeSubject({ holding: false }), makeDeps(null))).toBe("none");
  });
});

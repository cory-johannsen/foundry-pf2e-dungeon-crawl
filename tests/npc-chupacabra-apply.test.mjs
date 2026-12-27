import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { applyBloodDrain } from "../scripts/npc-blood-drain-apply.mjs";
import { seedRestrictedExtraActions } from "../scripts/combat-leaves.mjs";
import { initAgentTurnState, extraActionPermits, liveExtraActions } from "../scripts/agent-candidates.mjs";

// #2739: Suck Blood / Chupar through the real executor: Drained 1 until healed on the victim, and the recurring restricted Quickened on the user,
// created once and never stacked, then read by the real seeding and the real permit check.
const MODULE = "pf2e-dungeon-crawl";
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const SUCK = TABLE.find((e) => e.descriptionHash === "1213d56b4d56cd");
const CHUPAR = TABLE.find((e) => e.descriptionHash === "068bdbfa36fbbb");

function world(entry, { quickened = null, untilHealed = "applied", createThrows = false } = {}) {
  const effects = [];
  const conditions = quickened === "condition" ? [{ slug: "quickened" }] : [];
  if (quickened === "restricted") effects.push({ flags: { [MODULE]: { restrictedQuickened: { restrictTo: ["step"], round: 2 } } } });
  const actor = { name: "Chupacabra", itemTypes: { effect: effects }, conditions };
  const combatant = { id: "c1", name: "Chupacabra", actor };
  const target = { id: "pc", name: "Hero", actor: {} };
  const created = [];
  const deps = {
    applyUntilHealed: vi.fn(async () => untilHealed),
    createEffect: vi.fn(async (a, src) => { if (createThrows) throw new Error("boom"); created.push(src); a.itemTypes.effect.push(structuredClone(src)); }),
  };
  return { actor, combatant, target, deps, created, go: () => applyBloodDrain({ combatant, item: { name: entry.name }, entry, target }, deps) };
}

describe("applyBloodDrain with quickenedMinute", () => {
  it.each([["Suck Blood", () => SUCK], ["Chupar", () => CHUPAR]])("%s: Drained 1 until healed on the target and one Quickened effect on the user", async (_n, get) => {
    const w = world(get());
    const r = await w.go();
    expect(w.deps.applyUntilHealed).toHaveBeenCalledWith(w.target, 1);
    expect(w.created).toHaveLength(1);
    expect(w.deps.createEffect.mock.calls[0][0]).toBe(w.actor);
    const f = w.created[0].flags[MODULE];
    expect(f).toMatchObject({ quickenedBy: get().key, agentSelfEffect: true, restrictedQuickened: { restrictTo: ["strike", "stride"], recurring: true } });
    expect(w.created[0].system.duration).toEqual({ value: 1, unit: "minutes", expiry: "turn-start", sustained: false });
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "pc", name: "Hero" } });
    expect(r.text).toMatch(/Hero is Drained 1 until it is healed/);
    expect(r.text).toMatch(/Chupacabra is Quickened for 1 minute \(Strike or Stride only\)/);
    expect(r).not.toHaveProperty("gmNote");
  });
  it("another restricted Quickened no longer blocks it (#2960: one shared extra action): the second effect is created and Drained applies", async () => {
    const w = world(SUCK, { quickened: "restricted" });
    const r = await w.go();
    expect(w.created).toHaveLength(1);
    expect(w.deps.applyUntilHealed).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/Chupacabra is Quickened for 1 minute \(Strike or Stride only\)/);
    expect(r.text).not.toMatch(/not stacked/);
    expect(w.actor.itemTypes.effect.filter((e) => e.flags[MODULE].restrictedQuickened)).toHaveLength(2);
  });
  it("a real Quickened condition no longer blocks it (#3972: RAW one extra action from any mix of sources; the condition's own is not modelled): the effect is created and Drained applies", async () => {
    const w = world(SUCK, { quickened: "condition" });
    const r = await w.go();
    expect(w.created).toHaveLength(1);
    expect(w.deps.applyUntilHealed).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/Chupacabra is Quickened for 1 minute/);
    expect(r.text).not.toMatch(/not stacked/);
  });
  it("a second use while the effect exists adds nothing (the effect is the guard)", async () => {
    const w = world(SUCK);
    await w.go();
    await w.go();
    expect(w.created).toHaveLength(1);
  });
  it("a throwing createEffect leaves Drained applied and adds a GM note", async () => {
    const w = world(SUCK, { createThrows: true });
    const r = await w.go();
    expect(r.text).toMatch(/Hero is Drained 1 until it is healed/);
    expect(r.gmNote).toMatch(/Quickened could not be applied.*boom.*Strike or Stride/);
    expect(r.tone).toBe("success");
  });
  it("a missing quickened-condition/createEffect read never throws; the victim is still drained", async () => {
    const w = world(SUCK);
    w.combatant.actor = null;
    await expect(w.go()).resolves.toMatchObject({ performed: true });
  });
  it("Drained already present (the same source) still gives the Quickened; a failed Drained is a note and the Quickened stands", async () => {
    const present = world(SUCK, { untilHealed: "present" });
    const rp = await present.go();
    expect(present.created).toHaveLength(1);
    expect(rp.text).toMatch(/already Drained/);
    const failed = world(SUCK, { untilHealed: "failed" });
    const rf = await failed.go();
    expect(failed.created).toHaveLength(1);
    expect(rf.gmNote).toMatch(/Drained 1 until healed could not be applied/);
  });
  it("the Quickened alone landing makes the card a success even when Drained could not be applied", async () => {
    const w = world(SUCK, { untilHealed: "failed" });
    const r = await w.go();
    expect(r.tone).toBe("success");
    const own = world(SUCK, { untilHealed: "failed" });
    own.actor.itemTypes.effect.push({ flags: { [MODULE]: { quickenedBy: SUCK.key, restrictedQuickened: { restrictTo: ["strike", "stride"], recurring: true } } } });
    expect((await own.go()).tone).toBe("failure"); // its own effect still blocks the grant: nothing landed
  });
  it("an entry without quickenedMinute never creates an effect", async () => {
    const other = TABLE.find((e) => e.ability === "bloodDrain" && !e.quickenedMinute && e.requires === "heldGrabbed" && e.damage);
    const w = world(other);
    w.deps.rollDamage = async () => ({}); w.deps.applyDamage = async () => ({ dealt: 1 }); w.deps.grantTempHp = async () => {}; w.deps.targetHasTrait = () => false;
    await w.go();
    expect(w.deps.createEffect).not.toHaveBeenCalled();
  });
});

describe("the created effect through the real seeding and permit check (live shape: itemTypes.effect Array, the flag at flags[MODULE])", () => {
  const combatAt = (actor, round, turn = 1) => ({ round, turn, combatants: [{ id: "c1", actor }] });
  it("seeds one Strike-or-Stride extra action on each of three successive turns, and nothing else is permitted", async () => {
    const w = world(SUCK);
    await w.go();
    for (const round of [3, 4, 5]) {
      const state = seedRestrictedExtraActions(combatAt(w.actor, round), "c1", initAgentTurnState());
      expect(state.extraActions).toEqual([{ count: 1, restrictTo: ["strike", "stride"], expiresAt: { round, turn: 1 } }]);
      const [extra] = liveExtraActions(state.extraActions, { round, turn: 1 });
      expect(extraActionPermits(extra, { type: "strike", cost: 1 })).toBe(true);
      expect(extraActionPermits(extra, { type: "npcMove", kind: "strike", cost: 1 })).toBe(true);
      expect(extraActionPermits(extra, { type: "stride", cost: 1 })).toBe(true);
      expect(extraActionPermits(extra, { type: "cast", cost: 1 })).toBe(false);
      expect(extraActionPermits(extra, { type: "npcSelf", cost: 1 })).toBe(false);
      expect(extraActionPermits(extra, { type: "strike", cost: 2 })).toBe(false);
    }
  });
  it("a user blocked by another restricted Quickened seeds one action only (the other effect's), never two", async () => {
    const w = world(SUCK, { quickened: "restricted" });
    await w.go();
    const recurring = seedRestrictedExtraActions({ round: 2, turn: 1, combatants: [{ id: "c1", actor: w.actor }] }, "c1", initAgentTurnState());
    expect(recurring.extraActions).toHaveLength(1);
  });
});

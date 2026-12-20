import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { drainDecayMarker, decayDue, markDrainDecay, runDrainDecay, registerDrainDecayHooks, DECAY_SECONDS } from "../scripts/drain-decay.mjs";
import { applyDrainVariant } from "../scripts/npc-drain-variants-apply.mjs";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { actorOf, MODULE } from "./helpers/drain-riders-world.mjs";

// #2746: "A creature's drained condition decreases by 1 per hour" (Strangleroot, Drain Blood, pf2e 8.7.2). The Drained stays the plain
// condition; a marker effect schedules the hourly decrease; the hook lowers the creature's whole drained value whatever raised it.
const NOW = 10000;
const H = 3600;
const marker = (nextDecayAt = NOW + H) => ({ name: "Drained decays hourly", type: "effect", system: { duration: { value: -1, unit: "unlimited" } }, flags: { [MODULE]: { drainDecay: { nextDecayAt, sourceActorId: "st" } } } });
const markerOf = (a) => a.itemTypes.effect.find((e) => e.flags?.[MODULE]?.drainDecay);

describe("drainDecayMarker / decayDue", () => {
  it("the marker grants no condition, is not agent-tagged (the combat-end sweep removes unlimited agent effects), and schedules an hour on", () => {
    const m = drainDecayMarker({ sourceActorId: "st", now: NOW });
    expect(m).toMatchObject({ name: "Drained decays hourly", type: "effect" });
    expect(m.flags[MODULE].drainDecay).toEqual({ nextDecayAt: NOW + H, sourceActorId: "st" });
    expect(m.flags[MODULE].agentSelfEffect).toBeUndefined();
    expect(m.flags[MODULE].endsWithCombat).toBeUndefined();
    expect(m.system.duration.unit).toBe("unlimited");
    expect((m.system.rules ?? []).some((r) => r.key === "GrantItem")).toBe(false);
    expect(DECAY_SECONDS).toBe(H);
  });
  it("decayDue: 0 before the time, 1 at it, the catch-up count after, 0 for junk", () => {
    const f = { nextDecayAt: NOW };
    expect(decayDue(f, NOW - 1)).toBe(0);
    expect(decayDue(f, NOW)).toBe(1);
    expect(decayDue(f, NOW + H - 1)).toBe(1);
    expect(decayDue(f, NOW + 3 * H + 1800)).toBe(4);
    expect(decayDue({ nextDecayAt: "x" }, NOW)).toBe(0);
    expect(decayDue(undefined, NOW)).toBe(0);
  });
});

describe("markDrainDecay", () => {
  it("creates one marker; a victim that already has it keeps its schedule", async () => {
    const v = actorOf("v", { conds: { drained: 1 } });
    expect(await markDrainDecay(v, { sourceActorId: "st", now: NOW })).toBe(true);
    expect(await markDrainDecay(v, { sourceActorId: "st", now: NOW + 500 })).toBe(true);
    const fx = v.itemTypes.effect.filter((e) => e.flags[MODULE].drainDecay);
    expect(fx).toHaveLength(1);
    expect(fx[0].flags[MODULE].drainDecay.nextDecayAt).toBe(NOW + H);
  });
});

describe("runDrainDecay", () => {
  const ctx = (extra = {}) => ({ isGm: () => true, ...extra });
  it("at nextDecayAt the drained VALUE falls by 1 whatever raised it, and the next decay is an hour on", async () => {
    const v = actorOf("v", { conds: { drained: 3 }, effects: [marker(NOW)] });
    const r = await runDrainDecay([v], NOW, ctx());
    expect(r).toEqual({ lowered: 1, removed: 0 });
    expect(v.getCondition("drained").value).toBe(2);
    expect(markerOf(v).flags[MODULE].drainDecay.nextDecayAt).toBe(NOW + H);
  });
  it("3.5 hours late lowers by 4 (capped by the value), keeps the half hour pending, the marker goes at 0", async () => {
    const v = actorOf("v", { conds: { drained: 5 }, effects: [marker(NOW)] });
    await runDrainDecay([v], NOW + 3 * H + 1800, ctx());
    expect(v.getCondition("drained").value).toBe(1);
    expect(markerOf(v).flags[MODULE].drainDecay.nextDecayAt).toBe(NOW + 4 * H);
    const w = actorOf("w", { conds: { drained: 2 }, effects: [marker(NOW)] });
    const r = await runDrainDecay([w], NOW + 5 * H, ctx());
    expect(w.getCondition("drained")).toBeNull();
    expect(markerOf(w)).toBeUndefined();
    expect(r.removed).toBe(1);
  });
  it("the marker is deleted when drained is already gone for another reason (rest, healing magic), and nothing is lowered", async () => {
    const v = actorOf("v", { effects: [marker(NOW + H)] });
    const r = await runDrainDecay([v], NOW + 10, ctx());
    expect(r).toEqual({ lowered: 0, removed: 1 });
    expect(markerOf(v)).toBeUndefined();
  });
  it("before the hour nothing changes; a creature without the marker is untouched", async () => {
    const early = actorOf("a", { conds: { drained: 2 }, effects: [marker(NOW)] });
    const never = actorOf("b", { conds: { drained: 2 } });
    expect(await runDrainDecay([early, never], NOW - 1, ctx())).toEqual({ lowered: 0, removed: 0 });
    await runDrainDecay([never], NOW + 100 * H, ctx());
    expect(early.getCondition("drained").value).toBe(2);
    expect(never.getCondition("drained").value).toBe(2);
  });
  it("a non-GM client does nothing", async () => {
    const v = actorOf("v", { conds: { drained: 2 }, effects: [marker(NOW)] });
    expect(await runDrainDecay([v], NOW + H, ctx({ isGm: () => false }))).toEqual({ lowered: 0, removed: 0 });
    expect(v.getCondition("drained").value).toBe(2);
  });
  it("a throwing write is skipped and the rest still run (never throws)", async () => {
    const bad = actorOf("bad", { conds: { drained: 2 }, effects: [marker(NOW)] });
    bad.decreaseCondition = vi.fn(async () => { throw new Error("boom"); });
    const ok = actorOf("ok", { conds: { drained: 2 }, effects: [marker(NOW)] });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runDrainDecay([bad, ok, null], NOW, ctx());
    expect(ok.getCondition("drained").value).toBe(1);
    expect(r.lowered).toBe(1);
    spy.mockRestore();
  });
});

describe("registerDrainDecayHooks", () => {
  it("registers updateWorldTime, which scans the scene's token actors plus world actors carrying the marker, once each", async () => {
    const hooks = { on: vi.fn() };
    const v = actorOf("v", { conds: { drained: 2 }, effects: [marker(NOW)] });
    const plain = actorOf("p", { conds: { drained: 2 } });
    registerDrainDecayHooks(hooks, { isGm: () => true, actors: () => [v, plain, v] });
    expect(hooks.on).toHaveBeenCalledWith("updateWorldTime", expect.any(Function));
    await hooks.on.mock.calls[0][1](NOW, 60);
    expect(v.getCondition("drained").value).toBe(1);
    expect(plain.getCondition("drained").value).toBe(2);
  });
});

describe("the Strangleroot's Drain Blood marks the victim (apply level)", () => {
  const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
  const entry = TABLE.find((e) => e.ability === "strangleDrain");
  const mk = (id, drained = 0) => ({ id, name: id, actor: { id, name: id, system: { attributes: { hp: { value: 10, max: 50, temp: 0 } } }, drained } });
  const deps = (over = {}) => ({
    rollDamage: async (formula, type) => ({ formula, type, total: 14 }), applyDamage: async () => ({ dealt: 14 }), conditionValue: (a) => a.drained,
    applyCondition: vi.fn(async (v, _s, value) => { if (v.actor.drained >= value) return false; v.actor.drained = value; return true; }),
    kill: vi.fn(), heal: async (n) => ({ performed: true, healed: n }), createEngorged: vi.fn(async () => true), markDrainDecay: vi.fn(async () => true), ...over,
  });
  it("still applies the plain Drained step (1, then +1) and marks the victim; the not-modeled note is gone", async () => {
    for (const [before, after] of [[0, 1], [1, 2]]) {
      const d = deps();
      const v = mk("v", before);
      const r = await applyDrainVariant({ combatant: mk("st"), item: { name: "Drain Blood" }, entry, target: v }, d);
      expect(v.actor.drained).toBe(after);
      expect(d.markDrainDecay).toHaveBeenCalledWith(v);
      expect(r.text).toMatch(/Drained decreases by 1 per hour/);
      expect(r.gmNote ?? "").not.toMatch(/per hour|not modeled/);
    }
  });
  it("a victim that resists the drain (the condition negated) is not marked", async () => {
    const d = deps({ applyCondition: vi.fn(async () => "negated") });
    await applyDrainVariant({ combatant: mk("st"), item: { name: "Drain Blood" }, entry, target: mk("v") }, d);
    expect(d.markDrainDecay).not.toHaveBeenCalled();
  });
  it("unreadable damage still gets its own GM note when the decay could not be scheduled (the notes do not mask each other)", async () => {
    const d = deps({ applyDamage: async () => ({ dealt: null }), markDrainDecay: vi.fn(async () => false) });
    const r = await applyDrainVariant({ combatant: mk("st"), item: { name: "Drain Blood" }, entry, target: mk("v") }, d);
    expect(r.gmNote).toMatch(/dealt could not be read/);
    expect(r.gmNote).toMatch(/per hour/);
  });
  it("a kill at Drained 5 marks nothing; a failing mark is a GM note", async () => {
    const d = deps();
    await applyDrainVariant({ combatant: mk("st"), item: { name: "Drain Blood" }, entry, target: mk("v", 4) }, d);
    expect(d.kill).toHaveBeenCalled();
    expect(d.markDrainDecay).not.toHaveBeenCalled();
    const d2 = deps({ markDrainDecay: vi.fn(async () => { throw new Error("boom"); }) });
    const r = await applyDrainVariant({ combatant: mk("st"), item: { name: "Drain Blood" }, entry, target: mk("v") }, d2);
    expect(r.gmNote).toMatch(/per hour/);
  });
});

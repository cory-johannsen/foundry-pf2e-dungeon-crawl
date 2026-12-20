import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { bloodEngorgedEffect, isEngorged, endEngorged, renewEngorged, ENGORGED_SECONDS } from "../scripts/blood-engorged.mjs";
import { applyDrainVariant } from "../scripts/npc-drain-variants-apply.mjs";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { actorOf, MODULE } from "./helpers/drain-riders-world.mjs";

// #2746: the Blood Engorged effect (1 hour of world time, bleed immunity lost while it lasts).
const NOW = 5000;
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;

describe("bloodEngorgedEffect", () => {
  it("is a 1-hour world-time effect with the stamp, the adjustment, the agent tag and NO endsWithCombat (a 1-hour state outlasts the fight)", () => {
    const e = bloodEngorgedEffect({ name: "Strangleroot", now: NOW });
    expect(e).toMatchObject({ name: "Blood Engorged", type: "effect" });
    expect(e.system.duration).toEqual({ value: 1, unit: "hours", expiry: null, sustained: false });
    expect(ENGORGED_SECONDS).toBe(3600);
    const f = e.flags[MODULE];
    expect(f.bloodEngorged).toEqual({ expiresAtWorldTime: NOW + 3600 });
    expect(f.agentSelfEffect).toBe(true);
    expect(f.endsWithCombat).toBeUndefined();
    expect(f.iwrAdjustments).toEqual([{ source: "Blood Engorged", stackKey: "blood-engorged", kind: "immunityIgnore", types: ["bleed"], appliesTo: "creatures" }]);
    expect(e.system.rules).toEqual([]);
  });
});

describe("isEngorged / endEngorged / renewEngorged", () => {
  it("isEngorged: false when absent, expired (<= now) or deleted; true while unexpired", async () => {
    const st = actorOf("st", { effects: [bloodEngorgedEffect({ name: "S", now: NOW })] });
    expect(isEngorged(st, NOW + 1)).toBe(true);
    expect(isEngorged(st, NOW + 3600)).toBe(false);
    expect(isEngorged(actorOf("x"), NOW)).toBe(false);
    expect(isEngorged(null, NOW)).toBe(false);
    expect(await endEngorged(st)).toBe(1);
    expect(isEngorged(st, NOW + 1)).toBe(false);
    expect(await endEngorged(st)).toBe(0);
  });
  it("renewEngorged leaves exactly one effect, the new expiry (a second Drain Blood renews, never duplicates)", async () => {
    const st = actorOf("st");
    expect(await renewEngorged(st, { name: "S", now: NOW })).toBe(true);
    expect(await renewEngorged(st, { name: "S", now: NOW + 1000 })).toBe(true);
    const fx = st.itemTypes.effect;
    expect(fx).toHaveLength(1);
    expect(fx[0].flags[MODULE].bloodEngorged.expiresAtWorldTime).toBe(NOW + 1000 + 3600);
  });
  it("a failing create is false, never thrown", async () => {
    const st = actorOf("st");
    st.createEmbeddedDocuments = vi.fn(async () => { throw new Error("no"); });
    expect(await renewEngorged(st, { name: "S", now: NOW })).toBe(false);
  });
});

describe("the Strangleroot's Drain Blood engorges the user (apply level)", () => {
  const entry = TABLE.find((e) => e.ability === "strangleDrain");
  const mk = (id, o = {}) => ({ id, name: id, actor: { id, name: id, system: { attributes: { hp: { value: 10, max: 50, temp: 0 }, ...o } }, drained: 0 } });
  const deps = (over = {}) => ({
    rollDamage: async (formula, type) => ({ formula, type, total: 14 }),
    applyDamage: async () => ({ dealt: 14 }), conditionValue: (a) => a.drained,
    applyCondition: async (v) => { v.actor.drained = 1; return true; }, kill: vi.fn(), heal: async (n) => ({ performed: true, healed: n }),
    createEngorged: vi.fn(async () => true), markDrainDecay: vi.fn(async () => true), ...over,
  });
  it("calls createEngorged for the user whether or not the drain dealt damage, and the card says so (no GM note about it)", async () => {
    for (const dealt of [14, 0]) {
      const d = deps({ applyDamage: async () => ({ dealt }) });
      const user = mk("st");
      const r = await applyDrainVariant({ combatant: user, item: { name: "Drain Blood" }, entry, target: mk("v") }, d);
      expect(d.createEngorged).toHaveBeenCalledWith(user);
      expect(r.text).toMatch(/blood engorged for 1 hour/);
      expect(r.gmNote ?? "").not.toMatch(/engorged/);
    }
  });
  it("engorges even when nothing landed at all (damage 0 and the Drained negated): 'uses Drain Blood' is the trigger", async () => {
    const d = deps({ applyDamage: async () => ({ dealt: 0 }), applyCondition: async () => "negated" });
    const user = mk("st");
    const r = await applyDrainVariant({ combatant: user, item: { name: "Drain Blood" }, entry, target: mk("v") }, d);
    expect(d.createEngorged).toHaveBeenCalledWith(user);
    expect(r.tone).toBe("failure");
  });
  it("a throwing createEngorged is a GM note and the drain stands", async () => {
    const d = deps({ createEngorged: vi.fn(async () => { throw new Error("boom"); }) });
    const v = mk("v");
    const r = await applyDrainVariant({ combatant: mk("st"), item: { name: "Drain Blood" }, entry, target: v }, d);
    expect(v.actor.drained).toBe(1);
    expect(r.gmNote).toMatch(/engorged/);
  });
});

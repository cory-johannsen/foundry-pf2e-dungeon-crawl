import { describe, it, expect, vi } from "vitest";
import {
  stunningBlowsActive, hasStunningBlows, dealtDamage, degreeToStunned, resolveStunningBlows, totalHitPoints,
} from "../scripts/stunning-blows.mjs";

const feat = { slug: "stunning-blows", type: "feat" };
const monkActor = (on = true, withFeat = true) => ({
  items: withFeat ? [feat] : [],
  rules: [{ key: "RollOption", option: "stunning-blows", value: on }],
});
const monk = (actor = monkActor()) => ({ id: "m", name: "Monk", actor });
const target = (hp = 20) => ({ id: "t", name: "Ogre", isDefeated: false, actor: { system: { attributes: { hp: { value: hp } } } } });

const deps = (over = {}) => ({
  rollSave: vi.fn(async () => "failure"),
  applyCondition: vi.fn(async () => true),
  classDc: vi.fn(() => 24),
  localize: (key, data) => `${key}|${JSON.stringify(data ?? {})}`,
  log: { error: vi.fn() },
  ...over,
});

describe("stunningBlowsActive", () => {
  it("needs the feat and the toggle on", () => {
    expect(stunningBlowsActive(monkActor(true))).toBe(true);
    expect(stunningBlowsActive(monkActor(false))).toBe(false);
    expect(stunningBlowsActive(monkActor(true, false))).toBe(false);
  });
  it("treats an AI Monk with the feat as on, regardless of the toggle", () => {
    expect(stunningBlowsActive(monkActor(false), { agentControlled: true })).toBe(true);
    expect(stunningBlowsActive(monkActor(true, false), { agentControlled: true })).toBe(false);
  });
  it("falls back to the damage roll options when there is no rule object", () => {
    const a = { items: [feat], rules: [], rollOptions: { damage: { "stunning-blows": true } } };
    expect(stunningBlowsActive(a)).toBe(true);
    expect(hasStunningBlows({ items: { contents: [feat] } })).toBe(true);
  });
});

describe("dealtDamage / degreeToStunned / totalHitPoints", () => {
  it("needs a hit and applied damage above 0", () => {
    expect(dealtDamage({ outcomes: ["success", "failure"], appliedDamage: 5 })).toBe(true);
    expect(dealtDamage({ outcomes: ["success", "success"], appliedDamage: 0 })).toBe(false);
    expect(dealtDamage({ outcomes: ["failure", "criticalFailure"], appliedDamage: 9 })).toBe(false);
  });
  it("maps all four degrees", () => {
    expect(degreeToStunned("criticalSuccess")).toBe(0);
    expect(degreeToStunned("success")).toBe(0);
    expect(degreeToStunned("failure")).toBe(1);
    expect(degreeToStunned("criticalFailure")).toBe(3);
  });
  it("sums HP and temp HP", () => {
    expect(totalHitPoints({ system: { attributes: { hp: { value: 10, temp: 3 } } } })).toBe(13);
  });
});

describe("resolveStunningBlows", () => {
  const base = { combat: {}, monk: monk(), target: target(), outcomes: ["success", "failure"], appliedDamage: 6 };

  it("rolls once against the class DC and applies Stunned 1 on a failure", async () => {
    const d = deps();
    const r = await resolveStunningBlows({ ...base, deps: d });
    expect(d.rollSave).toHaveBeenCalledTimes(1);
    expect(d.rollSave.mock.calls[0][3]).toBe(24);
    expect(d.applyCondition).toHaveBeenCalledTimes(1);
    expect(d.applyCondition.mock.calls[0][2]).toEqual({ slug: "stunned", value: 1 });
    expect(r).toMatchObject({ fired: true, outcome: "failure", stunned: 1, dc: 24 });
    expect(r.text).toContain("StunningBlows.Stunned");
  });

  it("applies Stunned 3 on a critical failure, once", async () => {
    const d = deps({ rollSave: vi.fn(async () => "criticalFailure") });
    const r = await resolveStunningBlows({ ...base, deps: d });
    expect(d.applyCondition).toHaveBeenCalledTimes(1);
    expect(d.applyCondition.mock.calls[0][2].value).toBe(3);
    expect(r.stunned).toBe(3);
  });

  it("applies nothing on a success", async () => {
    const d = deps({ rollSave: vi.fn(async () => "success") });
    const r = await resolveStunningBlows({ ...base, deps: d });
    expect(d.applyCondition).not.toHaveBeenCalled();
    expect(r).toMatchObject({ fired: true, stunned: 0 });
    expect(r.text).toContain("StunningBlows.Resisted");
  });

  it("reports an immune target as not stunned", async () => {
    const d = deps({ applyCondition: vi.fn(async () => false) });
    const r = await resolveStunningBlows({ ...base, deps: d });
    expect(r.text).toContain("StunningBlows.Unaffected");
  });

  it.each([
    ["toggle off", { monk: monk(monkActor(false)) }],
    ["no feat", { monk: monk(monkActor(true, false)) }],
    ["applied damage 0", { appliedDamage: 0 }],
    ["no hit", { outcomes: ["failure", "failure"] }],
    ["target defeated", { target: { ...target(), isDefeated: true } }],
    ["target at 0 HP", { target: target(0) }],
  ])("rolls no save: %s", async (_n, over) => {
    const d = deps();
    const r = await resolveStunningBlows({ ...base, ...over, deps: d });
    expect(r.fired).toBe(false);
    expect(d.rollSave).not.toHaveBeenCalled();
  });

  it("an AI Monk with the toggle off still rolls", async () => {
    const d = deps();
    const r = await resolveStunningBlows({ ...base, monk: monk(monkActor(false)), agentControlled: true, deps: d });
    expect(r.fired).toBe(true);
  });

  it("logs and swallows a throwing dep", async () => {
    const d = deps({ rollSave: vi.fn(async () => { throw new Error("boom"); }) });
    const r = await resolveStunningBlows({ ...base, deps: d });
    expect(r).toEqual({ fired: false });
    expect(d.log.error).toHaveBeenCalledTimes(1);
    expect(d.log.error.mock.calls[0][0]).toContain("#1751:");
  });
});

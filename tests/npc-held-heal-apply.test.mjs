import { describe, it, expect, vi } from "vitest";
import { applyHeldHeal } from "../scripts/npc-held-heal-apply.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";

// #3041 Task 3: the There, There executor: the held creature regains the entry's amount, nothing else.
const ENTRY = { key: "grab-save|there-there-x", ability: "heldHeal", name: "There, There", requires: "heldGrabbed", heal: { amount: 10 } };
const ctx = (over = {}) => ({ combatant: { id: "c1", name: "Demom", actor: { id: "demom" } }, item: { name: "There, There" }, entry: ENTRY, target: { id: "v1", name: "Hero", actor: { id: "hero" } }, ...over });
const deps = (over = {}) => ({
  healTarget: vi.fn(async (_victim, amount) => ({ performed: true, healed: amount })),
  rollSave: vi.fn(), rollDamage: vi.fn(), applyDamage: vi.fn(), applyCondition: vi.fn(), applyEffect: vi.fn(), applyUntilHealed: vi.fn(), grantTempHp: vi.fn(), heal: vi.fn(), kill: vi.fn(), setImmunityUntil: vi.fn(),
  ...over,
});
const untouched = (d) => ["rollSave", "rollDamage", "applyDamage", "applyCondition", "applyEffect", "applyUntilHealed", "grantTempHp", "heal", "kill", "setImmunityUntil"];

describe("applyHeldHeal", () => {
  it("heals the held creature by the entry's amount and does nothing else", async () => {
    const d = deps();
    const r = await applyHeldHeal(ctx(), d);
    expect(d.healTarget).toHaveBeenCalledTimes(1);
    expect(d.healTarget).toHaveBeenCalledWith(expect.objectContaining({ id: "v1" }), 10);
    for (const name of untouched(d)) expect(d[name], name).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "v1", name: "Hero" }, healed: 10 });
    expect(r.text).toBe("Hero regains 10 HP");
    expect(r.gmNote).toBeUndefined();
  });
  it("reports what was actually regained when the creature was nearly full (capped at maximum HP)", async () => {
    const r = await applyHeldHeal(ctx(), deps({ healTarget: vi.fn(async () => ({ performed: true, healed: 4 })) }));
    expect(r).toMatchObject({ performed: true, healed: 4 });
    expect(r.text).toBe("Hero regains 4 HP");
  });
  it("a creature already at full HP still counts as used (nothing healed, a neutral tone)", async () => {
    const r = await applyHeldHeal(ctx(), deps({ healTarget: vi.fn(async () => ({ performed: true, healed: 0 })) }));
    expect(r).toMatchObject({ performed: true, tone: "neutral", healed: 0 });
    expect(r.text).toBe("Hero is already at full HP");
  });
  it("a heal that could not be applied spends nothing; a throwing one too", async () => {
    expect(await applyHeldHeal(ctx(), deps({ healTarget: vi.fn(async () => ({ performed: false })) }))).toEqual({ performed: false });
    expect(await applyHeldHeal(ctx(), deps({ healTarget: vi.fn(async () => { throw new Error("boom"); }) }))).toEqual({ performed: false });
    expect(await applyHeldHeal(ctx(), deps({ healTarget: undefined }))).toEqual({ performed: false });
  });
  it("applyGrabSave routes a heldHeal entry here", async () => {
    const d = deps();
    const r = await applyGrabSave(ctx(), d);
    expect(d.healTarget).toHaveBeenCalledWith(expect.objectContaining({ id: "v1" }), 10);
    expect(d.rollSave).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, healed: 10 });
  });
});

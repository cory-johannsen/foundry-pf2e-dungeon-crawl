import { describe, it, expect, vi } from "vitest";
import { applyHeldHeal } from "../scripts/npc-held-heal-apply.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";

// #3041 Task 3: the There, There executor: the held creature regains the entry's amount, nothing else.
const ENTRY = { key: "grab-save|there-there-x", ability: "heldHeal", name: "There, There", requires: "heldGrabbed", heal: { amount: 10 } };
// #3122: the item carries the real There, There traits; the target is hurt with a readable, empty immunity list unless a test says otherwise.
const hero = (over = {}) => ({ id: "hero", attributes: { immunities: [] }, system: { attributes: { hp: { value: 15, max: 40 } } }, ...over });
const ctx = (over = {}) => ({ combatant: { id: "c1", name: "Demom", actor: { id: "demom" } }, item: { name: "There, There", system: { traits: { value: ["emotion", "healing", "mental"] } } }, entry: ENTRY, target: { id: "v1", name: "Hero", actor: hero() }, ...over });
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
  it("the system reporting nothing healed still counts as used (a neutral tone)", async () => {
    const r = await applyHeldHeal(ctx(), deps({ healTarget: vi.fn(async () => ({ performed: true, healed: 0 })) }));
    expect(r).toMatchObject({ performed: true, tone: "neutral", healed: 0 });
    expect(r.text).toBe("Hero is already at full HP");
  });
  // #3122: the execution re-check (a stale offer cannot heal an immune or full-HP creature); nothing is spent and the reason is a GM note.
  describe("re-checks the target at execution", () => {
    const target = (actor) => ({ id: "v1", name: "Hero", actor });
    const refused = async (c) => {
      const d = deps();
      const r = await applyHeldHeal(c, d);
      expect(d.healTarget).not.toHaveBeenCalled();
      expect(r.performed).toBe(false);
      return r;
    };
    it("an immune target (plain row, live Immunity, either trait) is refused with a GM note", async () => {
      const live = { type: "mental", exceptions: [], test: (o) => o.has("item:trait:mental") };
      for (const immunities of [[{ type: "mental", exceptions: [] }], [{ type: "emotion", exceptions: [] }], [live]]) {
        const r = await refused(ctx({ target: target(hero({ attributes: { immunities } })) }));
        expect(r.gmNote).toMatch(/Hero/);
        expect(r.gmNote).toMatch(/immune/i);
      }
    });
    it("a full-HP target is refused with a GM note, temp HP or not", async () => {
      for (const hp of [{ value: 40, max: 40 }, { value: 40, max: 40, temp: 8 }]) {
        const r = await refused(ctx({ target: target(hero({ system: { attributes: { hp } } })) }));
        expect(r.gmNote).toMatch(/full/i);
      }
    });
    it("an unreadable immunity list or HP is refused; an exception that covers the trait is not", async () => {
      await refused(ctx({ target: target(hero({ attributes: { immunities: undefined } })) }));
      await refused(ctx({ target: target(hero({ system: { attributes: { hp: undefined } } })) }));
      const d = deps();
      expect((await applyHeldHeal(ctx({ target: target(hero({ attributes: { immunities: [{ type: "mental", exceptions: ["mental"] }] } })) }), d)).performed).toBe(true);
    });
    it("a hurt, non-immune target is healed; temp HP alone does not stop it", async () => {
      const d = deps();
      expect((await applyHeldHeal(ctx({ target: target(hero({ system: { attributes: { hp: { value: 39, max: 40, temp: 9 } } } })) }), d)).performed).toBe(true);
      expect(d.healTarget).toHaveBeenCalledTimes(1);
    });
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

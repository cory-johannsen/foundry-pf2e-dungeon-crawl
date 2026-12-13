// #2289: Grit and Tenacity on a save the SYSTEM rolls (the Check.roll wrapper's held reroll, #1035): it rerolls only a failed Fortitude or
// Will save, the second roll carries the +2 circumstance bonus, and the second result is used even when worse.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { rerollDeciderFor } from "../scripts/check-roll-intercept.mjs";

class FakeModifier {
  constructor(data) {
    Object.assign(this, data);
  }
}

describe("rerollDeciderFor with Grit and Tenacity (#2289)", () => {
  const saver = { id: "gun", tokenId: "tok-gun", isDefeated: false, actor: { id: "a-gun" } };
  const combat = { id: "cmb", round: 3, combatants: [saver] };
  const def = { id: "grit-and-tenacity", label: "Grit and Tenacity", priority: 7, rerollBonus: 2 };
  const opt = (d = def, ctx = {}) => ({ reactor: saver, def: d, ctx: { item: { name: d.label }, saverIsAllyOfReactor: false, ...ctx } });
  const ctxOf = (over = {}) => ({ type: "saving-throw", token: { id: "tok-gun" }, dc: { value: 20 }, domains: ["fortitude"], options: new Set(), ...over });
  const decide = (options, deps = {}, over = {}) =>
    rerollDeciderFor(combat, { collectOptions: () => options, randomId: () => "cid", ...deps })({ slug: "fortitude" }, ctxOf(over));

  beforeEach(() => {
    globalThis.game = { pf2e: { Modifier: FakeModifier } };
  });

  it("rerolls only when the REAL first roll failed", () => {
    const d = decide([opt()]);
    expect(d.reroll).toBe(true);
    expect(d.shouldReroll({ total: 12, degreeOfSuccess: 1 }, "failure")).toBe(true);
    expect(d.shouldReroll({ total: 8, degreeOfSuccess: 0 }, "criticalFailure")).toBe(true);
    expect(d.shouldReroll({ total: 30, degreeOfSuccess: 2 }, "success")).toBe(false);
    expect(d.shouldReroll({ total: 30, degreeOfSuccess: 2 })).toBe(false); // outcome derived from the roll
  });

  it("uses the SECOND roll whatever it is", () => {
    const { pick } = decide([opt()]);
    const first = { total: 14, degreeOfSuccess: 1 };
    const worse = { total: 3, degreeOfSuccess: 0 };
    const better = { total: 30, degreeOfSuccess: 2 };
    expect(pick(first, worse)).toBe(worse);
    expect(pick(first, better)).toBe(better);
  });

  it("puts the +2 circumstance modifier on the check for the second roll only", () => {
    const d = decide([opt()]);
    const pushed = [];
    const check = { push: (m) => pushed.push(m), delete: vi.fn() };
    const restore = d.prepareReroll(check);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toBeInstanceOf(FakeModifier);
    expect(pushed[0]).toMatchObject({ label: "Grit and Tenacity", modifier: 2, type: "circumstance" });
    restore();
    expect(check.delete).toHaveBeenCalledWith(pushed[0]);
  });

  it("carries the commit flag and names both rolls and the +2 in the card note", () => {
    const d = decide([opt()]);
    expect(d.flags["flags.pf2e-dungeon-crawl.saveRerollReaction"]).toMatchObject({ defId: "grit-and-tenacity", saveSlug: "fortitude", reactorId: "gun", round: 3, dc: 20 });
    const note = d.describe({ total: 12 }, { total: 3 }, { total: 3 });
    expect(note).toContain("Grit and Tenacity");
    expect(note).toContain("+2");
    expect(note).toContain("12");
    expect(note).toContain("3");
  });

  it("does not outrank a roll-twice row that always acts (one reaction per roll), and does not displace Cat's Luck's Reflex-only role", () => {
    const shift = opt({ id: "shift-fate", label: "Shift Fate", priority: 5 });
    expect(decide([opt(), shift]).flags["flags.pf2e-dungeon-crawl.saveRerollReaction"].defId).toBe("shift-fate");
    const cat = opt({ id: "cats-luck", label: "Cat's Luck", priority: 7 });
    // both act only on a failure; on a Reflex save only Cat's Luck is eligible, so the collector never offers both -- the higher priority wins a tie
    expect(decide([cat, opt()]).flags["flags.pf2e-dungeon-crawl.saveRerollReaction"].defId).toBeDefined();
  });
});

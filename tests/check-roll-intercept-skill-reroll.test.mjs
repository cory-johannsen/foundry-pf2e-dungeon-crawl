import { describe, it, expect, vi, beforeEach } from "vitest";
import { installCheckRollWrapper, rerollDeciderFor } from "../scripts/check-roll-intercept.mjs";

// #1893: the luck rerolls (Halfling Luck, Fate's Threads) on a skill check or a saving throw, decided on the
// Check.roll wrapper's rerollDecider seam. The collector here is the injected collaborator (the real one is
// exercised over real pack items in tests/dungeon-combat-skill-reroll.test.mjs); this file pins the decision itself
// and drives it through the REAL wrapper.

const MODULE = "pf2e-dungeon-crawl";
const roller = { id: "rl", tokenId: "tok-rl", isDefeated: false, actor: { id: "a-rl" } };
const combat = { id: "cmb", round: 3, combatants: [roller] };
const reactor = { id: "re", name: "Thiarvo" };
const item = { id: "item1", name: "Halfling Luck" };
const row = (kind = "ownReroll", over = {}) => ({ key: "skill-reaction|halfling-luck-thiarvo", name: "Halfling Luck", kind, status: "on", ...over });
const option = (kind, over = {}) => ({ reactor, row: row(kind), item, ...over });
const ctxOf = (over = {}) => ({ type: "skill-check", token: { id: "tok-rl" }, dc: { value: 20 }, domains: ["athletics"], options: new Set(), ...over });
const roll = (total, degreeOfSuccess) => ({ total, degreeOfSuccess, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] });

function decider(options, { reserve = vi.fn(), over = {}, collab = {} } = {}) {
  const collectOptions = vi.fn(() => options);
  const d = rerollDeciderFor(combat, {
    collectOptions: () => [],
    randomId: () => "cid",
    skillReroll: { collectOptions, reserve, ...collab },
    ...over,
  });
  return { collectOptions, reserve, decide: (check = { slug: "athletics" }, ctx = ctxOf()) => d(check, ctx) };
}

describe("the skill-check reroll decision (#1893)", () => {
  it("is a held reroll that takes the NEW result (even a worse one), spends the reserve only on the reroll, and carries the commit flag", () => {
    const { decide, reserve, collectOptions } = decider([option("ownReroll")]);
    const d = decide();
    expect(d).toMatchObject({ reroll: true });
    expect(collectOptions).toHaveBeenCalledWith(combat, roller, { type: "skill-check", slug: "athletics", dc: 20, options: [] });
    const first = roll(15, 1);
    const second = roll(3, 0);
    expect(d.pick(first, second)).toBe(second);
    expect(reserve).not.toHaveBeenCalled();
    d.onReroll(first);
    expect(reserve).toHaveBeenCalledWith(reactor, combat);
    expect(d.flags).toEqual({
      [`flags.${MODULE}.skillReroll`]: {
        commitId: "cid", combatId: "cmb", reactorId: "re", rowKey: "skill-reaction|halfling-luck-thiarvo", itemId: "item1",
        rollerId: "rl", round: 3, type: "skill-check", dc: 20,
      },
    });
    expect(d.describe(first, second, second)).toContain("Halfling Luck");
    expect(d.describe(first, second, second)).toContain("15");
  });

  it("also covers a saving throw", () => {
    const { decide, collectOptions } = decider([option("ownReroll")]);
    expect(decide({ slug: "reflex" }, ctxOf({ type: "saving-throw", domains: ["reflex"] }))).toMatchObject({ reroll: true });
    expect(collectOptions.mock.calls[0][2]).toMatchObject({ type: "saving-throw", slug: "reflex" });
  });

  it.each([
    ["an attack roll", { type: "attack-roll" }],
    ["a perception check", { type: "perception-check" }],
    ["a flat check", { type: "flat-check" }],
    ["a roll with no DC (a failure cannot be judged)", { dc: undefined }],
    ["a roll with a non-numeric DC", { dc: { value: "x" } }],
  ])("holds nothing for %s", (_n, over) => {
    const { decide, collectOptions } = decider([option("ownReroll")]);
    expect(decide({ slug: "athletics" }, ctxOf(over))).toBeNull();
    expect(collectOptions).not.toHaveBeenCalled();
  });

  it("holds nothing when no row is offered, or without the skillReroll collaborator, or with no combat", () => {
    expect(decider([]).decide()).toBeNull();
    expect(rerollDeciderFor(combat, { collectOptions: () => [] })({ slug: "athletics" }, ctxOf())).toBeNull();
    expect(rerollDeciderFor(null, { collectOptions: () => [], skillReroll: { collectOptions: () => [option("ownReroll")] } })({ slug: "athletics" }, ctxOf())).toBeNull();
  });

  it("holds nothing for an unknown roller or a defeated one", () => {
    const { decide } = decider([option("ownReroll")]);
    expect(decide({ slug: "athletics" }, ctxOf({ token: { id: "nobody" } }))).toBeNull();
    roller.isDefeated = true;
    expect(decide()).toBeNull();
    roller.isDefeated = false;
  });

  it("a reroll reaction the existing decider already chose wins; the skill reroll is not even asked", () => {
    const cats = { reactor: { id: "cat" }, def: { id: "cats-luck", label: "Cat's Luck", priority: 7 }, ctx: { item: { name: "Cat's Luck" }, saverIsAllyOfReactor: false } };
    const { collectOptions } = decider([option("ownReroll")]);
    const d = rerollDeciderFor(combat, { collectOptions: () => [cats], randomId: () => "cid", skillReroll: { collectOptions, reserve: vi.fn() } })({ slug: "reflex" }, ctxOf({ type: "saving-throw", domains: ["reflex"] }));
    expect(d.flags).toHaveProperty(`flags.${MODULE}.saveRerollReaction`);
    expect(collectOptions).not.toHaveBeenCalled();
  });

  it("a luck reroll wins over the Unveil Secret step (one held decision per roll), and Unveil Secret still runs when no luck applies", () => {
    const unveilSecret = { isAi: () => true, policy: () => true, prompt: async () => false, spend: vi.fn(), reactionAvailable: () => true, end: vi.fn() };
    const withLuck = rerollDeciderFor(combat, { collectOptions: () => [], randomId: () => "cid", unveilSecret, skillReroll: { collectOptions: () => [option("ownReroll")], reserve: vi.fn() } });
    expect(withLuck({ slug: "athletics" }, ctxOf()).flags).toHaveProperty(`flags.${MODULE}.skillReroll`);
    const without = rerollDeciderFor(combat, { collectOptions: () => [], randomId: () => "cid", unveilSecret, skillReroll: { collectOptions: () => [], reserve: vi.fn() } });
    expect(without({ slug: "athletics" }, ctxOf())).toBeNull(); // no marker on the roller: Unveil Secret has nothing either
  });

  it("takes the first offered option when two reactors offer (one reroll per roll)", () => {
    const second = { ...option("allyReroll"), reactor: { id: "other", name: "Anadi" } };
    const { decide } = decider([option("ownReroll"), second]);
    expect(decide().flags[`flags.${MODULE}.skillReroll`].reactorId).toBe("re");
  });

  describe("shouldReroll judges the REAL first roll: only a failure or a critical failure is rerolled", () => {
    it.each([
      ["a critical failure by outcome", undefined, "criticalFailure", true],
      ["a failure by outcome", undefined, "failure", true],
      ["a success by outcome", undefined, "success", false],
      ["a critical success by outcome", undefined, "criticalSuccess", false],
      ["a failure by the roll's own degree of success (0 crit fail, 1 fail)", roll(5, 1), undefined, true],
      ["a critical failure by the roll's own degree", roll(1, 0), undefined, true],
      ["a success by the roll's own degree", roll(25, 2), undefined, false],
      ["a critical success by the roll's own degree", roll(40, 3), undefined, false],
      ["a roll with neither: judged from total against the DC", roll(25, undefined), undefined, false],
      ["a roll below the DC with neither", roll(8, undefined), undefined, true],
    ])("%s", async (_n, firstRoll, outcome, expected) => {
      for (const kind of ["ownReroll", "allyReroll"]) {
        const { decide } = decider([option(kind)]);
        expect(await decide().shouldReroll(firstRoll ?? roll(5, 1), outcome)).toBe(expected);
      }
    });
  });

  it("drives through the REAL wrapper: a failure rolls twice, one card, the new result, one commit flag; the reserve is taken once", async () => {
    globalThis.ChatMessage = { create: vi.fn(async (data) => ({ id: "m1", ...data })) };
    const held = (total, degree) => ({ roll: roll(total, degree), message: { updateSource: vi.fn(), toObject: () => ({ total }), flavor: "" } });
    const a = held(8, 1);
    const b = held(30, 2);
    const queue = [a, b];
    const original = vi.fn(async (_c, _x, ev, cb) => {
      const n = queue.shift();
      await cb?.(n.roll, n.roll.degreeOfSuccess === 1 ? "failure" : "success", n.message, ev);
      return n.roll;
    });
    const reserve = vi.fn();
    const checkClass = { roll: original };
    installCheckRollWrapper({ checkClass, rerollDecider: (check, ctx) => decider([option("ownReroll")], { reserve }).decide(check, ctx) });
    const result = await checkClass.roll({ slug: "athletics" }, ctxOf({ createMessage: true }));
    expect(result).toBe(b.roll);
    expect(original).toHaveBeenCalledTimes(2);
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0]).toMatchObject({ total: 30 });
    expect(reserve).toHaveBeenCalledTimes(1);
    const patch = Object.assign({}, ...b.message.updateSource.mock.calls.map((c) => c[0]));
    expect(patch[`flags.${MODULE}.skillReroll`]).toMatchObject({ commitId: "cid", reactorId: "re" });
  });

  describe("through the real wrapper", () => {
    const heldOf = (total, degree) => ({ roll: roll(total, degree), message: { updateSource: vi.fn(), toObject: () => ({ total }), flavor: "" } });
    beforeEach(() => {
      globalThis.ChatMessage = { create: vi.fn(async (data) => ({ id: "m1", ...data })) };
    });
    const fake = (...held) => {
      const queue = [...held];
      return vi.fn(async (_c, _x, ev, cb) => {
        const n = queue.shift();
        await cb?.(n.roll, "x", n.message, ev);
        return n.roll;
      });
    };

    it("a success is posted alone: one roll, nothing reserved, no commit flag", async () => {
      const a = heldOf(30, 2);
      const original = fake(a, heldOf(1, 0));
      const reserve = vi.fn();
      const checkClass = { roll: original };
      installCheckRollWrapper({ checkClass, rerollDecider: (c, x) => decider([option("ownReroll")], { reserve }).decide(c, x) });
      expect(await checkClass.roll({ slug: "athletics" }, ctxOf({ createMessage: true }))).toBe(a.roll);
      expect(original).toHaveBeenCalledTimes(1);
      expect(reserve).not.toHaveBeenCalled();
      expect(a.message.updateSource).not.toHaveBeenCalled();
    });

    it("a quiet roll (createMessage:false) is never held or asked", async () => {
      const original = vi.fn().mockResolvedValue("rolled");
      const asked = vi.fn(() => null);
      installCheckRollWrapper({ checkClass: (globalThis.cc = { roll: original }), rerollDecider: asked });
      await globalThis.cc.roll({ slug: "athletics" }, ctxOf({ createMessage: false }));
      expect(asked).not.toHaveBeenCalled();
    });

    it("the kill switch off (reactionInterception): the roll is untouched and nothing is asked", async () => {
      const original = vi.fn().mockResolvedValue("rolled");
      const asked = vi.fn(() => null);
      installCheckRollWrapper({ checkClass: (globalThis.cc = { roll: original }), rerollDecider: asked, enabled: () => false });
      const ctx = ctxOf({ createMessage: true });
      expect(await globalThis.cc.roll({ slug: "athletics" }, ctx)).toBe("rolled");
      expect(asked).not.toHaveBeenCalled();
      expect(original.mock.calls[0][1]).toBe(ctx);
    });
  });
});

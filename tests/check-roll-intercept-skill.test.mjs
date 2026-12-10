import { describe, it, expect, vi } from "vitest";
import {
  installCheckRollWrapper,
  skillCheckReactionIntercept,
  CHECK_ROLL_CANCELLED,
  CHECK_ROLL_MODIFIERS,
} from "../scripts/check-roll-intercept.mjs";
import { SKILL_REACTION_HANDLED_OPTION } from "../scripts/npc-reactions.mjs";

// #1403: the skill-check half of actionInReach -- the Check.roll wrapper learns to cancel a
// roll and to push a pre-roll modifier onto the check, and the new intercept feeds both.

class FakeModifier {
  constructor(data) {
    Object.assign(this, data);
  }
}

describe("installCheckRollWrapper: cancel and pre-roll modifiers (#1403)", () => {
  it("returns null WITHOUT calling the original when the intercept returns the cancel key", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    installCheckRollWrapper({ checkClass, intercept: () => ({ [CHECK_ROLL_CANCELLED]: true }) });
    expect(await checkClass.roll({ slug: "athletics" }, { type: "skill-check" })).toBeNull();
    expect(original).not.toHaveBeenCalled();
  });

  it("pushes each returned modifier onto the check BEFORE the original runs, as a Modifier", async () => {
    const order = [];
    const original = vi.fn(async () => {
      order.push("roll");
      return "rolled";
    });
    const check = { push: vi.fn(() => order.push("push")) };
    const checkClass = { roll: original };
    installCheckRollWrapper({
      checkClass,
      modifierClass: FakeModifier,
      intercept: () => ({ [CHECK_ROLL_MODIFIERS]: [{ slug: "tail-lash", label: "Tail Lash", modifier: -2, type: "circumstance" }] }),
    });
    expect(await checkClass.roll(check, { type: "skill-check" })).toBe("rolled");
    expect(order).toEqual(["push", "roll"]);
    const pushed = check.push.mock.calls[0][0];
    expect(pushed).toBeInstanceOf(FakeModifier);
    expect(pushed).toMatchObject({ slug: "tail-lash", modifier: -2, type: "circumstance" });
  });

  it("does not leak the internal keys into the context handed to the original", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    installCheckRollWrapper({
      checkClass,
      modifierClass: FakeModifier,
      intercept: () => ({ [CHECK_ROLL_MODIFIERS]: [], options: ["a", "b"] }),
    });
    await checkClass.roll({ push() {} }, { type: "skill-check", options: ["a"] });
    const passed = original.mock.calls[0][1];
    expect(passed).not.toHaveProperty(CHECK_ROLL_MODIFIERS);
    expect(passed).not.toHaveProperty(CHECK_ROLL_CANCELLED);
    expect(passed.options).toEqual(["a", "b"]);
  });

  it("a modifier that cannot be pushed leaves the roll normal", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    installCheckRollWrapper({
      checkClass,
      modifierClass: FakeModifier,
      intercept: () => ({ [CHECK_ROLL_MODIFIERS]: [{ slug: "x", modifier: -2, type: "circumstance" }] }),
    });
    const check = {
      push: () => {
        throw new Error("boom");
      },
    };
    expect(await checkClass.roll(check, { type: "skill-check" })).toBe("rolled");
    expect(original).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });
});

describe("skillCheckReactionIntercept (#1403)", () => {
  const roller = { id: "pc", tokenId: "pc-token", isDefeated: false, actor: { id: "pc-actor" } };
  const combat = { id: "c", round: 1, combatants: [roller] };
  const option = (id = "drake") => ({ reactor: { id }, def: { id: "tail-lash" }, ctx: {} });
  const ctxOf = (over = {}) => ({ type: "skill-check", token: { id: "pc-token" }, actor: { id: "pc-actor" }, options: new Set(["action:trip", "item:trait:attack"]), ...over });
  const make = (collect, commit, getCombat = () => combat) => skillCheckReactionIntercept({ getCombat, collectOptions: collect, commit });

  it("runs the reaction before the roll for an in-reach action skill check and hands the roller + context to the collector", async () => {
    const collect = vi.fn(() => [option()]);
    const commit = vi.fn(async () => ({ penalty: null, cancel: false }));
    await make(collect, commit)({ slug: "athletics" }, ctxOf());
    expect(collect).toHaveBeenCalledTimes(1);
    const [, rollerArg, rollContext] = collect.mock.calls[0];
    expect(rollerArg).toBe(roller);
    expect(rollContext.options).toEqual(["action:trip", "item:trait:attack"]);
    expect(rollContext.type).toBe("skill-check");
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an attack roll", { type: "attack-roll" }],
    ["a saving throw", { type: "saving-throw" }],
    ["a Perception check", { type: "perception-check" }],
    ["a secret check (context flag)", { secret: true }],
    ["a secret check (roll option)", { options: new Set(["action:seek", "secret"]) }],
    ["a check already handled by this module", { options: new Set(["action:trip", SKILL_REACTION_HANDLED_OPTION]) }],
  ])("does nothing for %s", async (_n, over) => {
    const collect = vi.fn(() => [option()]);
    const commit = vi.fn();
    expect(await make(collect, commit)({ slug: "athletics" }, ctxOf(over))).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it("does nothing with no module combat, no roller in the combat, or a defeated roller", async () => {
    const commit = vi.fn();
    const collect = vi.fn(() => [option()]);
    expect(await make(collect, commit, () => null)({}, ctxOf())).toBeNull();
    expect(await make(collect, commit)({}, ctxOf({ token: { id: "nobody" }, actor: { id: "other" } }))).toBeNull();
    roller.isDefeated = true;
    expect(await make(collect, commit)({}, ctxOf())).toBeNull();
    roller.isDefeated = false;
    expect(commit).not.toHaveBeenCalled();
  });

  it("returns null and commits nothing when no reaction is offered (out of reach, spent, not an action...)", async () => {
    const commit = vi.fn();
    expect(await make(() => [], commit)({}, ctxOf())).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it("a critical-hit Strike cancels the roll", async () => {
    const result = await make(() => [option()], async () => ({ penalty: null, cancel: true }))({}, ctxOf());
    expect(result[CHECK_ROLL_CANCELLED]).toBe(true);
  });

  it("a hit returns the -2 circumstance as a pre-roll modifier and stamps the handled option", async () => {
    const penalty = { slug: "tail-lash", label: "Tail Lash", modifier: -2, type: "circumstance" };
    const result = await make(() => [option()], async () => ({ penalty, cancel: false }))({}, ctxOf());
    expect(result[CHECK_ROLL_MODIFIERS]).toEqual([penalty]);
    expect(result[CHECK_ROLL_CANCELLED]).toBeUndefined();
    expect(result.options).toEqual(["action:trip", "item:trait:attack", SKILL_REACTION_HANDLED_OPTION]);
  });

  it("a miss or plain hit leaves the check as is, but still stamps the handled option so the chat fallback skips it", async () => {
    const result = await make(() => [option()], async () => ({ penalty: null, cancel: false }))({}, ctxOf());
    expect(result[CHECK_ROLL_MODIFIERS] ?? []).toEqual([]);
    expect(result[CHECK_ROLL_CANCELLED]).toBeUndefined();
    expect(result.options).toContain(SKILL_REACTION_HANDLED_OPTION);
  });

  it("two reactors each get their reaction; penalties of the same type do not stack, and a cancel stops the rest", async () => {
    const commit = vi
      .fn()
      .mockResolvedValueOnce({ penalty: { slug: "tail-lash", label: "Tail Lash", modifier: -2, type: "circumstance" }, cancel: false })
      .mockResolvedValueOnce({ penalty: { slug: "tail-lash", label: "Tail Lash", modifier: -2, type: "circumstance" }, cancel: true });
    const result = await make(() => [option("a"), option("b"), option("c")], commit)({}, ctxOf());
    expect(commit).toHaveBeenCalledTimes(2);
    expect(result[CHECK_ROLL_CANCELLED]).toBe(true);
  });

  it("a commit that throws leaves the roll normal (null) and the next reactor still gets its turn", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const commit = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ penalty: null, cancel: false });
    const result = await make(() => [option("a"), option("b")], commit)({}, ctxOf());
    expect(commit).toHaveBeenCalledTimes(2);
    expect(result[CHECK_ROLL_CANCELLED]).toBeUndefined();
    errSpy.mockRestore();
  });

  it("an intercept whose collector throws leaves the roll normal through the wrapper", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    installCheckRollWrapper({
      checkClass,
      intercept: make(
        () => {
          throw new Error("boom");
        },
        vi.fn(),
      ),
    });
    expect(await checkClass.roll({}, ctxOf())).toBe("rolled");
    errSpy.mockRestore();
  });
});

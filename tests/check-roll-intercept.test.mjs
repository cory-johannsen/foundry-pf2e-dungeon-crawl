import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  installCheckRollWrapper,
  installCheckRollWrapperIfVerified,
  acBonusIntercept,
  CHECK_ROLL_ADJUSTED,
} from "../scripts/check-roll-intercept.mjs";

describe("installCheckRollWrapper (#1034)", () => {
  it("calls through to the original when no adjustment applies", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    installCheckRollWrapper({ checkClass });
    const result = await checkClass.roll({ slug: "fortitude" }, { dc: { value: 15 } });
    expect(original).toHaveBeenCalled();
    expect(result).toBe("rolled");
  });

  it("does not double-wrap when installed twice", () => {
    const checkClass = { roll: vi.fn() };
    installCheckRollWrapper({ checkClass });
    const onceWrapped = checkClass.roll;
    installCheckRollWrapper({ checkClass });
    expect(checkClass.roll).toBe(onceWrapped);
  });

  it("returns false and installs nothing when Check.roll is missing", () => {
    expect(installCheckRollWrapper({ checkClass: {} })).toBe(false);
    expect(installCheckRollWrapper({ checkClass: undefined })).toBe(false);
  });

  it("calls through unchanged when the interception logic throws", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    installCheckRollWrapper({
      checkClass,
      intercept: () => {
        throw new Error("boom");
      },
    });
    const ctx = { dc: { value: 15 } };
    expect(await checkClass.roll({}, ctx)).toBe("rolled");
    expect(original.mock.calls[0][1]).toBe(ctx);
    errSpy.mockRestore();
  });

  it("re-entrancy guard: a roll from inside intercept reaches the original directly", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    let sawReentrant = false;
    installCheckRollWrapper({
      checkClass,
      intercept: async () => {
        await checkClass.roll({ slug: "reflex" }, {});
        sawReentrant = true;
        return null;
      },
    });
    await checkClass.roll({ slug: "fortitude" }, { dc: { value: 15 } });
    expect(sawReentrant).toBe(true);
    expect(original).toHaveBeenCalledTimes(2);
  });

  it("passes an adjusted COPY to the original and never mutates the caller's context", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    installCheckRollWrapper({ checkClass, intercept: () => ({ dc: { value: 22 } }) });
    const ctx = { dc: { value: 20 }, type: "attack-roll" };
    await checkClass.roll({}, ctx, "evt");
    expect(original.mock.calls[0][1]).toEqual({ dc: { value: 22 }, type: "attack-roll" });
    expect(original.mock.calls[0][2]).toBe("evt");
    expect(ctx.dc.value).toBe(20);
  });

  it("skips interception for rerolls and already-adjusted contexts", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const intercept = vi.fn(() => ({ dc: { value: 99 } }));
    const checkClass = { roll: original };
    installCheckRollWrapper({ checkClass, intercept });
    await checkClass.roll({}, { isReroll: true, dc: { value: 10 } });
    await checkClass.roll({}, { [CHECK_ROLL_ADJUSTED]: "x", dc: { value: 10 } });
    expect(intercept).not.toHaveBeenCalled();
  });
});

describe("version gate (#1034)", () => {
  it("does not install on an unverified system version", () => {
    const original = vi.fn();
    const checkClass = { roll: original };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(installCheckRollWrapperIfVerified({ systemVersion: "9.0.0", checkClass })).toBe(false);
    expect(checkClass.roll).toBe(original);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("installs on a verified version", () => {
    const checkClass = { roll: vi.fn() };
    expect(installCheckRollWrapperIfVerified({ systemVersion: "8.5.0", checkClass })).toBe(true);
    expect(checkClass.roll.__pf2edcWrapped).toBe(true);
  });
});

describe("acBonusIntercept (#1034)", () => {
  const wingDeflection = { id: "wing-deflection", kind: "acBonus", acBonus: 2 };
  const swat = { id: "swat-projectile", kind: "acBonus", acBonus: 4 };
  const reactor = { id: "cb-t" };
  const combat = {
    combatants: [
      { id: "cb-t", tokenId: "tok-t" },
      { id: "cb-a", tokenId: "tok-a" },
    ],
  };
  const attackCtx = (extra = {}) => ({
    type: "attack-roll",
    dc: { slug: "ac", value: 20 },
    target: { token: { id: "tok-t" } },
    token: { id: "tok-a" },
    options: new Set(["ranged"]),
    ...extra,
  });
  const make = (defs, commit = vi.fn()) => {
    const collectOptions = vi.fn(() => defs.map((def) => ({ reactor, def, ctx: {} })));
    return { commit, collectOptions, fn: acBonusIntercept({ getCombat: () => combat, collectOptions, commit }) };
  };

  it("raises the DC by the reaction's bonus, commits first, and marks the context adjusted", async () => {
    const { fn, commit, collectOptions } = make([wingDeflection]);
    const ctx = attackCtx();
    const result = await fn({}, ctx);
    expect(result.dc).toEqual({ slug: "ac", value: 22 });
    expect(result[CHECK_ROLL_ADJUSTED]).toBeTruthy();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(collectOptions.mock.calls[0][3]).toEqual({ isPhysicalRanged: true });
    expect(ctx.dc.value).toBe(20);
  });

  it("picks the highest bonus when several are eligible", async () => {
    const { fn } = make([wingDeflection, swat]);
    expect((await fn({}, attackCtx())).dc.value).toBe(24);
  });

  it("returns null with no eligible reaction, without committing", async () => {
    const { fn, commit } = make([]);
    expect(await fn({}, attackCtx())).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it("ignores non-attack checks, non-AC DCs and unresolved combatants", async () => {
    const { fn, commit } = make([wingDeflection]);
    expect(await fn({}, attackCtx({ type: "saving-throw" }))).toBeNull();
    expect(await fn({}, attackCtx({ dc: { slug: "fortitude", value: 20 } }))).toBeNull();
    expect(await fn({}, attackCtx({ target: { token: { id: "nope" } } }))).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it("ignores non-acBonus options (e.g. Shield Block)", async () => {
    const { fn } = make([{ id: "shield-block", kind: "damageReduction" }]);
    expect(await fn({}, attackCtx())).toBeNull();
  });
});

describe("installCheckRollWrapper with rerollDecider (#1035)", () => {
  const pickHigher = (a, b) => (b.total > a.total ? b : a);
  const heldRoll = (total, { callbackMessage = true } = {}) => {
    const message = {
      updateSource: vi.fn(),
      toObject: () => ({ flavor: `f${total}`, total }),
      flavor: `f${total}`,
    };
    const roll = { total, toMessage: vi.fn().mockResolvedValue(undefined) };
    return { roll, message, callbackMessage };
  };
  /** An original that behaves like Check.roll with createMessage:false: hands
   * the uncreated message to the 4th-argument callback and returns the Roll. */
  const fakeOriginal = (...held) => {
    const queue = [...held];
    return vi.fn(async (_check, _ctx, event, callback) => {
      const next = queue.shift();
      if (next.callbackMessage) await callback?.(next.roll, "failure", next.message, event);
      return next.roll;
    });
  };

  beforeEach(() => {
    globalThis.ChatMessage = { create: vi.fn(async (data) => ({ id: "m1", ...data })) };
  });

  it("behaves exactly as before when rerollDecider is omitted", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    installCheckRollWrapper({ checkClass });
    const ctx = { dc: { value: 15 } };
    expect(await checkClass.roll({ slug: "reflex" }, ctx)).toBe("rolled");
    expect(original).toHaveBeenCalledTimes(1);
    expect(original.mock.calls[0][1]).toBe(ctx);
  });

  it("a check with no reroll decision is byte-for-byte one roll with the caller's own context", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    installCheckRollWrapper({ checkClass, rerollDecider: () => null });
    const ctx = { dc: { value: 15 }, createMessage: true };
    expect(await checkClass.roll({ slug: "reflex" }, ctx, "evt", "cb")).toBe("rolled");
    expect(original).toHaveBeenCalledTimes(1);
    expect(original.mock.calls[0][1]).toBe(ctx);
    expect(original.mock.calls[0][2]).toBe("evt");
    expect(original.mock.calls[0][3]).toBe("cb");
  });

  it("rolls twice with createMessage:false (second tagged isReroll) and creates exactly ONE message", async () => {
    const a = heldRoll(10);
    const b = heldRoll(18);
    const original = fakeOriginal(a, b);
    const checkClass = { roll: original };
    installCheckRollWrapper({ checkClass, rerollDecider: () => ({ reroll: true, pick: pickHigher }) });
    const userCallback = vi.fn();
    const ctx = { dc: { value: 15 }, createMessage: true };
    const result = await checkClass.roll({ slug: "reflex" }, ctx, "evt", userCallback);
    expect(original).toHaveBeenCalledTimes(2);
    expect(original.mock.calls[0][1]).toMatchObject({ createMessage: false });
    expect(original.mock.calls[0][1].isReroll).toBeUndefined();
    expect(original.mock.calls[1][1]).toMatchObject({ createMessage: false, isReroll: true });
    expect(ctx).toEqual({ dc: { value: 15 }, createMessage: true }); // never mutated
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0]).toMatchObject({ total: 18 });
    expect(result).toBe(b.roll);
    // the caller's own callback fires once, for the winner, with the created message
    expect(userCallback).toHaveBeenCalledTimes(1);
    expect(userCallback.mock.calls[0][0]).toBe(b.roll);
    expect(userCallback.mock.calls[0][2]).toMatchObject({ total: 18 });
  });

  it("falls back to Roll#toMessage on the winner when the system gave no uncreated message", async () => {
    const a = heldRoll(10, { callbackMessage: false });
    const b = heldRoll(18, { callbackMessage: false });
    const checkClass = { roll: fakeOriginal(a, b) };
    installCheckRollWrapper({ checkClass, rerollDecider: () => ({ reroll: true, pick: pickHigher }) });
    await checkClass.roll({ slug: "reflex" }, { createMessage: true });
    expect(b.roll.toMessage).toHaveBeenCalledTimes(1);
    expect(a.roll.toMessage).not.toHaveBeenCalled();
    expect(ChatMessage.create).not.toHaveBeenCalled();
  });

  it("applies the decision's flags and flavor note to the one message", async () => {
    const a = heldRoll(10);
    const b = heldRoll(18);
    installCheckRollWrapper({
      checkClass: (globalThis.cc = { roll: fakeOriginal(a, b) }),
      rerollDecider: () => ({
        reroll: true,
        pick: pickHigher,
        flags: { "flags.pf2e-dungeon-crawl.saveRerollReaction": { commitId: "c1" } },
        describe: (first, second, winner) => `<p>${first.total} -> ${winner.total}</p>`,
      }),
    });
    await globalThis.cc.roll({ slug: "reflex" }, { createMessage: true });
    const patch = Object.assign({}, ...b.message.updateSource.mock.calls.map((c) => c[0]));
    expect(patch["flags.pf2e-dungeon-crawl.saveRerollReaction"]).toEqual({ commitId: "c1" });
    expect(patch.flavor).toBe("f18<p>10 -> 18</p>");
    expect(a.message.updateSource).not.toHaveBeenCalled();
  });

  it("an exact tie keeps the FIRST roll (deterministic, no coin-flip) via the decision's pick", async () => {
    const a = heldRoll(15);
    const b = heldRoll(15);
    const checkClass = { roll: fakeOriginal(a, b) };
    installCheckRollWrapper({ checkClass, rerollDecider: () => ({ reroll: true, pick: pickHigher }) });
    expect(await checkClass.roll({}, { createMessage: true })).toBe(a.roll);
    expect(ChatMessage.create.mock.calls[0][0]).toMatchObject({ total: 15 });
  });

  it("shouldReroll(first) false posts the first roll alone (Cat's Luck on a success), one roll one message", async () => {
    const a = heldRoll(25);
    const original = fakeOriginal(a, heldRoll(1));
    const checkClass = { roll: original };
    const onReroll = vi.fn();
    installCheckRollWrapper({
      checkClass,
      rerollDecider: () => ({ reroll: true, pick: pickHigher, shouldReroll: () => false, onReroll }),
    });
    expect(await checkClass.roll({}, { createMessage: true })).toBe(a.roll);
    expect(original).toHaveBeenCalledTimes(2 - 1);
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(onReroll).not.toHaveBeenCalled();
  });

  it("calls onReroll once before the second roll", async () => {
    const order = [];
    const original = vi.fn(async (_c, ctx, _e, cb) => {
      order.push(ctx.isReroll ? "second" : "first");
      const h = heldRoll(ctx.isReroll ? 20 : 5);
      await cb?.(h.roll, "failure", h.message);
      return h.roll;
    });
    installCheckRollWrapper({
      checkClass: (globalThis.cc = { roll: original }),
      rerollDecider: () => ({ reroll: true, pick: pickHigher, onReroll: () => order.push("onReroll") }),
    });
    await globalThis.cc.roll({}, { createMessage: true });
    expect(order).toEqual(["first", "onReroll", "second"]);
  });

  it("falls back to ONE normal roll with the caller's own createMessage when the decider throws", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    installCheckRollWrapper({
      checkClass,
      rerollDecider: () => {
        throw new Error("boom");
      },
    });
    const ctx = { createMessage: true };
    expect(await checkClass.roll({ slug: "reflex" }, ctx)).toBe("rolled");
    expect(original).toHaveBeenCalledTimes(1);
    expect(original.mock.calls[0][1]).toBe(ctx);
    errSpy.mockRestore();
  });

  it("falls back to a single normal roll when the decider outlives the hold timeout", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    installCheckRollWrapper({
      checkClass,
      holdTimeoutMs: 5,
      rerollDecider: () => new Promise(() => {}),
    });
    expect(await checkClass.roll({}, { createMessage: true })).toBe("rolled");
    expect(original).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("holdTimeoutMs 0 disables the decider entirely", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const decider = vi.fn(() => ({ reroll: true, pick: pickHigher }));
    installCheckRollWrapper({ checkClass: (globalThis.cc = { roll: original }), holdTimeoutMs: 0, rerollDecider: decider });
    await globalThis.cc.roll({}, { createMessage: true });
    expect(decider).not.toHaveBeenCalled();
    expect(original).toHaveBeenCalledTimes(1);
  });

  it("never loses the player's roll when the SECOND roll throws: the first is posted", async () => {
    const a = heldRoll(12);
    let n = 0;
    const original = vi.fn(async (_c, _ctx, _e, cb) => {
      if (++n === 2) throw new Error("second failed");
      await cb?.(a.roll, "failure", a.message);
      return a.roll;
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    installCheckRollWrapper({ checkClass: (globalThis.cc = { roll: original }), rerollDecider: () => ({ reroll: true, pick: pickHigher }) });
    expect(await globalThis.cc.roll({}, { createMessage: true })).toBe(a.roll);
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it("leaves a quiet roll (createMessage:false) untouched and never consults the decider", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const decider = vi.fn(() => ({ reroll: true, pick: pickHigher }));
    installCheckRollWrapper({ checkClass: (globalThis.cc = { roll: original }), rerollDecider: decider });
    await globalThis.cc.roll({}, { createMessage: false });
    expect(decider).not.toHaveBeenCalled();
    expect(original).toHaveBeenCalledTimes(1);
  });

  it("does not consult the decider for rerolls, adjusted contexts, or re-entrant rolls", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const decider = vi.fn(() => null);
    const checkClass = { roll: original };
    installCheckRollWrapper({ checkClass, rerollDecider: decider });
    await checkClass.roll({}, { isReroll: true });
    await checkClass.roll({}, { [CHECK_ROLL_ADJUSTED]: "x" });
    expect(decider).not.toHaveBeenCalled();
  });
});

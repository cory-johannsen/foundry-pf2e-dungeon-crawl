import { describe, it, expect, vi } from "vitest";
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

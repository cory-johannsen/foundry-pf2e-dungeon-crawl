import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  installCheckRollWrapper,
  installCheckRollWrapperIfVerified,
  acBonusIntercept,
  CHECK_ROLL_ADJUSTED,
  rerollDeciderFor,
  VERIFIED_CHECK_ROLL_PF2E_VERSIONS,
} from "../scripts/check-roll-intercept.mjs";
import { applyMythicProficiency, commitRewriteFate, decideRewriteFate, refundRewriteFate } from "../scripts/mythic-points.mjs";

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

describe("GM kill switch (#1375)", () => {
  it("goes straight to the original, skipping intercept and decider, while disabled", async () => {
    const original = vi.fn().mockResolvedValue("rolled");
    const checkClass = { roll: original };
    const intercept = vi.fn(() => ({ dc: 99 }));
    const rerollDecider = vi.fn();
    let on = false;
    installCheckRollWrapper({ checkClass, intercept, rerollDecider, enabled: () => on });
    const ctx = { dc: { value: 15 } };
    expect(await checkClass.roll({}, ctx)).toBe("rolled");
    expect(intercept).not.toHaveBeenCalled();
    expect(rerollDecider).not.toHaveBeenCalled();
    expect(original.mock.calls[0][1]).toBe(ctx);
    on = true; // read on every roll, never cached
    await checkClass.roll({}, ctx);
    expect(intercept).toHaveBeenCalledTimes(1);
  });

  it("fails open: a throwing enabled() leaves interception on", async () => {
    const checkClass = { roll: vi.fn().mockResolvedValue("r") };
    const intercept = vi.fn(() => null);
    installCheckRollWrapper({
      checkClass,
      intercept,
      enabled: () => {
        throw new Error("settings not ready");
      },
    });
    await checkClass.roll({}, {});
    expect(intercept).toHaveBeenCalled();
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

  it("#1726: accepts every version in the verified list, including the live pf2e 8.7.2", () => {
    expect(VERIFIED_CHECK_ROLL_PF2E_VERSIONS).toContain("8.7.2");
    for (const systemVersion of VERIFIED_CHECK_ROLL_PF2E_VERSIONS) {
      const checkClass = { roll: vi.fn() };
      expect(installCheckRollWrapperIfVerified({ systemVersion, checkClass })).toBe(true);
    }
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
    expect(collectOptions.mock.calls[0][3]).toEqual({ isPhysicalRanged: true, isMelee: false, isStrike: false }); // #1887: isMelee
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

describe("rerollDeciderFor (#1035)", () => {
  const saver = { id: "sv", tokenId: "tok-sv", isDefeated: false, actor: { id: "a-sv" } };
  const combat = { id: "cmb", round: 3, combatants: [saver] };
  const opt = (id, over = {}) => ({
    reactor: { id: `r-${id}` },
    def: { id, label: id, priority: { "cats-luck": 7, "shift-fate": 5, "distracting-frolic": 4 }[id] ?? 1 },
    ctx: { item: { name: id }, saverIsAllyOfReactor: false, ...over },
  });
  const ctxOf = (over = {}) => ({ type: "saving-throw", token: { id: "tok-sv" }, dc: { value: 20 }, domains: ["reflex"], options: new Set(), ...over });
  const decide = (options, deps = {}, over = {}) =>
    rerollDeciderFor(combat, { collectOptions: () => options, randomId: () => "cid", ...deps })({ slug: "reflex" }, ctxOf(over));

  it("returns null when no reroll reaction is eligible (one normal roll)", () => {
    expect(decide([])).toBeNull();
    expect(decide([opt("golden-luck")])).toBeNull(); // not a reroll row
  });

  it("returns null for anything but a save by a module combatant", () => {
    expect(decide([opt("shift-fate")], {}, { type: "attack-roll" })).toBeNull();
    expect(decide([opt("shift-fate")], {}, { token: { id: "nobody" } })).toBeNull();
    expect(rerollDeciderFor(null, { collectOptions: () => [opt("shift-fate")] })({ slug: "reflex" }, ctxOf())).toBeNull();
  });

  it("asks the shared gates for the saver with the save slug, DC and traits", () => {
    const collect = vi.fn(() => []);
    rerollDeciderFor(combat, { collectOptions: collect })({ slug: "will" }, ctxOf({ domains: ["will"], options: new Set(["item:trait:mental"]) }));
    expect(collect).toHaveBeenCalledWith(combat, saver, expect.objectContaining({ saveSlug: "will", dc: 20, traits: ["mental"] }));
  });

  it("Cat's Luck: only rerolls a failed Reflex save, judged on the REAL first roll", () => {
    const d = decide([opt("cats-luck")]);
    expect(d.reroll).toBe(true);
    expect(d.shouldReroll({ total: 12, degreeOfSuccess: 1 }, "failure")).toBe(true);
    expect(d.shouldReroll({ total: 30, degreeOfSuccess: 2 }, "success")).toBe(false);
    expect(d.shouldReroll({ total: 30, degreeOfSuccess: 2 })).toBe(false); // outcome derived from the roll
  });

  it("Cat's Luck keeps the better DEGREE, then the higher total, and a tie keeps the FIRST roll", () => {
    const { pick } = decide([opt("cats-luck")]);
    const a = { total: 12, degreeOfSuccess: 1 };
    const b = { total: 25, degreeOfSuccess: 2 };
    expect(pick(a, b)).toBe(b);
    expect(pick(b, a)).toBe(b);
    const c = { total: 12, degreeOfSuccess: 1 };
    expect(pick(a, c)).toBe(a); // exact tie -> first
    expect(pick({ total: 9, degreeOfSuccess: 1 }, { total: 14, degreeOfSuccess: 1 })).toEqual({ total: 14, degreeOfSuccess: 1 });
  });

  it("Shift Fate: the lower roll against an opponent, the higher for an ally; ties keep the first", () => {
    const a = { total: 10 };
    const b = { total: 18 };
    expect(decide([opt("shift-fate")]).pick(a, b)).toBe(a);
    expect(decide([opt("shift-fate", { saverIsAllyOfReactor: true })]).pick(a, b)).toBe(b);
    expect(decide([opt("shift-fate")]).pick({ total: 15 }, b)).toEqual({ total: 15 });
    const t1 = { total: 15 };
    const t2 = { total: 15 };
    expect(decide([opt("shift-fate")]).pick(t1, t2)).toBe(t1);
    expect(decide([opt("shift-fate", { saverIsAllyOfReactor: true })]).pick(t1, t2)).toBe(t1);
    expect(decide([opt("shift-fate")]).shouldReroll).toBeUndefined(); // always rolls twice
  });

  it("Distracting Frolic takes the better of two rolls", () => {
    const a = { total: 10 };
    const b = { total: 18 };
    expect(decide([opt("distracting-frolic")]).pick(a, b)).toBe(b);
  });

  it("prefers a roll-twice row over Cat's Luck (which acts only on a failure) -- one reaction per roll", () => {
    const d = decide([opt("cats-luck"), opt("shift-fate")]);
    expect(d.flags["flags.pf2e-dungeon-crawl.saveRerollReaction"].defId).toBe("shift-fate");
  });

  it("carries a commit flag for the GM and reserves the reaction only when it actually rerolls", () => {
    const reserve = vi.fn();
    const d = decide([opt("cats-luck")], { reserve });
    expect(reserve).not.toHaveBeenCalled(); // decided but not yet used
    expect(d.flags["flags.pf2e-dungeon-crawl.saveRerollReaction"]).toMatchObject({
      commitId: "cid",
      combatId: "cmb",
      reactorId: "r-cats-luck",
      defId: "cats-luck",
      saverId: "sv",
      round: 3,
      saveSlug: "reflex",
      dc: 20,
    });
    d.onReroll();
    expect(reserve).toHaveBeenCalledWith(expect.objectContaining({ id: "r-cats-luck" }), combat);
  });

  it("describes both results on the one card", () => {
    const d = decide([opt("shift-fate")]);
    expect(d.describe({ total: 10 }, { total: 18 }, { total: 10 })).toContain("10 / 18");
  });
});

describe("Rewrite Fate through the #1035 hold (#1117)", () => {
  const level = 10;
  const mythicActor = (value = 2) => ({
    id: "a-ai",
    type: "character",
    level,
    system: { resources: { mythicPoints: { value, max: 3 } } },
    itemTypes: { action: [{ slug: "rewrite-fate" }], feat: [] },
    update: vi.fn(async (patch) => {
      mythicActor.last.system.resources.mythicPoints.value = patch["system.resources.mythicPoints.value"];
    }),
  });
  const makeCheck = () => {
    const modifiers = [
      { slug: "dex", type: "ability", modifier: 2, enabled: true, label: "Dexterity" },
      { slug: "proficiency", type: "proficiency", modifier: 15, enabled: true, label: "Expert" },
    ];
    const check = {
      slug: "reflex",
      get modifiers() {
        return [...modifiers];
      },
      totalModifier: 17,
      calculateTotal: vi.fn(() => {
        check.totalModifier = modifiers.filter((m) => m.enabled).reduce((n, m) => n + m.modifier, 0);
      }),
    };
    return check;
  };
  const withActor = (value) => {
    const a = mythicActor(value);
    mythicActor.last = a;
    return a;
  };
  const combatOf = (a, agent = true) => ({
    id: "cmb",
    round: 2,
    combatants: [{ id: "cb", tokenId: "tok", isDefeated: false, actor: a, getFlag: (_m, k) => (k === "agentControlled" ? agent : undefined) }],
  });
  const rewriteFate = (over = {}) => ({
    isAi: (c) => c.getFlag("pf2e-dungeon-crawl", "agentControlled") === true,
    decide: decideRewriteFate,
    spend: (actor) => commitRewriteFate({ actor }),
    refund: (actor, useId) => refundRewriteFate({ actor, useId }),
    prepare: (check, actor) => applyMythicProficiency({ check, actor }),
    record: async () => {},
    ...over,
  });
  const ctxOf = (over = {}) => ({ type: "saving-throw", token: { id: "tok" }, dc: { value: 24 }, domains: ["reflex"], damaging: true, options: new Set(["damaging-effect"]), createMessage: true, ...over });
  const decide = (a, { agent = true, deps = {}, check = makeCheck(), over = {} } = {}) =>
    rerollDeciderFor(combatOf(a, agent), { collectOptions: () => [], rewriteFate: rewriteFate(deps), randomId: () => "rid" })(check, ctxOf(over));

  it("holds a mythic AI actor's save: rolls twice, shouldReroll judges the REAL first roll, the NEW roll always wins", () => {
    const d = decide(withActor());
    expect(d.reroll).toBe(true);
    expect(d.pick({ total: 30 }, { total: 5 })).toEqual({ total: 5 });
    expect(d.shouldReroll({ total: 8 }, "failure")).toBe(true);
    expect(d.shouldReroll({ total: 8 }, "criticalFailure")).toBe(true);
    expect(d.shouldReroll({ total: 30 }, "success")).toBe(false);
    expect(d.shouldReroll({ total: 30 }, "criticalSuccess")).toBe(false);
  });

  it("also holds a skill check made for a deliberate action", () => {
    const d = decide(withActor(), { over: { type: "skill-check", damaging: false, options: new Set(["action:escape"]), action: "escape", domains: ["acrobatics"] } });
    expect(d.reroll).toBe(true);
    expect(d.shouldReroll({}, "failure")).toBe(true);
  });

  it("does not hold a harmless failed save (judged on the real first roll)", () => {
    const d = decide(withActor(), { over: { damaging: false, options: new Set(["saving-throw"]) } });
    expect(d.shouldReroll({}, "failure")).toBe(false);
    expect(d.shouldReroll({}, "criticalFailure")).toBe(true);
  });

  it("returns null (one normal roll) unless a mythic AI actor with a point, the ability and a proficiency modifier rolls a skill check or save", () => {
    expect(decide(withActor(0))).toBeNull();
    expect(decide(withActor(), { agent: false })).toBeNull();
    const noAbility = withActor();
    noAbility.itemTypes.action = [];
    expect(decide(noAbility)).toBeNull();
    expect(decide(withActor(), { over: { type: "attack-roll" } })).toBeNull();
    expect(decide(withActor(), { over: { type: "perception-check" } })).toBeNull();
    expect(decide(withActor(), { over: { isReroll: true } })).toBeNull();
    const bare = makeCheck();
    bare.modifiers.splice(0);
    const noProf = { ...bare, get modifiers() { return [{ slug: "dex", type: "ability", modifier: 2, enabled: true }]; } };
    expect(decide(withActor(), { check: noProf })).toBeNull();
    const npc = withActor();
    npc.type = "npc";
    expect(decide(npc)).toBeNull();
  });

  it("regression: a skill check is never held without the rewriteFate dependency, and saves behave as before", () => {
    const a = withActor();
    expect(rerollDeciderFor(combatOf(a), { collectOptions: () => [] })(makeCheck(), ctxOf({ type: "skill-check" }))).toBeNull();
    expect(rerollDeciderFor(combatOf(a), { collectOptions: () => [] })(makeCheck(), ctxOf())).toBeNull();
  });

  it("a Cat's Luck / Shift Fate reaction row outranks Rewrite Fate (one reroll per roll)", () => {
    const a = withActor();
    const opt = { reactor: { id: "r1" }, def: { id: "shift-fate", label: "Shift Fate", priority: 5 }, ctx: { item: {}, saverIsAllyOfReactor: false } };
    const d = rerollDeciderFor(combatOf(a), { collectOptions: () => [opt], rewriteFate: rewriteFate() })(makeCheck(), ctxOf());
    expect(d.flags).toHaveProperty(["flags.pf2e-dungeon-crawl.saveRerollReaction"]);
    expect(d.flags).not.toHaveProperty(["flags.pf2e-dungeon-crawl.rewriteFate"]);
  });

  it("spends one point only when it actually rerolls, and prepares mythic proficiency for the second roll", async () => {
    const a = withActor(2);
    const check = makeCheck();
    const d = decide(a, { check });
    expect(a.update).not.toHaveBeenCalled();
    await d.onReroll({});
    expect(a.system.resources.mythicPoints.value).toBe(1);
    const restore = d.prepareReroll(check);
    expect(check.totalModifier).toBe(2 + 10 + level);
    restore();
    expect(check.totalModifier).toBe(17);
  });

  it("records the event after the card is posted: first/second/winner and the spend", async () => {
    const a = withActor(2);
    const record = vi.fn(async () => {});
    const d = decide(a, { deps: { record } });
    await d.onReroll({});
    expect(record).not.toHaveBeenCalled();
    await d.onPosted({ total: 8 }, { total: 26 }, { total: 26 });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ actor: a, combatant: expect.objectContaining({ id: "cb" }), spent: { before: 2, after: 1 }, first: { total: 8 }, second: { total: 26 }, winner: { total: 26 } }),
    );
  });

  it("flags the card and describes the reroll", () => {
    const d = decide(withActor());
    expect(d.flags["flags.pf2e-dungeon-crawl.rewriteFate"]).toMatchObject({ combatId: "cmb", actorId: "a-ai", commitId: "rid" });
    expect(d.describe({ total: 9 }, { total: 31 }, { total: 31 })).toContain("Rewrite Fate");
    expect(d.describe({ total: 9 }, { total: 31 }, { total: 31 })).toContain("9 / 31");
  });

  describe("installCheckRollWrapper integration", () => {
    const heldRoll = (total) => ({
      roll: { total, toMessage: vi.fn() },
      message: { updateSource: vi.fn(), toObject: () => ({ total }), flavor: "" },
    });
    beforeEach(() => {
      globalThis.ChatMessage = { create: vi.fn(async (d) => ({ id: "m", ...d })) };
    });

    it("rolls the first quietly, a mythic-proficiency second, restores the check, posts ONE card with the new roll and spends once", async () => {
      const a = withActor(2);
      const check = makeCheck();
      const totals = [];
      const queue = [heldRoll(8), heldRoll(26)];
      const original = vi.fn(async (c, _ctx, ev, cb) => {
        totals.push(c.totalModifier);
        const next = queue.shift();
        await cb?.(next.roll, "failure", next.message, ev);
        return next.roll;
      });
      const checkClass = { roll: original };
      installCheckRollWrapper({ checkClass, rerollDecider: (c, ctx) => decide(a, { check: c, over: ctx }) });
      const result = await checkClass.roll(check, ctxOf());
      expect(totals).toEqual([17, 22]); // second roll made at 10 + level 10 = 20 proficiency
      expect(check.totalModifier).toBe(17); // restored
      expect(original.mock.calls[1][1]).toMatchObject({ isReroll: true, createMessage: false });
      expect(result.total).toBe(26);
      expect(ChatMessage.create).toHaveBeenCalledTimes(1);
      expect(a.system.resources.mythicPoints.value).toBe(1);
    });

    it("a first roll that does not qualify is posted alone: one roll, no point spent, no mutation", async () => {
      const a = withActor(2);
      const check = makeCheck();
      const original = vi.fn(async (_c, _ctx, ev, cb) => {
        const h = heldRoll(30);
        await cb?.(h.roll, "success", h.message, ev);
        return h.roll;
      });
      const checkClass = { roll: original };
      installCheckRollWrapper({ checkClass, rerollDecider: (c, ctx) => decide(a, { check: c, over: ctx }) });
      await checkClass.roll(check, ctxOf());
      expect(original).toHaveBeenCalledTimes(1);
      expect(a.update).not.toHaveBeenCalled();
      expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    });

    it("a failing history record never affects the posted roll", async () => {
      const a = withActor(2);
      const check = makeCheck();
      const queue = [heldRoll(8), heldRoll(26)];
      const original = vi.fn(async (_c, _ctx, ev, cb) => {
        const next = queue.shift();
        await cb?.(next.roll, "failure", next.message, ev);
        return next.roll;
      });
      const checkClass = { roll: original };
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const record = vi.fn(async () => {
        throw new Error("log failed");
      });
      installCheckRollWrapper({ checkClass, rerollDecider: (c, ctx) => decide(a, { check: c, over: ctx, deps: { record } }) });
      const result = await checkClass.roll(check, ctxOf());
      err.mockRestore();
      expect(result.total).toBe(26);
      expect(record).toHaveBeenCalledTimes(1);
      expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    });

    it("refunds the point and posts the FIRST roll when the second roll throws", async () => {
      const a = withActor(2);
      const check = makeCheck();
      const first = heldRoll(8);
      let n = 0;
      const original = vi.fn(async (_c, _ctx, ev, cb) => {
        if (n++ === 0) {
          await cb?.(first.roll, "failure", first.message, ev);
          return first.roll;
        }
        throw new Error("dice exploded");
      });
      const checkClass = { roll: original };
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      installCheckRollWrapper({ checkClass, rerollDecider: (c, ctx) => decide(a, { check: c, over: ctx }) });
      const result = await checkClass.roll(check, ctxOf());
      err.mockRestore();
      expect(result).toBe(first.roll);
      expect(a.system.resources.mythicPoints.value).toBe(2);
      expect(check.totalModifier).toBe(17);
      expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    });

    it("a decision that outlives the hold timeout falls back to one normal roll", async () => {
      const a = withActor(2);
      const original = vi.fn().mockResolvedValue("rolled");
      const checkClass = { roll: original };
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      installCheckRollWrapper({
        checkClass,
        holdTimeoutMs: 10,
        rerollDecider: () => new Promise((resolve) => setTimeout(() => resolve(decide(a)), 200)),
      });
      expect(await checkClass.roll(makeCheck(), ctxOf())).toBe("rolled");
      expect(original).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it("regression: hero-point-style reaction rerolls still pick via their own decision and need no prepareReroll", async () => {
      const queue = [heldRoll(8), heldRoll(18)];
      const original = vi.fn(async (_c, _ctx, ev, cb) => {
        const next = queue.shift();
        await cb?.(next.roll, "failure", next.message, ev);
        return next.roll;
      });
      const checkClass = { roll: original };
      installCheckRollWrapper({ checkClass, rerollDecider: () => ({ reroll: true, pick: (a, b) => (b.total > a.total ? b : a) }) });
      expect((await checkClass.roll(makeCheck(), ctxOf())).total).toBe(18);
      expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    });
  });
});


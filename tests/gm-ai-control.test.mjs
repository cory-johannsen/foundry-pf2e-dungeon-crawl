// #2321: the pure guards of the GM "mark a player AI-controlled" control.
import { describe, it, expect } from "vitest";
import { aiControlGuard, ownerUserIds } from "../scripts/gm-ai-control.mjs";

describe("aiControlGuard (#2321)", () => {
  const ok = { isGm: true, isParty: true, isGmLessRun: false, hasRun: true };
  it("passes a GM marking a party member in a normal run", () => {
    expect(aiControlGuard(ok)).toEqual({ ok: true, reason: null });
  });
  it("refuses with the first failing reason, in order", () => {
    expect(aiControlGuard({ ...ok, isGm: false, isParty: false, isGmLessRun: true, hasRun: false }).reason).toBe("not-gm");
    expect(aiControlGuard({ ...ok, isParty: false, isGmLessRun: true, hasRun: false }).reason).toBe("not-party");
    expect(aiControlGuard({ ...ok, isGmLessRun: true, hasRun: false }).reason).toBe("gm-less");
    expect(aiControlGuard({ ...ok, hasRun: false })).toEqual({ ok: false, reason: "no-run" });
  });
});

describe("ownerUserIds (#2321)", () => {
  // The live shape: actor.ownership is a plain object { userId: level, default: level }; users carry id and isGM.
  const users = [{ id: "gm", isGM: true }, { id: "p1", isGM: false }, { id: "p2", isGM: false }, { id: "p3", isGM: false }];
  it("returns the non-GM users with OWNER level, never the GM, an observer or the default", () => {
    const actor = { ownership: { default: 1, gm: 3, p1: 3, p2: 2, p3: 1 } };
    expect(ownerUserIds(actor, users)).toEqual(["p1"]);
  });
  it("is empty for an unowned actor and tolerates a missing ownership map or users", () => {
    expect(ownerUserIds({ ownership: { default: 1 } }, users)).toEqual([]);
    expect(ownerUserIds({}, users)).toEqual([]);
    expect(ownerUserIds(null, users)).toEqual([]);
    expect(ownerUserIds({ ownership: { p1: 3 } }, undefined)).toEqual([]);
  });
});

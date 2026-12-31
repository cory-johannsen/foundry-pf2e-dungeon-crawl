// #4390: a targeting click on a room-feature prop token that routes nowhere says why (via #4378's refusal notice), once per second per token.
// dungeon-remote.mjs needs the Foundry UI classes at import, so `refuse` is driven through dungeon-permissions' pure refusalNoticeKey here and the
// call site in module.mjs is pinned by source order.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { noticeForUnroutedPropClick } from "../scripts/room-feature-tokens.mjs";
import { refusalNoticeKey, REFUSAL_LANG_KEYS } from "../scripts/dungeon-permissions.mjs";

const click = (over = {}) => ({ userId: "u1", gameUserId: "u1", targeted: true, flags: { roomFeatureKind: "treasure", roomFeatureRoomId: "r1" }, sceneId: "s1", ...over });
const call = (over = {}, t = 0, tokenId = "tok1", refuse = vi.fn(() => true), guard = new Map()) => ({ refuse, guard, result: noticeForUnroutedPropClick({ click: click(over), tokenId, now: t, guard, refuse }) });

describe("noticeForUnroutedPropClick", () => {
  it("an own click calls refuse once with roomFeatureInteract and the scene id, and reports that it posted", () => {
    const { refuse, result } = call();
    expect(refuse).toHaveBeenCalledTimes(1);
    expect(refuse).toHaveBeenCalledWith("roomFeatureInteract", { sceneId: "s1" });
    expect(result).toBe(true);
  });
  it("the same token again at +500 ms is silent; at +1500 ms it posts again", () => {
    const refuse = vi.fn(() => true);
    const guard = new Map();
    const go = (t, tok = "tok1") => noticeForUnroutedPropClick({ click: click(), tokenId: tok, now: t, guard, refuse });
    expect(go(0)).toBe(true);
    expect(go(500)).toBe(false);
    expect(go(999)).toBe(false);
    expect(go(1500)).toBe(true);
    expect(refuse).toHaveBeenCalledTimes(2);
  });
  it("a second token inside the window posts separately", () => {
    const refuse = vi.fn(() => true);
    const guard = new Map();
    noticeForUnroutedPropClick({ click: click(), tokenId: "a", now: 0, guard, refuse });
    noticeForUnroutedPropClick({ click: click(), tokenId: "b", now: 100, guard, refuse });
    expect(refuse).toHaveBeenCalledTimes(2);
  });
  it("an un-target, another user's event and an ordinary token never reach refuse (and never arm the guard)", () => {
    for (const over of [{ targeted: false }, { userId: "u2" }, { flags: undefined }, { flags: {} }, { sceneId: null }]) {
      const { refuse, guard, result } = call(over);
      expect(refuse, JSON.stringify(over)).not.toHaveBeenCalled();
      expect(result).toBe(false);
      expect(guard.size).toBe(0);
    }
  });
  it("when refuse posts nothing (an allowed click or a refused plan on a live run) nothing else happens and nothing throws", () => {
    const { result } = call({}, 0, "tok1", vi.fn(() => false));
    expect(result).toBe(false);
  });
  it("a click that posted nothing does not arm the guard: a notice that becomes due within the second still posts", () => {
    const answers = [false, true];
    const refuse = vi.fn(() => answers.shift());
    const guard = new Map();
    expect(noticeForUnroutedPropClick({ click: click(), tokenId: "t", now: 0, guard, refuse })).toBe(false);
    expect(noticeForUnroutedPropClick({ click: click(), tokenId: "t", now: 100, guard, refuse })).toBe(true);
  });
  it("a refuse that throws never throws out of the click", () => {
    expect(() => call({}, 0, "tok1", vi.fn(() => { throw new Error("boom"); }))).not.toThrow();
  });
  it("a missing token id still works (one shared guard slot)", () => {
    const refuse = vi.fn(() => true);
    const guard = new Map();
    noticeForUnroutedPropClick({ click: click(), tokenId: undefined, now: 0, guard, refuse });
    noticeForUnroutedPropClick({ click: click(), tokenId: undefined, now: 10, guard, refuse });
    expect(refuse).toHaveBeenCalledTimes(1);
  });
});

describe("through the real refusal rule (#4378)", () => {
  const members = [{ id: "c1", type: "character", ownership: { p: 3 } }];
  const make = (user, run) => {
    const posted = [];
    const getRun = vi.fn(() => run);
    const refuse = (name, args) => {
      const key = refusalNoticeKey(name, args, { user, getRun, members });
      if (key) posted.push(key);
      return !!key;
    };
    noticeForUnroutedPropClick({ click: click(), tokenId: "t", now: 0, guard: new Map(), refuse });
    return { posted, getRun };
  };
  it("no hosted run: the no-run line", () => {
    expect(make({ id: "p", isGM: false }, null).posted).toEqual([REFUSAL_LANG_KEYS.noRun]);
  });
  it("a completed run: the run-complete line", () => {
    expect(make({ id: "p", isGM: false }, { hostUserId: "h", completed: true }).posted).toEqual([REFUSAL_LANG_KEYS.runComplete]);
  });
  it("a GM posts nothing and the run is never read", () => {
    const r = make({ id: "gm", isGM: true }, null);
    expect(r.posted).toEqual([]);
    expect(r.getRun).not.toHaveBeenCalled();
  });
  it("an active run where the player owns a party character posts nothing", () => {
    expect(make({ id: "p", isGM: false }, { hostUserId: "h" }).posted).toEqual([]);
  });
  it("an active run where the player is not host and owns no party character: the no-party-character line", () => {
    expect(make({ id: "x", isGM: false }, { hostUserId: "h" }).posted).toEqual([REFUSAL_LANG_KEYS.noPartyCharacter]);
  });
});

describe("the call site in module.mjs", () => {
  const src = readFileSync("scripts/module.mjs", "utf8");
  const body = src.slice(src.indexOf("async function triggerRoomFeatureToken"));
  it("calls noticeForUnroutedPropClick after routeTargetTokenEvent and before handleRoomFeatureClick, only when there is no route", () => {
    const a = body.indexOf("routeTargetTokenEvent(");
    const b = body.indexOf("noticeForUnroutedPropClick(");
    const c = body.indexOf("handleRoomFeatureClick(");
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    expect(body.slice(a, b)).toMatch(/if \(!route\) \{/);
  });
  it("passes #4378's refusalNotice and a module-level guard Map", () => {
    expect(src).toMatch(/const propNoticeGuard = new Map\(\)/);
    expect(body.slice(body.indexOf("noticeForUnroutedPropClick("), body.indexOf("handleRoomFeatureClick("))).toMatch(/refuse: refusalNotice/);
  });
});

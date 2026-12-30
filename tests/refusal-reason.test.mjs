// #4378: why a relayed dungeon action was refused. dungeon-remote.mjs needs the Foundry UI classes at import time, so its decisions live
// in pure functions of dungeon-permissions.mjs (driven here) and dungeon-remote.mjs is pinned by source order.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ackReasonFor, ackWarningKey, refusalNoticeKey, REFUSAL_LANG_KEYS } from "../scripts/dungeon-permissions.mjs";

const members = [{ id: "c1", type: "character", ownership: { p: 3 } }];
const PLAYER = { id: "p", isGM: false };
const STRANGER = { id: "x", isGM: false };
const lang = JSON.parse(readFileSync("lang/en.json", "utf8"));
const remote = readFileSync("scripts/dungeon-remote.mjs", "utf8");

describe("ackReasonFor: the GM client's reason on a failed ack", () => {
  const base = { actionName: "attemptTrapDisable", user: PLAYER, run: { hostUserId: "h" }, partyMembers: members };
  it("is null when the action succeeded", () => {
    expect(ackReasonFor({ ...base, ok: true, hasHandler: true })).toBeNull();
  });
  it("names the refusal when authorization refused it", () => {
    expect(ackReasonFor({ ...base, ok: false, hasHandler: true, run: null })).toBe("noRun");
    expect(ackReasonFor({ ...base, ok: false, hasHandler: true, user: STRANGER })).toBe("noPartyCharacter");
  });
  it("is 'failed' for a handler that threw (authorised, not ok)", () => {
    expect(ackReasonFor({ ...base, ok: false, hasHandler: true })).toBe("failed");
  });
  it("is 'failed' for an unknown action, whoever asked", () => {
    expect(ackReasonFor({ ...base, ok: false, hasHandler: false })).toBe("failed");
    expect(ackReasonFor({ ...base, ok: false, hasHandler: false, run: null })).toBe("failed");
  });
});

describe("ackWarningKey: what the requesting player is told", () => {
  it("an ack with a reason uses that reason's line", () => {
    for (const r of ["noRun", "runComplete", "noPartyCharacter", "notHost", "failed"]) expect(ackWarningKey({ ok: false, reason: r })).toBe(REFUSAL_LANG_KEYS[r]);
  });
  it("an ack with no reason (an older GM client) says could not complete, not the timeout line", () => {
    expect(ackWarningKey({ ok: false })).toBe("PF2EDC.Dungeon.Refusal.ActionFailed");
    expect(ackWarningKey({ ok: false, reason: "bogus" })).toBe("PF2EDC.Dungeon.Refusal.ActionFailed");
  });
  it("a successful ack says nothing", () => {
    expect(ackWarningKey({ ok: true })).toBeNull();
  });
  it("a timeout is the only case that uses the 'no answer' line", () => {
    expect(ackWarningKey(null)).toBe("PF2EDC.Dungeon.RequestFailedWarning");
    expect(ackWarningKey(undefined)).toBe("PF2EDC.Dungeon.RequestFailedWarning");
  });
});

describe("refusalNoticeKey: the pre-click check on the player's client", () => {
  const deps = (over = {}) => ({ user: PLAYER, getRun: () => ({ hostUserId: "h" }), members, ...over });
  it("a GM never gets a notice and never reads the run", () => {
    let read = 0;
    expect(refusalNoticeKey("attemptTrapDisable", { sceneId: "s" }, deps({ user: { id: "g", isGM: true }, getRun: () => { read++; return null; } }))).toBeNull();
    expect(read).toBe(0);
  });
  it("no run -> NoRun; completed -> RunComplete; owner with an active run -> null", () => {
    expect(refusalNoticeKey("attemptTrapDisable", { sceneId: "s" }, deps({ getRun: () => null }))).toBe("PF2EDC.Dungeon.Refusal.NoRun");
    expect(refusalNoticeKey("attemptTrapDisable", { sceneId: "s" }, deps({ getRun: () => ({ hostUserId: "h", completed: true }) }))).toBe("PF2EDC.Dungeon.Refusal.RunComplete");
    expect(refusalNoticeKey("attemptTrapDisable", { sceneId: "s" }, deps())).toBeNull();
  });
  it("a non-owner is told they need a party character; a missing sceneId reads no run and reports NoRun", () => {
    expect(refusalNoticeKey("attemptTrapDisable", { sceneId: "s" }, deps({ user: STRANGER }))).toBe("PF2EDC.Dungeon.Refusal.NoPartyCharacter");
    let asked = "unset";
    expect(refusalNoticeKey("lootToStash", { sceneId: null }, deps({ getRun: (id) => { asked = id; return { hostUserId: "h" }; } }))).toBe("PF2EDC.Dungeon.Refusal.NoRun");
    expect(asked).toBe("unset");
  });
});

describe("lang strings", () => {
  it("has the five refusal lines and the reworded timeout line", () => {
    for (const k of Object.values(REFUSAL_LANG_KEYS)) expect(typeof lang[k], k).toBe("string");
    expect(lang["PF2EDC.Dungeon.RequestFailedWarning"]).toBe("No answer from a GM client. Check that a GM is connected.");
  });
});

describe("dungeon-remote.mjs wiring (source pins)", () => {
  it("the GM ack carries the reason computed by ackReasonFor", () => {
    expect(remote).toMatch(/type: "dungeon-action-ack",[\s\S]*?reason/);
    expect(remote).toContain("ackReasonFor(");
  });
  it("the ack listener passes the whole ack and a timeout passes none", () => {
    expect(remote).toContain("pending.get(msg.id)?.done(msg)");
    expect(remote).toContain("setTimeout(() => done(null), timeoutMs)");
    expect(remote).toContain("ackWarningKey(ack)");
  });
  it("refusalNotice is exported, skips a GM and uses refusalNoticeKey", () => {
    expect(remote).toMatch(/export function refusalNotice\(/);
    expect(remote).toContain("const key = refusalNoticeKey(actionName, args, {");
    expect(remote).toMatch(/if \(!key\) return false;\s+notify\(localize\(key\)\);\s+return true;/);
  });
});

describe("click-path wiring pins (#4378)", () => {
  const read = (p) => readFileSync(p, "utf8");
  const before = (src, a, b) => { const i = src.indexOf(a), j = src.indexOf(b); expect(i, a).toBeGreaterThan(-1); expect(j, b).toBeGreaterThan(-1); expect(i).toBeLessThan(j); };
  it("module.mjs: the trap-disable click checks before the dialog; the stairs click before the relay; the room-feature deps pass refuse", () => {
    const m = read("scripts/module.mjs");
    before(m, 'refusalNotice("attemptTrapDisable"', "await promptTrapDisable(");
    before(m, 'refusalNotice("useStairs"', 'requestDungeonAction("useStairs"');
    expect(m).toContain("refuse: refusalNotice,");
    expect(m).toMatch(/!game\.user\.isGM && refusalNotice\("attemptTrapDisable"/);
  });
  it("dungeon-app.mjs: the tracker's room-feature click checks before reading the room and relaying (non-GM only)", () => {
    const d = read("scripts/ui/dungeon-app.mjs");
    before(d, 'refusalNotice("roomFeatureInteract"', 'requestDungeonAction("roomFeatureInteract"');
    expect(d).toMatch(/!game\.user\.isGM && refusalNotice\("roomFeatureInteract"/);
  });
  it("marching-order-app.mjs and loot-to-stash.mjs ask before they relay", () => {
    before(read("scripts/ui/marching-order-app.mjs"), 'refusalNotice("setMarchingOrder"', 'requestDungeonAction("setMarchingOrder"');
    expect(read("scripts/loot-to-stash.mjs")).toContain('!(await refuse("lootToStash", args))');
  });
});

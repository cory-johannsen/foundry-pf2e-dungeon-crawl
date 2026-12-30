// tests/dungeon-permissions.test.mjs
import { describe, it, expect } from "vitest";
import {
  canActOnDungeon,
  decideOpenDungeon,
  decideGmLessBroadcast,
  broadcastAutoOpenAllowed,
  isAuthorizedRequest,
  ownsPartyCharacter,
  canRelayRoomFeature,
  userMayAttemptTrapDisable,
  userMayAttemptRoomFeatureCheck,
  attemptableCharacters,
  canUserSendWidenedAction,
  WIDENED_ACTIONS,
  REFUSAL_REASONS,
  REFUSAL_LANG_KEYS,
  explainRequestRefusal,
} from "../scripts/dungeon-permissions.mjs";

const gm = { id: "gm-1", isGM: true };
const player = { id: "player-1", isGM: false };
const otherPlayer = { id: "player-2", isGM: false };

describe("canActOnDungeon", () => {
  it("always allows a GM, regardless of run state", () => {
    expect(canActOnDungeon(null, { userRef: gm })).toBe(true);
    expect(
      canActOnDungeon({ hostUserId: "someone-else" }, { userRef: gm }),
    ).toBe(true);
  });

  it("allows the run's own host", () => {
    const run = { hostUserId: player.id };
    expect(canActOnDungeon(run, { userRef: player })).toBe(true);
  });

  it("denies a non-host, non-GM player", () => {
    const run = { hostUserId: player.id };
    expect(canActOnDungeon(run, { userRef: otherPlayer })).toBe(false);
  });

  it("denies a non-GM when there is no run at all (normal GM-run game path)", () => {
    expect(canActOnDungeon(null, { userRef: player })).toBe(false);
    expect(canActOnDungeon({ hostUserId: null }, { userRef: player })).toBe(
      false,
    );
  });
});

describe("decideOpenDungeon", () => {
  it("always renders for a GM", () => {
    expect(decideOpenDungeon(null, { userRef: gm })).toEqual({
      action: "render",
    });
  });

  it("renders for a non-GM starting fresh with no hosted run", () => {
    expect(decideOpenDungeon(null, { userRef: player })).toEqual({
      action: "render",
    });
  });

  it("renders for a non-GM reopening their own hosted run", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(decideOpenDungeon(hosted, { userRef: player })).toEqual({
      action: "render",
    });
  });

  it("warns already-hosted for a different non-GM while someone else's run is active", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(decideOpenDungeon(hosted, { userRef: otherPlayer })).toEqual({
      action: "warnAlreadyHosted",
      hostUserId: player.id,
    });
  });
});

describe("decideGmLessBroadcast", () => {
  it("never acts for a GM client", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(decideGmLessBroadcast(hosted, false, { userRef: gm })).toEqual({
      action: "none",
    });
  });

  it("opens a fresh instance for the host's own client with none open yet", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(
      decideGmLessBroadcast(hosted, false, { userRef: player }),
    ).toEqual({ action: "open" });
  });

  it("re-renders the host's own already-open instance (catches up after a routed request)", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(decideGmLessBroadcast(hosted, true, { userRef: player })).toEqual({
      action: "render",
    });
  });

  it("opens a fresh read-only instance for another player with none open yet", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(
      decideGmLessBroadcast(hosted, false, { userRef: otherPlayer }),
    ).toEqual({ action: "open" });
  });

  it("re-renders an already-open read-only instance", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(
      decideGmLessBroadcast(hosted, true, { userRef: otherPlayer }),
    ).toEqual({ action: "render" });
  });

  it("closes an open instance once no run is hosted any more", () => {
    expect(
      decideGmLessBroadcast(null, true, { userRef: otherPlayer }),
    ).toEqual({ action: "close" });
  });

  it("does nothing when there's no hosted run and nothing open", () => {
    expect(
      decideGmLessBroadcast(null, false, { userRef: otherPlayer }),
    ).toEqual({ action: "none" });
  });

  it("#845: does not open a fresh instance for the host when the current room excludes auto-open", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(
      decideGmLessBroadcast(hosted, false, { userRef: player, autoOpenAllowed: false }),
    ).toEqual({ action: "none" });
  });

  it("#845: does not open a fresh read-only instance for another player either, when excluded", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(
      decideGmLessBroadcast(hosted, false, { userRef: otherPlayer, autoOpenAllowed: false }),
    ).toEqual({ action: "none" });
  });

  it("#845: still re-renders an already-open instance even when the current room excludes auto-open", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(
      decideGmLessBroadcast(hosted, true, { userRef: otherPlayer, autoOpenAllowed: false }),
    ).toEqual({ action: "render" });
    expect(
      decideGmLessBroadcast(hosted, true, { userRef: player, autoOpenAllowed: false }),
    ).toEqual({ action: "render" });
  });

  it("#845: still closes on run end regardless of autoOpenAllowed", () => {
    expect(
      decideGmLessBroadcast(null, true, { userRef: otherPlayer, autoOpenAllowed: false }),
    ).toEqual({ action: "close" });
  });

  it("#845: non-host still gets the read-only auto-open when the kind is allowed", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(
      decideGmLessBroadcast(hosted, false, { userRef: otherPlayer, autoOpenAllowed: true }),
    ).toEqual({ action: "open" });
  });

  it("#845: defaults autoOpenAllowed to true (every existing caller/test is unaffected)", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(decideGmLessBroadcast(hosted, false, { userRef: otherPlayer })).toEqual({
      action: "open",
    });
  });
});

describe("broadcastAutoOpenAllowed (#845)", () => {
  const hosted = { sceneId: "scene-1", hostUserId: player.id };
  // the real shared rule, as module.mjs injects it
  const rule = (kind) => !["combat", "treasure", "skill_challenge", "puzzle"].includes(kind);
  const withKind = (kind) => ({
    getRunState: (sceneId) => {
      expect(sceneId).toBe("scene-1");
      return { currentRoomId: "r2", rooms: { r1: { kind: "combat" }, r2: { kind } } };
    },
    roomKindAllowsTrackerAutoOpen: rule,
  });

  it.each(["treasure", "puzzle", "skill_challenge", "combat"])(
    "is not allowed for a current %s room",
    (kind) => {
      expect(broadcastAutoOpenAllowed(hosted, withKind(kind))).toBe(false);
    },
  );

  it.each(["narrative", "safe_rest", "safe_entry", "trap", "something_new", undefined])(
    "is allowed for a current %s room",
    (kind) => {
      expect(broadcastAutoOpenAllowed(hosted, withKind(kind))).toBe(true);
    },
  );

  it("reads the CURRENT room, not another one", () => {
    const deps = {
      getRunState: () => ({ currentRoomId: "r1", rooms: { r1: { kind: "narrative" }, r2: { kind: "treasure" } } }),
      roomKindAllowsTrackerAutoOpen: rule,
    };
    expect(broadcastAutoOpenAllowed(hosted, deps)).toBe(true);
  });

  it("is allowed when state, rooms, current room or hosted run is missing", () => {
    const base = { roomKindAllowsTrackerAutoOpen: rule };
    expect(broadcastAutoOpenAllowed(hosted, { ...base, getRunState: () => null })).toBe(true);
    expect(broadcastAutoOpenAllowed(hosted, { ...base, getRunState: () => ({}) })).toBe(true);
    expect(
      broadcastAutoOpenAllowed(hosted, { ...base, getRunState: () => ({ currentRoomId: "zz", rooms: {} }) }),
    ).toBe(true);
    expect(broadcastAutoOpenAllowed(null, { ...base, getRunState: () => { throw new Error("no"); } })).toBe(true);
  });

  it("is allowed when the state lookup throws", () => {
    expect(
      broadcastAutoOpenAllowed(hosted, {
        getRunState: () => { throw new Error("boom"); },
        roomKindAllowsTrackerAutoOpen: rule,
      }),
    ).toBe(true);
  });

  it("composes with decideGmLessBroadcast: excluded room blocks open for host and non-host on both entry paths, never close/render", () => {
    const deps = withKind("treasure");
    const allowed = broadcastAutoOpenAllowed(hosted, deps);
    for (const userRef of [player, otherPlayer]) {
      expect(decideGmLessBroadcast(hosted, false, { userRef, autoOpenAllowed: allowed })).toEqual({ action: "none" });
      expect(decideGmLessBroadcast(hosted, true, { userRef, autoOpenAllowed: allowed })).toEqual({ action: "render" });
    }
    // run ended: no hosted run -> allowed true, and close still happens
    expect(
      decideGmLessBroadcast(null, true, { userRef: otherPlayer, autoOpenAllowed: broadcastAutoOpenAllowed(null, deps) }),
    ).toEqual({ action: "close" });
  });
});

describe("isAuthorizedRequest", () => {
  it("authorizes starting a run when nothing else is hosted", () => {
    expect(isAuthorizedRequest("startRun", player.id, null)).toBe(true);
  });

  it("authorizes starting a run that is this same requester's own (retry/reopen)", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(isAuthorizedRequest("startRun", player.id, hosted)).toBe(true);
  });

  it("denies starting a run when a different host is already active", () => {
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(isAuthorizedRequest("startRun", otherPlayer.id, hosted)).toBe(
      false,
    );
  });

  it("authorizes any other action from the run's own tracked host", () => {
    const run = { hostUserId: player.id };
    expect(isAuthorizedRequest("resolveRoom", player.id, run)).toBe(true);
  });

  it("denies any other action from a non-host requester", () => {
    const run = { hostUserId: player.id };
    expect(isAuthorizedRequest("resolveRoom", otherPlayer.id, run)).toBe(
      false,
    );
  });

  it("denies any other action when there is no run at all", () => {
    expect(isAuthorizedRequest("resolveRoom", player.id, null)).toBe(false);
  });

  it("denies a forged null requester against a normal GM-run game's run (hostUserId: null) — the exact bypass being closed", () => {
    const normalRun = { sceneId: "scene-1", hostUserId: null };
    expect(isAuthorizedRequest("resolveRoom", null, normalRun)).toBe(false);
  });

  it("denies a real requester against a normal GM-run game's run (hostUserId: null)", () => {
    const normalRun = { sceneId: "scene-1", hostUserId: null };
    expect(isAuthorizedRequest("resolveRoom", player.id, normalRun)).toBe(
      false,
    );
  });

  it("denies startRun with a falsy requestingUserId, regardless of run", () => {
    expect(isAuthorizedRequest("startRun", null, null)).toBe(false);
    expect(isAuthorizedRequest("startRun", undefined, null)).toBe(false);
    const hosted = { sceneId: "scene-1", hostUserId: player.id };
    expect(isAuthorizedRequest("startRun", null, hosted)).toBe(false);
  });
});

describe("isAuthorizedRequest: roomFeatureInteract (#611/#623)", () => {
  const opts = { ownsPartyCharacter: true };
  it("authorizes a party-character owner with no host", () => {
    expect(isAuthorizedRequest("roomFeatureInteract", "p", { hostUserId: null }, opts)).toBe(true);
  });
  it("rejects a user who owns no party character", () => {
    expect(isAuthorizedRequest("roomFeatureInteract", "p", { hostUserId: null })).toBe(false);
  });
  it("rejects a completed run even for an owner", () => {
    expect(isAuthorizedRequest("roomFeatureInteract", "p", { completed: true }, opts)).toBe(false);
  });
  it("rejects when there is no run", () => {
    expect(isAuthorizedRequest("roomFeatureInteract", "p", null, opts)).toBe(false);
    expect(isAuthorizedRequest("roomFeatureInteract", "p", undefined, opts)).toBe(false);
  });
  it("still authorizes the host without ownership", () => {
    expect(isAuthorizedRequest("roomFeatureInteract", "h", { hostUserId: "h" })).toBe(true);
  });
  it("rejects a non-host non-owner when a host exists", () => {
    expect(isAuthorizedRequest("roomFeatureInteract", "p", { hostUserId: "h" })).toBe(false);
  });
  it("never authorizes a missing requestingUserId", () => {
    expect(isAuthorizedRequest("roomFeatureInteract", undefined, { hostUserId: "h" }, opts)).toBe(false);
    expect(isAuthorizedRequest("roomFeatureInteract", "", { hostUserId: "" }, opts)).toBe(false);
  });
  it.each(["claimTreasure", "resolveRoom", "startRun"])(
    "ownership grants nothing for %s (host-only rule unchanged)",
    (action) => {
      const run = { hostUserId: "h" };
      expect(isAuthorizedRequest(action, "p", run, opts)).toBe(false);
      expect(isAuthorizedRequest(action, "h", run, opts)).toBe(true);
    },
  );
  it("claimTreasure by an owner is false with no host", () => {
    expect(isAuthorizedRequest("claimTreasure", "p", { hostUserId: null }, opts)).toBe(false);
  });
});

describe("ownsPartyCharacter", () => {
  const member = (type, ownership) => ({ type, ownership });
  it.each([3, 4, 5])("ownership level %i counts", (lvl) => {
    expect(ownsPartyCharacter("u", [member("character", { u: lvl })])).toBe(true);
  });
  it.each([0, 1, 2])("level %i does not count", (lvl) => {
    expect(ownsPartyCharacter("u", [member("character", { u: lvl })])).toBe(false);
  });
  it("ignores other users' ownership and missing ownership", () => {
    expect(ownsPartyCharacter("u", [member("character", { v: 3 }), member("character")])).toBe(false);
  });
  it("ignores non-character members", () => {
    expect(ownsPartyCharacter("u", [member("npc", { u: 3 }), member("loot", { u: 3 })])).toBe(false);
  });
  it("true if any one character qualifies", () => {
    expect(ownsPartyCharacter("u", [member("character", { u: 1 }), member("character", { u: 3 })])).toBe(true);
  });
  it("false for empty/undefined party", () => {
    expect(ownsPartyCharacter("u", [])).toBe(false);
    expect(ownsPartyCharacter("u", undefined)).toBe(false);
  });
});

describe("canRelayRoomFeature", () => {
  const owned = [{ type: "character", ownership: { u: 3 } }];
  const user = { id: "u", active: true, isGM: false };
  it("false for a null user", () => {
    expect(canRelayRoomFeature(null, owned)).toBe(false);
  });
  it("false for an inactive user", () => {
    expect(canRelayRoomFeature({ ...user, active: false }, owned)).toBe(false);
  });
  it("false for a GM", () => {
    expect(canRelayRoomFeature({ ...user, isGM: true }, owned)).toBe(false);
  });
  it("false for a non-owner", () => {
    expect(canRelayRoomFeature(user, [{ type: "character", ownership: { v: 3 } }])).toBe(false);
  });
  it("false for observer-only ownership", () => {
    expect(canRelayRoomFeature(user, [{ type: "character", ownership: { u: 2 } }])).toBe(false);
  });
  it("true for an active non-GM owner", () => {
    expect(canRelayRoomFeature(user, owned)).toBe(true);
  });
});

describe("isAuthorizedRequest: attemptTrapDisable (#754)", () => {
  const opts = { ownsPartyCharacter: true };
  it("authorizes a party-character owner with no host", () => {
    expect(isAuthorizedRequest("attemptTrapDisable", "p", { hostUserId: null }, opts)).toBe(true);
  });
  it("authorizes the host without ownership", () => {
    expect(isAuthorizedRequest("attemptTrapDisable", "h", { hostUserId: "h" })).toBe(true);
  });
  it("rejects a stranger", () => {
    expect(isAuthorizedRequest("attemptTrapDisable", "p", { hostUserId: "h" })).toBe(false);
  });
  it("rejects a completed run and no run", () => {
    expect(isAuthorizedRequest("attemptTrapDisable", "p", { completed: true }, opts)).toBe(false);
    expect(isAuthorizedRequest("attemptTrapDisable", "p", null, opts)).toBe(false);
  });
  it("never authorizes a missing requestingUserId", () => {
    expect(isAuthorizedRequest("attemptTrapDisable", undefined, { hostUserId: "h" }, opts)).toBe(false);
  });
});

describe("userMayAttemptTrapDisable (#754)", () => {
  // Any party member may be chosen, like the tracker's other skill checks.
  const mine = { id: "a1", type: "character", ownership: { p: 3 } };
  const other = { id: "a2", type: "character", ownership: { q: 3 } };
  const partyMembers = [mine, other];
  it("a party-character owner may roll as any party member", () => {
    expect(userMayAttemptTrapDisable({ userId: "p", actor: mine, partyMembers })).toBe(true);
    expect(userMayAttemptTrapDisable({ userId: "p", actor: other, partyMembers })).toBe(true);
  });
  it("GM and host may roll as any party member", () => {
    expect(userMayAttemptTrapDisable({ userId: "g", isGM: true, actor: other, partyMembers })).toBe(true);
    expect(userMayAttemptTrapDisable({ userId: "h", isHost: true, actor: other, partyMembers })).toBe(true);
  });
  it("a user who owns no party character may not", () => {
    expect(userMayAttemptTrapDisable({ userId: "x", actor: mine, partyMembers })).toBe(false);
    expect(userMayAttemptTrapDisable({ userId: "p", actor: { ...mine, ownership: { p: 2 } }, partyMembers: [{ ...mine, ownership: { p: 2 } }] })).toBe(false);
  });
  it("an actor outside the party may not be used, even by the GM", () => {
    expect(userMayAttemptTrapDisable({ userId: "p", actor: { id: "zz", type: "character" }, partyMembers })).toBe(false);
    expect(userMayAttemptTrapDisable({ userId: "g", isGM: true, actor: { id: "zz" }, partyMembers })).toBe(false);
    expect(userMayAttemptTrapDisable({ userId: "p", actor: mine })).toBe(false);
  });
  it("missing actor or user may not", () => {
    expect(userMayAttemptTrapDisable({ userId: "p", actor: null, partyMembers })).toBe(false);
    expect(userMayAttemptTrapDisable({ actor: mine, partyMembers })).toBe(false);
  });
});

describe("#822 room-feature check relay authorization", () => {
  const opts = { ownsPartyCharacter: true };
  for (const action of ["attemptPuzzleStage", "attemptSkillChallenge"]) {
    it(`${action}: widened to a party-character owner, the host; refused for strangers, completed/no run, no user`, () => {
      expect(isAuthorizedRequest(action, "p", { hostUserId: null }, opts)).toBe(true);
      expect(isAuthorizedRequest(action, "h", { hostUserId: "h" })).toBe(true);
      expect(isAuthorizedRequest(action, "p", { hostUserId: "h" })).toBe(false);
      expect(isAuthorizedRequest(action, "p", { completed: true }, opts)).toBe(false);
      expect(isAuthorizedRequest(action, "p", null, opts)).toBe(false);
      expect(isAuthorizedRequest(action, undefined, { hostUserId: "h" }, opts)).toBe(false);
    });
  }
  it("the self-reported outcome actions and others stay host-only", () => {
    for (const action of ["recordPuzzleStageOutcome", "recordSkillChallengeOutcome", "claimTreasure"]) {
      expect(isAuthorizedRequest(action, "p", { hostUserId: "h" }, opts)).toBe(false);
      expect(isAuthorizedRequest(action, "h", { hostUserId: "h" })).toBe(true);
    }
  });
});

describe("userMayAttemptRoomFeatureCheck / attemptableCharacters (#822)", () => {
  const mine = { id: "a1", type: "character", ownership: { p: 3 } };
  const other = { id: "a2", type: "character", ownership: { q: 3 } };
  const partyMembers = [mine, other];
  it("a non-host owner may roll as their own party character", () => {
    expect(userMayAttemptRoomFeatureCheck({ userId: "p", actor: mine, partyMembers })).toBe(true);
  });
  it("an owner may NOT roll as a character they don't own", () => {
    expect(userMayAttemptRoomFeatureCheck({ userId: "p", actor: other, partyMembers })).toBe(false);
  });
  it("a user who owns no party character is refused", () => {
    expect(userMayAttemptRoomFeatureCheck({ userId: "x", actor: mine, partyMembers })).toBe(false);
  });
  it("an actor outside the party is refused, even for GM/host", () => {
    const stray = { id: "zz", type: "character", ownership: { p: 3 } };
    expect(userMayAttemptRoomFeatureCheck({ userId: "p", actor: stray, partyMembers })).toBe(false);
    expect(userMayAttemptRoomFeatureCheck({ userId: "g", isGM: true, actor: stray, partyMembers })).toBe(false);
    expect(userMayAttemptRoomFeatureCheck({ userId: "h", isHost: true, actor: stray, partyMembers })).toBe(false);
  });
  it("GM and host may roll as any party member; missing user/actor refused", () => {
    expect(userMayAttemptRoomFeatureCheck({ userId: "g", isGM: true, actor: other, partyMembers })).toBe(true);
    expect(userMayAttemptRoomFeatureCheck({ userId: "h", isHost: true, actor: other, partyMembers })).toBe(true);
    expect(userMayAttemptRoomFeatureCheck({ actor: mine, partyMembers })).toBe(false);
    expect(userMayAttemptRoomFeatureCheck({ userId: "p", partyMembers })).toBe(false);
  });
  it("attemptableCharacters: owner sees only their own; GM/host see all characters", () => {
    expect(attemptableCharacters({ userId: "p", partyMembers })).toEqual([mine]);
    expect(attemptableCharacters({ userId: "g", isGM: true, partyMembers })).toEqual(partyMembers);
    expect(attemptableCharacters({ userId: "h", isHost: true, partyMembers })).toEqual(partyMembers);
    expect(attemptableCharacters({ userId: "x", partyMembers })).toEqual([]);
  });
});

describe("#852 setMarchingOrder relay authorization", () => {
  const partyMembers = [{ id: "c1", type: "character", ownership: { p: 3 } }];
  const run = { hostUserId: "h" };

  it("is a widened action: a non-host party-character owner is authorised, a stranger is not", () => {
    expect(WIDENED_ACTIONS.has("setMarchingOrder")).toBe(true);
    const owner = canRelayRoomFeature({ id: "p", active: true, isGM: false }, partyMembers);
    const stranger = canRelayRoomFeature({ id: "x", active: true, isGM: false }, partyMembers);
    expect(isAuthorizedRequest("setMarchingOrder", "p", run, { ownsPartyCharacter: owner })).toBe(true);
    expect(isAuthorizedRequest("setMarchingOrder", "x", run, { ownsPartyCharacter: stranger })).toBe(false);
    expect(isAuthorizedRequest("setMarchingOrder", "h", run)).toBe(true);
    expect(isAuthorizedRequest("setMarchingOrder", "p", { ...run, completed: true }, { ownsPartyCharacter: true })).toBe(false);
  });

  it("record* outcome actions stay host-only for a party-character owner", () => {
    for (const a of ["recordPuzzleStageOutcome", "recordSkillChallengeOutcome"]) {
      expect(isAuthorizedRequest(a, "p", run, { ownsPartyCharacter: true })).toBe(false);
    }
  });

  it("canUserSendWidenedAction: GM, host, party owner yes; others no", () => {
    const send = (user, r = run) => canUserSendWidenedAction("setMarchingOrder", user, r, partyMembers);
    expect(send({ id: "g", isGM: true })).toBe(true);
    expect(send({ id: "h", isGM: false })).toBe(true);
    expect(send({ id: "p", isGM: false })).toBe(true);
    expect(send({ id: "x", isGM: false })).toBe(false);
    expect(send(null)).toBe(false);
    expect(send({ id: "p", isGM: false }, null)).toBe(false);
  });
});

describe("#1067 lootToStash relay authorization", () => {
  const partyMembers = [{ id: "c1", type: "character", ownership: { p: 3 } }];
  const run = { hostUserId: "h" };

  it("is a widened action", () => {
    expect(WIDENED_ACTIONS.has("lootToStash")).toBe(true);
  });

  it("authorises a party-character owner during an active run only", () => {
    expect(isAuthorizedRequest("lootToStash", "p", run, { ownsPartyCharacter: true })).toBe(true);
    expect(isAuthorizedRequest("lootToStash", "p", null, { ownsPartyCharacter: true })).toBe(false);
    expect(isAuthorizedRequest("lootToStash", "p", { ...run, completed: true }, { ownsPartyCharacter: true })).toBe(false);
    expect(isAuthorizedRequest("lootToStash", "x", run, { ownsPartyCharacter: false })).toBe(false);
    expect(isAuthorizedRequest("lootToStash", "h", run)).toBe(true);
  });

  it("canUserSendWidenedAction follows the same rule", () => {
    const send = (user, r = run) => canUserSendWidenedAction("lootToStash", user, r, partyMembers);
    expect(send({ id: "g", isGM: true })).toBe(true);
    expect(send({ id: "p", isGM: false })).toBe(true);
    expect(send({ id: "x", isGM: false })).toBe(false);
    expect(send({ id: "p", isGM: false }, null)).toBe(false);
    expect(send({ id: "p", isGM: false }, { ...run, completed: true })).toBe(false);
  });
});

describe("explainRequestRefusal (#4378)", () => {
  const members = [{ id: "c1", type: "character", ownership: { p: 3 } }];
  const actions = [...WIDENED_ACTIONS, "startRun", "abandonRun", "retreat", "recordPuzzleStageOutcome"];
  const runs = [null, { hostUserId: "h", completed: true }, { hostUserId: "h" }, { hostUserId: "other" }, {}];
  const users = [{ id: "p", isGM: false }, { id: "x", isGM: false }, { id: "h", isGM: false }, { id: undefined, isGM: false }];
  it("returns null exactly when isAuthorizedRequest allows it (never disagrees with the rule), for every action, run and user", () => {
    for (const a of actions) for (const run of runs) for (const u of users) {
      const allowed = isAuthorizedRequest(a, u.id, run, { ownsPartyCharacter: WIDENED_ACTIONS.has(a) && canRelayRoomFeature({ ...u, active: true }, members) });
      expect(explainRequestRefusal(a, u, run, members) === null, `${a} ${JSON.stringify(run)} ${u.id}`).toBe(allowed);
    }
  });
  it("names the reason for a widened action", () => {
    const p = { id: "p", isGM: false }, x = { id: "x", isGM: false };
    expect(explainRequestRefusal("attemptTrapDisable", p, null, members)).toBe("noRun");
    expect(explainRequestRefusal("attemptTrapDisable", p, { hostUserId: "h", completed: true }, members)).toBe("runComplete");
    expect(explainRequestRefusal("attemptTrapDisable", x, { hostUserId: "h" }, members)).toBe("noPartyCharacter");
    expect(explainRequestRefusal("attemptTrapDisable", p, { hostUserId: "h" }, members)).toBeNull();
    expect(explainRequestRefusal("attemptTrapDisable", { id: "h", isGM: false }, { hostUserId: "h" }, members)).toBeNull();
  });
  it("names the reason for a host-only action and for startRun", () => {
    const x = { id: "x", isGM: false };
    expect(explainRequestRefusal("abandonRun", x, null, members)).toBe("noRun");
    expect(explainRequestRefusal("abandonRun", x, {}, members)).toBe("noRun");
    expect(explainRequestRefusal("abandonRun", x, { hostUserId: "h" }, members)).toBe("notHost");
    expect(explainRequestRefusal("startRun", x, { hostUserId: "h" }, members)).toBe("notHost");
    expect(explainRequestRefusal("startRun", x, null, members)).toBeNull();
  });
  it("a GM never gets a reason (a GM acts directly); a user with no id is notHost", () => {
    for (const a of actions) expect(explainRequestRefusal(a, { id: "g", isGM: true }, null, members)).toBeNull();
    expect(explainRequestRefusal("attemptTrapDisable", { isGM: false }, { hostUserId: "h" }, members)).toBe("notHost");
    expect(explainRequestRefusal("attemptTrapDisable", null, null, members)).toBe("notHost");
  });
  it("a host who owns no party character is still allowed", () => {
    expect(explainRequestRefusal("roomFeatureInteract", { id: "h", isGM: false }, { hostUserId: "h" }, [])).toBeNull();
  });
  it("exports the four codes and one lang key per code plus failed", () => {
    expect(Object.values(REFUSAL_REASONS).sort()).toEqual(["noPartyCharacter", "noRun", "notHost", "runComplete"]);
    expect(REFUSAL_LANG_KEYS).toEqual({ noRun: "PF2EDC.Dungeon.Refusal.NoRun", runComplete: "PF2EDC.Dungeon.Refusal.RunComplete", noPartyCharacter: "PF2EDC.Dungeon.Refusal.NoPartyCharacter", notHost: "PF2EDC.Dungeon.Refusal.NotHost", failed: "PF2EDC.Dungeon.Refusal.ActionFailed" });
  });
});

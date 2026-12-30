/**
 * Routes a non-GM host's dungeon-crawl actions to whichever client is
 * actually logged in as GM (a human GM, or the world's standing "Agent"
 * GM login) — see docs/superpowers/specs/2026-09-20-gm-less-dungeon-crawl-agent-relay-design.md.
 * Mirrors player-choice.mjs's own GM-to-player prompt pattern, inverted: a
 * non-GM client asks whichever client is GM to act, instead of a GM asking
 * a specific player to answer. Shares that file's socket channel (a
 * Foundry module socket is conventionally exactly `module.<id>` — a second
 * ad-hoc channel name isn't guaranteed to be delivered the same way),
 * discriminated by `type`.
 */
import { SOCKET } from "./player-choice.mjs";
import { answerPlayerReactionPrompt } from "./dungeon-combat.mjs"; // #1386
import { relayReactionPromptAnswer } from "./player-reactions.mjs"; // #1386
import {
  getRunState,
  findActiveHostedRun,
  setMarchingOrder,
  resetRetreatPath,
  revealRoomFeature,
} from "./dungeon-runner.mjs";
import {
  isAuthorizedRequest,
  canRelayRoomFeature,
  WIDENED_ACTIONS,
  ackReasonFor,
  ackWarningKey,
  refusalNoticeKey,
} from "./dungeon-permissions.mjs";
import { runRoomFeatureAction } from "./room-feature-tokens.mjs";
import { presentRoomDescription } from "./room-description.mjs";
import {
  startDungeonRun,
  resolveCurrentRoom,
  abandonDungeonRun,
  resolveCombatRoomOutcome,
  startCombatRecoveryFor,
  recordSkillChallengeOutcome,
  recordPuzzleStageOutcome,
  attemptPuzzleStageFor,
  attemptSkillChallengeFor,
  continueNarrativeRoom,
  chooseNarrativeOption,
  claimTreasureFor,
} from "./ui/dungeon-app.mjs";
import { undoRoomEntry, retreatToFork, applyRoomFeatureUsedArtForScene } from "./dungeon-scene.mjs";
import { clampLevelCount } from "./dungeon-levels.mjs";
import { useStairs } from "./dungeon-stairs.mjs";
import { attemptTrapDisableForScene } from "./trap-combat.mjs";
import { runFollowMoveNow, resnapTokenNow } from "./dungeon-follow.mjs";
import { lootCorpseToStash } from "./loot-to-stash.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const DEFAULT_TIMEOUT_MS = 15_000;
const pending = new Map();

/** One entry per routable action — every function here already exists as
 * one of dungeon-app.mjs's `sceneId`-parametrized exports (or
 * dungeon-scene.mjs's `undoRoomEntry`), so this table is pure dispatch,
 * nothing more. `args` always carries whatever the action needs, plus
 * `requestingUserId` (only `startRun` uses it — to set the new run's
 * `hostUserId` to whoever actually asked, not to this client's own id). */
export const DUNGEON_ACTIONS = {
  // #95: `level` (the lower-level build parameter) is never accepted from a
  // relayed payload; only the Levels count is, clamped.
  startRun: ({ level: _level, ...args }) =>
    startDungeonRun({
      ...args,
      levelCount: clampLevelCount(args.levelCount),
      hostUserId: args.requestingUserId,
    }),
  resolveRoom: (args) =>
    resolveCurrentRoom(args.succeeded, {
      scene: game.scenes.get(args.sceneId),
    }),
  undoRoomEntry: (args) => undoRoomEntry(args.sceneId),
  retreat: (args) => retreatToFork(args.sceneId),
  resetRetreatPath: (args) => resetRetreatPath({ sceneId: args.sceneId }),
  abandonRun: (args) => abandonDungeonRun(args.sceneId),
  declareOutcome: (args) =>
    resolveCombatRoomOutcome(args.sceneId, args.succeeded),
  startCombatRecovery: (args) => startCombatRecoveryFor(args.sceneId),
  recordSkillChallengeOutcome: (args) =>
    recordSkillChallengeOutcome(args.sceneId, args.roomId, args.outcome),
  recordPuzzleStageOutcome: (args) =>
    recordPuzzleStageOutcome(
      args.sceneId,
      args.roomId,
      args.stageIndex,
      args.outcome,
    ),
  continueNarrativeRoom: (args) =>
    continueNarrativeRoom(args.sceneId, args.objective),
  chooseNarrativeOption: (args) =>
    chooseNarrativeOption(args.sceneId, args.optionIndex),
  claimTreasure: (args) => claimTreasureFor(args.sceneId),
  // #753/#754: a disable attempt against the room's detected trap. Widened
  // to party-character owners like roomFeatureInteract; the handler
  // re-checks that the requester owns the chosen actor.
  attemptTrapDisable: (args) =>
    attemptTrapDisableForScene(args.sceneId, args.actorId, args.skill, {
      requestingUserId: args.requestingUserId,
    }),
  // #822: a puzzle-stage / skill-challenge attempt from a room-feature token
  // click. Widened like attemptTrapDisable; the roll AND the record run on
  // this (GM) client and the handler re-validates requester, actor, party
  // membership and stale/resolved state. Throws on refusal so the ack is false.
  attemptPuzzleStage: async (args) => {
    const r = await attemptPuzzleStageFor(
      args.sceneId,
      args.roomId,
      args.stageIndex,
      args.actorId,
      { requestingUserId: args.requestingUserId },
    );
    if (!r) throw new Error("puzzle stage attempt refused or nothing to attempt");
  },
  attemptSkillChallenge: async (args) => {
    const r = await attemptSkillChallengeFor(
      args.sceneId,
      args.actorId,
      args.skill,
      { requestingUserId: args.requestingUserId, roomId: args.roomId },
    );
    if (!r) throw new Error("skill challenge attempt refused or nothing to attempt");
  },
  // #611/#623: a player targeting a room-feature prop token. The runner
  // re-validates everything GM-side (authoritative, idempotent).
  roomFeatureInteract: (args) =>
    runRoomFeatureAction(
      { sceneId: args.sceneId, roomId: args.roomId, kind: args.kind },
      {
        getRunState,
        claimTreasureFor,
        revealRoomFeature,
        applyUsedArt: applyRoomFeatureUsedArtForScene,
        // #1267: the requesting player is the interactor (their own
        // attempt dialog shows the description; the broadcast skips them).
        presentDescription: (a) =>
          presentRoomDescription({
            ...a,
            interactorUserId: args.requestingUserId ?? null,
          }),
      },
    ),
  // #65: a non-GM host's own dungeon-follow.mjs hooks can't move followers
  // directly, so they request it — this is the one entry point that
  // actually runs on whichever client receives and executes the request.
  followMove: (args) => runFollowMoveNow(args.sceneId),
  // #141: same #65 pattern, for resnapDriftedTokens's own self-heal write.
  resnapToken: (args) => resnapTokenNow(args.sceneId, args.tokenId),
  // #95: stairs click relayed from a player; useStairs re-checks eligibility
  // (canUseStairs) and reports a refusal by throwing so the ack is false.
  useStairs: async (args) => {
    const r = await useStairs(args.sceneId, args.direction);
    if (r.status !== "moved") throw new Error(`stairs not taken: ${r.status}`);
  },
  // #181/#852: a non-GM host or party-character owner reordering the AI
  // followers; setMarchingOrder re-validates the list is a pure permutation.
  setMarchingOrder: (args) =>
    setMarchingOrder(args.sceneId, args.orderedActorIds),
  // #1067: Loot to Stash on a corpse's loot sheet; lootCorpseToStash
  // re-validates that the actor is a corpse and re-reads it live.
  lootToStash: (args) =>
    lootCorpseToStash(args.actorUuid, { sceneId: args.sceneId }),
};

/**
 * #4378: before a player's click opens a dialog or relays, tell them why the GM client would refuse it (no hosted run, run complete,
 * no party character, not the host). Returns true when it posted that warning: the caller returns without a dialog or a relay.
 * A GM never gets one and the run is not read for them. `deps` for tests.
 */
export function refusalNotice(
  actionName,
  args,
  {
    user = game.user,
    getRun = (sceneId) => getRunState(sceneId),
    members = game.actors?.party?.members ?? [],
    notify = (m) => ui.notifications.warn(m),
    localize = (k) => game.i18n.localize(k),
  } = {},
) {
  const key = refusalNoticeKey(actionName, args, {
    user: { id: user?.id, isGM: !!user?.isGM },
    getRun,
    members,
  });
  if (!key) return false;
  notify(localize(key));
  return true;
}

/**
 * Non-GM side: ask whichever client is GM to run `actionName` with `args`,
 * and wait for its ack (or time out). Resolves `true`/`false` — the caller
 * (dungeon-app.mjs's handlers) doesn't otherwise branch on the result, it
 * just re-renders either way and lets the broadcast (decideGmLessBroadcast)
 * deliver the actual state change once it lands.
 */
export function requestDungeonAction(
  actionName,
  args,
  { timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const id = foundry.utils.randomID();
  return new Promise((resolve) => {
    // #4378: `ack` is the GM client's ack message, or null when the wait timed out.
    const done = (ack) => {
      if (!pending.has(id)) return;
      clearTimeout(pending.get(id).timer);
      pending.delete(id);
      const key = ackWarningKey(ack);
      if (key) ui.notifications.warn(game.i18n.localize(key));
      resolve(!!ack?.ok);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    pending.set(id, { done, timer });

    game.socket.emit(SOCKET, {
      type: "dungeon-action-request",
      id,
      actionName,
      args,
      requestingUserId: game.user.id,
    });
  });
}

/**
 * Registered on every client (alongside registerChoiceSocket, same
 * channel). A non-GM client's own request never reaches here — only the
 * ack does; a GM client's own actions never emit a request either (they
 * call the dungeon-app.mjs functions directly). Only a client that is
 * genuinely GM ever executes an incoming request, and even then only
 * after isAuthorizedRequest confirms the requester is entitled to ask for
 * it — game.user.isGM alone answers "am I allowed to act," not "should I
 * honor THIS ask."
 */
/**
 * #1386: a player's click on a reaction prompt card, relayed to the GM
 * client that holds the pending prompt. The answering user is the
 * socket-authenticated `senderId`, never a client-supplied id.
 */
export function handleReactionPromptAnswer(msg, senderId) {
  return relayReactionPromptAnswer(msg, senderId, {
    isGM: !!game.user?.isGM,
    getUser: (id) => game.users?.get?.(id),
    answer: answerPlayerReactionPrompt,
  });
}

export function registerDungeonActionSocket() {
  game.socket.on(SOCKET, async (msg, senderId) => {
    if (msg?.type === "reaction-prompt-answer") {
      try {
        handleReactionPromptAnswer(msg, senderId);
      } catch (e) {
        console.error(`${MODULE_ID} | #1386: reaction prompt relay failed`, e);
      }
      return;
    }
    if (msg?.type === "dungeon-action-ack") {
      pending.get(msg.id)?.done(msg);
      return;
    }
    if (msg?.type !== "dungeon-action-request") return;
    if (!game.user.isGM) return;

    const handler = Object.hasOwn(DUNGEON_ACTIONS, msg.actionName)
      ? DUNGEON_ACTIONS[msg.actionName]
      : undefined;
    const run =
      msg.actionName === "startRun"
        ? findActiveHostedRun()
        : getRunState(msg.args?.sceneId);
    // #611/#623/#754/#822/#852: only WIDENED_ACTIONS (roomFeatureInteract,
    // attemptTrapDisable, attemptPuzzleStage, attemptSkillChallenge,
    // setMarchingOrder) widen
    // authorization, to active non-GM owners of a party character.
    const ownsPartyCharacter =
      WIDENED_ACTIONS.has(msg.actionName) &&
      canRelayRoomFeature(
        game.users.get(msg.requestingUserId),
        game.actors?.party?.members ?? [],
      );
    let ok = false;
    if (
      handler &&
      isAuthorizedRequest(msg.actionName, msg.requestingUserId, run, {
        ownsPartyCharacter,
      })
    ) {
      try {
        await handler({ ...msg.args, requestingUserId: msg.requestingUserId });
        ok = true;
      } catch (e) {
        console.error(
          `${MODULE_ID} | dungeon action "${msg.actionName}" failed`,
          e,
        );
      }
    }
    // #4378: a refused or failed request says why; an older player client ignores the extra field.
    const reason = ackReasonFor({
      ok,
      hasHandler: !!handler,
      actionName: msg.actionName,
      user: game.users.get(msg.requestingUserId),
      run,
      partyMembers: game.actors?.party?.members ?? [],
    });
    game.socket.emit(SOCKET, {
      type: "dungeon-action-ack",
      id: msg.id,
      ok,
      ...(reason ? { reason } : {}),
    });
  });
}

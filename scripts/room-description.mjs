/**
 * #1267: the player-visible, in-fiction description of a puzzle,
 * skill-challenge or narrative room. The first time it is shown it is
 * broadcast as a read-only popup for everyone plus one public chat card;
 * every later interaction shows it only inside the interactor's own attempt
 * dialog (see `descriptionBlockHtml`). The GM-only `summary` is never used.
 *
 * Pure builders/planners are Foundry-free and unit-tested; the glue
 * (`presentRoomDescription`, `showRoomDescriptionPopup`,
 * `registerRoomDescriptionSocket`) defaults its collaborators to Foundry
 * globals but accepts injected ones for tests.
 */
import { seatDialog } from "./agent-seat.mjs"; // #1269
import { SOCKET } from "./player-choice.mjs";
import {
  getRunState as defaultGetRunState,
  markDescriptionShown as defaultMarkDescriptionShown,
  roomPlayerDescription,
} from "./dungeon-runner.mjs";

const STATE_KEY = {
  puzzle: "puzzle",
  skill_challenge: "challenge",
  narrative: "narrative",
};

/** Local, Foundry-free HTML escape. */
export function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function withBreaks(s) {
  return escapeHtml(s).replace(/\r?\n/g, "<br>");
}

/** The description paragraph shown above the pickers in the attempt dialogs. */
export function descriptionBlockHtml(description) {
  if (!description) return "";
  return `<p class="pf2edc-room-description__text">${withBreaks(description)}</p>`;
}

/** The single public chat card posted the first time a room's description shows. */
export function buildRoomDescriptionCard({ roomName, kindLabel, description }) {
  return (
    `<div class="pf2edc-chat pf2edc-room-description">` +
    `<h3>${escapeHtml(roomName)}</h3>` +
    `<p class="pf2edc-room-description__kind">${escapeHtml(kindLabel)}</p>` +
    `<p>${withBreaks(description)}</p>` +
    `</div>`
  );
}

/**
 * Decides whether (and to whom) a room's description is presented.
 * `trigger` is "entry" (narrative door-open) or "interact" (tile use).
 */
export function planDescriptionPresentation({ state, roomId, kind, trigger }) {
  const key = STATE_KEY[kind];
  if (!state || !key || state.completed) return { show: false };
  if (roomId !== state.currentRoomId) return { show: false };
  const room = state.rooms?.[roomId];
  if (!room || room.kind !== kind) return { show: false };
  if (!roomPlayerDescription(room)) return { show: false };
  const first = !room[key]?.descriptionShown;
  if (trigger === "entry" && !first) return { show: false };
  return { show: true, first, audience: first ? "everyone" : "interactor" };
}

function realDeps() {
  return {
    getRunState: (sceneId) => defaultGetRunState(sceneId),
    markDescriptionShown: defaultMarkDescriptionShown,
    postChat: (content) => ChatMessage.create({ content }),
    emit: (channel, msg) => game.socket.emit(channel, msg),
    showPopup: (args) => showRoomDescriptionPopup(args),
    userId: globalThis.game?.user?.id ?? null,
    localize: (key, data) =>
      data ? globalThis.game.i18n.format(key, data) : globalThis.game.i18n.localize(key),
  };
}

function kindLabelOf(kind, localize) {
  return localize(`PF2EDC.Dungeon.Kind.${kind}`);
}

/**
 * Presents the first-time description: claims the shown flag (exactly-once),
 * posts one chat card, broadcasts the popup and shows it locally unless this
 * client is the interactor. Every step is isolated; never throws.
 * Resolves true when this call was the one that presented it.
 */
export async function presentRoomDescription(
  { sceneId, roomId, kind, interactorUserId = null },
  deps = {},
) {
  try {
    const d = { ...realDeps(), ...deps };
    const state = d.getRunState(sceneId);
    const plan = planDescriptionPresentation({
      state,
      roomId,
      kind,
      trigger: kind === "narrative" ? "entry" : "interact",
    });
    if (!plan.show || !plan.first) return false;
    const won = await d.markDescriptionShown(sceneId, roomId, kind);
    if (!won) return false;

    const fresh = d.getRunState(sceneId) ?? state;
    const room = fresh.rooms[roomId];
    const description = roomPlayerDescription(room);
    const roomName =
      room[STATE_KEY[kind]]?.name ?? room.name ?? kindLabelOf(kind, d.localize);

    try {
      await d.postChat(
        buildRoomDescriptionCard({
          roomName,
          kindLabel: kindLabelOf(kind, d.localize),
          description,
        }),
      );
    } catch (err) {
      console.warn("pf2e-dungeon-crawl | room description chat card failed", err);
    }
    try {
      d.emit(SOCKET, {
        type: "roomDescription",
        sceneId,
        roomId,
        kind,
        exceptUserId: interactorUserId,
      });
    } catch (err) {
      console.warn("pf2e-dungeon-crawl | room description broadcast failed", err);
    }
    if (d.userId !== interactorUserId) {
      try {
        await d.showPopup({ sceneId, roomId, kind });
      } catch (err) {
        console.warn("pf2e-dungeon-crawl | room description popup failed", err);
      }
    }
    return true;
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | room description presentation failed", err);
    return false;
  }
}

const SEAT_SKIPPED = Symbol("agent-seat-skipped");

/**
 * Renders the read-only popup from LOCAL state only (never from message
 * text). Not awaited by anyone; never throws.
 */
export function showRoomDescriptionPopup({ sceneId, roomId, kind }, deps = {}) {
  try {
    const d = { ...realDeps(), ...deps };
    const state = d.getRunState(sceneId);
    // A broadcast popup is shown regardless of the shown-flag (it was just
    // flipped by the presenter), so plan as an "interact" and require show.
    const plan = planDescriptionPresentation({ state, roomId, kind, trigger: "interact" });
    if (!plan.show) return false;
    const room = state.rooms[roomId];
    const description = roomPlayerDescription(room);
    const roomName =
      room[STATE_KEY[kind]]?.name ?? room.name ?? kindLabelOf(kind, d.localize);
    const render =
      d.renderDialog ??
      ((config) => {
        const { DialogV2 } = foundry.applications.api;
        return new DialogV2(config).render({ force: true });
      });
    // #1269: information only -- not shown on the Agent seat (seatDialog skips the render).
    const out = seatDialog({
      window: { title: d.localize("PF2EDC.Dungeon.RoomDescription.Title", { room: roomName }) },
      content: `<div class="pf2edc-room-description">${descriptionBlockHtml(description)}</div>`,
      buttons: [
        {
          action: "close",
          label: d.localize("PF2EDC.Dungeon.RoomDescription.Close"),
          default: true,
        },
      ],
      rejectClose: false,
    }, { autoResult: SEAT_SKIPPED, render });
    return out !== SEAT_SKIPPED;
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | room description popup failed", err);
    return false;
  }
}

/**
 * Registered on every client. Ignores anything but a `roomDescription`
 * message not addressed away from this user, and passes ONLY ids to the
 * popup so a forged/stale message cannot inject text.
 */
export function registerRoomDescriptionSocket(deps = {}) {
  const socket = deps.socket ?? game.socket;
  const userId = () => deps.userId ?? game.user?.id;
  const show = deps.showPopup ?? showRoomDescriptionPopup;
  socket.on(SOCKET, (msg) => {
    if (msg?.type !== "roomDescription") return;
    if (msg.exceptUserId && msg.exceptUserId === userId()) return;
    try {
      show({ sceneId: msg.sceneId, roomId: msg.roomId, kind: msg.kind });
    } catch (err) {
      console.warn("pf2e-dungeon-crawl | room description receive failed", err);
    }
  });
}

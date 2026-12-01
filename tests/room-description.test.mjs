import { describe, it, expect, vi } from "vitest";
import {
  escapeHtml,
  descriptionBlockHtml,
  buildRoomDescriptionCard,
  planDescriptionPresentation,
  presentRoomDescription,
  showRoomDescriptionPopup,
  registerRoomDescriptionSocket,
} from "../scripts/room-description.mjs";

const mk = (over = {}, sub = {}) => ({
  currentRoomId: "r",
  completed: false,
  rooms: {
    r: {
      id: "r",
      kind: "narrative",
      narrative: { name: "The Shrine", playerDescription: "You see a shrine.", descriptionShown: false, ...sub },
      ...over,
    },
  },
});

describe("card + block", () => {
  it("escapes and converts newlines", () => {
    const h = buildRoomDescriptionCard({ roomName: "<b>R</b>", kindLabel: "Narr & co", description: "a <i>b</i>\nc" });
    expect(h).toContain("&lt;b&gt;R&lt;/b&gt;");
    expect(h).toContain("Narr &amp; co");
    expect(h).toContain("a &lt;i&gt;b&lt;/i&gt;<br>c");
    expect(h).not.toContain("<b>");
    expect(h).toContain("pf2edc-room-description");
  });
  it("descriptionBlockHtml handles null and escapes", () => {
    expect(descriptionBlockHtml(null)).toBe("");
    expect(descriptionBlockHtml("<x>\ny")).toBe('<p class="pf2edc-room-description__text">&lt;x&gt;<br>y</p>');
    expect(escapeHtml(`"'`)).toBe("&quot;&#39;");
  });
});

describe("planDescriptionPresentation", () => {
  const p = (state, extra = {}) =>
    planDescriptionPresentation({ state, roomId: "r", kind: "narrative", trigger: "entry", ...extra });
  it("first entry shows to everyone", () => {
    expect(p(mk())).toEqual({ show: true, first: true, audience: "everyone" });
  });
  it("is false for missing state/description/completed/not-current/wrong kind", () => {
    expect(p(null)).toEqual({ show: false });
    expect(p(mk({}, { playerDescription: null }))).toEqual({ show: false });
    expect(p({ ...mk(), completed: true })).toEqual({ show: false });
    expect(p({ ...mk(), currentRoomId: "x" })).toEqual({ show: false });
    expect(p(mk({ kind: "puzzle" }))).toEqual({ show: false });
    expect(p(mk(), { roomId: "zz" })).toEqual({ show: false });
  });
  it("subsequent interact is interactor-only; subsequent entry is not shown", () => {
    const shown = mk({}, { descriptionShown: true });
    expect(p(shown, { trigger: "interact" })).toEqual({ show: true, first: false, audience: "interactor" });
    expect(p(shown)).toEqual({ show: false });
  });
});

function deps(over = {}) {
  const state = mk();
  return {
    getRunState: () => state,
    markDescriptionShown: vi.fn().mockResolvedValue(true),
    postChat: vi.fn().mockResolvedValue(undefined),
    emit: vi.fn(),
    showPopup: vi.fn(),
    userId: "A",
    localize: (k) => k,
    ...over,
  };
}
const ARGS = { sceneId: "s", roomId: "r", kind: "narrative" };

describe("presentRoomDescription", () => {
  it("winner posts one chat, one emit and one local popup", async () => {
    const d = deps();
    expect(await presentRoomDescription({ ...ARGS, interactorUserId: null }, d)).toBe(true);
    expect(d.postChat).toHaveBeenCalledTimes(1);
    expect(d.postChat.mock.calls[0][0]).toContain("You see a shrine.");
    expect(d.emit).toHaveBeenCalledWith(expect.any(String), { type: "roomDescription", ...ARGS, exceptUserId: null });
    expect(d.showPopup).toHaveBeenCalledWith(ARGS);
  });
  it("loser does nothing", async () => {
    const d = deps({ markDescriptionShown: vi.fn().mockResolvedValue(false) });
    expect(await presentRoomDescription(ARGS, d)).toBe(false);
    expect(d.postChat).not.toHaveBeenCalled();
    expect(d.emit).not.toHaveBeenCalled();
    expect(d.showPopup).not.toHaveBeenCalled();
  });
  it("skips the local popup for the interactor", async () => {
    const d = deps();
    await presentRoomDescription({ ...ARGS, interactorUserId: "A" }, d);
    expect(d.showPopup).not.toHaveBeenCalled();
    expect(d.emit).toHaveBeenCalled();
  });
  it("each step is isolated from the others' failures", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = deps({ postChat: vi.fn().mockRejectedValue(new Error("chat")) });
    expect(await presentRoomDescription(ARGS, d)).toBe(true);
    expect(d.emit).toHaveBeenCalled();
    expect(d.showPopup).toHaveBeenCalled();
    const d2 = deps({ emit: vi.fn(() => { throw new Error("sock"); }) });
    expect(await presentRoomDescription(ARGS, d2)).toBe(true);
    expect(d2.postChat).toHaveBeenCalled();
    expect(d2.showPopup).toHaveBeenCalled();
    warn.mockRestore();
  });
  it("returns false when the plan says no or already shown", async () => {
    const d = deps({ getRunState: () => mk({}, { descriptionShown: true }) });
    expect(await presentRoomDescription(ARGS, d)).toBe(false);
    expect(d.markDescriptionShown).not.toHaveBeenCalled();
  });
  it("puzzle/skill_challenge use interact trigger", async () => {
    const state = { currentRoomId: "r", rooms: { r: { id: "r", kind: "puzzle", puzzle: { playerDescription: "P", descriptionShown: false } } } };
    const d = deps({ getRunState: () => state });
    expect(await presentRoomDescription({ sceneId: "s", roomId: "r", kind: "puzzle", interactorUserId: "A" }, d)).toBe(true);
  });
});

describe("showRoomDescriptionPopup", () => {
  it("renders from local state with a Close button, escaped", () => {
    const state = mk({}, { playerDescription: "<b>x</b>", descriptionShown: true });
    const renderDialog = vi.fn();
    expect(showRoomDescriptionPopup(ARGS, { getRunState: () => state, localize: (k) => k, renderDialog })).toBe(true);
    const cfg = renderDialog.mock.calls[0][0];
    expect(cfg.content).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(cfg.buttons).toHaveLength(1);
  });
  it("does nothing when there is nothing to show", () => {
    const renderDialog = vi.fn();
    expect(showRoomDescriptionPopup(ARGS, { getRunState: () => null, localize: (k) => k, renderDialog })).toBe(false);
    expect(renderDialog).not.toHaveBeenCalled();
  });
});

describe("registerRoomDescriptionSocket", () => {
  function setup(userId = "B") {
    let handler;
    const showPopup = vi.fn();
    registerRoomDescriptionSocket({ socket: { on: (_c, h) => (handler = h) }, userId, showPopup });
    return { handler, showPopup };
  }
  it("ignores other types and own exceptUserId", () => {
    const { handler, showPopup } = setup("B");
    handler({ type: "choice-request" });
    handler(undefined);
    handler({ type: "roomDescription", ...ARGS, exceptUserId: "B" });
    expect(showPopup).not.toHaveBeenCalled();
  });
  it("passes only ids, never message text", () => {
    const { handler, showPopup } = setup("B");
    handler({ type: "roomDescription", ...ARGS, exceptUserId: "A", text: "<script>", description: "evil" });
    expect(showPopup).toHaveBeenCalledWith(ARGS);
  });
});

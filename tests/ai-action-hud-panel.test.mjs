// @vitest-environment jsdom
// #1006: the "AI actions" section in the right-click Token HUD.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { hudPanelRows, renderTokenHudAiPanel, registerAiActionDetail } from "../scripts/ui/ai-action-detail.mjs";

const MOD = "pf2e-dungeon-crawl";

function makeRoot() {
  document.body.innerHTML = '<div class="hud"></div>';
  return document.body.querySelector(".hud");
}
function combatant({ id = "c1", ai = true, parent = null } = {}) {
  return { id, parent, getFlag: (m, k) => (m === MOD && k === "agentControlled" ? ai : undefined) };
}
function rec(over = {}) {
  return { combatantId: "c1", round: 1, turn: 0, index: 0, type: "strike", summary: "Strike", result: { text: "hit", tone: "success" }, visibility: "all", ...over };
}
function combatWith(records, round = 1) {
  return { round, id: "k1", getFlag: (m, k) => (m === MOD && k === "agentLog" ? records : undefined) };
}

beforeEach(() => {
  globalThis.game = { i18n: { localize: (k) => k } };
});

describe("hudPanelRows (#1006)", () => {
  it("returns [] for a digest with no last action", () => {
    expect(hudPanelRows({ last: null, currentRound: [], previousRound: [], stale: false })).toEqual([]);
  });
  it("orders newest-first across current and previous round", () => {
    const digest = {
      last: {},
      currentRound: [{ summary: "c-old" }, { summary: "c-mid" }, { summary: "c-new" }],
      previousRound: [{ summary: "p-old" }, { summary: "p-new" }],
    };
    expect(hudPanelRows(digest).map((r) => r.summary)).toEqual(["c-new", "c-mid", "c-old", "p-new", "p-old"]);
  });
  it("truncates to the 5 most recent", () => {
    const mk = (p) => Array.from({ length: 4 }, (_, i) => ({ summary: `${p}${i}` }));
    expect(hudPanelRows({ last: {}, currentRound: mk("c"), previousRound: mk("p") })).toHaveLength(5);
  });
});

describe("renderTokenHudAiPanel (#1006)", () => {
  it("adds no section for a human combatant even when the log names it", () => {
    const root = makeRoot();
    renderTokenHudAiPanel(root, combatWith([rec()]), combatant({ ai: false }), true, new Set());
    expect(root.querySelector(".pf2edc-ai-hud")).toBeNull();
  });
  it("adds no section for an empty digest or a malformed log, without throwing", () => {
    const root = makeRoot();
    renderTokenHudAiPanel(root, combatWith([]), combatant(), true, new Set());
    expect(root.querySelector(".pf2edc-ai-hud")).toBeNull();
    expect(() => renderTokenHudAiPanel(root, combatWith("nope"), combatant(), true, new Set())).not.toThrow();
    expect(root.querySelector(".pf2edc-ai-hud")).toBeNull();
  });
  it("is collapsed by default: toggle only, no rows or link in the DOM", () => {
    const root = makeRoot();
    renderTokenHudAiPanel(root, combatWith([rec()]), combatant(), true, new Set(), vi.fn());
    const section = root.querySelector(".pf2edc-ai-hud");
    expect(section.querySelector('[data-action="toggle"]')).toBeTruthy();
    expect(section.querySelector("ol")).toBeNull();
    expect(section.querySelector('[data-action="openAiActionLog"]')).toBeNull();
  });
  it("shows rows and an open-log link that calls the API with the combatant id", () => {
    const root = makeRoot();
    const open = vi.fn();
    renderTokenHudAiPanel(root, combatWith([rec()]), combatant(), true, new Set(["c1"]), open);
    expect(root.querySelectorAll(".pf2edc-ai-hud ol li")).toHaveLength(1);
    const link = root.querySelector('[data-action="openAiActionLog"]');
    expect(link.dataset.combatantId).toBe("c1");
    link.click();
    expect(open).toHaveBeenCalledWith({ combatantId: "c1" });
  });
  it("omits the link when openAiActionLog is unavailable", () => {
    const root = makeRoot();
    renderTokenHudAiPanel(root, combatWith([rec()]), combatant(), true, new Set(["c1"]), null);
    expect(root.querySelector('[data-action="openAiActionLog"]')).toBeNull();
  });
  it("toggling persists in the expanded set across re-render", () => {
    const root = makeRoot();
    const expanded = new Set();
    renderTokenHudAiPanel(root, combatWith([rec()]), combatant(), true, expanded);
    root.querySelector('[data-action="toggle"]').click();
    expect(expanded.has("c1")).toBe(true);
    expect(root.querySelector(".pf2edc-ai-hud ol")).toBeTruthy();
    root.querySelector('[data-action="toggle"]').click();
    expect(root.querySelector(".pf2edc-ai-hud ol")).toBeNull();
  });
  it("is idempotent across repeated renders", () => {
    const root = makeRoot();
    for (let i = 0; i < 2; i++) renderTokenHudAiPanel(root, combatWith([rec()]), combatant(), true, new Set());
    expect(root.querySelectorAll(".pf2edc-ai-hud")).toHaveLength(1);
  });
  it("prefixes the newest row '(last round)' when stale", () => {
    const root = makeRoot();
    renderTokenHudAiPanel(root, combatWith([rec()], 5), combatant(), true, new Set(["c1"]));
    expect(root.querySelector(".pf2edc-ai-hud li").textContent).toContain("(last round)");
  });
  it("hides gm-visibility rows and rationale from a non-GM, shows them to a GM", () => {
    const records = [rec({ summary: "Public", rationale: "secret why" }), rec({ summary: "Hidden", index: 1, visibility: "gm" })];
    const player = makeRoot();
    renderTokenHudAiPanel(player, combatWith(records), combatant(), false, new Set(["c1"]));
    expect(player.textContent).toContain("Public");
    expect(player.textContent).not.toContain("Hidden");
    expect(player.textContent).not.toContain("secret why");
    const gm = makeRoot();
    renderTokenHudAiPanel(gm, combatWith(records), combatant(), true, new Set(["c1"]));
    expect(gm.textContent).toContain("Hidden");
    expect(gm.textContent).toContain("secret why");
  });
});

describe("registerAiActionDetail: renderTokenHUD wiring (#1006)", () => {
  function fakeHooks() {
    const handlers = {};
    return { on: (n, f) => (handlers[n] ??= []).push(f), call: (n, ...a) => (handlers[n] ?? []).forEach((f) => f(...a)) };
  }
  const setup = (extra = {}) => {
    const hooks = fakeHooks();
    registerAiActionDetail({ hooks, getUser: () => ({ isGM: true }), getCombat: () => null, doc: document, getOpenLog: () => vi.fn(), ...extra });
    return hooks;
  };

  it("renders the section for the HUD token's AI combatant, and removes a stale one when it has none", () => {
    const hooks = setup();
    const root = makeRoot();
    const c = combatant({ parent: combatWith([rec()]) });
    hooks.call("renderTokenHUD", { object: { document: { combatant: c } } }, root, {});
    expect(root.querySelector(".pf2edc-ai-hud")).toBeTruthy();
    hooks.call("renderTokenHUD", { object: { document: { combatant: null } } }, root, {});
    expect(root.querySelector(".pf2edc-ai-hud")).toBeNull();
  });
  it("re-renders an open HUD when the agentLog flag changes, not otherwise", () => {
    const render = vi.fn();
    const hud = { rendered: true, render, object: { document: { combatant: {} } } };
    const hooks = setup({ getCanvas: () => ({ tokens: { hud } }) });
    hooks.call("updateCombat", {}, { flags: { [MOD]: { agentLog: [] } } });
    expect(render).toHaveBeenCalledTimes(1);
    hooks.call("updateCombat", {}, { round: 2 });
    expect(render).toHaveBeenCalledTimes(1);
  });
});

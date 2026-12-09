// #950: AiActionLogApp -- the AI Action Log window. Foundry stubs mirror
// tests/marching-order-app.test.mjs (ApplicationV2 stub, the mixin as
// identity, globalThis.foundry restored afterwards).
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { readFileSync } from "node:fs";

let realResolve;
vi.mock("../scripts/ai-history-store.mjs", () => ({
  historyIdForScene: vi.fn(() => "h1"),
  listArchivedEncounters: vi.fn(() => []),
  listArchivedRuns: vi.fn(() => []),
  loadArchivedEncounter: vi.fn(() => ({ records: [], names: {}, truncated: false, hasRecords: false })),
  resolveRememberedRun: (...a) => realResolve(...a),
  archiveEntryLabel: (e) => (e.hasRecords ? e.label : `${e.label} (no structured data)`),
}));
vi.mock("../scripts/ai-history-download.mjs", () => ({ downloadAiHistory: vi.fn(async () => ({ ok: true })) }));
vi.mock("../scripts/dungeon-runner.mjs", () => ({ getRunState: vi.fn(() => null) }));

realResolve = (await vi.importActual("../scripts/ai-history-store.mjs")).resolveRememberedRun;
const priorFoundry = globalThis.foundry;
const priorGame = globalThis.game;
const priorCanvas = globalThis.canvas;
globalThis.foundry = {
  applications: {
    api: {
      ApplicationV2: class {
        render() {}
      },
      HandlebarsApplicationMixin: (Base) => Base,
    },
    instances: new Map(),
  },
};

const {
  AiActionLogApp,
  isScrolledToBottom,
  refreshAiActionLogWindow,
  shouldRefreshAiActionLog,
  aiLogCombat,
  panToLogToken,
} = await import("../scripts/ui/ai-action-log-app.mjs");
const store = await import("../scripts/ai-history-store.mjs");
const { refreshAiActionLogHistory, refreshAiActionLogRuns, openAiActionLog } = await import("../scripts/ui/ai-action-log-app.mjs");
const { buildAiLogView } = await import("../scripts/ui/ai-action-log-view.mjs");

afterAll(() => {
  globalThis.foundry = priorFoundry;
  globalThis.game = priorGame;
  globalThis.canvas = priorCanvas;
});

const MODULE_ID = "pf2e-dungeon-crawl";

function record(over) {
  return {
    combatantId: "c1",
    tokenId: "t1",
    round: 1,
    turn: 0,
    index: 0,
    type: "strike",
    cost: 1,
    summary: "Jaws",
    target: { id: "c2", name: "Valeros" },
    result: { text: "hit", tone: "success" },
    gmNote: null,
    rationale: "Closest foe.",
    source: "model",
    visibility: "all",
    ...over,
  };
}

function makeCombat({ id = "combat1", agentLog, flags = { encounterId: "e1" }, combatants } = {}) {
  const all = { ...flags, agentLog };
  return {
    id,
    getFlag: (mod, key) => (mod === MODULE_ID ? all[key] : undefined),
    combatants: combatants ?? [
      { id: "c1", name: "Wolf", img: "wolf.webp", token: { name: "Wolf", playersCanSeeName: true } },
      { id: "c2", name: "Valeros", img: "valeros.webp", token: { name: "Valeros", playersCanSeeName: true } },
      { id: "c3", name: "Ghost", img: "ghost.webp", token: { name: "Ghost", playersCanSeeName: false } },
    ],
  };
}

function setup({ isGM = true, combat = makeCombat({ agentLog: [record()] }), hideNames = false } = {}) {
  globalThis.game = {
    user: { isGM },
    combat,
    pf2e: { settings: { tokens: { nameVisibility: hideNames } } },
  };
}

describe("isScrolledToBottom (#950)", () => {
  it("true when within tolerance of the bottom", () => {
    expect(isScrolledToBottom({ scrollTop: 395, scrollHeight: 500, clientHeight: 100 }, 10)).toBe(true);
  });
  it("false when the user scrolled well above the bottom", () => {
    expect(isScrolledToBottom({ scrollTop: 0, scrollHeight: 500, clientHeight: 100 }, 10)).toBe(false);
  });
  it("a list shorter than its box counts as at the bottom; no list at all too", () => {
    expect(isScrolledToBottom({ scrollTop: 0, scrollHeight: 80, clientHeight: 100 })).toBe(true);
    expect(isScrolledToBottom(null)).toBe(true);
  });
});

describe("AiActionLogApp._prepareContext (#950)", () => {
  beforeEach(() => setup());

  it("empty state with no viewed combat", async () => {
    globalThis.game.combat = null;
    const ctx = await new AiActionLogApp()._prepareContext();
    expect(ctx).toMatchObject({ hasCombat: false, rows: [] });
  });

  it("empty state for a combat this module doesn't manage", async () => {
    globalThis.game.combat = makeCombat({ agentLog: [record()], flags: {} });
    const ctx = await new AiActionLogApp()._prepareContext();
    expect(ctx.hasCombat).toBe(false);
  });

  it("a managed combat with no log renders no rows (template's empty state)", async () => {
    globalThis.game.combat = makeCombat({ agentLog: undefined, flags: { dungeonSlot: 2 } });
    const ctx = await new AiActionLogApp()._prepareContext();
    expect(ctx.hasCombat).toBe(true);
    expect(ctx.rows).toEqual([]);
  });

  it("builds rows from the viewed combat's log with combatant names and portraits", async () => {
    const ctx = await new AiActionLogApp()._prepareContext();
    expect(ctx.rows).toHaveLength(1);
    expect(ctx.rows[0]).toMatchObject({ combatantName: "Wolf", img: "wolf.webp", rationale: "Closest foe." });
  });

  it("a player gets no rationale and no GM-only row", async () => {
    setup({
      isGM: false,
      combat: makeCombat({ agentLog: [record(), record({ combatantId: "c3", tokenId: "t3", visibility: "gm" })] }),
    });
    const ctx = await new AiActionLogApp()._prepareContext();
    expect(ctx.isGM).toBe(false);
    expect(ctx.rows).toHaveLength(1);
    expect(ctx.rows[0].rationale).toBeNull();
    expect(ctx.combatants.map((c) => c.id)).toEqual(["c1"]);
  });

  it("respects PF2e's hidden token names for players only", async () => {
    const combat = makeCombat({ agentLog: [record({ combatantId: "c3" })] });
    setup({ isGM: false, combat, hideNames: true });
    expect((await new AiActionLogApp()._prepareContext()).rows[0].combatantName).toBe("Unknown creature");
    setup({ isGM: true, combat, hideNames: true });
    expect((await new AiActionLogApp()._prepareContext()).rows[0].combatantName).toBe("Ghost");
  });

  it("applies the instance's filters, and resets them when the viewed combat changes", async () => {
    const log = [record(), record({ combatantId: "c2", tokenId: "t2", round: 2 })];
    setup({ combat: makeCombat({ agentLog: log }) });
    const app = new AiActionLogApp();
    await app._prepareContext();
    app.setFilters({ combatantId: "c2" });
    let ctx = await app._prepareContext();
    expect(ctx.rows.map((r) => r.combatantId)).toEqual(["c2"]);
    app.setFilters({ round: "1", combatantId: "" });
    ctx = await app._prepareContext();
    expect(ctx.rows.map((r) => r.round)).toEqual([1]);
    globalThis.game.combat = makeCombat({ id: "combat2", agentLog: log });
    ctx = await app._prepareContext();
    expect(ctx.rows).toHaveLength(2);
    expect(app.filters).toEqual({ combatantId: null, round: null });
  });

  it("setFilters keeps a filter passed as undefined", () => {
    const app = new AiActionLogApp();
    app.setFilters({ combatantId: "c1", round: 3 });
    app.setFilters({});
    expect(app.filters).toEqual({ combatantId: "c1", round: 3 });
    app.setFilters({ round: null });
    expect(app.filters).toEqual({ combatantId: "c1", round: null });
  });
});

describe("auto-scroll across a re-render (#950)", () => {
  function fakeList(over) {
    return { scrollTop: 0, scrollHeight: 1000, clientHeight: 200, ...over };
  }
  function appWith(list) {
    const app = new AiActionLogApp();
    Object.defineProperty(app, "element", {
      value: { querySelector: (sel) => (sel === ".pf2edc-ai-action-log-groups" ? list : null) },
    });
    return app;
  }

  it("scrolls to the new bottom when the list was at the bottom", async () => {
    const list = fakeList({ scrollTop: 800 });
    const app = appWith(list);
    await app._preRender({}, {});
    list.scrollHeight = 1200; // a new row arrived
    await app._onRender({}, {});
    expect(list.scrollTop).toBe(1200);
  });

  it("leaves the scroll position alone when the user scrolled up", async () => {
    const list = fakeList({ scrollTop: 100 });
    const app = appWith(list);
    await app._preRender({}, {});
    list.scrollHeight = 1200;
    await app._onRender({}, {});
    expect(list.scrollTop).toBe(100);
  });
});

describe("filter selects (#950)", () => {
  it("a select change sets the filter and re-renders", async () => {
    const listeners = {};
    const select = (name) => ({
      addEventListener: (type, fn) => {
        listeners[name] = fn;
      },
    });
    const app = new AiActionLogApp();
    app.render = vi.fn();
    Object.defineProperty(app, "element", {
      value: {
        querySelector: (sel) =>
          sel.includes('"combatant"') ? select("combatant") : sel.includes('"round"') ? select("round") : null,
      },
    });
    await app._onRender({}, {});
    listeners.combatant({ currentTarget: { value: "c2" } });
    listeners.round({ currentTarget: { value: "3" } });
    expect(app.filters).toEqual({ combatantId: "c2", round: 3 });
    expect(app.render).toHaveBeenCalledTimes(2);
  });
});

describe("click-to-pan (#950)", () => {
  function fakeCanvas(token) {
    return { tokens: { get: (id) => (id === "t1" ? token : undefined) }, animatePan: vi.fn() };
  }

  it("selects and pans to a visible token", () => {
    const token = { visible: true, center: { x: 150, y: 250 }, control: vi.fn() };
    const cv = fakeCanvas(token);
    expect(panToLogToken("t1", cv)).toBe(true);
    expect(token.control).toHaveBeenCalledWith({ releaseOthers: true });
    expect(cv.animatePan).toHaveBeenCalledWith({ x: 150, y: 250 });
  });

  it("is a silent no-op for a token the user can't see", () => {
    const token = { visible: false, center: { x: 1, y: 1 }, control: vi.fn() };
    const cv = fakeCanvas(token);
    expect(panToLogToken("t1", cv)).toBe(false);
    expect(token.control).not.toHaveBeenCalled();
    expect(cv.animatePan).not.toHaveBeenCalled();
  });

  it("is a silent no-op for an off-scene/deleted token, a missing id, or no canvas", () => {
    const cv = fakeCanvas(null);
    expect(panToLogToken("t-other-scene", cv)).toBe(false);
    expect(panToLogToken("", cv)).toBe(false);
    expect(panToLogToken("t1", null)).toBe(false);
    expect(cv.animatePan).not.toHaveBeenCalled();
  });

  it("the selectRow action reads the row's data-token-id", () => {
    const token = { visible: true, center: { x: 5, y: 6 }, control: vi.fn() };
    globalThis.canvas = fakeCanvas(token);
    AiActionLogApp.DEFAULT_OPTIONS.actions.selectRow({}, { dataset: { tokenId: "t1" } });
    expect(globalThis.canvas.animatePan).toHaveBeenCalledWith({ x: 5, y: 6 });
  });

  it("a click on a row's #952 Details disclosure doesn't select/pan", () => {
    const token = { visible: true, center: { x: 5, y: 6 }, control: vi.fn() };
    globalThis.canvas = fakeCanvas(token);
    const inDetails = { closest: (sel) => (sel === ".pf2edc-ai-details" ? {} : null) };
    AiActionLogApp.DEFAULT_OPTIONS.actions.selectRow({ target: inDetails }, { dataset: { tokenId: "t1" } });
    expect(globalThis.canvas.animatePan).not.toHaveBeenCalled();
    expect(token.control).not.toHaveBeenCalled();
  });
});

describe("refreshAiActionLogWindow (#950)", () => {
  it("re-renders only an open instance", () => {
    const render = vi.fn();
    refreshAiActionLogWindow({ get: (id) => (id === "pf2edc-ai-action-log-app" ? { render } : undefined) });
    expect(render).toHaveBeenCalledTimes(1);
  });
  it("does nothing when no instance is open, or no instances map", () => {
    expect(() => refreshAiActionLogWindow({ get: () => undefined })).not.toThrow();
    expect(() => refreshAiActionLogWindow(undefined)).not.toThrow();
  });
  it("a failing render is logged, never thrown into the combat pipeline", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const render = () => {
      throw new Error("boom");
    };
    expect(() => refreshAiActionLogWindow({ get: () => ({ render }) })).not.toThrow();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("shouldRefreshAiActionLog (#950)", () => {
  it("true when the agentLog flag changed", () => {
    expect(shouldRefreshAiActionLog({ flags: { [MODULE_ID]: { agentLog: [] } } })).toBe(true);
  });
  it("true when the combat became (in)active or started", () => {
    expect(shouldRefreshAiActionLog({ active: true })).toBe(true);
    expect(shouldRefreshAiActionLog({ started: true })).toBe(true);
  });
  it("false for unrelated combat updates", () => {
    expect(shouldRefreshAiActionLog({ turn: 2 })).toBe(false);
    expect(shouldRefreshAiActionLog({ round: 3 })).toBe(false);
    expect(shouldRefreshAiActionLog({ flags: { [MODULE_ID]: { agentTurnCards: {} } } })).toBe(false);
    expect(shouldRefreshAiActionLog(null)).toBe(false);
  });
});

describe("aiLogCombat (#950)", () => {
  it("only a module-managed combat", () => {
    expect(aiLogCombat(makeCombat({ flags: { dungeonSlot: 0 } }))).not.toBeNull();
    expect(aiLogCombat(makeCombat({ flags: { encounterId: "e" } }))).not.toBeNull();
    expect(aiLogCombat(makeCombat({ flags: {} }))).toBeNull();
    expect(aiLogCombat(null)).toBeNull();
  });
});

describe("templates/ai-action-log.hbs (#950)", () => {
  const template = readFileSync(new URL("../templates/ai-action-log.hbs", import.meta.url), "utf8");

  it("reads only fields buildAiLogView's rows actually carry (no raw-record access)", () => {
    const view = buildAiLogView([record()], { c1: { name: "Wolf", img: "w" } }, { isGM: true });
    const rowKeys = new Set(Object.keys(view.rows[0]));
    const rowsBlock = template.slice(template.indexOf("{{#each this.rows}}") + 20, template.indexOf("{{/each}}", template.indexOf("{{#each this.rows}}")));
    const used = [...rowsBlock.matchAll(/this\.(\w+)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    for (const field of used) expect(rowKeys.has(field), field).toBe(true);
  });

  it("every GM-only part is conditional on a field buildAiLogView blanks for players", () => {
    for (const field of ["fallback", "gmNote", "rationale", "detailsHtml"]) {
      expect(template).toContain(`{{#if this.${field}}}`);
    }
  });

  it("rows carry the click-to-pan action and token id", () => {
    expect(template).toContain('data-action="selectRow"');
    expect(template).toContain('data-token-id="{{this.tokenId}}"');
  });
});

describe("round groups in the app (#1003)", () => {
  const log = (...rounds) => rounds.map((round) => record({ round }));
  const ids = (ctx) => ctx.groups.map((g) => [g.round, g.expanded, g.unread]);

  it("context carries groups with the latest round expanded", async () => {
    setup({ combat: makeCombat({ agentLog: log(1, 2) }) });
    const ctx = await new AiActionLogApp()._prepareContext();
    expect(ids(ctx)).toEqual([[1, false, 0], [2, true, 0]]);
  });

  it("a new row in a collapsed round raises the badge; toggleRound expands and clears it", async () => {
    const app = new AiActionLogApp();
    setup({ combat: makeCombat({ agentLog: log(1, 2) }) });
    await app._prepareContext();
    setup({ combat: makeCombat({ agentLog: log(1, 2, 1) }) });
    expect(ids(await app._prepareContext())).toEqual([[1, false, 1], [2, true, 0]]);
    expect(app.toggleRound("1")).toBe(true);
    expect(ids(await app._prepareContext())).toEqual([[1, true, 0], [2, true, 0]]);
    expect(app.toggleRound("1")).toBe(true);
    expect(ids(await app._prepareContext())).toEqual([[1, false, 0], [2, true, 0]]);
  });

  it("a new round expands itself and leaves earlier rounds as the user left them", async () => {
    const app = new AiActionLogApp();
    setup({ combat: makeCombat({ agentLog: log(1, 2) }) });
    await app._prepareContext();
    setup({ combat: makeCombat({ agentLog: log(1, 2, 3) }) });
    expect(ids(await app._prepareContext())).toEqual([[1, false, 0], [2, true, 0], [3, true, 0]]);
  });

  it("a combatant filter change raises no badges", async () => {
    const app = new AiActionLogApp();
    const full = [record({ round: 1 }), record({ round: 1, combatantId: "c2" }), record({ round: 2 })];
    setup({ combat: makeCombat({ agentLog: full }) });
    await app._prepareContext();
    app.setFilters({ combatantId: "c2" });
    expect((await app._prepareContext()).groups.every((g) => g.unread === 0)).toBe(true);
    app.setFilters({ combatantId: null });
    expect((await app._prepareContext()).groups.every((g) => g.unread === 0)).toBe(true);
  });

  it("a player's unread excludes GM-only rows", async () => {
    const app = new AiActionLogApp();
    setup({ isGM: false, combat: makeCombat({ agentLog: log(1, 2) }) });
    await app._prepareContext();
    setup({ isGM: false, combat: makeCombat({ agentLog: [...log(1, 2), record({ round: 1, visibility: "gm" })] }) });
    expect(ids(await app._prepareContext())).toEqual([[1, false, 0], [2, true, 0]]);
  });

  it("state resets when the combat changes", async () => {
    const app = new AiActionLogApp();
    setup({ combat: makeCombat({ agentLog: log(1, 2) }) });
    await app._prepareContext();
    app.toggleRound("1");
    setup({ combat: makeCombat({ id: "combat2", agentLog: log(1, 2) }) });
    expect(ids(await app._prepareContext())).toEqual([[1, false, 0], [2, true, 0]]);
  });

  it("toggleRound ignores unknown keys; \"none\" works with a no-round group", async () => {
    const app = new AiActionLogApp();
    setup({ combat: makeCombat({ agentLog: [record({ round: null }), record({ round: 1 })] }) });
    expect(app.toggleRound("1")).toBe(false); // before any context
    await app._prepareContext();
    expect(app.toggleRound("99")).toBe(false);
    expect(app.toggleRound("bogus")).toBe(false);
    expect(app.toggleRound("none")).toBe(true);
    expect((await app._prepareContext()).groups[0]).toMatchObject({ round: null, expanded: true });
  });

  it("the toggleRound action is registered", () => {
    expect(typeof AiActionLogApp.DEFAULT_OPTIONS.actions.toggleRound).toBe("function");
  });
});

describe("template round groups (#1003)", () => {
  const template = readFileSync(new URL("../templates/ai-action-log.hbs", import.meta.url), "utf8");
  const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));

  it("renders collapsible groups once, with the row markup not duplicated", () => {
    for (const s of ['data-action="toggleRound"', "aria-expanded", "{{#each groups}}", "hidden"]) {
      expect(template).toContain(s);
    }
    expect(template.match(/data-action="selectRow"/g)).toHaveLength(1);
    expect(template).not.toContain("{{#each rows}}");
    expect(template).toContain("pf2edc-ai-action-log-groups");
  });

  it("defines the new lang keys", () => {
    for (const k of ["NoRound", "ActionCount", "NewBadge"]) expect(lang[`PF2EDC.AiActionLog.${k}`]).toBeTruthy();
  });
});

describe("History mode (#1013)", () => {
  const entries = [
    { combatId: "c2", label: "Room 2", recordedAt: 200, pageUuid: "u2", hasRecords: true, truncated: false },
    { combatId: "c1", label: "Room 1", recordedAt: 100, pageUuid: "u1", hasRecords: true, truncated: false },
  ];
  const pages = {
    u2: { records: [record({ round: 1 }), record({ combatantId: "c2", round: 2 })], names: { c1: "Wolf", c2: "Valeros" } },
    u1: { records: [record({ summary: "Old" })], names: {} },
  };

  beforeEach(() => {
    setup();
    globalThis.canvas = { scene: { id: "s1" } };
    store.historyIdForScene.mockReset().mockReturnValue("h1");
    store.listArchivedEncounters.mockReset().mockReturnValue(entries);
    store.loadArchivedEncounter.mockReset().mockImplementation((uuid) => ({
      records: pages[uuid].records,
      names: pages[uuid].names,
      truncated: false,
      hasRecords: true,
    }));
  });

  async function historyApp() {
    const app = new AiActionLogApp();
    app.setMode("history");
    return app;
  }

  it("lists encounters newest first, selects the newest, builds rows from loaded records", async () => {
    const ctx = await (await historyApp())._prepareContext();
    expect(ctx).toMatchObject({ mode: "history", isHistory: true, canPan: false, hasCombat: true });
    expect(ctx.encounters.map((e) => [e.combatId, e.selected])).toEqual([["c2", true], ["c1", false]]);
    expect(ctx.rows).toHaveLength(2);
    expect(ctx.groups.length).toBeGreaterThan(0);
    expect(store.loadArchivedEncounter).toHaveBeenCalledWith("u2");
  });

  it("a player never sees GM-only rows or fields even if the page held them", async () => {
    setup({ isGM: false });
    pages.u2.records = [record(), record({ combatantId: "c3", visibility: "gm", summary: "Secret" })];
    const ctx = await (await historyApp())._prepareContext();
    expect(JSON.stringify(ctx.groups)).not.toContain("Secret");
    expect(JSON.stringify(ctx.rows)).not.toContain("Closest foe.");
    expect(store.listArchivedEncounters.mock.calls[0][0].isGM).toBe(false);
  });

  it("filters narrow the archived rows; setEncounter clears them", async () => {
    pages.u2.records = [record({ round: 1 }), record({ combatantId: "c2", round: 2 })];
    const app = await historyApp();
    app.setFilters({ combatantId: "c2" });
    expect((await app._prepareContext()).rows.map((r) => r.combatantId)).toEqual(["c2"]);
    app.setFilters({ combatantId: "", round: 1 });
    expect((await app._prepareContext()).rows.map((r) => r.round)).toEqual([1]);
    app.setEncounter("c1");
    expect(app.filters).toEqual({ combatantId: null, round: null });
    const ctx = await app._prepareContext();
    expect(ctx.encounters.find((e) => e.selected).combatId).toBe("c1");
  });

  it("History rows carry no pan flag and the template guards selectRow", () => {
    const tpl = readFileSync(new URL("../templates/ai-action-log.hbs", import.meta.url), "utf8");
    expect(tpl).toMatch(/\{\{#if @root\.canPan\}\}data-action="selectRow" \{\{\/if\}\}/);
    expect(tpl).not.toMatch(/(?<!\{\{#if @root\.canPan\}\})data-action="selectRow"/);
  });

  it("uses the stored names; a missing name is Unknown", async () => {
    pages.u2.records = [record({ combatantId: "c1" }), record({ combatantId: "zz" })];
    const ctx = await (await historyApp())._prepareContext();
    expect(ctx.rows.map((r) => r.combatantName)).toEqual(["Wolf", "Unknown"]);
    expect(ctx.rows.every((r) => !r.img)).toBe(true);
  });

  it("a changed history id resets to Current", async () => {
    const app = await historyApp();
    await app._prepareContext();
    store.historyIdForScene.mockReturnValue("h2");
    const ctx = await app._prepareContext();
    expect(app.mode).toBe("current");
    expect(ctx.mode).toBe("current");
  });

  it("onLiveChange renders only in Current; refreshAiActionLogWindow falls back for stubs", async () => {
    const app = new AiActionLogApp();
    const render = vi.spyOn(app, "render").mockImplementation(() => {});
    app.onLiveChange();
    expect(render).toHaveBeenCalledTimes(1);
    app.setMode("history");
    app.onLiveChange();
    expect(render).toHaveBeenCalledTimes(1);
    const instances = new Map([["pf2edc-ai-action-log-app", app]]);
    refreshAiActionLogWindow(instances);
    expect(render).toHaveBeenCalledTimes(1);
    const stub = { render: vi.fn() };
    refreshAiActionLogWindow(new Map([["pf2edc-ai-action-log-app", stub]]));
    expect(stub.render).toHaveBeenCalledTimes(1);
  });

  it("onArchiveChange renders only in History for the same run and keeps the selection", async () => {
    const app = new AiActionLogApp();
    const render = vi.spyOn(app, "render").mockImplementation(() => {});
    app.onArchiveChange("h1");
    expect(render).not.toHaveBeenCalled();
    app.setMode("history");
    app.setEncounter("c1");
    app.onArchiveChange("other");
    expect(render).not.toHaveBeenCalled();
    app.onArchiveChange("h1");
    expect(render).toHaveBeenCalledTimes(1);
    const ctx = await app._prepareContext();
    expect(ctx.encounters.find((e) => e.selected).combatId).toBe("c1");
  });

  it("refreshAiActionLogHistory ignores pages without an aiHistory combatId", () => {
    const app = { onArchiveChange: vi.fn() };
    const instances = new Map([["pf2edc-ai-action-log-app", app]]);
    expect(refreshAiActionLogHistory({ flags: {} }, instances)).toBe(false);
    expect(refreshAiActionLogHistory({ flags: { [MODULE_ID]: { aiHistory: { kind: "gm" } } } }, instances)).toBe(false);
    expect(app.onArchiveChange).not.toHaveBeenCalled();
    const page = {
      flags: { [MODULE_ID]: { aiHistory: { combatId: "c9" } } },
      parent: { getFlag: () => ({ historyId: "h1" }) },
    };
    expect(refreshAiActionLogHistory(page, instances)).toBe(true);
    expect(app.onArchiveChange).toHaveBeenCalledWith("h1");
  });

  it("notice flags: empty archive, no structured data, truncated", async () => {
    store.listArchivedEncounters.mockReturnValue([]);
    let ctx = await (await historyApp())._prepareContext();
    expect(ctx).toMatchObject({ historyEmpty: true, noStructuredData: false, truncated: false });
    store.listArchivedEncounters.mockReturnValue([{ ...entries[0], hasRecords: false, truncated: true }]);
    store.loadArchivedEncounter.mockReturnValue({ records: [], names: {}, truncated: false, hasRecords: false });
    ctx = await (await historyApp())._prepareContext();
    expect(ctx).toMatchObject({ historyEmpty: false, noStructuredData: true, truncated: true });
    expect(ctx.rows).toEqual([]);
  });

  it("openAiActionLog opens History on a combat, and a plain link on a History window goes to Current", () => {
    const app = new AiActionLogApp();
    vi.spyOn(app, "render").mockImplementation(() => {});
    const instances = new Map([["pf2edc-ai-action-log-app", app]]);
    openAiActionLog({ mode: "history", combatId: "c1" }, { instances, tab: null });
    expect(app.mode).toBe("history");
    return app._prepareContext().then((ctx) => {
      expect(ctx.encounters.find((e) => e.selected).combatId).toBe("c1");
      openAiActionLog({ combatantId: "x" }, { instances, tab: null });
      expect(app.mode).toBe("current");
      expect(app.filters.combatantId).toBe("x");
    });
  });

  it("lang has the six new keys and module.mjs registers the hook", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["Current", "EncounterFilter", "History", "NoArchive", "NoStructuredData", "Truncated"])
      expect(typeof lang[`PF2EDC.AiActionLog.${k}`]).toBe("string");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/Hooks\.on\("createJournalEntryPage",[^\n]*refreshAiActionLogHistory/);
  });
});

describe("Download control (#1014)", () => {
  const tpl = readFileSync(new URL("../templates/ai-action-log.hbs", import.meta.url), "utf8");
  it("template has md and json buttons inside the History-only block, disabled when empty", () => {
    expect(tpl).toContain('data-action="downloadHistory"');
    expect(tpl).toContain('data-format="md"');
    expect(tpl).toContain('data-format="json"');
    const start = tpl.indexOf("pf2edc-ai-action-log-download");
    const before = tpl.slice(0, start);
    expect(before.lastIndexOf("{{#if isHistory}}")).toBeGreaterThan(before.lastIndexOf("{{/if}}"));
    const block = tpl.slice(start, tpl.indexOf("</details>", start));
    expect(block).toMatch(/\{\{#unless encounters\.length\}\}disabled/);
    expect(block).toContain("PF2EDC.AiActionLog.DownloadNone");
  });
  it("the action calls downloadAiHistory with the clicked format", async () => {
    const { downloadAiHistory } = await import("../scripts/ai-history-download.mjs");
    const handler = AiActionLogApp.DEFAULT_OPTIONS.actions.downloadHistory;
    const app = new AiActionLogApp();
    await handler.call(app, {}, { dataset: { format: "json" } });
    expect(downloadAiHistory).toHaveBeenLastCalledWith({ format: "json" });
    await handler.call(app, {}, { dataset: { format: "md" } });
    expect(downloadAiHistory).toHaveBeenLastCalledWith({ format: "md" });
  });
  it("only History renders the control (context mode)", async () => {
    const app = new AiActionLogApp();
    expect((await app._prepareContext()).isHistory).toBe(false);
  });
});

describe("Run selector (#1150)", () => {
  const runs = [
    { historyId: "h1", label: "Crypt · 2 encounters (current)", dungeonName: "Crypt", createdTime: 300, encounterCount: 2, hasRecords: true, isCurrent: true, journalUuid: "JournalEntry.j1", kind: "gm" },
    { historyId: "h0", label: "Old Keep · 1 encounter", dungeonName: "Old Keep", createdTime: 200, encounterCount: 1, hasRecords: true, isCurrent: false, journalUuid: "JournalEntry.j0", kind: "gm" },
    { historyId: "hL", label: "Legacy · 1 encounter", dungeonName: "Legacy", createdTime: 100, encounterCount: 1, hasRecords: false, isCurrent: false, journalUuid: "JournalEntry.jL", kind: "gm" },
  ];
  const encByRun = {
    h1: [{ combatId: "c2", label: "Room 2", recordedAt: 200, pageUuid: "u2", hasRecords: true, truncated: false }],
    h0: [
      { combatId: "o2", label: "Old 2", recordedAt: 20, pageUuid: "uo2", hasRecords: true, truncated: false },
      { combatId: "o1", label: "Old 1", recordedAt: 10, pageUuid: "uo1", hasRecords: true, truncated: false },
    ],
    hL: [{ combatId: "l1", label: "Legacy 1", recordedAt: 1, pageUuid: "ul1", hasRecords: false, truncated: false }],
  };
  const pages = {
    u2: { records: [record({ round: 1 })], names: {} },
    uo2: { records: [record({ round: 3, summary: "Old two" })], names: {} },
    uo1: { records: [record({ round: 1 })], names: {} },
    ul1: { records: [], names: {}, hasRecords: false },
  };
  let currentRuns;
  beforeEach(() => {
    setup();
    globalThis.canvas = { scene: { id: "s1" } };
    currentRuns = runs;
    store.historyIdForScene.mockReset().mockReturnValue("h1");
    store.listArchivedRuns.mockReset().mockImplementation(() => currentRuns);
    store.listArchivedEncounters.mockReset().mockImplementation(({ historyId }) => encByRun[historyId] ?? []);
    store.loadArchivedEncounter.mockReset().mockImplementation((uuid) => ({
      records: pages[uuid].records, names: pages[uuid].names, truncated: false, hasRecords: pages[uuid].hasRecords ?? true,
    }));
  });
  const histApp = () => {
    const app = new AiActionLogApp();
    app.setMode("history");
    return app;
  };

  it("History shows the run select with the current run selected, newest first; Current has none", async () => {
    const ctx = await histApp()._prepareContext();
    expect(ctx.runs.map((r) => [r.historyId, r.selected])).toEqual([["h1", true], ["h0", false], ["hL", false]]);
    expect(store.listArchivedEncounters).toHaveBeenLastCalledWith({ historyId: "h1", isGM: true });
    expect((await new AiActionLogApp()._prepareContext()).runs).toBeUndefined();
    const tpl = readFileSync(new URL("../templates/ai-action-log.hbs", import.meta.url), "utf8");
    expect(tpl).toContain('data-pf2edc-filter="run"');
    expect(tpl.indexOf('data-pf2edc-filter="run"')).toBeLessThan(tpl.indexOf('data-pf2edc-filter="encounter"'));
    expect(tpl).toContain("PF2EDC.AiActionLog.RunFilter");
  });

  it("setRun repopulates encounters from that run and resets the encounter, round state and filters", async () => {
    const app = histApp();
    app.setFilters({ combatantId: "c2", round: 1 });
    app.setRun("h0");
    expect(app.filters).toEqual({ combatantId: null, round: null });
    const ctx = await app._prepareContext();
    expect(ctx.runs.find((r) => r.selected).historyId).toBe("h0");
    expect(ctx.encounters.map((e) => [e.combatId, e.selected])).toEqual([["o2", true], ["o1", false]]);
    expect(store.listArchivedEncounters).toHaveBeenLastCalledWith({ historyId: "h0", isGM: true });
    expect(ctx.rows.map((r) => r.round)).toEqual([3]);
  });

  it("an empty run shows the empty state", async () => {
    currentRuns = [{ ...runs[0], encounterCount: 0, hasRecords: false, journalUuid: null }];
    store.listArchivedEncounters.mockReturnValue([]);
    const ctx = await histApp()._prepareContext();
    expect(ctx).toMatchObject({ historyEmpty: true, runNoStructuredData: false, noRuns: false });
    expect(ctx.runs).toHaveLength(1);
  });

  it("a run with no structured data is selectable, with the note and journal link", async () => {
    const app = histApp();
    app.setRun("hL");
    const ctx = await app._prepareContext();
    expect(ctx).toMatchObject({ runNoStructuredData: true, runJournalUuid: "JournalEntry.jL" });
    expect(ctx.rows).toEqual([]);
    const tpl = readFileSync(new URL("../templates/ai-action-log.hbs", import.meta.url), "utf8");
    expect(tpl).toContain('data-action="openRunJournal"');
    expect(tpl).toContain("PF2EDC.AiActionLog.RunNoStructuredData");
    expect(typeof AiActionLogApp.DEFAULT_OPTIONS.actions.openRunJournal).toBe("function");
  });

  it("openRunJournal opens the journal sheet", async () => {
    const render = vi.fn();
    globalThis.fromUuid = vi.fn(async () => ({ sheet: { render } }));
    await AiActionLogApp.DEFAULT_OPTIONS.actions.openRunJournal.call(new AiActionLogApp(), {}, { dataset: { uuid: "JournalEntry.jL" } });
    expect(globalThis.fromUuid).toHaveBeenCalledWith("JournalEntry.jL");
    expect(render).toHaveBeenCalledWith(true);
    delete globalThis.fromUuid;
  });

  it("the current run changing while an earlier run is viewed resets to Current and clears the viewed run", async () => {
    const app = histApp();
    app.setRun("h0");
    await app._prepareContext();
    store.historyIdForScene.mockReturnValue("h2");
    expect((await app._prepareContext()).mode).toBe("current");
    app.setMode("history");
    store.listArchivedRuns.mockImplementation(() => [{ ...runs[0], historyId: "h2" }, ...runs.slice(1)]);
    const ctx = await app._prepareContext();
    expect(ctx.runs.find((r) => r.selected).historyId).toBe("h2");
  });

  it("a viewed run whose journal disappears falls back to the current run", async () => {
    const app = histApp();
    app.setRun("h0");
    currentRuns = [runs[0], runs[2]];
    const ctx = await app._prepareContext();
    expect(ctx.runs.find((r) => r.selected).historyId).toBe("h1");
    expect(ctx.encounters[0].combatId).toBe("c2");
  });

  it("close/reopen (setMode) with nothing stored behaves as before: the current run", async () => {
    const app = histApp();
    app.lastRunStore = mem();
    app.setRun("h0");
    app.lastRunStore = mem();
    app.setMode("current");
    app.setMode("history");
    expect((await app._prepareContext()).runs.find((r) => r.selected).historyId).toBe("h1");
  });

  function mem(initial) {
    const m = { value: initial, writes: [], readLastRun: () => m.value, writeLastRun: (v) => { m.writes.push(v); m.value = v; } };
    return m;
  }
  const histAppWith = (store0) => {
    const app = new AiActionLogApp();
    app.lastRunStore = store0;
    app.setMode("history");
    return app;
  };

  it("setRun writes the choice with the present current id; choosing the current run stores it", async () => {
    const m = mem();
    const app = histAppWith(m);
    app.setRun("h0");
    expect(m.writes).toEqual([{ viewed: "h0", current: "h1" }]);
    app.setRun("h1");
    expect(m.writes.at(-1)).toEqual({ viewed: "h1", current: "h1" });
    expect((await app._prepareContext()).runs.find((r) => r.selected).historyId).toBe("h1");
  });

  it("reopening History restores the remembered run; Current mode and back keeps it", async () => {
    const m = mem();
    histAppWith(m).setRun("h0");
    const reopened = histAppWith(m);
    const ctx = await reopened._prepareContext();
    expect(ctx.runs.find((r) => r.selected).historyId).toBe("h0");
    expect(ctx.encounters.map((e) => e.combatId)).toEqual(["o2", "o1"]);
    reopened.setMode("current");
    reopened.setMode("history");
    expect((await reopened._prepareContext()).runs.find((r) => r.selected).historyId).toBe("h0");
  });

  it("a new current run resets History to the current run", async () => {
    const app = histAppWith(mem({ viewed: "h0", current: "hPrev" }));
    expect((await app._prepareContext()).runs.find((r) => r.selected).historyId).toBe("h1");
  });

  it("a remembered run that no longer exists falls back silently", async () => {
    currentRuns = [runs[0], runs[2]];
    const app = histAppWith(mem({ viewed: "h0", current: "h1" }));
    expect((await app._prepareContext()).runs.find((r) => r.selected).historyId).toBe("h1");
  });

  it("read and write failures are swallowed", async () => {
    const boom = { readLastRun: () => { throw new Error("r"); }, writeLastRun: () => { throw new Error("w"); } };
    const app = histAppWith(boom);
    expect(() => app.setRun("h0")).not.toThrow();
    expect((await app._prepareContext()).runs.find((r) => r.selected).historyId).toBe("h0");
  });

  it("the default accessor reads/writes the aiHistoryLastRun client setting", async () => {
    const get = vi.fn(() => ({ viewed: "h0", current: "h1" }));
    const set = vi.fn();
    globalThis.game.settings = { get, set };
    const app = new AiActionLogApp();
    app.setMode("history");
    expect(get).toHaveBeenCalledWith("pf2e-dungeon-crawl", "aiHistoryLastRun");
    expect((await app._prepareContext()).runs.find((r) => r.selected).historyId).toBe("h0");
    app.setRun("hL");
    expect(set).toHaveBeenCalledWith("pf2e-dungeon-crawl", "aiHistoryLastRun", { viewed: "hL", current: "h1" });
    delete globalThis.game.settings;
  });

  it("transient filters still reset when History is reopened; Current mode never writes", async () => {
    const m = mem({ viewed: "h0", current: "h1" });
    const app = histAppWith(m);
    app.setFilters({ combatantId: "c1", round: 2 });
    app.setMode("current");
    app.setMode("history");
    expect(app.filters).toEqual({ combatantId: null, round: null });
    expect(m.writes).toEqual([]);
  });

  it("openAiActionLog history + combatId still selects within the current run", async () => {
    const app = new AiActionLogApp();
    vi.spyOn(app, "render").mockImplementation(() => {});
    const instances = new Map([["pf2edc-ai-action-log-app", app]]);
    store.listArchivedEncounters.mockImplementation(({ historyId }) => (historyId === "h1" ? [...encByRun.h1, { ...encByRun.h1[0], combatId: "c1", pageUuid: "u2" }] : []));
    openAiActionLog({ mode: "history", combatId: "c1" }, { instances, tab: null });
    const ctx = await app._prepareContext();
    expect(ctx.runs.find((r) => r.selected).historyId).toBe("h1");
    expect(ctx.encounters.find((e) => e.selected).combatId).toBe("c1");
    expect(ctx.canPan).toBe(false);
  });

  it("no runs at all (no current run) renders without throwing", async () => {
    currentRuns = [];
    store.historyIdForScene.mockReturnValue(null);
    store.listArchivedEncounters.mockReturnValue([]);
    const ctx = await histApp()._prepareContext();
    expect(ctx).toMatchObject({ noRuns: true, historyEmpty: true });
  });

  it("lang has the new keys", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["RunFilter", "NoRuns", "RunNoStructuredData"]) expect(typeof lang[`PF2EDC.AiActionLog.${k}`]).toBe("string");
  });

  it("Download from History passes the viewed run and its dungeon name; Current passes only the format", async () => {
    const { downloadAiHistory } = await import("../scripts/ai-history-download.mjs");
    const handler = AiActionLogApp.DEFAULT_OPTIONS.actions.downloadHistory;
    const app = histApp();
    app.setRun("h0");
    await app._prepareContext();
    await handler.call(app, {}, { dataset: { format: "md" } });
    expect(downloadAiHistory).toHaveBeenLastCalledWith({ format: "md", historyId: "h0", dungeonName: "Old Keep" });
    app.setMode("current");
    await handler.call(app, {}, { dataset: { format: "json" } });
    expect(downloadAiHistory).toHaveBeenLastCalledWith({ format: "json" });
  });

  it("#1153 template has four scoped buttons; encounter ones disabled via encounterDownloadDisabled", () => {
    const tpl = readFileSync(new URL("../templates/ai-action-log.hbs", import.meta.url), "utf8");
    const start = tpl.indexOf("pf2edc-ai-action-log-download");
    const block = tpl.slice(start, tpl.indexOf("</details>", start));
    expect(block.match(/data-action="downloadHistory"/g)).toHaveLength(4);
    for (const scope of ["run", "encounter"])
      for (const fmt of ["md", "json"]) expect(block).toContain(`data-scope="${scope}" data-format="${fmt}"`);
    expect(block).toContain("encounterDownloadDisabled");
    expect(block).toContain("PF2EDC.AiActionLog.EncounterNoStructuredData");
  });

  it("#1153 encounterDownloadDisabled follows the selected encounter's structured data", async () => {
    const app = histApp();
    expect((await app._prepareContext()).encounterDownloadDisabled).toBe(false);
    app.setRun("hL");
    expect((await app._prepareContext()).encounterDownloadDisabled).toBe(true);
    currentRuns = [runs[0], { ...runs[1], historyId: "hE" }];
    app.setRun("hE");
    expect((await app._prepareContext()).encounterDownloadDisabled).toBe(true);
  });

  it("#1153 selectedEncounterId follows the encounter select", async () => {
    const app = histApp();
    app.setRun("h0");
    await app._prepareContext();
    expect(app.selectedEncounterId).toBe("o2");
    app.setEncounter("o1");
    await app._prepareContext();
    expect(app.selectedEncounterId).toBe("o1");
  });

  it("#1153 This encounter sends scope, the selected combatId and the viewed run; changing selects changes it", async () => {
    const { downloadAiHistory } = await import("../scripts/ai-history-download.mjs");
    const handler = AiActionLogApp.DEFAULT_OPTIONS.actions.downloadHistory;
    const app = histApp();
    app.setRun("h0");
    await app._prepareContext();
    await handler.call(app, {}, { dataset: { scope: "encounter", format: "json" } });
    expect(downloadAiHistory).toHaveBeenLastCalledWith({ scope: "encounter", combatId: "o2", format: "json", historyId: "h0", dungeonName: "Old Keep" });
    app.setEncounter("o1");
    await app._prepareContext();
    await handler.call(app, {}, { dataset: { scope: "encounter", format: "md" } });
    expect(downloadAiHistory).toHaveBeenLastCalledWith({ scope: "encounter", combatId: "o1", format: "md", historyId: "h0", dungeonName: "Old Keep" });
    app.setRun("h1");
    await app._prepareContext();
    await handler.call(app, {}, { dataset: { scope: "encounter", format: "md" } });
    expect(downloadAiHistory).toHaveBeenLastCalledWith({ scope: "encounter", combatId: "c2", format: "md", historyId: "h1", dungeonName: "Crypt" });
  });

  it("#1153 the Run entries still send the run-scoped arguments only", async () => {
    const { downloadAiHistory } = await import("../scripts/ai-history-download.mjs");
    const handler = AiActionLogApp.DEFAULT_OPTIONS.actions.downloadHistory;
    const app = histApp();
    app.setRun("h0");
    await app._prepareContext();
    await handler.call(app, {}, { dataset: { scope: "run", format: "md" } });
    expect(downloadAiHistory).toHaveBeenLastCalledWith({ format: "md", historyId: "h0", dungeonName: "Old Keep" });
  });

  it("onArchiveChange compares against the viewed run", async () => {
    const app = new AiActionLogApp();
    const render = vi.spyOn(app, "render").mockImplementation(() => {});
    app.setMode("history");
    app.setRun("h0");
    app.onArchiveChange("h1");
    expect(render).not.toHaveBeenCalled();
    app.onArchiveChange("h0");
    expect(render).toHaveBeenCalledTimes(1);
    app.setRun("h1");
    app.setEncounter("c2");
    app.onArchiveChange("h1");
    expect(render).toHaveBeenCalledTimes(2);
    expect((await app._prepareContext()).encounters.find((e) => e.selected).combatId).toBe("c2");
  });

  it("refreshAiActionLogRuns calls onRunsChange for flagged journals only and never throws", () => {
    const app = { onRunsChange: vi.fn() };
    const instances = new Map([["pf2edc-ai-action-log-app", app]]);
    expect(refreshAiActionLogRuns({ flags: {} }, instances)).toBe(false);
    expect(refreshAiActionLogRuns({ flags: { [MODULE_ID]: { aiHistory: { kind: "gm" } } } }, instances)).toBe(false);
    expect(app.onRunsChange).not.toHaveBeenCalled();
    expect(refreshAiActionLogRuns({ flags: { [MODULE_ID]: { aiHistory: { historyId: "h9", kind: "public" } } } }, instances)).toBe(true);
    expect(app.onRunsChange).toHaveBeenCalledTimes(1);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(refreshAiActionLogRuns({ flags: { [MODULE_ID]: { aiHistory: { historyId: "h9" } } } }, { get: () => { throw new Error("x"); } })).toBe(false);
    expect(refreshAiActionLogRuns(null, null)).toBe(false);
    err.mockRestore();
  });

  it("module.mjs wires createJournalEntry and deleteJournalEntry to refreshAiActionLogRuns", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/Hooks\.on\("createJournalEntry",[^\n]*refreshAiActionLogRuns/);
    expect(src).toMatch(/Hooks\.on\("deleteJournalEntry",[^\n]*refreshAiActionLogRuns/);
    expect(src).toMatch(/refreshAiActionLogRuns,/);
  });

  it("onRunsChange re-renders History only, without moving the selection", async () => {
    const app = new AiActionLogApp();
    const render = vi.spyOn(app, "render").mockImplementation(() => {});
    app.onRunsChange();
    expect(render).not.toHaveBeenCalled();
    app.setMode("history");
    app.setRun("h0");
    app.onRunsChange();
    expect(render).toHaveBeenCalledTimes(1);
    expect((await app._prepareContext()).runs.find((r) => r.selected).historyId).toBe("h0");
  });
});

describe("candidate-stage fallback line (#1233)", () => {
  it("template renders it behind the summary and lang has {n} and {m}", () => {
    const tpl = readFileSync(new URL("../templates/ai-action-log.hbs", import.meta.url), "utf8");
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(tpl).toContain("{{#if candidateStageSummary}}");
    expect(tpl).toContain('"PF2EDC.AiActionLog.CandidateStageFallbacks"');
    const text = lang["PF2EDC.AiActionLog.CandidateStageFallbacks"];
    expect(text).toContain("{n}");
    expect(text).toContain("{m}");
  });
});

import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  isAgentSeat,
  isGmLessRunActive,
  isAgentSeatNow,
  installToastGate,
  seatDialog,
  agentUserChoices,
  refreshAgentUserChoices,
  AGENT_USER_SETTING,
} from "../scripts/agent-seat.mjs";

const agent = { id: "u-agent", name: "Agent", isGM: true };
const humanGm = { id: "u-gm", name: "Cory", isGM: true };
const player = { id: "u-p", name: "Pat", isGM: false };

describe("#1269 isAgentSeat truth table", () => {
  it("matches an explicit agentUserId", () => {
    expect(isAgentSeat({ user: humanGm, agentUserId: "u-gm", gmLessRunActive: true })).toBe(true);
  });
  it("an explicit id wins over the name 'Agent'", () => {
    expect(isAgentSeat({ user: agent, agentUserId: "u-gm", gmLessRunActive: true })).toBe(false);
  });
  it("empty id: the user named Agent, any case, trimmed", () => {
    for (const name of ["Agent", "agent", "AGENT", "  Agent "]) {
      expect(isAgentSeat({ user: { id: "x", name }, agentUserId: "", gmLessRunActive: true })).toBe(true);
    }
  });
  it("a human GM, a player, a similar name are never the seat", () => {
    expect(isAgentSeat({ user: humanGm, agentUserId: "", gmLessRunActive: true })).toBe(false);
    expect(isAgentSeat({ user: player, agentUserId: "", gmLessRunActive: true })).toBe(false);
    expect(isAgentSeat({ user: { id: "y", name: "Agent Smith" }, agentUserId: "", gmLessRunActive: true })).toBe(false);
  });
  it("no active GM-less run -> false", () => {
    expect(isAgentSeat({ user: agent, agentUserId: "", gmLessRunActive: false })).toBe(false);
    expect(isAgentSeat({ user: agent, agentUserId: "u-agent", gmLessRunActive: false })).toBe(false);
  });
  it("unknown id (matches nobody) and no user -> false", () => {
    expect(isAgentSeat({ user: agent, agentUserId: "nope", gmLessRunActive: true })).toBe(false);
    expect(isAgentSeat({ user: null, agentUserId: "", gmLessRunActive: true })).toBe(false);
    expect(isAgentSeat({ user: undefined, agentUserId: "u-agent", gmLessRunActive: true })).toBe(false);
    expect(isAgentSeat({})).toBe(false);
  });
});

function stubGame({ user = agent, runs = {}, agentUserId = "", users = [agent, humanGm, player] } = {}) {
  const g = {
    user,
    users,
    settings: {
      get: vi.fn((_m, key) => (key === "dungeonRuns" ? g.runs : key === AGENT_USER_SETTING ? g.agentUserId : undefined)),
    },
    runs,
    agentUserId,
  };
  globalThis.game = g;
  return g;
}

describe("#1269 isGmLessRunActive / isAgentSeatNow (Foundry side, evaluated per call)", () => {
  afterEach(() => delete globalThis.game);

  it("true for a hosted, uncompleted run; false for completed or unhosted", () => {
    expect(isGmLessRunActive(stubGame({ runs: { s1: { hostUserId: "u-p", completed: false } } }))).toBe(true);
    expect(isGmLessRunActive(stubGame({ runs: { s1: { hostUserId: "u-p", completed: true } } }))).toBe(false);
    expect(isGmLessRunActive(stubGame({ runs: { s1: { completed: false } } }))).toBe(false);
    expect(isGmLessRunActive(stubGame({ runs: {} }))).toBe(false);
  });
  it("unreadable state -> false (never silence by mistake)", () => {
    const g = stubGame();
    g.settings.get = () => {
      throw new Error("boom");
    };
    expect(isGmLessRunActive(g)).toBe(false);
    expect(isGmLessRunActive(undefined)).toBe(false);
    expect(isGmLessRunActive({})).toBe(false);
  });
  it("flips as a run starts and completes without reload", () => {
    const g = stubGame();
    expect(isAgentSeatNow()).toBe(false);
    g.runs = { s1: { hostUserId: "u-p", completed: false } };
    expect(isAgentSeatNow()).toBe(true);
    g.runs = { s1: { hostUserId: "u-p", completed: true } };
    expect(isAgentSeatNow()).toBe(false);
  });
  it("honours the agentUserId setting; unreadable setting falls back to name", () => {
    const g = stubGame({ user: humanGm, runs: { s: { hostUserId: "h" } } });
    expect(isAgentSeatNow()).toBe(false);
    g.agentUserId = "u-gm";
    expect(isAgentSeatNow()).toBe(true);
  });
  it("missing game.user -> not the seat; missing game -> not the seat", () => {
    stubGame({ user: null, runs: { s: { hostUserId: "h" } } });
    expect(isAgentSeatNow()).toBe(false);
    delete globalThis.game;
    expect(isAgentSeatNow()).toBe(false);
  });
});

describe("#1269 installToastGate", () => {
  let notifications;
  let origs;
  beforeEach(() => {
    origs = { info: vi.fn(() => "I"), warn: vi.fn(() => "W"), error: vi.fn(() => "E") };
    notifications = { ...origs };
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("passes through (same args and return) off the seat", () => {
    installToastGate(notifications, { isSeat: () => false });
    expect(notifications.warn("hello", { permanent: true })).toBe("W");
    expect(origs.warn).toHaveBeenCalledWith("hello", { permanent: true });
    expect(console.log).not.toHaveBeenCalled();
  });
  it("suppresses and logs info/warn/error on the seat", () => {
    installToastGate(notifications, { isSeat: () => true });
    for (const level of ["info", "warn", "error"]) {
      const r = notifications[level](`text ${level}`);
      expect(origs[level]).not.toHaveBeenCalled();
      expect(r).toEqual(expect.objectContaining({ id: null }));
      expect(() => r.remove()).not.toThrow();
      expect(console.log).toHaveBeenCalledWith(`[pf2e-dungeon-crawl] suppressed toast (${level}): text ${level}`);
    }
  });
  it("is idempotent (installing twice wraps once)", () => {
    const seat = vi.fn(() => false);
    installToastGate(notifications, { isSeat: seat });
    const wrapped = notifications.info;
    installToastGate(notifications, { isSeat: seat });
    expect(notifications.info).toBe(wrapped);
    notifications.info("x");
    expect(seat).toHaveBeenCalledTimes(1);
    expect(origs.info).toHaveBeenCalledTimes(1);
  });
  it("a failing seat test falls through to the original", () => {
    installToastGate(notifications, {
      isSeat: () => {
        throw new Error("boom");
      },
    });
    expect(notifications.error("shown")).toBe("E");
    expect(origs.error).toHaveBeenCalledWith("shown");
  });
  it("evaluates the seat at each call", () => {
    let on = false;
    installToastGate(notifications, { isSeat: () => on });
    notifications.info("a");
    on = true;
    notifications.info("b");
    on = false;
    notifications.info("c");
    expect(origs.info.mock.calls.map((c) => c[0])).toEqual(["a", "c"]);
  });
  it("tolerates a missing notifications object", () => {
    expect(() => installToastGate(undefined)).not.toThrow();
    expect(() => installToastGate(null)).not.toThrow();
  });
  it("only wraps methods that exist", () => {
    const n = { info: vi.fn() };
    expect(() => installToastGate(n, { isSeat: () => false })).not.toThrow();
    expect(typeof n.warn).toBe("undefined");
  });
});

describe("#1269 seatDialog", () => {
  beforeEach(() => vi.spyOn(console, "log").mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it("off the seat: renders exactly the supplied config via render and returns its result", async () => {
    const config = { window: { title: "T" }, content: "<p/>" };
    const render = vi.fn(async () => "picked");
    const out = await seatDialog(config, { autoResult: "auto", render, isSeat: () => false });
    expect(out).toBe("picked");
    expect(render).toHaveBeenCalledWith(config);
    expect(console.log).not.toHaveBeenCalled();
  });
  it("on the seat: does not render, logs, returns autoResult", async () => {
    const render = vi.fn();
    const out = await seatDialog({ window: { title: "Pick" } }, { autoResult: "auto", render, isSeat: () => true });
    expect(out).toBe("auto");
    expect(render).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith('[pf2e-dungeon-crawl] auto-resolved dialog "Pick"');
  });
  it("a function config is not built on the seat, built (sync or async) off it", async () => {
    const builder = vi.fn(async () => ({ window: { title: "B" } }));
    const render = vi.fn(async (c) => c.window.title);
    expect(await seatDialog(builder, { autoResult: 1, render, title: "B", isSeat: () => true })).toBe(1);
    expect(builder).not.toHaveBeenCalled();
    expect(await seatDialog(builder, { autoResult: 1, render, isSeat: () => false })).toBe("B");
    expect(await seatDialog(() => ({ window: { title: "S" } }), { render, isSeat: () => false })).toBe("S");
  });
  it("a failing seat test renders the dialog", async () => {
    const render = vi.fn(async () => "shown");
    const out = await seatDialog({}, {
      autoResult: "auto",
      render,
      isSeat: () => {
        throw new Error("boom");
      },
    });
    expect(out).toBe("shown");
  });
  it("a render error off the seat propagates (behaves as today)", async () => {
    await expect(seatDialog({}, { render: async () => { throw new Error("render"); }, isSeat: () => false })).rejects.toThrow("render");
  });
  it("defaults to DialogV2.wait when no render is given", async () => {
    const wait = vi.fn(async () => "w");
    globalThis.foundry = { applications: { api: { DialogV2: { wait } } } };
    try {
      expect(await seatDialog({ a: 1 }, { isSeat: () => false })).toBe("w");
      expect(wait).toHaveBeenCalledWith({ a: 1 });
    } finally {
      delete globalThis.foundry;
    }
  });
  it("uses game state for the seat when isSeat is omitted", async () => {
    globalThis.game = {
      user: agent,
      users: [agent],
      settings: { get: (_m, k) => (k === "dungeonRuns" ? { s: { hostUserId: "h" } } : "") },
    };
    try {
      const render = vi.fn();
      expect(await seatDialog({ window: { title: "x" } }, { autoResult: "auto", render })).toBe("auto");
      expect(render).not.toHaveBeenCalled();
    } finally {
      delete globalThis.game;
    }
  });
});

describe("#1269 agentUserChoices", () => {
  it("an empty choice first, then each user", () => {
    const out = agentUserChoices([agent, player], "The user named Agent");
    expect(out).toEqual({ "": "The user named Agent", "u-agent": "Agent", "u-p": "Pat" });
    expect(Object.keys(out)[0]).toBe("");
  });
  it("tolerates a missing user list", () => {
    expect(agentUserChoices(undefined, "d")).toEqual({ "": "d" });
  });
});

describe("#1269 refreshAgentUserChoices (users may not exist yet at init)", () => {
  afterEach(() => delete globalThis.game);
  it("fills the registered setting's choices in place once users exist", () => {
    const cfg = { choices: { "": "default" } };
    globalThis.game = {
      users: [agent, player],
      i18n: { localize: () => "default" },
      settings: { settings: new Map([[`pf2e-dungeon-crawl.${AGENT_USER_SETTING}`, cfg]]) },
    };
    refreshAgentUserChoices();
    expect(cfg.choices).toEqual({ "": "default", "u-agent": "Agent", "u-p": "Pat" });
  });
  it("never throws on missing pieces", () => {
    globalThis.game = {};
    expect(() => refreshAgentUserChoices()).not.toThrow();
    delete globalThis.game;
    expect(() => refreshAgentUserChoices()).not.toThrow();
  });
});

describe("#1269 wiring (source)", () => {
  const mod = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  const en = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  it("registers the agentUserId world setting with choices", () => {
    const block = mod.match(/game\.settings\.register\(MODULE_ID, AGENT_USER_SETTING, \{[\s\S]*?\n  \}\);/);
    expect(block).not.toBeNull();
    expect(block[0]).toMatch(/scope: "world"/);
    expect(block[0]).toMatch(/config: true/);
    expect(block[0]).toMatch(/type: String/);
    expect(block[0]).toMatch(/default: ""/);
    expect(block[0]).toMatch(/choices/);
  });
  it("installs the toast gate and refreshes the user choices at ready", () => {
    expect(mod).toMatch(/Hooks\.once\("ready", \(\) => \{\s*refreshAgentUserChoices\(\);\s*installToastGate\(\);\s*\}\)/);
  });
  it("has the lang strings", () => {
    for (const k of ["Name", "Hint", "Default"]) expect(en[`PF2EDC.Settings.AgentUserId.${k}`]).toBeTruthy();
  });
});

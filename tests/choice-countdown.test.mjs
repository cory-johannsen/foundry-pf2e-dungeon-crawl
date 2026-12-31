// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// #4376: the countdown on the player-choice dialogs, and the one deadline askPlayer sends.
vi.mock("../scripts/dialog-deadline.mjs", async (importOriginal) => ({ ...(await importOriginal()), startDeadlineTicker: vi.fn(() => () => {}) }));

const LANG = JSON.parse(readFileSync("lang/en.json", "utf8"));
const { promptChooseAbility, promptChooseOption, promptChooseMany, promptKeepOne, choiceCountdown } = await import("../scripts/choice-prompts.mjs");
const { askPlayer, registerChoiceSocket, SOCKET } = await import("../scripts/player-choice.mjs");
const dd = await import("../scripts/dialog-deadline.mjs");

const card = { name: "The Tower", rules: { summary: "s" } };
const OPTS = [{ value: "a", label: "A", detail: "da" }, { value: "b", label: "B", detail: "db" }];
let wait;
let handler;
let emitted;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  wait = vi.fn(async () => "a");
  emitted = [];
  globalThis.foundry = {
    applications: { api: { DialogV2: { wait } } },
    utils: { escapeHTML: (s) => String(s).replace(/</g, "&lt;"), randomID: () => "rid" },
  };
  globalThis.game = {
    user: { id: "p1", name: "Pat", isGM: false },
    users: [{ id: "p1", name: "Pat", isGM: false }],
    i18n: { localize: (k) => LANG[k] ?? k, format: (k, d) => `${k} ${JSON.stringify(d)}` },
    settings: { get: () => "" },
    socket: { emit: (_c, msg) => emitted.push(msg), on: (_c, fn) => { handler = fn; } },
  };
  globalThis.ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete globalThis.game;
  delete globalThis.foundry;
  delete globalThis.ui;
});

const cfg = () => wait.mock.calls.at(-1)[0];

describe("choiceCountdown", () => {
  it("no deadline, no line; a deadline gives the line with the GM-decides zero text", () => {
    expect(choiceCountdown(undefined)).toBe("");
    expect(choiceCountdown(NaN)).toBe("");
    const html = choiceCountdown(123456);
    expect(html).toContain('data-pf2edc-deadline="123456"');
    expect(html).toContain("Time's up: the GM decides");
    expect(html).toContain("Time left");
  });
});

describe("each dialog shows the countdown and starts the ticker only with a deadline", () => {
  const cases = [
    ["choose ability", (o) => promptChooseAbility(card, 2, o)],
    ["choose option", (o) => promptChooseOption(card, "p", OPTS, o)],
    ["choose many", (o) => promptChooseMany(card, "p", OPTS, 1, o)],
    ["keep one", (o) => promptKeepOne(card, "p", OPTS, o)],
  ];
  for (const [name, run] of cases) {
    it(`${name}: deadline shows the line and render arms the ticker`, async () => {
      await run({ deadline: Date.now() + 60000 });
      expect(cfg().content).toContain("data-pf2edc-deadline=");
      const root = document.createElement("div");
      root.innerHTML = cfg().content;
      expect(typeof cfg().render).toBe("function");
      dd.startDeadlineTicker.mockClear();
      cfg().render({}, { element: root });
      expect(dd.startDeadlineTicker).toHaveBeenCalledTimes(1);
    });
    it(`${name}: no deadline, no countdown line and the ticker is not armed`, async () => {
      await run({});
      expect(cfg().content).not.toContain("data-pf2edc-deadline");
      const root = document.createElement("div");
      root.innerHTML = cfg().content;
      dd.startDeadlineTicker.mockClear();
      cfg().render?.({}, { element: root });
      expect(dd.startDeadlineTicker).not.toHaveBeenCalled();
      expect(root.querySelector(".pf2edc-countdown")).toBeNull();
    });
  }
  it("choose many and keep one keep their own render work (Apply gating) next to the countdown", async () => {
    await promptChooseMany(card, "p", OPTS, 1, { deadline: Date.now() + 60000 });
    const root = document.createElement("div");
    root.innerHTML = `${cfg().content}<button data-action="pick"></button>`;
    dd.startDeadlineTicker.mockClear();
    cfg().render({}, { element: root });
    expect(dd.startDeadlineTicker).toHaveBeenCalledTimes(1);
    expect(root.querySelector('button[data-action="pick"]').disabled).toBe(true);
    await promptKeepOne(card, "p", OPTS, { deadline: Date.now() + 60000 });
    const r2 = document.createElement("div");
    r2.innerHTML = `${cfg().content}<button data-action="pick"></button>`;
    cfg().render({}, { element: r2 });
    expect(r2.querySelector('button[data-action="pick"]').disabled).toBe(true);
  });
});

describe("askPlayer sends one deadline", () => {
  it("emits deadline = now + timeoutMs and times out at that same instant", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    const p = askPlayer({ user: { id: "p1", name: "Pat" }, card, kind: "choose_option", prompt: "p", options: OPTS, timeoutMs: 8000 });
    expect(emitted[0]).toMatchObject({ type: "choice-request", deadline: 2_008_000 });
    let settled = false;
    p.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(7999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await p).toBeNull();
  });
  it("the player handler passes the request's deadline to the dialog, and an absent one as undefined", async () => {
    registerChoiceSocket();
    await handler({ type: "choice-request", userId: "p1", id: "x", cardName: "c", rulesText: "", kind: "choose_option", prompt: "p", options: OPTS, deadline: 9_999_999_999_999 });
    expect(cfg().content).toContain('data-pf2edc-deadline="9999999999999"');
    await handler({ type: "choice-request", userId: "p1", id: "y", cardName: "c", rulesText: "", kind: "choose_option", prompt: "p", options: OPTS });
    expect(cfg().content).not.toContain("data-pf2edc-deadline");
    expect(emitted.map((m) => m.type)).toEqual(["choice-response", "choice-response"]);
    expect(SOCKET).toBe("module.pf2e-dungeon-crawl");
  });
  it("does not register the choice socket itself (#2644 stays)", () => {
    const m = readFileSync("scripts/module.mjs", "utf8");
    expect(m).not.toMatch(/Hooks\.once\("ready",\s*registerChoiceSocket\)/);
  });
});

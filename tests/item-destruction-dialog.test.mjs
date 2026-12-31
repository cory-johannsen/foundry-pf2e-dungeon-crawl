import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  destructionFormHtml, readDestructionForm, confirmDestruction, applyDestruction,
} from "../scripts/item-destruction-dialog.mjs";

// #1610: the GM's confirmation before Corrupt Water deletes anything.

const LANG = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const labels = { intro: "Intro", quantity: "x", level: "Level" };

const entries = [
  { actorId: "a1", name: "Ada <b>", items: [{ id: "i1", name: "Elixir <x>", quantity: 2, level: 3 }, { id: "i2", name: "Oil", quantity: 1, level: 1 }] },
  { actorId: "a2", name: "Bo", items: [{ id: "i3", name: "Potion", quantity: 1, level: 2 }] },
];

function fakeRoot(boxes) {
  const nodes = boxes.map((b) => ({ dataset: { item: b.item, actor: b.actor }, checked: b.checked }));
  return { querySelectorAll: () => nodes };
}

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s).replace(/</g, "&lt;").replace(/>/g, "&gt;") }, applications: { api: { DialogV2: { wait: vi.fn(async () => null) } } } };
  globalThis.game = { i18n: { localize: (k) => LANG[k] ?? k } };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.useRealTimers());

describe("destructionFormHtml", () => {
  it("one section per creature, every item a pre-checked checkbox with name, quantity and level, names escaped", () => {
    const html = destructionFormHtml({ entries, labels });
    expect(html.match(/data-item="/g)).toHaveLength(3);
    expect(html.match(/ checked/g)).toHaveLength(3);
    expect(html).toContain('data-actor="a1"');
    expect(html).toContain('data-item="i3"');
    expect(html).toContain("Ada &lt;b&gt;");
    expect(html).toContain("Elixir &lt;x&gt;");
    expect(html).not.toContain("<b>");
    expect(html).toMatch(/2/);
  });
});

describe("destructionFormHtml countdown (#4376)", () => {
  it("puts the countdown first in the form when given a deadline, with the zero label", () => {
    const html = destructionFormHtml({ entries, labels: { ...labels, countdown: "Time left", zero: "Time's up: nothing is destroyed" }, deadline: 300000 });
    expect(html).toContain('data-pf2edc-deadline="300000"');
    expect(html).toContain("Time's up: nothing is destroyed");
    expect(html.indexOf("pf2edc-countdown-line")).toBeLessThan(html.indexOf("Intro"));
  });
  it("no deadline, no countdown (the older callers and tests are unchanged)", () => {
    expect(destructionFormHtml({ entries, labels })).not.toContain("data-pf2edc-deadline");
  });
  it("the lang strings for the labels exist", () => {
    expect(LANG["PF2EDC.Countdown.ZeroDestruction"]).toBe("Time's up: nothing is destroyed");
    expect(LANG["PF2EDC.Countdown.Label"]).toBe("Time left");
  });
});

describe("readDestructionForm", () => {
  it("returns only ticked items, grouped by actor, dropping actors with none ticked", () => {
    const root = fakeRoot([
      { item: "i1", actor: "a1", checked: true },
      { item: "i2", actor: "a1", checked: false },
      { item: "i3", actor: "a2", checked: false },
    ]);
    expect(readDestructionForm(root)).toEqual([{ actorId: "a1", itemIds: ["i1"] }]);
    expect(readDestructionForm(fakeRoot([]))).toEqual([]);
  });
});

describe("applyDestruction", () => {
  it("deletes exactly the ticked items and returns the destroyed list with quantities", async () => {
    const deleteItems = vi.fn(async () => {});
    const res = await applyDestruction([{ actorId: "a1", itemIds: ["i1"] }, { actorId: "a2", itemIds: ["i3"] }], { entries, deleteItems });
    expect(deleteItems.mock.calls).toEqual([["a1", ["i1"]], ["a2", ["i3"]]]);
    expect(res.destroyed).toEqual([
      { actorId: "a1", name: "Elixir <x>", quantity: 2 },
      { actorId: "a2", name: "Potion", quantity: 1 },
    ]);
    expect(res.failed).toEqual([]);
  });
  it("records a failed deletion and continues with the rest; never throws", async () => {
    const deleteItems = vi.fn(async (_a, ids) => { if (ids[0] === "i1") throw new Error("boom"); });
    const res = await applyDestruction([{ actorId: "a1", itemIds: ["i1", "i2"] }], { entries, deleteItems });
    expect(res.destroyed).toEqual([{ actorId: "a1", name: "Oil", quantity: 1 }]);
    expect(res.failed).toEqual([{ actorId: "a1", itemId: "i1", name: "Elixir <x>", error: "boom" }]);
  });
  it("ignores ids that were never offered and an empty selection", async () => {
    const deleteItems = vi.fn(async () => {});
    expect(await applyDestruction([{ actorId: "a1", itemIds: ["zzz"] }], { entries, deleteItems })).toEqual({ destroyed: [], failed: [] });
    expect(await applyDestruction([], { entries, deleteItems })).toEqual({ destroyed: [], failed: [] });
    expect(deleteItems).not.toHaveBeenCalled();
  });
});

describe("confirmDestruction", () => {
  it("the Confirm button reads the form; Cancel and close resolve null", async () => {
    const root = fakeRoot([{ item: "i1", actor: "a1", checked: true }]);
    const render = vi.fn(async (cfg) => cfg.buttons[0].callback({}, {}, { element: root }));
    expect(await confirmDestruction(entries, { render, isSeat: () => false })).toEqual([{ actorId: "a1", itemIds: ["i1"] }]);
    const cfg = render.mock.calls[0][0];
    expect(cfg.buttons.map((b) => b.action)).toEqual(["confirm", "cancel"]);
    expect(cfg.buttons[1].callback()).toBeNull();
    expect(await confirmDestruction(entries, { render: async () => null, isSeat: () => false })).toBeNull();
  });
  it("resolves null on the agent seat without rendering, and when rendering throws", async () => {
    const render = vi.fn(async () => [{ actorId: "a1", itemIds: ["i1"] }]);
    expect(await confirmDestruction(entries, { render, isSeat: () => true })).toBeNull();
    expect(render).not.toHaveBeenCalled();
    expect(await confirmDestruction(entries, { render: async () => { throw new Error("x"); }, isSeat: () => false })).toBeNull();
  });
  it("the form's deadline and the timeout are the same instant: the figure reaches zero exactly when the dialog resolves null (#4376)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const render = vi.fn(() => new Promise(() => {}));
    const startTicker = vi.fn();
    const p = confirmDestruction(entries, { render, isSeat: () => false, timeoutMs: 5000, startTicker });
    const cfg = render.mock.calls[0][0];
    expect(cfg.content).toContain('data-pf2edc-deadline="1005000"');
    cfg.render();
    expect(startTicker).toHaveBeenCalledTimes(1);
    let settled = false;
    p.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(settled).toBe(true);
    expect(await p).toBeNull();
  });
  it("resolves null on timeout so the AI turn is never wedged", async () => {
    vi.useFakeTimers();
    const p = confirmDestruction(entries, { render: () => new Promise(() => {}), isSeat: () => false, timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1001);
    expect(await p).toBeNull();
  });
});

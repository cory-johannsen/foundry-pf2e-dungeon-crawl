// #4376: the deadline leaf. A fake clock and jsdom elements; nothing here touches a real timer.
// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { makeDeadline, remainingMs, formatCountdown, countdownHtml, tickDeadlines, startDeadlineTicker, showCountdownBanner } from "../scripts/dialog-deadline.mjs";

const card = (deadline, extra = "") => {
  const root = document.createElement("div");
  root.innerHTML = `<div class="pf2edc-reaction-prompt"><button data-pf2edc-prompt-choice="a">A</button><button data-pf2edc-prompt-choice="b">B</button>${countdownHtml({ deadline, label: "Time left", zeroLabel: "Time's up: counts as Decline" })}${extra}</div>`;
  return root;
};
const figure = (root) => root.querySelector(".pf2edc-countdown")?.textContent;

describe("formatCountdown", () => {
  it.each([[0, "0:00"], [-5, "0:00"], [NaN, "0:00"], [undefined, "0:00"], [1, "0:01"], [999, "0:01"], [1000, "0:01"], [1001, "0:02"], [29500, "0:30"], [30000, "0:30"], [90000, "1:30"], [300000, "5:00"], [3599000, "59:59"]])("%s -> %s", (ms, text) => {
    expect(formatCountdown(ms)).toBe(text);
  });
});

describe("makeDeadline / remainingMs", () => {
  it("is the clock plus the timeout, and the remainder never goes below zero", () => {
    expect(makeDeadline(30000, 1000)).toBe(31000);
    expect(remainingMs(31000, 1000)).toBe(30000);
    expect(remainingMs(31000, 40000)).toBe(0);
    expect(remainingMs("x", 1)).toBe(0);
    expect(remainingMs(undefined, 1)).toBe(0);
  });
  it("defaults to Date.now()", () => {
    const before = Date.now();
    const d = makeDeadline(1000);
    expect(d).toBeGreaterThanOrEqual(before + 1000);
    expect(d).toBeLessThanOrEqual(Date.now() + 1000);
  });
});

describe("countdownHtml", () => {
  it("carries the deadline, the zero label and the label; escapes text", () => {
    const html = countdownHtml({ deadline: 5000, label: "<b>L</b>", zeroLabel: 'say "z"', esc: (s) => String(s).replace(/</g, "&lt;").replace(/"/g, "&quot;") });
    expect(html).toContain('data-pf2edc-deadline="5000"');
    expect(html).toContain('data-pf2edc-zero="say &quot;z&quot;"');
    expect(html).toContain("&lt;b>L&lt;/b>");
    expect(html).toContain("pf2edc-countdown-line");
  });
});

describe("tickDeadlines", () => {
  it("writes the true remaining time (a re-render late in the wait shows 0:12, not the full duration)", () => {
    const root = card(100000);
    expect(tickDeadlines(root, 100000 - 12000)).toBe(1);
    expect(figure(root)).toBe("0:12");
  });
  it("adds the urgent class at 10 s or less, not before", () => {
    const root = card(100000);
    tickDeadlines(root, 100000 - 11000);
    expect(root.querySelector(".pf2edc-countdown").classList.contains("pf2edc-countdown-urgent")).toBe(false);
    tickDeadlines(root, 100000 - 10000);
    expect(root.querySelector(".pf2edc-countdown").classList.contains("pf2edc-countdown-urgent")).toBe(true);
  });
  it("at the deadline: the zero text, expired, the reaction card's buttons disabled; a later tick returns 0", () => {
    const root = card(100000);
    expect(tickDeadlines(root, 100000)).toBe(0);
    const line = root.querySelector(".pf2edc-countdown-line");
    expect(line.textContent).toBe("Time's up: counts as Decline");
    expect(line.getAttribute("data-pf2edc-expired")).toBe("1");
    expect([...root.querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
    expect(tickDeadlines(root, 100500)).toBe(0);
  });
  it("a late-joining client past the deadline shows the zero text at once, never a negative figure", () => {
    const root = card(100000);
    tickDeadlines(root, 999999);
    expect(root.querySelector(".pf2edc-countdown-line").textContent).toBe("Time's up: counts as Decline");
    expect(root.textContent).not.toContain("-");
  });
  it("a zero outside a reaction card disables nothing else", () => {
    const root = document.createElement("div");
    root.innerHTML = `<button data-pf2edc-prompt-choice="x">X</button>${countdownHtml({ deadline: 5, label: "l", zeroLabel: "z" })}`;
    tickDeadlines(root, 10);
    expect(root.querySelector("button").disabled).toBe(false);
  });
  it.each(["", "abc", "NaN"])("a deadline attribute of %j is skipped without a throw or NaN text", (bad) => {
    const root = document.createElement("div");
    root.innerHTML = `<span data-pf2edc-deadline="${bad}"><span class="pf2edc-countdown">keep</span></span>`;
    expect(() => tickDeadlines(root, 1)).not.toThrow();
    expect(root.textContent).toBe("keep");
  });
  it("a missing attribute value is skipped", () => {
    const root = document.createElement("div");
    root.innerHTML = `<span data-pf2edc-deadline><span class="pf2edc-countdown">keep</span></span>`;
    tickDeadlines(root, 1);
    expect(root.textContent).toBe("keep");
  });
});

describe("startDeadlineTicker", () => {
  function clock(root) {
    let t = 0;
    const timers = [];
    const setIntervalFn = vi.fn((fn, ms) => { timers.push({ fn, ms }); return timers.length; });
    const clearIntervalFn = vi.fn();
    return { now: () => t, advance: (ms) => { t = ms; timers.forEach((x) => x.fn()); }, setIntervalFn, clearIntervalFn, timers, root };
  }
  it("called twice arms one interval (about 250 ms) and clears it after the last element expires", () => {
    const root = card(1000);
    const c = clock(root);
    const stop1 = startDeadlineTicker({ root, now: c.now, setInterval: c.setIntervalFn, clearInterval: c.clearIntervalFn });
    startDeadlineTicker({ root, now: c.now, setInterval: c.setIntervalFn, clearInterval: c.clearIntervalFn });
    expect(c.setIntervalFn).toHaveBeenCalledTimes(1);
    expect(c.timers[0].ms).toBe(250);
    c.advance(500);
    expect(figure(root)).toBe("0:01");
    expect(c.clearIntervalFn).not.toHaveBeenCalled();
    c.advance(1000);
    expect(c.clearIntervalFn).toHaveBeenCalledTimes(1);
    expect(typeof stop1).toBe("function");
  });
  it("stops once the element is removed from the page", () => {
    const root = card(100000);
    const c = clock(root);
    startDeadlineTicker({ root, now: c.now, setInterval: c.setIntervalFn, clearInterval: c.clearIntervalFn });
    root.innerHTML = "";
    c.advance(10);
    expect(c.clearIntervalFn).toHaveBeenCalledTimes(1);
  });
  it("the returned stop clears it and a later start arms a new one", () => {
    const root = card(100000);
    const c = clock(root);
    const stop = startDeadlineTicker({ root, now: c.now, setInterval: c.setIntervalFn, clearInterval: c.clearIntervalFn });
    stop();
    expect(c.clearIntervalFn).toHaveBeenCalledTimes(1);
    const again = startDeadlineTicker({ root, now: c.now, setInterval: c.setIntervalFn, clearInterval: c.clearIntervalFn });
    expect(c.setIntervalFn).toHaveBeenCalledTimes(2);
    again();
  });
});

describe("showCountdownBanner", () => {
  it("adds a fixed element with the countdown, starts the ticker, and the remover takes it away", () => {
    const doc = document.implementation.createHTMLDocument("t");
    let t = 0;
    const setIntervalFn = vi.fn(() => 7);
    const clearIntervalFn = vi.fn();
    const remove = showCountdownBanner({ deadline: 30000, label: "Time left", zeroLabel: "Time's up: rolled digitally", document: doc, now: () => t, setInterval: setIntervalFn, clearInterval: clearIntervalFn });
    const banner = doc.querySelector(".pf2edc-countdown-banner");
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain("0:30");
    expect(doc.body.contains(banner)).toBe(true);
    expect(setIntervalFn).toHaveBeenCalled();
    remove();
    expect(doc.querySelector(".pf2edc-countdown-banner")).toBeNull();
    remove();
  });
  it("shows nothing for a missing or non-finite deadline", () => {
    const doc = document.implementation.createHTMLDocument("t");
    expect(showCountdownBanner({ deadline: undefined, label: "l", zeroLabel: "z", document: doc })).toBeTypeOf("function");
    expect(showCountdownBanner({ deadline: "x", label: "l", zeroLabel: "z", document: doc })).toBeTypeOf("function");
    expect(doc.querySelector(".pf2edc-countdown-banner")).toBeNull();
  });
});

describe("the leaf imports nothing", () => {
  it("has no import lines", () => {
    expect(readFileSync("scripts/dialog-deadline.mjs", "utf8")).not.toMatch(/^\s*import[\s{]/m);
  });
});

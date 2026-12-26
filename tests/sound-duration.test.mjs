// #3857: the length of a sound sample, read from file metadata only.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { formatDuration, soundDuration, fillDurations, clearDurationCache } from "../scripts/sound-duration.mjs";

/** A stub Audio: each instance records itself; the test fires its events. */
function audioStub() {
  const made = [];
  class FakeAudio {
    constructor() {
      this.listeners = {};
      this.preload = "";
      this.duration = NaN;
      this.error = null;
      made.push(this);
    }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    set src(v) { this._src = v; }
    get src() { return this._src; }
    fire(type) { this.listeners[type]?.(); }
    load(duration) { this.duration = duration; this.fire("loadedmetadata"); }
  }
  return { FakeAudio, made };
}

beforeEach(() => clearDurationCache());
afterEach(() => vi.useRealTimers());

describe("formatDuration", () => {
  it("pins", () => {
    expect(formatDuration(0.4)).toBe("0:00.4");
    expect(formatDuration(3)).toBe("0:03");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(3600)).toBe("60:00");
    expect(formatDuration(NaN)).toBe("");
    expect(formatDuration(-1)).toBe("");
    expect(formatDuration(Infinity)).toBe("");
    expect(formatDuration(null)).toBe("");
  });
  it("rounds a length of one second or more to the nearest second", () => {
    expect(formatDuration(3.4)).toBe("0:03");
    expect(formatDuration(3.6)).toBe("0:04");
    expect(formatDuration(59.6)).toBe("1:00");
  });
  it("shows a decimal only under one second, and never as 0:01.0", () => {
    expect(formatDuration(0.04)).toBe("0:00.0");
    expect(formatDuration(0.96)).toBe("0:01");
  });
});

describe("soundDuration", () => {
  it("reads loadedmetadata with preload metadata and resolves the length", async () => {
    const { FakeAudio, made } = audioStub();
    const p = soundDuration("modules/fake-pack/a.ogg", { Audio: FakeAudio });
    expect(made[0].preload).toBe("metadata");
    made[0].load(2.5);
    expect(await p).toBe(2.5);
  });
  it("resolves null on error and on the timeout, and caches both", async () => {
    vi.useFakeTimers();
    const { FakeAudio, made } = audioStub();
    const e = soundDuration("modules/fake-pack/e.ogg", { Audio: FakeAudio });
    made[0].fire("error");
    expect(await e).toBeNull();
    const t = soundDuration("modules/fake-pack/t.ogg", { Audio: FakeAudio, timeoutMs: 5000 });
    await vi.advanceTimersByTimeAsync(5001);
    expect(await t).toBeNull();
    const before = made.length;
    expect(await soundDuration("modules/fake-pack/e.ogg", { Audio: FakeAudio })).toBeNull();
    expect(await soundDuration("modules/fake-pack/t.ogg", { Audio: FakeAudio })).toBeNull();
    expect(made.length).toBe(before);
  });
  it("Infinity and NaN resolve null", async () => {
    const { FakeAudio, made } = audioStub();
    const a = soundDuration("modules/fake-pack/inf.ogg", { Audio: FakeAudio });
    made[0].load(Infinity);
    expect(await a).toBeNull();
    const b = soundDuration("modules/fake-pack/nan.ogg", { Audio: FakeAudio });
    made[1].load(NaN);
    expect(await b).toBeNull();
  });
  it("one Audio per decoded path; an encoded and a decoded spelling share it", async () => {
    const { FakeAudio, made } = audioStub();
    const a = soundDuration("modules/fake-pack/a b.ogg", { Audio: FakeAudio });
    const b = soundDuration("modules/fake-pack/a%20b.ogg", { Audio: FakeAudio });
    expect(made).toHaveLength(1);
    made[0].load(1);
    expect(await a).toBe(1);
    expect(await b).toBe(1);
  });
  it("never throws: a missing Audio constructor or a throwing one resolves null", async () => {
    expect(await soundDuration("modules/fake-pack/x.ogg", { Audio: undefined })).toBeNull();
    expect(await soundDuration("modules/fake-pack/y.ogg", { Audio: class { constructor() { throw new Error("no"); } } })).toBeNull();
    expect(await soundDuration("", { Audio: class {} })).toBeNull();
  });
});

/** A root with `<small data-sound-path>` elements; the stub records writes. */
function rootOf(paths) {
  const els = paths.map((p) => ({ dataset: { soundPath: p }, textContent: "", isConnected: true }));
  return { els, querySelectorAll: () => els };
}

describe("fillDurations", () => {
  it("never has more than 6 loads in flight and fills every element", async () => {
    const { FakeAudio, made } = audioStub();
    const paths = Array.from({ length: 20 }, (_, i) => `modules/fake-pack/s${i}.ogg`);
    const root = rootOf(paths);
    const run = fillDurations(root, { limit: 6, deps: { Audio: FakeAudio } });
    let peak = 0;
    for (let spin = 0; spin < 200 && !root.els.every((e) => e.textContent); spin++) {
      await Promise.resolve();
      const pending = made.filter((m) => !m.done);
      peak = Math.max(peak, pending.length);
      for (const m of pending.slice(0, 1)) { m.done = true; m.load(65); }
    }
    await run;
    expect(peak).toBeLessThanOrEqual(6);
    expect(root.els.map((e) => e.textContent)).toEqual(paths.map(() => "1:05"));
  });
  it("a path in two lists loads once and fills both", async () => {
    const { FakeAudio, made } = audioStub();
    const root = rootOf(["modules/fake-pack/d.ogg", "modules/fake-pack/d.ogg"]);
    const run = fillDurations(root, { deps: { Audio: FakeAudio } });
    await Promise.resolve();
    made[0].load(3);
    await run;
    expect(made).toHaveLength(1);
    expect(root.els.map((e) => e.textContent)).toEqual(["0:03", "0:03"]);
  });
  it("an unknown length leaves the element empty; a disconnected element is not written", async () => {
    const { FakeAudio, made } = audioStub();
    const root = rootOf(["modules/fake-pack/u.ogg", "modules/fake-pack/v.ogg"]);
    root.els[1].isConnected = false;
    const run = fillDurations(root, { deps: { Audio: FakeAudio } });
    await Promise.resolve();
    made[0].fire("error");
    made[1]?.load(9);
    await run;
    expect(root.els.map((e) => e.textContent)).toEqual(["", ""]);
  });
  it("does nothing for a null root or one with no elements", async () => {
    await expect(fillDurations(null)).resolves.toBeUndefined();
    await expect(fillDurations(rootOf([]))).resolves.toBeUndefined();
  });
});

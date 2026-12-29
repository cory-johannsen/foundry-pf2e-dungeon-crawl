// #4195 Task 4: the pure audit (long, unknown, hit/miss overlaps), the CLI's exit codes over a made-up pack, the long marker and its lang key. Fake pack names only.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { auditPools } from "../tools/lib/sound-duration-audit.mjs";
import { fillDurations, clearDurationCache } from "../scripts/sound-duration.mjs";

const M = "modules/fake-pack";
const lengths = { [`${M}/long.ogg`]: 3.5, [`${M}/edge.ogg`]: 3, [`${M}/short.ogg`]: 1, [`${M}/shared.ogg`]: 1 };
const durationOf = (p) => (p in lengths ? lengths[p] : null);

describe("auditPools", () => {
  it("a 3.5 s file is long, exactly 3 s is not, a null length is unknown", () => {
    const r = auditPools({ slots: { strikeHitSlashing: [`${M}/long.ogg`, `${M}/edge.ogg`, `${M}/short.ogg`, `${M}/gone.ogg`] }, durationOf });
    expect(r.long).toEqual([{ slot: "strikeHitSlashing", path: `${M}/long.ogg`, seconds: 3.5, onlyChoice: false }]);
    expect(r.unknown).toEqual([{ slot: "strikeHitSlashing", path: `${M}/gone.ogg` }]);
    expect(r.overlaps).toEqual([]);
  });
  it("a long sole option is named as onlyChoice", () => {
    const r = auditPools({ slots: { strikeMiss: [`${M}/long.ogg`] }, durationOf });
    expect(r.long[0].onlyChoice).toBe(true);
  });
  it("a path under a hit slot and a miss slot (decoded compare) is an overlap", () => {
    const r = auditPools({ slots: { strikeHitPiercing: [`${M}/shared.ogg`], spellMissFire: [`${M}/shared.ogg`], reactionUsed: [`${M}/shared.ogg`] }, durationOf });
    expect(r.overlaps).toEqual([{ path: `${M}/shared.ogg`, hit: "strikeHitPiercing", miss: "spellMissFire" }]);
    const enc = auditPools({ slots: { strikeHitPiercing: [`${M}/a b.ogg`], strikeMiss: [`${M}/a%20b.ogg`] }, durationOf });
    expect(enc.overlaps).toHaveLength(1);
  });
  it("the limit is a parameter that defaults to 3 s", () => {
    expect(auditPools({ slots: { strikeMiss: [`${M}/short.ogg`] }, durationOf, limit: 0.5 }).long).toHaveLength(1);
    expect(auditPools({ slots: { strikeMiss: [`${M}/edge.ogg`] }, durationOf }).long).toEqual([]);
  });
});

describe("the CLI", () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "audit4195-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const wav = (seconds) => {
    const dataBytes = Math.round(88200 * seconds);
    const b = Buffer.alloc(44 + dataBytes);
    b.write("RIFF", 0, "latin1"); b.writeUInt32LE(36 + dataBytes, 4); b.write("WAVE", 8, "latin1"); b.write("fmt ", 12, "latin1");
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28);
    b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36, "latin1"); b.writeUInt32LE(dataBytes, 40);
    return b;
  };
  const pack = (files, map) => {
    mkdirSync(join(dir, "fake-pack", "s"), { recursive: true });
    for (const [n, sec] of Object.entries(files)) writeFileSync(join(dir, "fake-pack", "s", n), wav(sec));
    writeFileSync(join(dir, "fake-pack", "sound-map.json"), JSON.stringify(map));
  };
  const run = () => spawnSync(process.execPath, ["tools/audit-sound-durations.mjs", "--packs", dir, "--module", "fake-pack", "--map", join(dir, "fake-pack", "sound-map.json")], { encoding: "utf8" });
  it("exits 0 when every mapped sound is short, 1 and names slot and file when one is long", () => {
    pack({ "a.wav": 1, "b.wav": 1 }, { version: 1, slots: { strikeMiss: ["s/a.wav"], strikeHitSlashing: ["s/b.wav"] } });
    expect(run().status).toBe(0);
    rmSync(join(dir, "fake-pack"), { recursive: true });
    pack({ "a.wav": 1, "b.wav": 4 }, { version: 1, slots: { strikeMiss: ["s/a.wav"], strikeHitSlashing: ["s/b.wav"] } });
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/strikeHitSlashing/);
    expect(r.stdout).toMatch(/b\.wav/);
  });
  it("exits 1 for an unreadable length and for a hit/miss overlap", () => {
    pack({ "a.wav": 1 }, { version: 1, slots: { strikeMiss: ["s/a.wav", "s/missing.wav"] } });
    expect(run().status).toBe(1);
    rmSync(join(dir, "fake-pack"), { recursive: true });
    pack({ "a.wav": 1 }, { version: 1, slots: { strikeMiss: ["s/a.wav"], strikeHitSlashing: ["s/a.wav"] } });
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/hit.*strikeHitSlashing|strikeHitSlashing.*hit/i);
  });
  it("writes no file", () => {
    pack({ "a.wav": 1 }, { version: 1, slots: { strikeMiss: ["s/a.wav"] } });
    run();
    expect(readFileSync(join(dir, "fake-pack", "sound-map.json"), "utf8")).toContain("strikeMiss");
  });
});

describe("the long marker in fillDurations", () => {
  beforeEach(() => clearDurationCache());
  const el = (p) => {
    const classes = new Set();
    return { dataset: { soundPath: p }, textContent: "", isConnected: true, title: "", classList: { add: (c) => classes.add(c), has: (c) => classes.has(c) } };
  };
  const loaded = (secs) => class { constructor() { this.l = {}; } addEventListener(t, f) { this.l[t] = f; } set src(_v) { this.duration = secs; queueMicrotask(() => this.l.loadedmetadata?.()); } };
  const fill = async (secs) => {
    const e = el(`${M}/x${secs}.ogg`);
    await fillDurations({ querySelectorAll: () => [e] }, { deps: { Audio: loaded(secs) } });
    return e;
  };
  it("marks a length over 3 s, not 3 s, not 1 s, and keeps the text in every case", async () => {
    const long = await fill(3.5);
    expect(long.classList.has("pf2edc-sound-preview__long")).toBe(true);
    expect(long.textContent).toBe("0:04");
    expect((await fill(3)).classList.has("pf2edc-sound-preview__long")).toBe(false);
    expect((await fill(1)).classList.has("pf2edc-sound-preview__long")).toBe(false);
  });
  it("an unknown length gets no marker and no text", async () => {
    const e = el(`${M}/unknown.ogg`);
    await fillDurations({ querySelectorAll: () => [e] }, { deps: { Audio: class { addEventListener(t, f) { this.l = { [t]: f }; } set src(_v) { queueMicrotask(() => this.l.error?.()); } } } });
    expect(e.textContent).toBe("");
    expect(e.classList.has("pf2edc-sound-preview__long")).toBe(false);
  });
  it("an element without classList is still filled (the marker never throws)", async () => {
    const e = { dataset: { soundPath: `${M}/y.ogg` }, textContent: "", isConnected: true };
    await fillDurations({ querySelectorAll: () => [e] }, { deps: { Audio: loaded(5) } });
    expect(e.textContent).toBe("0:05");
  });
  it("the lang key exists and the CSS class has a rule", () => {
    expect(JSON.parse(readFileSync("lang/en.json", "utf8"))["PF2EDC.SoundPreview.Long"]).toMatch(/3/);
    expect(readFileSync("styles/dungeon.css", "utf8")).toContain(".pf2edc-sound-preview__long");
  });
});

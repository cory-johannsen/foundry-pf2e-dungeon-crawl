import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// #2642: `game.socket` does not exist while module.mjs is evaluated (before `init`), so a
// socket listener registered from a top-level call silently never registers. Every
// listener must be registered from a `Hooks.once("ready", ...)` handler.

const SCRIPTS = join(import.meta.dirname, "..", "scripts");
const files = readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs"));
const src = Object.fromEntries(files.map((f) => [f, readFileSync(join(SCRIPTS, f), "utf8")]));

// Registrations whose enclosing function has no ready-time caller in scripts/, with a reason.
const ALLOWLIST = {
  registerChoiceSocket: "player-choice.mjs: exported but never called from scripts/ at all (separate anomaly, out of #2642 scope)",
};

function socketRegistrations() {
  const out = [];
  for (const [file, text] of Object.entries(src)) {
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      if (!/(?:\bsocket\??\.(?:on|once)\??\.?\(|\.socket\.(?:on|once)\b)/.test(line)) return;
      let fn = null;
      for (let j = i; j >= 0; j--) {
        const m = lines[j].match(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)/);
        if (m) { fn = m[1]; break; }
      }
      out.push({ file, line: i + 1, fn });
    });
  }
  return out;
}

function offendingCalls(fn) {
  const bad = [];
  const re = new RegExp(`\\b${fn}\\b`);
  for (const [file, text] of Object.entries(src)) {
    text.split("\n").forEach((line, i) => {
      if (!re.test(line)) return;
      if (/^\s*(\/\/|\*|\/\*)/.test(line) || /^\s*import\b/.test(line) || /^\s*}?\s*from\b/.test(line)) return;
      if (new RegExp(`function\\s+${fn}\\b`).test(line)) return;
      if (/^\s+\w+,?\s*(\/\/.*)?$/.test(line)) return; // import-list member
      if (/Hooks\.once\(\s*["']ready["']/.test(line)) return; // ready-time
      if (/^\S/.test(line)) bad.push(`${file}:${i + 1}: ${line.trim()}`); // column-0 = top-level call
    });
  }
  return bad;
}

describe("socket listener registration timing (#2642)", () => {
  const regs = socketRegistrations();
  it("finds the known registrations", () => {
    expect(regs.length).toBeGreaterThanOrEqual(9);
    expect(regs.every((r) => r.fn)).toBe(true);
  });
  for (const r of regs) {
    it(`${r.file}:${r.fn} is not reachable from a top-level call`, () => {
      if (ALLOWLIST[r.fn]) return;
      expect(offendingCalls(r.fn)).toEqual([]);
    });
  }
});

function stubFoundry() {
  const hooks = { on: {}, once: {} };
  globalThis.Hooks = {
    on: (n, fn) => ((hooks.on[n] ??= []).push(fn), 1),
    once: (n, fn) => ((hooks.once[n] ??= []).push(fn), 1),
    callAll: () => {},
    call: () => {},
  };
  delete globalThis.game;
  globalThis.foundry = {
    applications: {
      api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (B) => B, DialogV2: class {} },
      apps: {}, ux: {}, sheets: {}, instances: new Map(),
    },
    utils: {}, data: { fields: {} }, documents: {},
  };
  return hooks;
}

describe("Flurry / Triangle Shot sockets through the real module.mjs load path (#2642)", () => {
  let hooks;
  beforeEach(() => { vi.resetModules(); hooks = stubFoundry(); });
  afterEach(() => {
    for (const k of ["Hooks", "game", "foundry"]) delete globalThis[k];
    vi.restoreAllMocks();
  });

  it("installs the stunning-blows and triangle-shot relay listeners at ready", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    await import("../scripts/module.mjs");
    const listeners = [];
    const emitted = [];
    globalThis.game = {
      user: { isGM: true },
      users: new Map(),
      combats: new Map(),
      socket: { on: (ch, fn) => listeners.push({ ch, fn }), emit: (...a) => emitted.push(a) },
    };
    for (const fn of hooks.once.ready ?? []) {
      try { await fn(); } catch { /* other ready handlers need a fuller world */ }
    }
    const mine = listeners.filter((l) => l.ch === "module.pf2e-dungeon-crawl");
    // A relay message must hit a listener that looks up the combat (fake world records the lookup).
    const looked = [];
    globalThis.game.combats = { get: (id) => (looked.push(id), undefined) };
    const send = (type) => {
      for (const l of mine) { try { l.fn({ type, combatId: `c-${type}`, monkId: "m", targetId: "t" }, "u1"); } catch { /* ignore */ } }
    };
    send("stunningBlowsRelay");
    send("triangleShotBleedRelay");
    expect(looked).toContain("c-stunningBlowsRelay");
    expect(looked).toContain("c-triangleShotBleedRelay");
  }, 60_000);
});

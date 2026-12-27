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
  registerChoiceSocket: "player-choice.mjs: registered by the sibling module deck-of-many-more-things 0.74.0 (its module.mjs, Hooks.once(\"ready\", registerChoiceSocket)); never called here on purpose (#2644)",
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

// #2728 PR 5: the ONE predicate that exempts a line, a single-line `export { a, b } from "<module>"` re-export (it names a function, it does not call it).
const REEXPORT_LIST = /^export\s*\{[^}]*\}\s*from\b/;
describe("the re-export exemption is narrow (#2728 PR 5)", () => {
  it("exempts only a column-0 one-line export-from list", () => {
    expect(REEXPORT_LIST.test('export { registerTriggerRuneWiring, setOwnEventDeps } from "./combat-spell-executors.mjs";')).toBe(true);
    for (const l of [
      "registerTriggerRuneWiring(args);",
      "export const x = registerTriggerRuneWiring(args);",
      "  export { registerTriggerRuneWiring } from \"./x.mjs\";",
      "export { registerTriggerRuneWiring };",
      "registerTriggerRuneWiring({ a }); // export { a } from \"./x.mjs\"",
    ]) expect(REEXPORT_LIST.test(l), l).toBe(false);
  });
});

function offendingCalls(fn) {
  const bad = [];
  const re = new RegExp(`\\b${fn}\\b`);
  for (const [file, text] of Object.entries(src)) {
    text.split("\n").forEach((line, i) => {
      if (!re.test(line)) return;
      if (/^\s*(\/\/|\*|\/\*)/.test(line) || /^\s*import\b/.test(line) || /^\s*}?\s*from\b/.test(line)) return;
      if (new RegExp(`function\\s+${fn}\\b`).test(line)) return;
      if (/^\s+\w+,?\s*(\/\/.*)?$/.test(line)) return; // import-list member
      if (REEXPORT_LIST.test(line)) return; // #2728 PR 5: a one-line `export { a, b } from` re-export is a list, not a call
      if (/Hooks\.once\(\s*["']ready["']/.test(line)) return; // ready-time
      if (/^\S/.test(line)) bad.push(`${file}:${i + 1}: ${line.trim()}`); // column-0 = top-level call
    });
  }
  return bad;
}

/** #2644: every exported `register*Socket` has a caller somewhere in scripts/ or a reasoned allowlist entry; every allowlist key is still exported. Pure. */
export function checkSocketExports(srcMap, allowlist) {
  const exported = new Set();
  for (const text of Object.values(srcMap)) for (const m of text.matchAll(/^export\s+(?:async\s+)?function\s+(register\w*Socket)\b/gm)) exported.add(m[1]);
  const isCall = (name, line) => {
    if (!new RegExp(`\\b${name}\\b`).test(line)) return false;
    if (/^\s*(\/\/|\*|\/\*)/.test(line) || /^\s*import\b/.test(line) || /^\s*}?\s*from\b/.test(line)) return false;
    if (new RegExp(`function\\s+${name}\\b`).test(line)) return false;
    if (/^\s+\w+,?\s*(\/\/.*)?$/.test(line)) return false; // import/export-list member
    return true;
  };
  const called = (name) => Object.values(srcMap).some((text) => text.split("\n").some((line) => isCall(name, line)));
  const unregistered = [...exported].filter((n) => !called(n) && !(n in allowlist)).sort();
  const emptyReason = Object.keys(allowlist).filter((n) => typeof allowlist[n] !== "string" || !allowlist[n].trim()).sort();
  const stale = Object.keys(allowlist).filter((n) => !exported.has(n)).sort();
  return { unregistered, emptyReason, stale };
}

describe("exported register*Socket functions (#2644)", () => {
  const one = (extra = "") => ({ "a.mjs": `export function registerXSocket() {}\n${extra}`, "b.mjs": "const q = 1;\n" });
  it("an exported register*Socket with no caller and no allowlist entry is named", () => {
    expect(checkSocketExports(one(), {}).unregistered).toEqual(["registerXSocket"]);
  });
  it("a reasoned allowlist entry clears it; an empty reason is named", () => {
    expect(checkSocketExports(one(), { registerXSocket: "owned by a sibling module" })).toEqual({ unregistered: [], emptyReason: [], stale: [] });
    expect(checkSocketExports(one(), { registerXSocket: "" }).emptyReason).toEqual(["registerXSocket"]);
  });
  it("an allowlist key that is no longer exported is stale", () => {
    expect(checkSocketExports({ "a.mjs": "const x = 1;\n" }, { registerGoneSocket: "reason" }).stale).toEqual(["registerGoneSocket"]);
  });
  it("a real call counts; a comment, an import and a list member do not", () => {
    expect(checkSocketExports(one('Hooks.once("ready", registerXSocket);\n'), {}).unregistered).toEqual([]);
    const notCalls = { "a.mjs": "export function registerXSocket() {}\n", "b.mjs": 'import { registerXSocket } from "./a.mjs";\n// registerXSocket()\nexport {\n  registerXSocket,\n};\n' };
    expect(checkSocketExports(notCalls, {}).unregistered).toEqual(["registerXSocket"]);
  });
  it("the real tree: every exported register*Socket has a caller or a reasoned entry, and no entry is stale", () => {
    expect(checkSocketExports(src, ALLOWLIST)).toEqual({ unregistered: [], emptyReason: [], stale: [] });
  });
});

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

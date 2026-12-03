// #1117: table-driven Mythic Point gain triggers. The one seeded entry,
// avenger-of-envy ("The first time each day you critically fail a skill check
// or saving throw, you gain 1 Mythic Point."), is checked against the real
// pf2e 8.5.0 feat text pinned in tests/fixtures/mythic-point-gain-text.json.
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { loadGainTable, evaluateGain, handleOutcomeMessage, registerMythicGainHooks, resetMythicRefunds, resetGainWindows } from "../scripts/mythic-points.mjs";

const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const RAW = load("data/mythic-point-gains.json");
const TEXT = load("tests/fixtures/mythic-point-gain-text.json");
const ajv = new Ajv({ allErrors: true, strict: false });

const plain = (html) => html.replace(/<[^>]*>/g, " ").replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1").replace(/\s+/g, " ").trim();

describe("reviewed gain table (#1117)", () => {
  it("validates against its schema", () => {
    const v = ajv.compile(load("data/schema/mythic-point-gains.schema.json"));
    expect(v(RAW), JSON.stringify(v.errors)).toBe(true);
  });

  it("seeds only avenger-of-envy, and its sourceText is a sentence of the real feat text", () => {
    expect(RAW.entries.map((e) => e.slug)).toEqual(["avenger-of-envy"]);
    const [entry] = RAW.entries;
    expect(plain(TEXT[entry.slug].description)).toContain(entry.sourceText);
    expect(entry).toMatchObject({ trigger: "firstCritFailPerDay", amount: 1, kind: "check|save" });
    expect(TEXT[entry.slug].traits).toContain("mythic");
  });
});

describe("loadGainTable", () => {
  it("returns the validated entries", () => {
    expect(loadGainTable(RAW)).toEqual(RAW.entries);
  });
  it.each([
    ["no entries array", { version: 1 }],
    ["an unknown trigger", { entries: [{ slug: "x", trigger: "everyRound", amount: 1, kind: "save" }] }],
    ["a zero amount", { entries: [{ slug: "x", trigger: "firstCritFailPerDay", amount: 0, kind: "save" }] }],
    ["a non-integer amount", { entries: [{ slug: "x", trigger: "firstCritFailPerDay", amount: 1.5, kind: "save" }] }],
    ["a missing slug", { entries: [{ trigger: "firstCritFailPerDay", amount: 1, kind: "save" }] }],
    ["an unknown kind", { entries: [{ slug: "x", trigger: "firstCritFailPerDay", amount: 1, kind: "attack" }] }],
    ["a duplicate slug", { entries: [1, 2].map(() => ({ slug: "x", trigger: "firstCritFailPerDay", amount: 1, kind: "save" })) }],
    ["a non-object entry", { entries: ["x"] }],
  ])("rejects %s", (_label, raw) => {
    expect(() => loadGainTable(raw)).toThrow();
  });
});

function actor({ value = 1, max = 3, feats = ["avenger-of-envy"], type = "character", used = null } = {}) {
  const flags = { mythicGainUsed: used };
  const a = {
    id: "a1",
    type,
    system: { resources: { mythicPoints: { value, max } } },
    itemTypes: { feat: feats.map((slug) => ({ slug, type: "feat" })), action: [] },
    update: vi.fn(async (patch) => {
      a.system.resources.mythicPoints.value = patch["system.resources.mythicPoints.value"];
    }),
    getFlag: vi.fn((_m, key) => flags[key] ?? null),
    setFlag: vi.fn(async (_m, key, value) => {
      flags[key] = value;
    }),
    flags,
  };
  return a;
}
const msg = (over = {}) => ({ id: "m1", flags: { pf2e: { context: { type: "saving-throw", outcome: "criticalFailure", isReroll: false, ...over } } } });
const TABLE = loadGainTable(RAW);

describe("evaluateGain", () => {
  it("a critical failure on a save or skill check by an actor with the feat, window unused: 1 point", () => {
    expect(evaluateGain({ actor: actor(), message: msg(), table: TABLE, now: 100 })).toEqual({ slug: "avenger-of-envy", amount: 1 });
    expect(evaluateGain({ actor: actor(), message: msg({ type: "skill-check" }), table: TABLE, now: 100 })).toEqual({ slug: "avenger-of-envy", amount: 1 });
  });
  it("ignores other degrees, other roll kinds, rerolls' absence is fine", () => {
    for (const outcome of ["failure", "success", "criticalSuccess", null]) {
      expect(evaluateGain({ actor: actor(), message: msg({ outcome }), table: TABLE, now: 1 })).toBeNull();
    }
    for (const type of ["attack-roll", "perception-check", "flat-check", "initiative"]) {
      expect(evaluateGain({ actor: actor(), message: msg({ type }), table: TABLE, now: 1 })).toBeNull();
    }
  });
  it("ignores an actor without the feat, a non-character, a non-mythic character, and an unknown slug", () => {
    expect(evaluateGain({ actor: actor({ feats: [] }), message: msg(), table: TABLE, now: 1 })).toBeNull();
    expect(evaluateGain({ actor: actor({ feats: ["avenger-of-greed"] }), message: msg(), table: TABLE, now: 1 })).toBeNull();
    expect(evaluateGain({ actor: actor({ type: "npc" }), message: msg(), table: TABLE, now: 1 })).toBeNull();
    expect(evaluateGain({ actor: actor({ max: 0, value: 0 }), message: msg(), table: TABLE, now: 1 })).toBeNull();
  });
  it("is null once the day's window is used", () => {
    expect(evaluateGain({ actor: actor({ used: { "avenger-of-envy": 50 } }), message: msg(), table: TABLE, now: 100 })).toBeNull();
  });
  it("is null for a missing message, actor or empty table", () => {
    expect(evaluateGain({ actor: null, message: msg(), table: TABLE, now: 1 })).toBeNull();
    expect(evaluateGain({ actor: actor(), message: null, table: TABLE, now: 1 })).toBeNull();
    expect(evaluateGain({ actor: actor(), message: msg(), table: [], now: 1 })).toBeNull();
  });
});

describe("handleOutcomeMessage", () => {
  const deps = (a, over = {}) => ({
    table: TABLE,
    actorOf: () => a,
    isAiActor: () => true,
    isActiveGm: () => true,
    now: () => 777,
    onGain: vi.fn(),
    ...over,
  });
  beforeEach(() => {
    resetMythicRefunds();
    resetGainWindows();
  });

  it("grants one point, records the window, and reports the gain", async () => {
    const a = actor({ value: 1 });
    const d = deps(a);
    await handleOutcomeMessage(msg(), d);
    expect(a.system.resources.mythicPoints.value).toBe(2);
    expect(a.setFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "mythicGainUsed", { "avenger-of-envy": 777 });
    expect(d.onGain).toHaveBeenCalledWith(expect.objectContaining({ actor: a, slug: "avenger-of-envy", before: 1, after: 2 }));
  });

  it("a second critical failure the same day does not grant again; the rest flag re-opens the window", async () => {
    const a = actor({ value: 0 });
    await handleOutcomeMessage(msg(), deps(a));
    await handleOutcomeMessage({ ...msg(), id: "m2" }, deps(a));
    expect(a.system.resources.mythicPoints.value).toBe(1);
    a.flags.mythicGainUsed = null; // the rest flow clears it
    resetGainWindows(); // (in-memory reservation is cleared with the flag by the rest flow)
    await handleOutcomeMessage({ ...msg(), id: "m3" }, deps(a));
    expect(a.system.resources.mythicPoints.value).toBe(2);
  });

  it("two simultaneous messages grant once", async () => {
    const a = actor({ value: 0 });
    await Promise.all([handleOutcomeMessage(msg(), deps(a)), handleOutcomeMessage({ ...msg(), id: "m2" }, deps(a))]);
    expect(a.system.resources.mythicPoints.value).toBe(1);
  });

  it("clamps at max but still uses up the window", async () => {
    const a = actor({ value: 3 });
    await handleOutcomeMessage(msg(), deps(a));
    expect(a.system.resources.mythicPoints.value).toBe(3);
    expect(a.setFlag).toHaveBeenCalled();
  });

  it("only the active GM acts, only for AI-controlled actors", async () => {
    const a = actor({ value: 0 });
    await handleOutcomeMessage(msg(), deps(a, { isActiveGm: () => false }));
    await handleOutcomeMessage(msg(), deps(a, { isAiActor: () => false }));
    expect(a.system.resources.mythicPoints.value).toBe(0);
  });

  it("ignores messages that are not checks or have no actor", async () => {
    const a = actor({ value: 0 });
    await handleOutcomeMessage({ id: "x", flags: {} }, deps(a));
    await handleOutcomeMessage(msg(), deps(a, { actorOf: () => null }));
    expect(a.system.resources.mythicPoints.value).toBe(0);
  });

  it("never throws, and a failed write leaves the window open for the next failure", async () => {
    const a = actor({ value: 0 });
    a.update.mockRejectedValueOnce(new Error("write failed"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handleOutcomeMessage(msg(), deps(a))).resolves.toBeUndefined();
    expect(a.setFlag).not.toHaveBeenCalled();
    await handleOutcomeMessage({ ...msg(), id: "m2" }, deps(a));
    expect(a.system.resources.mythicPoints.value).toBe(1);
    err.mockRestore();
    await expect(handleOutcomeMessage(msg(), { table: TABLE, actorOf: () => { throw new Error("boom"); } })).resolves.toBeUndefined();
  });

  it("an empty/unloaded table does nothing", async () => {
    const a = actor({ value: 0 });
    await handleOutcomeMessage(msg(), deps(a, { table: [] }));
    expect(a.system.resources.mythicPoints.value).toBe(0);
  });
});

describe("registerMythicGainHooks", () => {
  function setup({ isGM = true, fetchOk = true, ai = true, activeGm = true } = {}) {
    const recordEvent = vi.fn(async () => {});
    const handlers = { once: {}, on: {} };
    const hooks = {
      once: (name, fn) => (handlers.once[name] = fn),
      on: (name, fn) => (handlers.on[name] = fn),
    };
    const a = actor({ value: 0 });
    const g = {
      fetch: vi.fn(async () => {
        if (!fetchOk) throw new Error("404");
        return { json: async () => RAW };
      }),
      game: {
        user: { isGM },
        users: { activeGM: { isSelf: activeGm } },
        time: { worldTime: 4242 },
        actors: { get: () => a },
        combat: { combatants: [{ actor: a, getFlag: (_m, k) => (k === "agentControlled" ? ai : undefined) }] },
      },
    };
    registerMythicGainHooks(hooks, { g, recordEvent });
    return { handlers, a, g, recordEvent };
  }
  beforeEach(() => {
    resetMythicRefunds();
    resetGainWindows();
  });

  it("loads the table at ready on the GM client, then grants through createChatMessage", async () => {
    const { handlers, a, g } = setup();
    await handlers.once.ready();
    expect(g.fetch).toHaveBeenCalledWith("modules/pf2e-dungeon-crawl/data/mythic-point-gains.json");
    await handlers.on.createChatMessage({ ...msg(), speaker: { actor: "a1" } });
    expect(a.system.resources.mythicPoints.value).toBe(1);
    expect(a.setFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "mythicGainUsed", { "avenger-of-envy": 4242 });
  });

  it("records the gain in the AI history against the actor's combatant", async () => {
    const { handlers, a, g, recordEvent } = setup();
    await handlers.once.ready();
    await handlers.on.createChatMessage({ ...msg(), speaker: { actor: "a1" } });
    expect(recordEvent).toHaveBeenCalledTimes(1);
    const [combat, combatant, event] = recordEvent.mock.calls[0];
    expect(combat).toBe(g.game.combat);
    expect(combatant.actor).toBe(a);
    expect(event).toMatchObject({ kind: "gain", spent: -1, before: 0, after: 1 });
    expect(event.summary).toBe("Avenger Of Envy");
  });

  it("a failing history write never undoes the gain", async () => {
    const { handlers, a, recordEvent } = setup();
    recordEvent.mockRejectedValue(new Error("log failed"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await handlers.once.ready();
    await handlers.on.createChatMessage({ ...msg(), speaker: { actor: "a1" } });
    err.mockRestore();
    expect(a.system.resources.mythicPoints.value).toBe(1);
  });

  it("does nothing before the table loads, on a player client, for a non-AI actor, or when not the active GM", async () => {
    let r = setup();
    await r.handlers.on.createChatMessage(msg());
    expect(r.a.system.resources.mythicPoints.value).toBe(0);
    r = setup({ isGM: false });
    await r.handlers.once.ready();
    expect(r.g.fetch).not.toHaveBeenCalled();
    r = setup({ ai: false });
    await r.handlers.once.ready();
    await r.handlers.on.createChatMessage(msg());
    expect(r.a.system.resources.mythicPoints.value).toBe(0);
    r = setup({ activeGm: false });
    await r.handlers.once.ready();
    await r.handlers.on.createChatMessage(msg());
    expect(r.a.system.resources.mythicPoints.value).toBe(0);
  });

  it("a table that cannot be loaded turns gains off with a warning, never throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { handlers, a } = setup({ fetchOk: false });
    await expect(handlers.once.ready()).resolves.toBeUndefined();
    await handlers.on.createChatMessage(msg());
    expect(a.system.resources.mythicPoints.value).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  chariotRebuildAvailable,
  runChariotRebuild,
  handleChariotRebuildHud,
} from "../scripts/dungeon-combat.mjs";
import { CHARIOT_DESTROYED_FLAG } from "../scripts/ostovite-chariot.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/ostovite-chariot.json");
const fixture = load("tests/fixtures/ostovite-monster-core-2.json");
const itemFx = (name) => fixture.items.find((i) => i.name === name);

function makeActor({ destroyed = true, combatStarted = null, deleteFails = false, name = "Ostovite", id = "a1" } = {}) {
  const mk = (iid, nm, type = "action") => ({
    id: iid,
    name: nm,
    type,
    slug: nm.toLowerCase().replace(/\s+/g, "-"),
    system: { description: { value: itemFx(nm)?.system.description.value ?? "" }, rules: structuredClone(itemFx(nm)?.system.rules ?? []) },
    getFlag: () => undefined,
    update: async () => {},
  });
  const items = [mk("chariot", "Bone Chariot"), mk("mand", "Mandibles", "melee"), mk("spike", "Bone Spike", "melee")];
  const flags = destroyed ? { [CHARIOT_DESTROYED_FLAG]: { round: 1 } } : {};
  const actor = {
    id,
    name,
    items,
    getFlag: (_m, k) => flags[k],
    unsetFlag: async (_m, k) => {
      delete flags[k];
    },
    deleteEmbeddedDocuments: async () => {
      if (deleteFails) throw new Error("nope");
    },
    toggleRollOption: async (_d, _o, _i, v) => v,
    combatant: combatStarted === null ? null : { combat: { started: combatStarted } },
  };
  return actor;
}

const makeDeps = () => {
  const s = { chat: [], whisper: [], warn: [] };
  return {
    s,
    deps: { table, postChat: async (h) => s.chat.push(h), whisperGM: async (h) => s.whisper.push(h), notifyWarn: (m) => s.warn.push(m) },
  };
};

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s) } };
  delete globalThis.game;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("chariotRebuildAvailable", () => {
  it("is true for a destroyed ostovite and a GM", () => {
    expect(chariotRebuildAvailable({ actor: makeActor(), isGM: true, table })).toBe(true);
    expect(chariotRebuildAvailable({ actor: makeActor({ combatStarted: false }), isGM: true, table })).toBe(true);
  });
  it("is false for intact, non-ostovite, players, and a started combat", () => {
    expect(chariotRebuildAvailable({ actor: makeActor({ destroyed: false }), isGM: true, table })).toBe(false);
    const goblin = makeActor();
    goblin.items.length = 0;
    expect(chariotRebuildAvailable({ actor: goblin, isGM: true, table })).toBe(false);
    expect(chariotRebuildAvailable({ actor: makeActor(), isGM: false, table })).toBe(false);
    expect(chariotRebuildAvailable({ actor: makeActor({ combatStarted: true }), isGM: true, table })).toBe(false);
  });
});

describe("runChariotRebuild", () => {
  it("makes no writes when the GM declines", async () => {
    const actor = makeActor();
    const toggle = vi.spyOn(actor, "toggleRollOption");
    const advanceClock = vi.fn();
    const { deps } = makeDeps();
    const r = await runChariotRebuild({ actor, token: null, confirm: async () => ({ ok: false, advance: true }), advanceClock, deps });
    expect(r).toEqual({ rebuilt: false, advanced: false });
    expect(toggle).not.toHaveBeenCalled();
    expect(advanceClock).not.toHaveBeenCalled();
  });
  it("advances the clock 600 s exactly once after a completed rebuild", async () => {
    const advanceClock = vi.fn();
    const { deps } = makeDeps();
    const r = await runChariotRebuild({ actor: makeActor(), token: null, confirm: async () => ({ ok: true, advance: true }), advanceClock, deps });
    expect(r).toEqual({ rebuilt: true, advanced: true });
    expect(advanceClock).toHaveBeenCalledTimes(1);
    expect(advanceClock).toHaveBeenCalledWith(600);
  });
  it("never advances the clock when the box is unchecked", async () => {
    const advanceClock = vi.fn();
    const { deps } = makeDeps();
    const r = await runChariotRebuild({ actor: makeActor(), token: null, confirm: async () => ({ ok: true, advance: false }), advanceClock, deps });
    expect(r).toEqual({ rebuilt: true, advanced: false });
    expect(advanceClock).not.toHaveBeenCalled();
  });
  it("still reports rebuilt when the clock advance throws", async () => {
    const advanceClock = vi.fn(() => {
      throw new Error("clock");
    });
    const { deps } = makeDeps();
    const r = await runChariotRebuild({ actor: makeActor(), token: null, confirm: async () => ({ ok: true, advance: true }), advanceClock, deps });
    expect(r).toEqual({ rebuilt: true, advanced: false });
  });
  it("warns and skips the clock when a step failed", async () => {
    const advanceClock = vi.fn();
    const { deps, s } = makeDeps();
    const actor = makeActor({ deleteFails: true });
    actor.items.push({ id: "eff", name: "Eff", system: { slug: "pf2edc-chariot-destroyed" } });
    const r = await runChariotRebuild({ actor, token: null, confirm: async () => ({ ok: true, advance: true }), advanceClock, deps });
    expect(r).toEqual({ rebuilt: false, advanced: false });
    expect(advanceClock).not.toHaveBeenCalled();
    expect(s.warn).toHaveLength(1);
  });
});

function fakeHud() {
  const children = [];
  const col = {
    append(el) {
      children.push(el);
    },
  };
  const root = {
    querySelector(sel) {
      if (sel === ".col.right") return col;
      if (sel === 'button[data-action="pf2edc-rebuild-chariot"]') return children[0] ?? null;
      return null;
    },
  };
  return { root, children };
}

describe("handleChariotRebuildHud", () => {
  const makeButtonDoc = () => {
    globalThis.document = {
      createElement: () => {
        const el = { dataset: {}, listeners: {}, attrs: {}, remove() { el.removed = true; }, addEventListener(t, f) { el.listeners[t] = f; }, setAttribute(k, v) { el.attrs[k] = v; } };
        return el;
      },
    };
  };
  beforeEach(makeButtonDoc);

  it("appends one button for an available actor and replaces a stale one", () => {
    globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => k } };
    const { root, children } = fakeHud();
    const app = { object: { document: { actor: makeActor() } } };
    const run = vi.fn();
    handleChariotRebuildHud(app, root, { tables: { table }, run });
    expect(children).toHaveLength(1);
    const first = children[0];
    handleChariotRebuildHud(app, root, { tables: { table }, run });
    expect(first.removed).toBe(true);
    expect(children).toHaveLength(2);
    children[1].listeners.click({ preventDefault() {} });
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("adds none for a player or an intact actor", () => {
    globalThis.game = { user: { isGM: false }, i18n: { localize: (k) => k } };
    const a = fakeHud();
    handleChariotRebuildHud({ object: { document: { actor: makeActor() } } }, a.root, { tables: { table }, run: vi.fn() });
    expect(a.children).toHaveLength(0);
    globalThis.game.user.isGM = true;
    const b = fakeHud();
    handleChariotRebuildHud({ object: { document: { actor: makeActor({ destroyed: false }) } } }, b.root, { tables: { table }, run: vi.fn() });
    expect(b.children).toHaveLength(0);
  });
  it("does nothing, and warms the cache, when the tables are not cached", () => {
    globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => k } };
    const { root, children } = fakeHud();
    const warm = vi.fn();
    handleChariotRebuildHud({ object: { document: { actor: makeActor() } } }, root, { tables: null, warm, run: vi.fn() });
    expect(children).toHaveLength(0);
    expect(warm).toHaveBeenCalledTimes(1);
  });
});

describe("lang keys", () => {
  it("defines every rebuild key", () => {
    const lang = load("lang/en.json");
    for (const k of ["RebuildButton", "RebuildTitle", "RebuildPrompt", "RebuildAdvance", "ChariotRebuilt", "ChariotRebuiltGm", "RebuildFailed"]) {
      expect(lang[`PF2EDC.Ostovite.${k}`], k).toBeTruthy();
    }
  });
});

// #3859: the Blindheim's Spotlight entry check reads where the mover WILL be. v14 fires updateToken once when a move starts and the token DOCUMENT
// keeps the old square until the animation lands (token-destination.mjs, #2586, #3178), so the destination is only in the payload. Live payload
// shape (#2586 capture): `{ x, _movementHistory: [{x, y, action, movementId}], _id }`, unchanged axes absent, document x/y plain pixels.
// The same real handler, items and fixtures as dungeon-combat-blindheim-light.test.mjs; the only difference is that the document is NOT moved.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setBlindheimTable, registerBlindheimLightHook } from "../scripts/blindheim-light.mjs";
import { setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { setGatedTable } from "../scripts/npc-gated-self.mjs";
import { clearArrivals, noteArrival } from "../scripts/token-destination.mjs";
import { blindSetup, pick, MODULE_ID } from "./helpers/blindheim-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = {
  "npc-blindheim-light": load("data/npc-blindheim-light.json"),
  "npc-ally-single-effects": load("data/npc-ally-single-effects.json"),
  "npc-gated-self-abilities": load("data/npc-gated-self-abilities.json"),
};
let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
const reset = () => { setBlindheimTable(null); setAllySingleTable(null); setGatedTable(null); clearArrivals(); };
beforeEach(reset);
afterEach(() => { reset(); vi.restoreAllMocks(); });

const lit = (extra = {}) => ({ [MODULE_ID]: { blindheimLight: { on: true, restoreLight: { dim: 0, bright: 0 }, immune: {}, ...extra } } });
const rolledIds = (s) => s.rolls.map((r) => r.id);
const payload = (id, x) => ({ x, _movementHistory: [{ x: 0, y: 0, action: "walk" }, { x, y: 0, action: "walk", movementId: "m1" }], _id: id });

describe.each([["plain", false], ["live", true]])("the entry check reads the destination, the document still holds the old square (%s shape)", (_n, live) => {
  function handlerFor() {
    const registered = [];
    registerBlindheimLightHook({ on: (name, fn) => { registered.push([name, fn]); return 1; } }, api.BLINDHEIM_CORE);
    return registered[0][1];
  }
  const litSetup = (over = {}) => blindSetup({ live, flags: lit(), light: { bright: 30, dim: 60 }, creatures: [{ id: "walker", gx: 9, disposition: 1 }], ...over });

  it("a creature whose payload destination is within 30 ft rolls although its document is still 9 squares away", async () => {
    const s = litSetup();
    const walker = s.byId.walker.token;
    await handlerFor()(walker, payload(walker.id, 5 * 100), {}, "u1");
    expect(walker.x).toBe(9 * 100);
    expect(rolledIds(s)).toEqual(["walker"]);
  });
  it("a creature whose payload destination is outside 30 ft does not roll although its document is still within the light", async () => {
    const s = litSetup({ creatures: [{ id: "walker", gx: 3, disposition: 1 }] });
    const walker = s.byId.walker.token;
    await handlerFor()(walker, payload(walker.id, 9 * 100), {}, "u1");
    expect(walker.x).toBe(3 * 100);
    expect(s.rolls).toEqual([]);
  });
  it("the blindheim moving: the creature its destination now covers rolls although its document still holds the old square", async () => {
    const s = litSetup({ creatures: [{ id: "near", gx: 7 }, { id: "far", gx: 11 }] });
    await handlerFor()(s.token, payload(s.token.id, 3 * 100), {}, "u1");
    expect(s.token.x).toBe(0);
    expect(rolledIds(s)).toEqual(["near"]);
  });
  // Added AFTER the fix, when the mutation check showed `positionOf(c.token)` in the sweep was unpinned.
  it("the blindheim moving: a creature that is itself mid-move (its destination noted) is judged at its destination", async () => {
    const s = litSetup({ creatures: [{ id: "near", gx: 11 }] });
    const near = s.byId.near.token;
    noteArrival(near, payload(near.id, 7 * 100));
    await handlerFor()(s.token, payload(s.token.id, 3 * 100), {}, "u1");
    expect(near.x).toBe(11 * 100);
    expect(rolledIds(s)).toEqual(["near"]);
  });
});

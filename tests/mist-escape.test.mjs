// #2127: the pure rules of the Count of Petals' Mist Escape, against the real 8.7.2 items (tests/fixtures/mist-escape-real.json).
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  MIST_ESCAPE_SECONDS, findCoffin, hasArrived, mistEscapeExpired, buildMistEscapeRecord, mistEscapeOffer, isMistEscapeActive, mistEscapeCandidates,
} from "../scripts/mist-escape.mjs";
import { validateTriggerTable, matchTriggerEntry } from "../scripts/npc-trigger-abilities.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/mist-escape-real.json");
const TABLE = validateTriggerTable(load("data/npc-trigger-abilities.json"));
const MODULE = "pf2e-dungeon-crawl";
const G = 100;

const realItem = (name) => ({ ...structuredClone(REAL.items[name]), id: REAL.items[name]._id });
const tok = (id, gx, gy, { name = id, flag = false, w = 1, h = 1 } = {}) => ({
  id, name, x: gx * G, y: gy * G, width: w, height: h,
  flags: flag ? { [MODULE]: { coffin: true } } : {},
  getFlag: (m, k) => (m === MODULE && flag && k === "coffin" ? true : undefined),
});
const scene = (tokens) => ({ grid: { size: G, distance: 5 }, tokens: { contents: tokens, get: (id) => tokens.find((t) => t.id === id) } });
const count = (gx = 0, gy = 0) => tok("count", gx, gy, { name: "The Count of Petals" });

describe("the reviewed table entry (#2127)", () => {
  it("is valid, pinned to the real Mist Escape text, and matches the real item only", () => {
    expect(TABLE.problems).toEqual([]);
    const entry = TABLE.entries.find((e) => e.key === "mist-escape|count-of-petals");
    expect(entry).toMatchObject({ name: "Mist Escape", descriptionHash: "19cad6fab0d3ef", trigger: "reducedToZero" });
    expect(descriptionHash(REAL.items["Mist Escape"].system.description.value)).toBe(entry.descriptionHash);
    expect(matchTriggerEntry(TABLE.entries, realItem("Mist Escape"))?.key).toBe(entry.key);
    const drifted = realItem("Mist Escape");
    drifted.system.description.value += "x";
    expect(matchTriggerEntry(TABLE.entries, drifted)).toBeNull();
  });
});

describe("findCoffin (#2127)", () => {
  it("finds a token named coffin, any case, and never the Count's own token", () => {
    const s = scene([count(0, 0), tok("c1", 5, 0, { name: "Stone COFFIN" })]);
    expect(findCoffin(s, s.tokens.contents[0], G)?.id).toBe("c1");
    const own = scene([tok("count", 0, 0, { name: "Coffin Count" })]);
    expect(findCoffin(own, own.tokens.contents[0], G)).toBeNull();
  });
  it("a flagged token beats a nearer name match; two flagged: the nearest", () => {
    const s = scene([count(), tok("near", 1, 0, { name: "Coffin" }), tok("far", 9, 0, { flag: true }), tok("farther", 12, 0, { flag: true })]);
    expect(findCoffin(s, s.tokens.contents[0], G)?.id).toBe("far");
  });
  it("none: null; the flag also reads from a plain flags object", () => {
    const s = scene([count(), tok("rock", 2, 0)]);
    expect(findCoffin(s, s.tokens.contents[0], G)).toBeNull();
    const plain = { id: "p", name: "Box", x: 300, y: 0, width: 1, height: 1, flags: { [MODULE]: { coffin: true } } };
    expect(findCoffin(scene([count(), plain]), count(), G)?.id).toBe("p");
  });
});

describe("hasArrived (#2127)", () => {
  const at = (gx, gy) => tok("count", gx, gy);
  it("on, adjacent (including diagonal) and two squares away", () => {
    const coffin = tok("c", 5, 5);
    expect(hasArrived(at(5, 5), coffin, G)).toBe(true);
    expect(hasArrived(at(4, 5), coffin, G)).toBe(true);
    expect(hasArrived(at(4, 4), coffin, G)).toBe(true);
    expect(hasArrived(at(6, 6), coffin, G)).toBe(true);
    expect(hasArrived(at(3, 5), coffin, G)).toBe(false);
    expect(hasArrived(at(5, 7), coffin, G)).toBe(false);
  });
  it("a 2x2 coffin footprint", () => {
    const coffin = tok("c", 5, 5, { w: 2, h: 2 });
    expect(hasArrived(at(7, 6), coffin, G)).toBe(true);
    expect(hasArrived(at(8, 6), coffin, G)).toBe(false);
    expect(hasArrived(at(6, 4), coffin, G)).toBe(true);
  });
});

describe("expiry and the record (#2127)", () => {
  it("expires at the 7200 s limit, not before", () => {
    const rec = buildMistEscapeRecord(tok("c", 1, 1), 1000);
    expect(rec).toEqual({ coffinTokenId: "c", startedWorldTime: 1000, expiresAtWorldTime: 1000 + MIST_ESCAPE_SECONDS, phase: "active" });
    expect([mistEscapeExpired(rec, 8199), mistEscapeExpired(rec, 8200), mistEscapeExpired(rec, 8201)]).toEqual([false, true, true]);
  });
  it("isMistEscapeActive reads the actor flag", () => {
    const actor = (rec) => ({ getFlag: (m, k) => (k === "mistEscape" ? rec : undefined) });
    expect(isMistEscapeActive(actor({ phase: "active" }))).toBe(true);
    expect(isMistEscapeActive(actor({ phase: "ended" }))).toBe(false);
    expect(isMistEscapeActive(actor(undefined))).toBe(false);
    expect(isMistEscapeActive(null)).toBe(false);
  });
});

describe("mistEscapeOffer (#2127)", () => {
  const actorWith = (items, { type = "npc", rec } = {}) => ({ type, items, getFlag: (m, k) => (k === "mistEscape" ? rec : undefined) });
  const s = scene([count(), tok("c", 4, 0, { name: "Coffin" })]);
  const from = s.tokens.contents[0];
  it("offers the pinned item with a coffin on the scene", () => {
    const o = mistEscapeOffer(actorWith([realItem("Mist Escape")]), s, from, TABLE.entries, G);
    expect(o).toMatchObject({ mistEscape: true });
    expect(o.coffin.id).toBe("c");
    expect(o.entry.key).toBe("mist-escape|count-of-petals");
  });
  it("is null with no item, a drifted text, an existing record, no coffin, or a non-NPC", () => {
    const drifted = realItem("Mist Escape");
    drifted.system.description.value += "x";
    expect(mistEscapeOffer(actorWith([]), s, from, TABLE.entries, G)).toBeNull();
    expect(mistEscapeOffer(actorWith([drifted]), s, from, TABLE.entries, G)).toBeNull();
    expect(mistEscapeOffer(actorWith([realItem("Mist Escape")], { rec: { phase: "ended" } }), s, from, TABLE.entries, G)).toBeNull();
    expect(mistEscapeOffer(actorWith([realItem("Mist Escape")], { rec: { phase: "active" } }), s, from, TABLE.entries, G)).toBeNull();
    expect(mistEscapeOffer(actorWith([realItem("Mist Escape")]), scene([count()]), from, TABLE.entries, G)).toBeNull();
    expect(mistEscapeOffer(actorWith([realItem("Mist Escape")], { type: "character" }), s, from, TABLE.entries, G)).toBeNull();
  });
});

describe("mistEscapeCandidates (#2127)", () => {
  const list = [{ id: "strike:jaws:p1", type: "strike" }, { id: "stride:approach:p1", type: "stride", posture: "approach", targetId: "p1" }, { id: "npcSelf:x", type: "npcSelf" }, { id: "endTurn", type: "endTurn", cost: 0 }];
  const combatant = (rec) => ({ id: "c1", actor: { getFlag: (m, k) => (k === "mistEscape" ? rec : undefined) }, token: tok("count", 0, 0) });
  const combat = (coffin) => ({ scene: scene([tok("count", 0, 0), ...(coffin ? [coffin] : [])]) });
  it("leaves a creature without an active record alone", () => {
    expect(mistEscapeCandidates(list, combat(tok("c", 5, 0)), combatant(undefined))).toBe(list);
    expect(mistEscapeCandidates(list, combat(tok("c", 5, 0)), combatant({ phase: "ended" }))).toBe(list);
  });
  it("while active: only the coffin Stride and end turn", () => {
    const out = mistEscapeCandidates(list, combat(tok("c", 5, 0)), combatant({ phase: "active", coffinTokenId: "c" }));
    expect(out.map((c) => c.id)).toEqual(["stride:mistEscape", "endTurn"]);
    expect(out[0]).toMatchObject({ type: "stride", posture: "approach", mistEscape: true, cost: 1 });
  });
  it("a coffin that is gone leaves end turn only", () => {
    expect(mistEscapeCandidates(list, combat(null), combatant({ phase: "active", coffinTokenId: "c" })).map((c) => c.id)).toEqual(["endTurn"]);
  });
});

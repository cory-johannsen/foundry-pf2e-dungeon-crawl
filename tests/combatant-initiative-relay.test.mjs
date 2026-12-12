import { describe, it, expect, vi } from "vitest";
import {
  classifyInitiativeUpdate, validateInitiativeRelay, onPreUpdateCombatantRelay,
  handleCombatantInitiativeRelay, registerCombatantWriteRelay, classifyCombatantUpdate,
} from "../scripts/combatant-write-relay.mjs";

const SOCKET = "module.pf2e-dungeon-crawl";
const log = () => ({ error: vi.fn(), debug: vi.fn() });

describe("classifyInitiativeUpdate (#1327)", () => {
  it("relays a bare finite initiative from a non-GM", () => {
    expect(classifyInitiativeUpdate({ _id: "c", initiative: 26 }, false)).toEqual({ relay: true, value: 26 });
  });
  it.each([
    ["GM", { initiative: 5 }, true],
    ["mixed keys", { initiative: 5, name: "x" }, false],
    ["flags too", { initiative: 5, flags: {} }, false],
    ["non-number", { initiative: "5" }, false],
    ["NaN", { initiative: NaN }, false],
    ["huge", { initiative: 1e9 }, false],
    ["null (clearing)", { initiative: null }, false],
    ["no initiative", { name: "x" }, false],
    ["null changes", null, false],
  ])("does not relay %s", (_n, ch, gm) => {
    expect(classifyInitiativeUpdate(ch, gm)).toEqual({ relay: false });
  });
});

// #2314: the LIVE shape. The pf2e system's own roll path (EncounterPF2e#setMultipleInitiatives, read from
// /systems/pf2e/pf2e.mjs on the live 14.371 world) writes, through updateEmbeddedDocuments("Combatant", [...]):
//   { _id, initiative: value, flags: { pf2e: { initiativeStatistic: statistic ?? null, overridePriority: { [value]: overridePriority } } } }
// and `overridePriority` is undefined for an ordinary roll, so the key is present with an undefined value. A live
// combatant's flags.pf2e also holds roundOfLastTurn, which this write does not touch.
const liveRoll = (over = {}) => ({
  _id: "c",
  initiative: 26,
  flags: { pf2e: { initiativeStatistic: "perception", overridePriority: { 26: undefined } } },
  ...over,
});
const withPf2e = (pf2e) => liveRoll({ flags: { pf2e } });

describe("classifyInitiativeUpdate: the live pf2e changeset (#2314)", () => {
  it("relays the full pf2e roll write, rebuilt as primitives", () => {
    expect(classifyInitiativeUpdate(liveRoll(), false)).toEqual({ relay: true, value: 26, pf2e: { statistic: "perception", priority: null } });
  });
  it("relays a skill statistic, a null statistic and a finite override priority", () => {
    expect(classifyInitiativeUpdate(withPf2e({ initiativeStatistic: "stealth", overridePriority: { 26: undefined } }), false).pf2e.statistic).toBe("stealth");
    expect(classifyInitiativeUpdate(withPf2e({ initiativeStatistic: null, overridePriority: { 26: undefined } }), false).pf2e.statistic).toBeNull();
    expect(classifyInitiativeUpdate(withPf2e({ initiativeStatistic: "perception", overridePriority: { 26: 2 } }), false).pf2e).toEqual({ statistic: "perception", priority: 2 });
    expect(classifyInitiativeUpdate(withPf2e({ initiativeStatistic: "perception", overridePriority: { 26: null } }), false).pf2e.priority).toBeNull();
  });
  it("relays a fractional or negative rolled value whose key is that value", () => {
    expect(classifyInitiativeUpdate({ initiative: 18.5, flags: { pf2e: { initiativeStatistic: "perception", overridePriority: { "18.5": undefined } } } }, false)).toMatchObject({ relay: true, value: 18.5 });
    expect(classifyInitiativeUpdate({ initiative: -2, flags: { pf2e: { initiativeStatistic: "perception", overridePriority: { "-2": undefined } } } }, false)).toMatchObject({ relay: true, value: -2 });
  });
  it("sees the dotted form of the same write", () => {
    const dotted = { _id: "c", initiative: 26, "flags.pf2e.initiativeStatistic": "perception", "flags.pf2e.overridePriority": { 26: undefined } };
    expect(classifyInitiativeUpdate(dotted, false)).toEqual({ relay: true, value: 26, pf2e: { statistic: "perception", priority: null } });
  });
  it("accepts either flag alone", () => {
    expect(classifyInitiativeUpdate(withPf2e({ initiativeStatistic: "perception" }), false)).toEqual({ relay: true, value: 26, pf2e: { statistic: "perception" } });
    expect(classifyInitiativeUpdate(withPf2e({ overridePriority: { 26: 1 } }), false)).toEqual({ relay: true, value: 26, pf2e: { priority: 1 } });
  });
  it.each([
    ["an unknown pf2e flag key", withPf2e({ initiativeStatistic: "perception", roundOfLastTurn: 3 })],
    ["an unknown pf2e flag key alone", withPf2e({ somethingElse: 1 })],
    ["another flag namespace alongside pf2e", liveRoll({ flags: { pf2e: { initiativeStatistic: "perception" }, other: { x: 1 } } })],
    ["the tracker namespace alongside the roll", liveRoll({ flags: { pf2e: { initiativeStatistic: "perception" }, "pf2e-auto-action-tracker": { pendingDamageQueue: [] } } })],
    ["another namespace only", liveRoll({ flags: { other: { initiativeStatistic: "perception" } } })],
    ["empty flags", liveRoll({ flags: {} })],
    ["empty pf2e flags", withPf2e({})],
    ["an extra top-level key", liveRoll({ name: "Evil" })],
    ["a non-string statistic", withPf2e({ initiativeStatistic: 5 })],
    ["a statistic with markup", withPf2e({ initiativeStatistic: "<img src=x>" })],
    ["an over-long statistic", withPf2e({ initiativeStatistic: "a".repeat(80) })],
    ["an overridePriority keyed by another value", withPf2e({ initiativeStatistic: "perception", overridePriority: { 99: undefined } })],
    ["an overridePriority with two keys", withPf2e({ initiativeStatistic: "perception", overridePriority: { 26: undefined, 27: 1 } })],
    ["a non-numeric priority", withPf2e({ initiativeStatistic: "perception", overridePriority: { 26: "high" } })],
    ["an infinite priority", withPf2e({ initiativeStatistic: "perception", overridePriority: { 26: Infinity } })],
    ["a huge priority", withPf2e({ initiativeStatistic: "perception", overridePriority: { 26: 1e9 } })],
    ["an array overridePriority", withPf2e({ initiativeStatistic: "perception", overridePriority: [1] })],
    ["a nested object priority", withPf2e({ initiativeStatistic: "perception", overridePriority: { 26: { a: 1 } } })],
    ["a prototype-pollution key", withPf2e({ initiativeStatistic: "perception", overridePriority: JSON.parse('{"__proto__":{"x":1}}') })],
    ["a null initiative", liveRoll({ initiative: null })],
    ["a huge initiative", liveRoll({ initiative: 1e9, flags: { pf2e: { initiativeStatistic: "perception", overridePriority: { 1000000000: undefined } } } })],
  ])("does not relay %s", (_n, changes) => {
    expect(classifyInitiativeUpdate(changes, false)).toEqual({ relay: false });
  });
  it("a GM never relays it", () => {
    expect(classifyInitiativeUpdate(liveRoll(), true)).toEqual({ relay: false });
  });
  it("the tracker flag path is unchanged: a queue flag alone still classifies as a combatant flag relay, not an initiative one", () => {
    const tracker = { _id: "c", flags: { "pf2e-auto-action-tracker": { pendingDamageQueue: ["a"] } } };
    expect(classifyInitiativeUpdate(tracker, false)).toEqual({ relay: false });
    expect(classifyCombatantUpdate(tracker, false)).toMatchObject({ relay: true, flagKey: "pendingDamageQueue" });
  });
});

describe("validateInitiativeRelay", () => {
  const combatant = { id: "cb", actor: { testUserPermission: (u, l) => u.id === "u1" && l === "OWNER" } };
  const combat = { combatants: { get: (id) => (id === "cb" ? combatant : undefined) } };
  const msg = { combatantId: "cb", value: 12 };
  it("accepts the owner", () => {
    expect(validateInitiativeRelay(msg, { combat, senderUser: { id: "u1" } })).toMatchObject({ ok: true, value: 12 });
  });
  it("#2314: accepts the owner's pf2e statistic and priority and rebuilds pf2e's own flags shape from them", () => {
    const v = validateInitiativeRelay({ ...msg, pf2e: { statistic: "perception", priority: null } }, { combat, senderUser: { id: "u1" } });
    expect(v.ok).toBe(true);
    expect(v.flags).toEqual({ pf2e: { initiativeStatistic: "perception", overridePriority: { 12: undefined } } });
    expect(Object.keys(v.flags.pf2e.overridePriority)).toEqual(["12"]);
    const p = validateInitiativeRelay({ ...msg, pf2e: { statistic: null, priority: 2 } }, { combat, senderUser: { id: "u1" } });
    expect(p.flags).toEqual({ pf2e: { initiativeStatistic: null, overridePriority: { 12: 2 } } });
  });
  it("#2314: no pf2e block means no flags (the bare initiative path)", () => {
    expect(validateInitiativeRelay(msg, { combat, senderUser: { id: "u1" } }).flags).toBeUndefined();
  });
  it.each([
    ["an unknown pf2e key", { statistic: "perception", roundOfLastTurn: 3 }],
    ["a non-object pf2e", "perception"],
    ["an array pf2e", ["perception"]],
    ["an empty pf2e", {}],
    ["a bad statistic", { statistic: "<b>" }],
    ["a non-finite priority", { priority: NaN }],
    ["a huge priority", { priority: 1e9 }],
  ])("#2314: rejects %s on the GM side", (_n, pf2e) => {
    const v = validateInitiativeRelay({ ...msg, pf2e }, { combat, senderUser: { id: "u1" } });
    expect(v).toEqual({ ok: false, reason: "bad flags" });
  });
  it("#2314: a non-owner is still refused even with valid flags", () => {
    expect(validateInitiativeRelay({ ...msg, pf2e: { statistic: "perception", priority: null } }, { combat, senderUser: { id: "u2" } }).ok).toBe(false);
  });
  it.each([
    ["bad value", { ...msg, value: "x" }, { combat, senderUser: { id: "u1" } }],
    ["no combat", msg, { combat: undefined, senderUser: { id: "u1" } }],
    ["unknown combatant", { ...msg, combatantId: "zz" }, { combat, senderUser: { id: "u1" } }],
    ["no sender", msg, { combat, senderUser: undefined }],
    ["non-owner", msg, { combat, senderUser: { id: "u2" } }],
  ])("rejects %s", (_n, m, ctx) => expect(validateInitiativeRelay(m, ctx).ok).toBe(false));
});

describe("player client hook (#1327)", () => {
  const mk = (over = {}) => ({
    user: { id: "u1", isGM: false }, users: { activeGM: {} },
    socket: { emit: vi.fn(), on: vi.fn() }, ...over,
  });
  const c = () => ({ id: "cb", parent: { id: "k" }, updateSource: vi.fn() });
  it("relays through the GM and cancels the rejected write", () => {
    const game = mk(); const cb = c();
    expect(onPreUpdateCombatantRelay(cb, { _id: "cb", initiative: 26 }, {}, "u1", { game, log: log() })).toBe(false);
    expect(cb.updateSource).toHaveBeenCalledWith({ initiative: 26 });
    expect(game.socket.emit).toHaveBeenCalledWith(SOCKET, {
      type: "combatantInitiativeRelay", combatId: "k", combatantId: "cb", value: 26, userId: "u1",
    });
  });
  it("#2314: the live pf2e roll write is relayed with its statistic and priority, applied to the local source, and the original is cancelled", () => {
    const game = mk(); const cb = c();
    expect(onPreUpdateCombatantRelay(cb, liveRoll(), {}, "u1", { game, log: log() })).toBe(false);
    expect(cb.updateSource).toHaveBeenCalledWith({
      initiative: 26,
      flags: { pf2e: { initiativeStatistic: "perception", overridePriority: { 26: undefined } } },
    });
    expect(game.socket.emit).toHaveBeenCalledWith(SOCKET, {
      type: "combatantInitiativeRelay", combatId: "k", combatantId: "cb", value: 26, userId: "u1",
      pf2e: { statistic: "perception", priority: null },
    });
  });
  it("#2314: a pf2e write with an unknown flag goes to the server untouched", () => {
    const game = mk(); const cb = c();
    expect(onPreUpdateCombatantRelay(cb, withPf2e({ initiativeStatistic: "perception", roundOfLastTurn: 3 }), {}, "u1", { game, log: log() })).toBeUndefined();
    expect(game.socket.emit).not.toHaveBeenCalled();
    expect(cb.updateSource).not.toHaveBeenCalled();
  });
  it("#2314: a GM client never relays the pf2e write", () => {
    const game = mk({ user: { id: "u1", isGM: true } });
    expect(onPreUpdateCombatantRelay(c(), liveRoll(), {}, "u1", { game, log: log() })).toBeUndefined();
    expect(game.socket.emit).not.toHaveBeenCalled();
  });
  it("lets the write proceed when no GM is online", () => {
    const game = mk({ users: { activeGM: null } }); const cb = c();
    expect(onPreUpdateCombatantRelay(cb, { initiative: 26 }, {}, "u1", { game, log: log() })).toBeUndefined();
    expect(game.socket.emit).not.toHaveBeenCalled();
  });
  it("leaves another user's write alone", () => {
    const game = mk();
    expect(onPreUpdateCombatantRelay(c(), { initiative: 26 }, {}, "u2", { game, log: log() })).toBeUndefined();
  });
});

describe("GM side (#1327)", () => {
  const update = vi.fn(async () => {});
  const combatant = { id: "cb", update, actor: { testUserPermission: () => true } };
  const mkGame = (isSelf) => ({
    users: { activeGM: { isSelf }, get: () => ({ id: "u1" }) },
    combats: { get: () => ({ combatants: { get: () => combatant } }) },
  });
  it("active GM persists the initiative", async () => {
    expect(await handleCombatantInitiativeRelay({ combatId: "k", combatantId: "cb", value: 20, userId: "u1" }, { game: mkGame(true), log: log() })).toBe(true);
    expect(update).toHaveBeenCalledWith({ initiative: 20 });
  });
  it("#2314: the active GM persists the pf2e shape: initiative, statistic and priority in pf2e's own flags", async () => {
    update.mockClear();
    const ok = await handleCombatantInitiativeRelay(
      { combatId: "k", combatantId: "cb", value: 26, userId: "u1", pf2e: { statistic: "perception", priority: null } },
      { game: mkGame(true), log: log() },
    );
    expect(ok).toBe(true);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ initiative: 26, flags: { pf2e: { initiativeStatistic: "perception", overridePriority: { 26: undefined } } } });
  });
  it("#2314: a relayed message with an unknown pf2e key is dropped, nothing is written", async () => {
    update.mockClear();
    const ok = await handleCombatantInitiativeRelay(
      { combatId: "k", combatantId: "cb", value: 26, userId: "u1", pf2e: { statistic: "perception", roundOfLastTurn: 3 } },
      { game: mkGame(true), log: log() },
    );
    expect(ok).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
  it("a non-active GM does nothing", async () => {
    update.mockClear();
    expect(await handleCombatantInitiativeRelay({ combatId: "k", combatantId: "cb", value: 20, userId: "u1" }, { game: mkGame(false), log: log() })).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
  it("the socket listener routes the initiative message with the authenticated sender", () => {
    const on = vi.fn();
    globalThis.game = { socket: { on } };
    registerCombatantWriteRelay();
    const handler = on.mock.calls[0][1];
    expect(() => handler({ type: "combatantInitiativeRelay", userId: "evil", value: 1 }, "u1")).not.toThrow();
    delete globalThis.game;
  });
});

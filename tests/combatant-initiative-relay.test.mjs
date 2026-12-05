import { describe, it, expect, vi } from "vitest";
import {
  classifyInitiativeUpdate, validateInitiativeRelay, onPreUpdateCombatantRelay,
  handleCombatantInitiativeRelay, registerCombatantWriteRelay,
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

describe("validateInitiativeRelay", () => {
  const combatant = { id: "cb", actor: { testUserPermission: (u, l) => u.id === "u1" && l === "OWNER" } };
  const combat = { combatants: { get: (id) => (id === "cb" ? combatant : undefined) } };
  const msg = { combatantId: "cb", value: 12 };
  it("accepts the owner", () => {
    expect(validateInitiativeRelay(msg, { combat, senderUser: { id: "u1" } })).toMatchObject({ ok: true, value: 12 });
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

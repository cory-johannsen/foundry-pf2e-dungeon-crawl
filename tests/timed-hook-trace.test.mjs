// #3696: the live check on a REAL Moon Hag showed a deleted Ride the Moonbeams effect leaving the token at elevation 25 with NO console output:
// the deleteItem hook returned early. The hook's "the actor is gone (dungeon cleanup)" check compared the actor's id with its collection's keys; an
// UNLINKED token's synthetic actor has the BASE actor's id, but its collection is keyed by token id (the live shape of #3688's probe: token.actor.id ===
// the world actor's id), so a living token actor read as deleted. Each early exit now names itself once on the console.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { handleTimedSelfStateEffectDeleted } from "../scripts/dungeon-combat.mjs";
import { setTimedTable, validateTimedTable } from "../scripts/npc-timed-self-state.mjs";
import { traceTimedHook, actorGoneAfterDelete, resetTimedHookTrace } from "../scripts/timed-hook-trace.mjs";

const MID = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = validateTimedTable(load("data/npc-timed-self-states.json")).entries;
let info;
beforeEach(() => {
  setTimedTable(table);
  resetTimedHookTrace();
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game = { users: { activeGM: { isSelf: true } }, combat: null, settings: { get: () => undefined } };
});
afterEach(() => { setTimedTable(null); vi.restoreAllMocks(); });

/** The live shapes: an unlinked token's synthetic actor has the base actor's id, and its `collection` is keyed by TOKEN id. */
function unlinkedWorld({ tokenAlive = true } = {}) {
  const token = { id: "tok1", elevation: 25, update: vi.fn(async (d) => { token.elevation = d.elevation; }) };
  const scene = { tokens: new Map(tokenAlive ? [["tok1", token]] : []) };
  token.parent = scene;
  const actor = {
    id: "base1", name: "Moon Hag", isToken: true, token,
    collection: new Map([["tok1", {}]]), // keyed by token id, NOT by the actor's own id
    system: { movement: { speeds: { land: { value: 25 } } } },
    getActiveTokens: (_l, asDocuments) => (asDocuments ? [token] : [{ id: "tok1", document: token }]),
    itemTypes: { effect: [] },
    unsetFlag: vi.fn(async () => {}), setFlag: vi.fn(async () => {}), getFlag: () => undefined, flags: {},
  };
  token.actor = actor;
  const effect = { type: "effect", name: "Effect: Ride the Moonbeams", parent: actor, flags: { [MID]: { timedSelfState: { entryKey: "ride-the-moonbeams-moon-hag", endsAtRound: 2, startElevation: 0 } } }, setFlag: vi.fn(async () => {}) };
  return { token, actor, effect };
}

describe("an unlinked token's actor is not 'gone'", () => {
  it("the hook lands a living unlinked token: its collection is keyed by token id, the actor id is the base id", async () => {
    const { token, effect } = unlinkedWorld();
    await handleTimedSelfStateEffectDeleted(effect);
    expect(token.elevation).toBe(0);
  });
  it("an unlinked token that is itself deleted from its scene still counts as gone (dungeon cleanup)", async () => {
    const { token, effect } = unlinkedWorld({ tokenAlive: false });
    await handleTimedSelfStateEffectDeleted(effect);
    expect(token.elevation).toBe(25);
    expect(info.mock.calls.flat().join(" ")).toMatch(/actor-gone/);
  });
  it("actorGoneAfterDelete: flagged deleting/deleted, a linked actor missing from its collection, a token actor whose token is gone", () => {
    expect(actorGoneAfterDelete({ _deleting: true })).toBe(true);
    expect(actorGoneAfterDelete({ _deleted: true })).toBe(true);
    expect(actorGoneAfterDelete({ id: "a", collection: new Map() })).toBe(true);
    expect(actorGoneAfterDelete({ id: "a", collection: new Map([["a", {}]]) })).toBe(false);
    expect(actorGoneAfterDelete(unlinkedWorld().actor)).toBe(false);
    expect(actorGoneAfterDelete(unlinkedWorld({ tokenAlive: false }).actor)).toBe(true);
    expect(actorGoneAfterDelete(null)).toBe(false);
    expect(actorGoneAfterDelete({})).toBe(false);
  });
});

describe("each early exit names itself once on the console", () => {
  const said = () => info.mock.calls.map((c) => c.join(" ")).join("\n");
  it("not the active GM", async () => {
    globalThis.game.users.activeGM.isSelf = false;
    await handleTimedSelfStateEffectDeleted(unlinkedWorld().effect);
    expect(said()).toMatch(/not-active-gm/);
  });
  it("not an effect, no timed state", async () => {
    await handleTimedSelfStateEffectDeleted({ type: "condition" });
    await handleTimedSelfStateEffectDeleted({ type: "effect", flags: {} });
    expect(said()).toMatch(/not-an-effect/);
    expect(said()).toMatch(/no-timed-state/);
  });
  it("already settled; an unknown entry key", async () => {
    const a = unlinkedWorld();
    a.effect.flags[MID].timedSelfState.settled = true;
    await handleTimedSelfStateEffectDeleted(a.effect);
    expect(said()).toMatch(/already-settled/);
    const b = unlinkedWorld();
    b.effect.flags[MID].timedSelfState.entryKey = "no-such-entry";
    await handleTimedSelfStateEffectDeleted(b.effect);
    expect(said()).toMatch(/unknown-entry/);
  });
  it("the landing: a token already at the start elevation, an own fly Speed, no token", async () => {
    const a = unlinkedWorld();
    a.token.elevation = 0;
    await handleTimedSelfStateEffectDeleted(a.effect);
    expect(said()).toMatch(/landing-already-at-start/);
    const b = unlinkedWorld();
    b.actor.system.movement.speeds.fly = { value: 30 };
    await handleTimedSelfStateEffectDeleted(b.effect);
    expect(said()).toMatch(/landing-has-fly-speed/);
    const c = unlinkedWorld();
    c.actor.getActiveTokens = () => [];
    c.actor.token = null;
    await handleTimedSelfStateEffectDeleted(c.effect);
    expect(said()).toMatch(/landing-no-token/);
  });
  it("a landed token says so; the same reason for the same actor is said once", async () => {
    const a = unlinkedWorld();
    await handleTimedSelfStateEffectDeleted(a.effect);
    expect(said()).toMatch(/landed/);
    traceTimedHook("x", "k");
    traceTimedHook("x", "k");
    expect(info.mock.calls.filter((c) => /x \(k\)/.test(c.join(" ")))).toHaveLength(1);
  });
});

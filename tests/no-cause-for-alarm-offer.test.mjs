import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  NO_CAUSE_FOR_ALARM, IMMUNITY_SLUG, IMMUNITY_FLAG, RELAY_TYPE, SOCKET, noCauseForAlarmOffer, isNoCauseForAlarmCard, onNoCauseForAlarmCard,
  handleNoCauseForAlarmRelay, registerNoCauseForAlarmHooks, registerNoCauseForAlarmSocket, noCauseForAlarmEntries, executeNoCauseForAlarm,
} from "../scripts/no-cause-for-alarm.mjs";

// #2589 Task 2: the offer, the player card (acting client, GM relay), the AI entry. Each case runs against a plain shape and a live shape (actor.items a
// Collection with itemTypes, getCondition() returning the condition item, skills.diplomacy a Statistic with a derived rank, saves.will.dc.value, a
// token with a flags store, the card's origin roll options and speaker ids as the system writes them). Fixtures start from the real pack feat.
const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const REAL = JSON.parse(readFileSync(new URL("./fixtures/no-cause-for-alarm-real.json", import.meta.url), "utf8"));
const EN = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });

const featItem = (over = {}) => ({ id: "f1", name: "No Cause for Alarm", type: "feat", system: structuredClone(REAL.feat.system), ...over });
const conditionItem = (value) => ({ id: `fr${value}`, type: "condition", slug: "frightened", value, system: { slug: "frightened", value: { value, isValued: true } } });
const immunityItem = () => ({ id: "imm", type: "effect", system: { slug: IMMUNITY_SLUG }, flags: { [MODULE]: { [IMMUNITY_FLAG]: true } } });

function mkActor(id, live, { feat = null, rank = 0, frightened = 0, immune = false, will = 20 } = {}) {
  const items = [...(feat ? [feat] : []), ...(immune ? [immunityItem()] : []), ...(frightened ? [conditionItem(frightened)] : [])];
  const cond = frightened ? items.find((i) => i.type === "condition") : null;
  const a = {
    id, name: id, type: "character", createEmbeddedDocuments: vi.fn(async (_t, d) => d), decreaseCondition: vi.fn(async () => {}),
    skills: { diplomacy: { rank, slug: "diplomacy" } }, saves: { will: { dc: { value: will } } },
  };
  if (!live) return Object.assign(a, { items, conditions: cond ? [{ slug: "frightened", value: frightened }] : [] });
  return Object.assign(a, {
    items: collection(items), getCondition: (s) => (s === "frightened" ? cond : null),
    itemTypes: { feat: items.filter((i) => i.type === "feat"), effect: items.filter((i) => i.type === "effect"), condition: items.filter((i) => i.type === "condition") },
  });
}
/** The actor-owning combatant; disposition 1 = the party side, -1 = the foes. */
const mkC = (id, gx, gy, actor, disposition = 1, over = {}) => ({
  id, name: id, tokenId: `t-${id}`, isDefeated: false, actor, token: { x: gx * G, y: gy * G, width: 1, height: 1, disposition, flags: {} },
  getFlag: (s, k) => (s === MODULE && k === "agentControlled" ? !!over.agent : undefined), ...over,
});
const mkCombat = (members, current) => ({ id: "k1", round: 1, started: true, scene: { id: "s1", grid: { size: G, distance: 5 } }, combatants: collection(members), combatant: current ?? members[0], getFlag: () => undefined });

/** One user (me) at (5,5) with the feat and trained Diplomacy; `others` are [id, gx, gy, opts, disposition]. */
function world({ live = false, feat = featItem(), rank = 1, others = [["a1", 6, 5, { frightened: 1 }, 1]], agent = false } = {}) {
  const me = mkC("me", 5, 5, mkActor("me", live, { feat, rank }), 1, { agent });
  const rest = others.map(([id, gx, gy, opts, disp]) => mkC(id, gx, gy, mkActor(`act-${id}`, live, opts), disp ?? 1));
  const combat = mkCombat([me, ...rest], me);
  return { me, rest, combat, by: (id) => rest.find((c) => c.id === id) };
}

describe.each([["plain", false], ["live", true]])("noCauseForAlarmOffer (%s shapes)", (_n, live) => {
  it("is offered with a Frightened creature in range, counting allies and enemies", () => {
    const w = world({ live, others: [["a1", 6, 5, { frightened: 1 }, 1], ["a2", 4, 5, { frightened: 2 }, 1], ["e1", 5, 3, { frightened: 1 }, -1]] });
    const offer = noCauseForAlarmOffer(w.combat, w.me);
    expect(offer).toMatchObject({ ok: true, cost: 3, allies: 2, enemies: 1 });
    expect(offer.targets.map((c) => c.id).sort()).toEqual(["a1", "a2", "e1"]);
    expect(offer.item.id).toBe("f1");
  });
  it.each([
    ["no Frightened creature in range", { others: [["a1", 6, 5, {}, 1]] }, "no-target"],
    ["only creatures beyond 10 ft", { others: [["a1", 8, 5, { frightened: 1 }, 1]] }, "no-target"],
    ["only immune creatures", { others: [["a1", 6, 5, { frightened: 1, immune: true }, 1]] }, "no-target"],
    ["no Diplomacy training", { rank: 0 }, "untrained"],
    ["no feat", { feat: null }, "no-feat"],
  ])("is not offered with %s", (_label, opts, reason) => {
    const w = world({ live, ...opts });
    expect(noCauseForAlarmOffer(w.combat, w.me)).toMatchObject({ ok: false, reason });
  });
  it("is not offered when three actions are not left, and a drifted text is ignored with one warning", () => {
    const w = world({ live });
    expect(noCauseForAlarmOffer(w.combat, w.me, { actionsRemaining: 2 })).toMatchObject({ ok: false, reason: "actions" });
    expect(noCauseForAlarmOffer(w.combat, w.me, { actionsRemaining: 3 }).ok).toBe(true);
    const drifted = featItem({ system: { ...structuredClone(REAL.feat.system), description: { value: "<p>changed</p>" } } });
    const d = world({ live, feat: drifted });
    const warnDrift = vi.fn();
    expect(noCauseForAlarmOffer(d.combat, d.me, { warnDrift })).toMatchObject({ ok: false, reason: "drifted" });
    expect(warnDrift).toHaveBeenCalledTimes(1);
  });
});

// --- the player card ---------------------------------------------------------------------------------------------------------------------

const cardMessage = (over = {}) => ({
  id: "m-card", author: { id: "u1" }, speaker: { actor: "me", token: "t-me", scene: "s1" },
  flags: { pf2e: { origin: { type: "feat", uuid: "Actor.me.Item.f1", rollOptions: ["origin:item:slug:no-cause-for-alarm", "origin:item:type:feat"] } } }, ...over,
});

function playerWorld({ live = false, isGM = false, ...rest } = {}) {
  const w = world({ live, ...rest });
  const user = { id: "u1", isGM };
  const post = vi.fn();
  const emit = vi.fn();
  const rollTotal = vi.fn(async () => ({ total: 25, natural: 12 }));
  const notify = vi.fn();
  const deps = {
    game: { user, users: { get: () => user, activeGM: { isSelf: isGM }, }, combats: { get: () => w.combat }, messages: new Map([["m-card", cardMessage()]]) },
    combatOf: () => ({ combat: w.combat, combatant: w.me }), post, emit, rollTotal, notify, localize: (k) => k, warnDrift: vi.fn(), log: { error: vi.fn() },
    processed: new Set(), handled: new Set(), ownsActor: () => true,
  };
  return { ...w, user, post, emit, rollTotal, notify, deps };
}

describe("isNoCauseForAlarmCard", () => {
  it("is true for the feat's own card, false for another feat, a roll or no origin", () => {
    expect(isNoCauseForAlarmCard(cardMessage())).toBe(true);
    expect(isNoCauseForAlarmCard(cardMessage({ flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:battle-medicine"] } } } }))).toBe(false);
    expect(isNoCauseForAlarmCard(cardMessage({ flags: { pf2e: { context: { type: "skill-check" }, origin: { type: "feat", rollOptions: ["origin:item:slug:no-cause-for-alarm"] } } } }))).toBe(false);
    expect(isNoCauseForAlarmCard({ flags: {} })).toBe(false);
    expect(NO_CAUSE_FOR_ALARM.slug).toBe("no-cause-for-alarm");
  });
});

describe.each([["plain", false], ["live", true]])("onNoCauseForAlarmCard (%s shapes)", (_n, live) => {
  it("a GM client rolls once and applies at once, posting one card", async () => {
    const w = playerWorld({ live, isGM: true });
    await onNoCauseForAlarmCard(cardMessage(), w.deps);
    expect(w.rollTotal).toHaveBeenCalledTimes(1);
    expect(w.by("a1").actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.post).toHaveBeenCalledTimes(1);
    expect(w.emit).not.toHaveBeenCalled();
  });
  it("a player client rolls once, writes nothing to other actors and asks the active GM client", async () => {
    const w = playerWorld({ live });
    await onNoCauseForAlarmCard(cardMessage(), w.deps);
    expect(w.rollTotal).toHaveBeenCalledTimes(1);
    expect(w.by("a1").actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.emit).toHaveBeenCalledTimes(1);
    expect(w.emit.mock.calls[0][0]).toEqual({ type: RELAY_TYPE, combatId: "k1", combatantId: "me", cardMessageId: "m-card", total: 25, natural: 12 });
  });
  it("resolves once per card even if the hook fires twice", async () => {
    const w = playerWorld({ live });
    await onNoCauseForAlarmCard(cardMessage(), w.deps);
    await onNoCauseForAlarmCard(cardMessage(), w.deps);
    expect(w.rollTotal).toHaveBeenCalledTimes(1);
    expect(w.emit).toHaveBeenCalledTimes(1);
  });
  it("tells the player and rolls nothing when no Frightened creature is in range or Diplomacy is untrained", async () => {
    for (const opts of [{ others: [["a1", 6, 5, {}, 1]] }, { rank: 0 }]) {
      const w = playerWorld({ live, ...opts });
      await onNoCauseForAlarmCard(cardMessage({ id: "m-x" }), w.deps);
      expect(w.rollTotal).not.toHaveBeenCalled();
      expect(w.notify).toHaveBeenCalledTimes(1);
      expect(w.emit).not.toHaveBeenCalled();
    }
  });
  it("ignores another user's card, an agent-controlled actor, a non-card, off turn, and a drifted feat", async () => {
    const mk = (opts) => playerWorld({ live, ...opts });
    const a = mk({});
    await onNoCauseForAlarmCard(cardMessage({ author: { id: "u2" } }), a.deps);
    const b = mk({ agent: true });
    await onNoCauseForAlarmCard(cardMessage(), b.deps);
    const c = mk({});
    await onNoCauseForAlarmCard({ ...cardMessage(), flags: {} }, c.deps);
    const d = mk({});
    d.combat.combatant = d.by("a1");
    await onNoCauseForAlarmCard(cardMessage(), d.deps);
    const e = mk({ feat: featItem({ system: { ...structuredClone(REAL.feat.system), description: { value: "<p>changed</p>" } } }) });
    await onNoCauseForAlarmCard(cardMessage(), e.deps);
    for (const w of [a, b, c, d, e]) expect(w.rollTotal).not.toHaveBeenCalled();
    expect(e.deps.warnDrift).toHaveBeenCalledTimes(1);
  });
});

describe.each([["plain", false], ["live", true]])("handleNoCauseForAlarmRelay (%s shapes, active GM client)", (_n, live) => {
  const msg = (over = {}) => ({ type: RELAY_TYPE, combatId: "k1", combatantId: "me", cardMessageId: "m-card", total: 25, natural: 12, ...over });
  const gm = (over = {}) => {
    const w = playerWorld({ live, isGM: true });
    w.deps.game.users = { get: (id) => ({ id }), activeGM: { isSelf: true } };
    Object.assign(w.deps, over);
    return w;
  };
  it("applies the sender's roll to the targets read now, once per card", async () => {
    const w = gm();
    expect(await handleNoCauseForAlarmRelay(msg(), "u1", w.deps)).toBe(true);
    expect(w.by("a1").actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.post).toHaveBeenCalledTimes(1);
    expect(await handleNoCauseForAlarmRelay(msg(), "u1", w.deps)).toBe(false);
    expect(w.by("a1").actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("refuses a sender who does not own the actor, a card by another author or for another actor, a missing card or combat, the wrong type, an unreadable roll", async () => {
    const cases = [
      [msg(), { ownsActor: () => false }],
      [msg(), { game: "otherAuthor" }],
      [msg({ cardMessageId: "nope" }), {}],
      [msg({ combatId: "nope" }), {}],
      [msg({ combatantId: "nope" }), {}],
      [msg({ type: "other" }), {}],
      [msg({ total: "x" }), {}],
      [msg({ natural: 21 }), {}],
    ];
    for (const [m, over] of cases) {
      const w = gm(over.ownsActor ? { ownsActor: over.ownsActor } : {});
      if (over.game === "otherAuthor") w.deps.game.messages.set("m-card", cardMessage({ author: { id: "u9" } }));
      if (m.combatId === "nope") w.deps.game.combats = { get: () => null };
      expect(await handleNoCauseForAlarmRelay(m, "u1", w.deps)).toBe(false);
      expect(w.by("a1").actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
  it("refuses off turn, an agent-controlled actor, a non-active-GM client, a missing or drifted feat and a use with no target now", async () => {
    const off = gm();
    off.combat.combatant = off.by("a1");
    const ai = gm();
    ai.me.getFlag = () => true;
    const notGm = gm();
    notGm.deps.game.users = { get: (id) => ({ id }), activeGM: { isSelf: false } };
    const noFeat = gm();
    noFeat.me.actor = mkActor("me", live, { rank: 1 });
    const none = gm({ });
    none.by("a1").actor = mkActor("act-a1", live, { frightened: 0 });
    for (const w of [off, ai, notGm, noFeat, none]) expect(await handleNoCauseForAlarmRelay(msg(), "u1", w.deps)).toBe(false);
    expect(off.by("a1").actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("registration", () => {
  it("registers the card hook on createChatMessage", () => {
    const hooks = { on: vi.fn() };
    registerNoCauseForAlarmHooks(hooks);
    expect(hooks.on.mock.calls.map((c) => c[0])).toEqual(["createChatMessage"]);
  });
  it("the socket receiver listens on the module channel; a missing socket logs", () => {
    const socket = { on: vi.fn() };
    registerNoCauseForAlarmSocket(socket);
    expect(socket.on).toHaveBeenCalledWith(SOCKET, expect.any(Function));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    registerNoCauseForAlarmSocket(null);
    expect(log).toHaveBeenCalled();
  });
  it("has its lang strings", () => {
    for (const k of ["Drift", "NoTarget", "Untrained"]) expect(EN[`PF2EDC.Dungeon.Combat.NoCauseForAlarm.${k}`]).toBeTruthy();
  });
});

// --- the AI ------------------------------------------------------------------------------------------------------------------------------

describe.each([["plain", false], ["live", true]])("noCauseForAlarmEntries (%s shapes)", (_n, live) => {
  const entries = (opts, actionsRemaining = 3) => { const w = world({ live, agent: true, ...opts }); return noCauseForAlarmEntries(w.combat, w.me, actionsRemaining); };
  const F = (id, gx, gy, disp, extra = {}) => [id, gx, gy, { frightened: 1, ...extra }, disp];
  it("is offered with 2 Frightened allies and 1 enemy in range", () => {
    const [entry, ...more] = entries({ others: [F("a1", 6, 5, 1), F("a2", 4, 5, 1), F("e1", 5, 3, -1)] });
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ itemId: "f1", slug: "no-cause-for-alarm", cost: 3, allies: 2, enemies: 1 });
    expect(entry.summary).toContain("2");
  });
  it("is offered with Frightened allies only", () => {
    expect(entries({ others: [F("a1", 6, 5, 1)] })).toHaveLength(1);
  });
  it("is not offered with 1 ally and 1 enemy, with only enemies, or when every Frightened ally is immune", () => {
    expect(entries({ others: [F("a1", 6, 5, 1), F("e1", 5, 3, -1)] })).toEqual([]);
    expect(entries({ others: [F("e1", 5, 3, -1)] })).toEqual([]);
    expect(entries({ others: [F("a1", 6, 5, 1, { immune: true }), F("e1", 5, 3, -1)] })).toEqual([]);
    expect(entries({ others: [F("a1", 6, 5, 1, { immune: true })] })).toEqual([]);
  });
  it("is not offered without three actions left, without training or with a drifted text", () => {
    expect(entries({ others: [F("a1", 6, 5, 1)] }, 2)).toEqual([]);
    expect(entries({ rank: 0, others: [F("a1", 6, 5, 1)] })).toEqual([]);
    expect(entries({ feat: featItem({ system: { ...structuredClone(REAL.feat.system), description: { value: "<p>x</p>" } } }), others: [F("a1", 6, 5, 1)] })).toEqual([]);
  });
});

describe.each([["plain", false], ["live", true]])("executeNoCauseForAlarm (%s shapes)", (_n, live) => {
  const setup = (others) => {
    const w = world({ live, agent: true, others });
    const [entry] = noCauseForAlarmEntries(w.combat, w.me, 3);
    const candidate = { itemId: entry.itemId, cost: entry.cost };
    return { ...w, candidate };
  };
  const F = (id, gx, gy, disp) => [id, gx, gy, { frightened: 2, will: 10 }, disp];
  it("rolls Diplomacy once, judges every target (an enemy in range included) and gives each the immunity", async () => {
    const w = setup([F("a1", 6, 5, 1), F("a2", 4, 5, 1), F("e1", 5, 3, -1)]);
    const rollTotal = vi.fn(async () => ({ total: 25, natural: 12 }));
    const post = vi.fn();
    const res = await executeNoCauseForAlarm(w.combat, w.me, w.candidate, { rollTotal, post });
    expect(rollTotal).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ performed: true, attacks: 0 });
    for (const id of ["a1", "a2", "e1"]) expect(w.by(id).actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.by("e1").actor.decreaseCondition).toHaveBeenCalled();
  });
  it("re-reads everything: a use that no longer holds rolls nothing and changes nothing", async () => {
    const w = setup([F("a1", 6, 5, 1)]);
    w.by("a1").actor = mkActor("act-a1", live, { immune: true, frightened: 2 });
    const rollTotal = vi.fn(async () => ({ total: 25, natural: 12 }));
    expect(await executeNoCauseForAlarm(w.combat, w.me, w.candidate, { rollTotal, post: vi.fn() })).toEqual({ performed: false });
    expect(rollTotal).not.toHaveBeenCalled();
    const w2 = setup([F("a1", 6, 5, 1)]);
    expect(await executeNoCauseForAlarm(w2.combat, w2.me, { ...w2.candidate, itemId: "other" }, { rollTotal, post: vi.fn() })).toEqual({ performed: false });
    const w3 = setup([F("a1", 6, 5, 1)]);
    expect(await executeNoCauseForAlarm(w3.combat, w3.me, w3.candidate, { rollTotal: vi.fn(async () => null), post: vi.fn() })).toEqual({ performed: false });
    expect(w3.by("a1").actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  WARD_EFFECT_SLUG, isDevotedGuardianCard, devotedGuardianOffer, onDevotedGuardianCard, handleDevotedGuardianRelay,
  devotedGuardianEntries, executeDevotedGuardian, RELAY_TYPE,
} from "../scripts/devoted-guardian.mjs";

// #2586 Task 2: offering the feat. Each case runs against two actor shapes: the plain one (items as an array) and the live one (actor.items is a
// Foundry Collection, heldShield a prepared item whose isRaised is a getter, combatant tokens real token documents with a flags store).
const MODULE = "pf2e-dungeon-crawl";
const REAL = JSON.parse(readFileSync(new URL("./fixtures/devoted-guardian-real.json", import.meta.url), "utf8"));
const EN = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });
const featItem = (over = {}) => ({ id: "f1", name: "Devoted Guardian", slug: "devoted-guardian", type: "feat", system: structuredClone(REAL.feat.system), ...over });
const shieldOf = (real, { raised = true, broken = false } = {}) => ({
  id: "shield1", name: real.name, type: "shield", system: structuredClone(real.system),
  get isRaised() { return raised; }, get isBroken() { return broken; }, get isDestroyed() { return false; },
});
const raiseEvent = { round: 1, index: 0, kind: "other", name: "raise-a-shield", targetIds: [], damagedIds: [] };
const strikeEvent = { round: 1, index: 0, kind: "strike", name: "longsword", targetIds: ["ce"], damagedIds: [] };

function build({ live, shield = shieldOf(REAL.towerShield), feat = featItem(), log = [raiseEvent], others = [{ id: "ca", name: "Ally", x: 100, ac: 20, hp: 10, disp: 1 }], agent = false, current = true } = {}) {
  const items = feat ? [feat] : [];
  const mkActor = (id, o = {}) => ({
    id, name: id, items: live ? collection(items.filter(() => id === "ag")) : items.filter(() => id === "ag"), itemTypes: {},
    system: { attributes: { ac: { value: o.ac ?? 18 }, hp: { value: o.hp ?? 20 } } },
    heldShield: o.shield ?? null, createEmbeddedDocuments: vi.fn(async (_t, d) => d), deleteEmbeddedDocuments: vi.fn(async () => []),
  });
  const token = (id, x, disposition) => ({ id, x, y: 0, width: 1, height: 1, disposition, flags: {}, getFlag: () => undefined });
  const guardian = {
    id: "cg", name: "Herman", tokenId: "tg", token: token("tg", 0, 1), isDefeated: false,
    getFlag: (s, k) => (s === MODULE && k === "agentControlled" ? agent : undefined), actor: mkActor("ag", { shield }),
  };
  const others2 = others.map((o) => ({
    id: o.id, name: o.name, tokenId: `t-${o.id}`, token: token(`t-${o.id}`, o.x, o.disp), isDefeated: !!o.defeated,
    getFlag: () => undefined, actor: mkActor(`a-${o.id}`, { ac: o.ac, hp: o.hp }),
  }));
  const all = [guardian, ...others2];
  const store = { [guardian.id]: { current: log, previous: [] } };
  const combat = {
    id: "k1", round: 1, started: true, scene: { id: "s1", grid: { size: 100 }, tokens: collection(all.map((c) => c.token && { id: c.tokenId, actor: c.actor }).filter(Boolean)) },
    combatant: current ? guardian : others2[0], combatants: collection(all),
    getFlag: (s, k) => (s === MODULE && k === "creatureEvents" ? store : undefined),
  };
  if (live) guardian.actor.items = collection(items);
  else guardian.actor.items = items;
  return { combat, guardian, others: others2 };
}

describe.each([["plain", false], ["live", true]])("devotedGuardianOffer (%s shapes)", (_n, live) => {
  const offer = (o, deps) => { const w = build({ live, ...o }); return { w, res: devotedGuardianOffer(w.combat, w.guardian, deps) }; };

  it("is offered with a raised shield, last action Raise a Shield and one adjacent ally", () => {
    const { res } = offer();
    expect(res).toMatchObject({ ok: true, wards: ["ca"] });
    expect(res.note).toBeUndefined();
  });
  it("is not offered with a lowered, broken or absent shield", () => {
    expect(offer({ shield: shieldOf(REAL.towerShield, { raised: false }) }).res).toMatchObject({ ok: false, reason: "shield" });
    expect(offer({ shield: shieldOf(REAL.towerShield, { broken: true }) }).res).toMatchObject({ ok: false, reason: "shield" });
    expect(offer({ shield: null }).res).toMatchObject({ ok: false, reason: "shield" });
  });
  it("is not offered with no adjacent creature (one square gap, defeated, or itself)", () => {
    expect(offer({ others: [{ id: "ca", name: "Far", x: 200, disp: 1 }] }).res).toMatchObject({ ok: false, reason: "no-adjacent" });
    expect(offer({ others: [{ id: "ca", name: "Down", x: 100, disp: 1, defeated: true }] }).res).toMatchObject({ ok: false, reason: "no-adjacent" });
    expect(offer({ others: [] }).res).toMatchObject({ ok: false, reason: "no-adjacent" });
  });
  it("reads the last action: Raise a Shield offers, an unreadable (empty) log offers with a note, any other last action does not", () => {
    expect(offer({ log: [strikeEvent, raiseEvent] }).res.ok).toBe(true);
    const unread = offer({ log: [] }).res;
    expect(unread.ok).toBe(true);
    expect(unread.note).toBe("PF2EDC.Dungeon.Combat.DevotedGuardian.LastActionNote");
    expect(EN[unread.note]).toMatch(/Raise a Shield/);
    expect(offer({ log: [raiseEvent, strikeEvent] }).res).toMatchObject({ ok: false, reason: "last-action" });
  });
  it("needs the feat's own action cost (read from the item) within the actions remaining", () => {
    expect(offer({}, { actionsRemaining: 1 }).res.ok).toBe(true);
    expect(offer({}, { actionsRemaining: 0 }).res).toMatchObject({ ok: false, reason: "actions" });
    const free = featItem(); free.system.actions.value = 2;
    expect(offer({ feat: free }, { actionsRemaining: 1 }).res).toMatchObject({ ok: false, reason: "actions" });
  });
  it("a missing feat is not offered; a drifted text is not offered and warns the GM", () => {
    expect(offer({ feat: null }).res).toMatchObject({ ok: false, reason: "no-feat" });
    const drifted = featItem(); drifted.system.description.value = drifted.system.description.value.replace("adjacent", "nearby");
    const warnDrift = vi.fn();
    expect(offer({ feat: drifted }, { warnDrift }).res).toMatchObject({ ok: false, reason: "drifted" });
    expect(warnDrift).toHaveBeenCalledTimes(1);
  });
});

describe("isDevotedGuardianCard", () => {
  const card = (over = {}) => ({ flags: { pf2e: { origin: { type: "feat", rollOptions: [`origin:item:slug:${WARD_EFFECT_SLUG}`] } } }, ...over });
  it("matches the feat's own card, not a roll or another feat", () => {
    expect(isDevotedGuardianCard(card())).toBe(true);
    expect(isDevotedGuardianCard(card({ flags: { pf2e: { context: {}, origin: { type: "feat", rollOptions: [`origin:item:slug:${WARD_EFFECT_SLUG}`] } } } }))).toBe(false);
    expect(isDevotedGuardianCard({ flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:defensive-advance"] } } } })).toBe(false);
    expect(isDevotedGuardianCard({})).toBe(false);
  });
});

describe.each([["plain", false], ["live", true]])("onDevotedGuardianCard (%s shapes)", (_n, live) => {
  const message = (over = {}) => ({
    id: "m1", author: { id: "u1" }, speaker: { scene: "s1", token: "tg" },
    flags: { pf2e: { origin: { type: "feat", rollOptions: [`origin:item:slug:${WARD_EFFECT_SLUG}`] } } }, ...over,
  });
  const deps = (w, over = {}) => ({
    game: { user: { id: "u1", isGM: false }, combats: { contents: [w.combat] } }, isModuleCombat: () => true, notify: vi.fn(),
    choose: vi.fn(async (opts) => opts[0].value), applyWard: vi.fn(async () => ({ applied: true, bonus: 2 })), emit: vi.fn(),
    log: { error: vi.fn() }, localize: (k) => EN[k] ?? `MISSING:${k}`, ...over,
  });

  it("a GM client applies the ward the user chose among the adjacent creatures", async () => {
    const w = build({ live, others: [{ id: "ca", name: "Ally", x: 100, disp: 1 }, { id: "cb", name: "Bo", x: -100, disp: 1 }] });
    const d = deps(w, { game: { user: { id: "u1", isGM: true }, combats: { contents: [w.combat] } }, choose: vi.fn(async () => "cb") });
    await onDevotedGuardianCard(message(), d);
    expect(d.choose).toHaveBeenCalledTimes(1);
    expect(d.choose.mock.calls[0][0].map((o) => o.value).sort()).toEqual(["ca", "cb"]);
    expect(d.applyWard).toHaveBeenCalledTimes(1);
    expect(d.applyWard.mock.calls[0][1].id).toBe("cg");
    expect(d.applyWard.mock.calls[0][2].id).toBe("cb");
  });
  it("a player client asks the GM over the socket instead of writing to the ward's actor", async () => {
    const w = build({ live });
    const d = deps(w);
    await onDevotedGuardianCard(message(), d);
    expect(d.applyWard).not.toHaveBeenCalled();
    expect(d.emit).toHaveBeenCalledWith({ type: RELAY_TYPE, combatId: "k1", guardianId: "cg", wardId: "ca" });
  });
  it("does nothing for another user's card, another turn, an AI-controlled guardian or a dismissed prompt", async () => {
    const w = build({ live });
    for (const [msg, over, ww] of [
      [message({ author: { id: "u2" } }), {}, w],
      [message(), {}, build({ live, current: false })],
      [message(), {}, build({ live, agent: true })],
      [message(), { choose: vi.fn(async () => null) }, w],
    ]) {
      const d = deps(ww, over);
      await onDevotedGuardianCard(msg, d);
      expect(d.applyWard).not.toHaveBeenCalled();
      expect(d.emit).not.toHaveBeenCalled();
    }
  });
  it("tells the player why when the feat is not offered, and keeps the note for an unreadable last action", async () => {
    const lowered = build({ live, shield: shieldOf(REAL.towerShield, { raised: false }) });
    const d1 = deps(lowered);
    await onDevotedGuardianCard(message(), d1);
    expect(d1.notify).toHaveBeenCalledWith(expect.stringMatching(/shield/i));
    expect(d1.emit).not.toHaveBeenCalled();
    const unread = build({ live, log: [] });
    const d2 = deps(unread);
    await onDevotedGuardianCard(message(), d2);
    expect(d2.notify).toHaveBeenCalledWith(expect.stringMatching(/Raise a Shield/));
    expect(d2.emit).toHaveBeenCalledTimes(1);
  });
  it("never throws into the hook", async () => {
    const w = build({ live });
    const d = deps(w, { choose: vi.fn(async () => { throw new Error("boom"); }) });
    await expect(onDevotedGuardianCard(message(), d)).resolves.toBeUndefined();
    expect(d.log.error).toHaveBeenCalled();
  });
});

describe("handleDevotedGuardianRelay (active GM client)", () => {
  const msg = (over = {}) => ({ type: RELAY_TYPE, combatId: "k1", guardianId: "cg", wardId: "ca", ...over });
  const gmDeps = (w, over = {}) => ({
    game: {
      users: { get: () => ({ id: "u1" }), activeGM: { isSelf: true } }, combats: { get: () => w.combat }, user: { isGM: true },
    },
    applyWard: vi.fn(async () => ({ applied: true, bonus: 2 })), log: { error: vi.fn() }, ownsActor: () => true, ...over,
  });
  it("applies a ward the sender owns the guardian of, on its turn, when the offer still holds and the ward is adjacent", async () => {
    const w = build({});
    const d = gmDeps(w);
    expect(await handleDevotedGuardianRelay(msg(), "u1", d)).toBe(true);
    expect(d.applyWard).toHaveBeenCalledTimes(1);
  });
  it("refuses a sender who does not own the guardian, a ward that is not adjacent, a lowered shield, another turn, an AI guardian and a non-GM client", async () => {
    const cases = [
      [msg(), build({}), { ownsActor: () => false }],
      [msg({ wardId: "nope" }), build({}), {}],
      [msg(), build({ others: [{ id: "ca", name: "Far", x: 300, disp: 1 }] }), {}],
      [msg(), build({ shield: shieldOf(REAL.towerShield, { raised: false }) }), {}],
      [msg(), build({ current: false }), {}],
      [msg(), build({ agent: true }), {}],
      [msg({ type: "other" }), build({}), {}],
    ];
    for (const [m, w, over] of cases) {
      const d = gmDeps(w, over);
      expect(await handleDevotedGuardianRelay(m, "u1", d)).toBe(false);
      expect(d.applyWard).not.toHaveBeenCalled();
    }
    const w = build({});
    const d = gmDeps(w, { game: { ...gmDeps(w).game, users: { get: () => ({ id: "u1" }), activeGM: { isSelf: false } } } });
    expect(await handleDevotedGuardianRelay(msg(), "u1", d)).toBe(false);
  });
});

describe.each([["plain", false], ["live", true]])("the AI Champion's Devoted Guardian (%s shapes)", (_n, live) => {
  const two = [
    { id: "ca", name: "Tough", x: 100, ac: 24, hp: 30, disp: 1 },
    { id: "cb", name: "Soft", x: -100, ac: 15, hp: 12, disp: 1 },
    { id: "ce", name: "Enemy", x: 0, ac: 5, hp: 1, disp: -1 },
  ];
  it("offers one entry naming the lowest-AC adjacent ally, never an enemy, with the cost read from the feat", () => {
    const w = build({ live, others: two });
    const entries = devotedGuardianEntries(w.combat, w.guardian, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ itemId: "f1", slug: "devoted-guardian", name: "Devoted Guardian", cost: 1, wardId: "cb" });
    expect(entries[0].summary).toMatch(/Soft/);
  });
  it("offers nothing with only enemies adjacent, a lowered shield, or no actions left", () => {
    const onlyEnemy = build({ live, others: [two[2]] });
    expect(devotedGuardianEntries(onlyEnemy.combat, onlyEnemy.guardian, 3)).toEqual([]);
    const lowered = build({ live, others: two, shield: shieldOf(REAL.towerShield, { raised: false }) });
    expect(devotedGuardianEntries(lowered.combat, lowered.guardian, 3)).toEqual([]);
    const w = build({ live, others: two });
    expect(devotedGuardianEntries(w.combat, w.guardian, 0)).toEqual([]);
  });
  it("executes against the live state: applies the effect to the ward and reports it; a ward no longer adjacent is refused", async () => {
    const w = build({ live, others: two });
    const [entry] = devotedGuardianEntries(w.combat, w.guardian, 3);
    const post = vi.fn();
    const res = await executeDevotedGuardian(w.combat, w.guardian, { ...entry, itemId: entry.itemId }, { post });
    expect(res).toMatchObject({ performed: true, attacks: 0, tone: "success" });
    expect(res.text).toMatch(/Soft/);
    const soft = w.others.find((c) => c.id === "cb");
    expect(soft.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(soft.actor.createEmbeddedDocuments.mock.calls[0][1][0].system.rules[0]).toMatchObject({ selector: "ac", type: "circumstance", value: 2 });
    soft.token.x = 500;
    const again = await executeDevotedGuardian(w.combat, w.guardian, entry, { post });
    expect(again).toEqual({ performed: false });
  });
});

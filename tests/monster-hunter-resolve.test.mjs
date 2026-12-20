import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  EFFECT_UUID, RELAY_TYPE, SOCKET, applyMonsterHunter, resolveMonsterHunter, isRecallKnowledgeCard, preyOf, alliesOf, onHuntPreyEffect,
  FREE_CHECK_OPTION, onRecallKnowledgeCard, handleMonsterHunterRelay, registerMonsterHunterHooks, registerMonsterHunterSocket,
} from "../scripts/monster-hunter.mjs";

// #2593 Task 2: the check, the effect, the receivers, the once-a-day record, the player card (acting client, GM relay) and the AI. Each case runs against a
// plain shape and a live shape (itemTypes, getFlag, a Collection-like items list, prepared otherTags, the TokenMark rule's uuid written back, the Recall
// Knowledge card's context as the system writes it). Fixtures start from the real pack items (tests/fixtures/monster-hunter-real.json).
const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const REAL = JSON.parse(readFileSync(new URL("./fixtures/monster-hunter-real.json", import.meta.url), "utf8"));
const EN = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });
const PREY_TOKEN = "Scene.s1.Token.t-orc";

const featItem = (live, { legendary = false, over = {} } = {}) => {
  const system = structuredClone(REAL.feat.system);
  if (live || legendary) system.traits.otherTags = legendary ? ["legendary-monster-hunter"] : [];
  return { id: "f1", uuid: "Actor.act-me.Item.f1", name: "Monster Hunter", type: "feat", ...(live ? { slug: "monster-hunter" } : {}), system, getOriginData: () => ({ rollOptions: [] }), ...over };
};
const masterItem = (live) => ({ id: "f2", name: "Master Monster Hunter", type: "feat", ...(live ? { slug: "master-monster-hunter" } : {}), system: structuredClone(REAL.master.system) });
const preyEffect = (uuid = PREY_TOKEN) => ({ id: "hp-eff", type: "effect", name: "Effect: Hunt Prey", system: { ...structuredClone(REAL.huntPreyEffect.system), slug: "effect-hunt-prey", rules: [{ key: "TokenMark", slug: "hunted-prey", uuid }] } });

function mkActor(id, live, { feats = [], preyUuid = null, record = null } = {}) {
  const effects = preyUuid ? [preyEffect(preyUuid)] : [];
  const items = [...feats, ...effects];
  const a = { id, name: id, uuid: `Actor.${id}`, type: "character", flags: record ? { [MODULE]: { monsterHunter: record } } : {} };
  a.setFlag = vi.fn(async (scope, key, value) => { a.flags[scope] = { ...(a.flags[scope] ?? {}), [key]: value }; });
  if (!live) return Object.assign(a, { items });
  return Object.assign(a, {
    items: collection(items), getFlag: (scope, key) => a.flags?.[scope]?.[key],
    itemTypes: { feat: items.filter((i) => i.type === "feat"), effect: effects },
  });
}
/** The combatant; disposition 1 = the party side, -1 = the foes. */
const mkC = (id, actor, disposition = 1, over = {}) => ({
  id, name: id, tokenId: `t-${id}`, isDefeated: false, actor,
  token: { id: `t-${id}`, uuid: `Scene.s1.Token.t-${id}`, x: 0, y: 0, width: 1, height: 1, disposition, flags: {} },
  getFlag: (s, k) => (s === MODULE && k === "agentControlled" ? !!over.agent : undefined), ...over,
});
const mkCombat = (members, current) => ({ id: "k1", round: 1, started: true, scene: { id: "s1", grid: { size: G, distance: 5 } }, combatants: collection(members), combatant: current ?? members[0], getFlag: () => undefined });

/** me (the Ranger) hunting the orc; allies a1, a2 (a3 defeated); a foe e1. */
function world({ live = false, feats = null, agent = false, record = null, legendary = false, withPrey = true } = {}) {
  const myFeats = feats ?? [featItem(live, { legendary })];
  const me = mkC("me", mkActor("act-me", live, { feats: myFeats, preyUuid: withPrey ? PREY_TOKEN : null, record }), 1, { agent });
  const orc = mkC("orc", mkActor("act-orc", live), -1);
  const a1 = mkC("a1", mkActor("act-a1", live));
  const a2 = mkC("a2", mkActor("act-a2", live));
  const a3 = mkC("a3", mkActor("act-a3", live), 1, { isDefeated: true });
  const e1 = mkC("e1", mkActor("act-e1", live), -1);
  const combat = mkCombat([me, orc, a1, a2, a3, e1], me);
  return { me, orc, a1, a2, a3, e1, combat, feat: myFeats.find((f) => f.name === "Monster Hunter") };
}
const baseDeps = (over = {}) => ({
  createEffect: vi.fn(async (_ranger, _item, recipient) => ({ id: `eff-${recipient.id}` })), post: vi.fn(), warnDrift: vi.fn(), now: () => 1000, log: { error: vi.fn() }, ...over,
});

describe.each([["plain", false], ["live", true]])("alliesOf and preyOf (%s shapes)", (_n, live) => {
  it("alliesOf: standing non-hostile creatures other than the Ranger, never the foe", () => {
    const w = world({ live });
    expect(alliesOf(w.combat, w.me).map((c) => c.id).sort()).toEqual(["a1", "a2"]);
  });
  it("preyOf reads the Ranger's hunted-prey TokenMark (the token uuid on the rule) and finds that combatant; null with no mark", () => {
    const w = world({ live });
    expect(preyOf(w.combat, w.me.actor)?.id).toBe("orc");
    expect(preyOf(world({ live, withPrey: false }).combat, world({ live, withPrey: false }).me.actor)).toBe(null);
  });
});

describe.each([["plain", false], ["live", true]])("applyMonsterHunter (%s shapes)", (_n, live) => {
  it("a critical success gives the Ranger and the chosen allies the pack effect with the Ranger as origin, records the day and posts one card", async () => {
    const w = world({ live });
    const d = baseDeps();
    const res = await applyMonsterHunter(w.combat, w.me, w.orc, "criticalSuccess", { picked: ["a2"], ai: false }, d);
    expect(res).toMatchObject({ outcome: "criticalSuccess", applied: ["me", "a2"], blocked: null });
    expect(d.createEffect.mock.calls.map((c) => c[2].id)).toEqual(["me", "a2"]);
    for (const [ranger, item, , prey] of d.createEffect.mock.calls) {
      expect(ranger.id).toBe("me");
      expect(item.id).toBe("f1");
      expect(prey.id).toBe("orc");
    }
    expect(w.me.actor.setFlag).toHaveBeenCalledWith(MODULE, "monsterHunter", { "act-orc": 1000 });
    expect(d.post).toHaveBeenCalledTimes(1);
    const card = d.post.mock.calls[0][0];
    expect(card).toContain("me");
    expect(card).toContain("orc");
    expect(card).toContain("critical success");
    expect(card).toContain("+1");
    expect(card).toContain("a2");
    expect(card).not.toContain("a1");
  });
  it("the AI gives it to the Ranger and every standing ally, not the defeated one or the foe", async () => {
    const w = world({ live, agent: true });
    const d = baseDeps();
    const res = await applyMonsterHunter(w.combat, w.me, w.orc, "criticalSuccess", { ai: true }, d);
    expect(res.applied).toEqual(["me", "a1", "a2"]);
  });
  it("a picked id that is the foe, a defeated ally or a stranger is ignored", async () => {
    const w = world({ live });
    const d = baseDeps();
    const res = await applyMonsterHunter(w.combat, w.me, w.orc, "criticalSuccess", { picked: ["e1", "a3", "nobody", "a1"], ai: false }, d);
    expect(res.applied).toEqual(["me", "a1"]);
  });
  it("Legendary Monster Hunter (the feat's prepared otherTags) is +2 on the card", async () => {
    const w = world({ live, legendary: true });
    const d = baseDeps();
    await applyMonsterHunter(w.combat, w.me, w.orc, "criticalSuccess", { picked: [], ai: false }, d);
    expect(d.post.mock.calls[0][0]).toContain("+2");
    const plain = world({ live });
    const d2 = baseDeps();
    await applyMonsterHunter(plain.combat, plain.me, plain.orc, "criticalSuccess", { picked: [], ai: false }, d2);
    expect(d2.post.mock.calls[0][0]).toContain("+1");
    expect(d2.post.mock.calls[0][0]).not.toContain("+2");
  });
  it.each([["success"], ["failure"], ["criticalFailure"], [null]])("%s without Master Monster Hunter creates nothing and records nothing", async (outcome) => {
    const w = world({ live });
    const d = baseDeps();
    const res = await applyMonsterHunter(w.combat, w.me, w.orc, outcome, { picked: ["a1"], ai: false }, d);
    expect(res).toMatchObject({ applied: [], blocked: null });
    expect(d.createEffect).not.toHaveBeenCalled();
    expect(w.me.actor.setFlag).not.toHaveBeenCalled();
    expect(d.post).not.toHaveBeenCalled();
  });
  it("with Master Monster Hunter a success counts, a failure still does not", async () => {
    const w = world({ live, feats: [featItem(live), masterItem(live)] });
    const d = baseDeps();
    expect((await applyMonsterHunter(w.combat, w.me, w.orc, "success", { picked: [], ai: false }, d)).applied).toEqual(["me"]);
    const w2 = world({ live, feats: [featItem(live), masterItem(live)] });
    expect((await applyMonsterHunter(w2.combat, w2.me, w2.orc, "failure", { picked: [], ai: false }, baseDeps())).applied).toEqual([]);
  });
  it("a second critical success against the same creature inside a day creates nothing and the card says why; a day later it does", async () => {
    const w = world({ live });
    const d = baseDeps();
    await applyMonsterHunter(w.combat, w.me, w.orc, "criticalSuccess", { picked: [], ai: false }, d);
    d.createEffect.mockClear();
    d.post.mockClear();
    const again = await applyMonsterHunter(w.combat, w.me, w.orc, "criticalSuccess", { picked: ["a1"], ai: false }, { ...d, now: () => 1000 + 86399 });
    expect(again).toMatchObject({ applied: [], blocked: "oncePerDay" });
    expect(d.createEffect).not.toHaveBeenCalled();
    expect(d.post.mock.calls[0][0]).toContain("once per day");
    const later = await applyMonsterHunter(w.combat, w.me, w.orc, "criticalSuccess", { picked: ["a1"], ai: false }, { ...d, now: () => 1000 + 86400 });
    expect(later).toMatchObject({ applied: ["me", "a1"], blocked: null });
    expect(w.me.actor.setFlag).toHaveBeenLastCalledWith(MODULE, "monsterHunter", { "act-orc": 87400 });
  });
  it("a different prey is a separate record", async () => {
    const w = world({ live, record: { "act-other": 900 } });
    const d = baseDeps();
    const res = await applyMonsterHunter(w.combat, w.me, w.orc, "criticalSuccess", { picked: [], ai: false }, d);
    expect(res.applied).toEqual(["me"]);
    expect(w.me.actor.setFlag).toHaveBeenCalledWith(MODULE, "monsterHunter", { "act-other": 900, "act-orc": 1000 });
  });
  it("a drifted feat text applies nothing and warns once", async () => {
    const drifted = featItem(live, { over: { system: { ...structuredClone(REAL.feat.system), description: { value: "<p>changed</p>" } } } });
    const w = world({ live, feats: [drifted] });
    const d = baseDeps();
    expect(await applyMonsterHunter(w.combat, w.me, w.orc, "criticalSuccess", { picked: [], ai: false }, d)).toMatchObject({ applied: [], blocked: null });
    expect(d.createEffect).not.toHaveBeenCalled();
    expect(d.warnDrift).toHaveBeenCalledTimes(1);
  });
  it("records nothing and says so when no effect could be created; a failing ally does not stop the others", async () => {
    const w = world({ live });
    const none = baseDeps({ createEffect: vi.fn(async () => null) });
    expect((await applyMonsterHunter(w.combat, w.me, w.orc, "criticalSuccess", { picked: ["a1"], ai: false }, none)).applied).toEqual([]);
    expect(w.me.actor.setFlag).not.toHaveBeenCalled();
    const w2 = world({ live });
    const partial = baseDeps({ createEffect: vi.fn(async (_r, _i, rec) => (rec.id === "a1" ? null : { id: `e-${rec.id}` })) });
    expect((await applyMonsterHunter(w2.combat, w2.me, w2.orc, "criticalSuccess", { picked: ["a1", "a2"], ai: false }, partial)).applied).toEqual(["me", "a2"]);
    expect(w2.me.actor.setFlag).toHaveBeenCalledTimes(1);
  });
});

describe.each([["plain", false], ["live", true]])("resolveMonsterHunter, the AI and GM-run path (%s shapes)", (_n, live) => {
  const recallDeps = (outcome, over = {}) => baseDeps({ recall: vi.fn(async () => ({ rolled: true, outcome })), skill: vi.fn(() => "nature"), ...over });
  it("rolls Recall Knowledge once about the prey with the chosen skill and gives the bonus on a critical success", async () => {
    const w = world({ live, agent: true });
    const d = recallDeps("criticalSuccess");
    const res = await resolveMonsterHunter(w.combat, w.me, { prey: w.orc }, d);
    expect(d.recall).toHaveBeenCalledTimes(1);
    expect(d.recall.mock.calls[0][1].id).toBe("orc");
    expect(d.recall.mock.calls[0][2]).toEqual({ statistic: "nature" });
    expect(res).toMatchObject({ rolled: true, outcome: "criticalSuccess", applied: ["me", "a1", "a2"] });
  });
  it("reads the prey from the mark when none is passed", async () => {
    const w = world({ live, agent: true });
    const d = recallDeps("criticalSuccess");
    expect((await resolveMonsterHunter(w.combat, w.me, {}, d)).applied).toEqual(["me", "a1", "a2"]);
    expect(d.recall.mock.calls[0][1].id).toBe("orc");
  });
  it("a success, a failure and an unrolled check give nothing", async () => {
    for (const result of [{ rolled: true, outcome: "success" }, { rolled: true, outcome: "failure" }, { rolled: false, outcome: null }]) {
      const w = world({ live, agent: true });
      const d = baseDeps({ recall: vi.fn(async () => result), skill: () => "nature" });
      expect((await resolveMonsterHunter(w.combat, w.me, { prey: w.orc }, d)).applied).toEqual([]);
      expect(d.createEffect).not.toHaveBeenCalled();
    }
  });
  it("rolls nothing without the real feat or without a prey", async () => {
    const none = world({ live, agent: true, feats: [] });
    const d = recallDeps("criticalSuccess");
    expect((await resolveMonsterHunter(none.combat, none.me, { prey: none.orc }, d)).rolled).toBe(false);
    const noPrey = world({ live, agent: true, withPrey: false });
    expect((await resolveMonsterHunter(noPrey.combat, noPrey.me, {}, d)).rolled).toBe(false);
    expect(d.recall).not.toHaveBeenCalled();
  });
  it("never throws when the roll throws", async () => {
    const w = world({ live, agent: true });
    const d = baseDeps({ recall: vi.fn(async () => { throw new Error("boom"); }), skill: () => "nature" });
    await expect(resolveMonsterHunter(w.combat, w.me, { prey: w.orc }, d)).resolves.toMatchObject({ applied: [] });
  });
});

// --- the player: the Hunt Prey effect offers the check, the Recall Knowledge card awards the bonus ------------------------------------------------------------

const rkCard = (over = {}, ctx = {}) => ({
  id: "m-rk", author: { id: "u1" }, speaker: { actor: "act-me", token: "t-me", scene: "s1" },
  flags: { pf2e: { context: { type: "skill-check", domains: ["nature", "skill-check"], options: ["action:recall-knowledge", "action:recall-knowledge:nature"], outcome: "criticalSuccess", target: { actor: "Actor.act-orc", token: PREY_TOKEN }, ...ctx } } }, ...over,
});

/**
 * The LIVE card shape (v0.134.343, read from real messages): pf2e's Recall Knowledge roll carries `context.target: null` (the DC is a hidden numeric one, so
 * Statistic.roll builds no target context), `origin` of the ranger, the actor-wide `feature:*` / `self:effect:hunt-prey` options, and `outcome`.
 */
const liveRkCard = (options = [], ctx = {}, over = {}) => rkCard(over, {
  target: null, origin: { actor: "Actor.act-me", token: "Scene.s1.Token.t-me" }, token: "t-me", actor: "act-me",
  options: ["action:recall-knowledge", "action:recall-knowledge:society", "feat:monster-hunter", "feature:hunt-prey", "grants-hunt-prey", "item:trait:secret", "origin:effect:hunt-prey", "secret", "self:effect:hunt-prey", ...options], ...ctx,
});

function playerWorld({ live = false, isGM = false, ...rest } = {}) {
  const w = world({ live, ...rest });
  const user = { id: "u1", isGM };
  const deps = {
    game: { user, users: { get: (id) => ({ id }), activeGM: { isSelf: isGM } }, combats: { get: () => w.combat }, messages: new Map([["m-rk", rkCard()]]), time: { worldTime: 1000 } },
    combatOf: () => ({ combat: w.combat, combatant: w.me }), combatOfActor: () => ({ combat: w.combat, combatant: w.me }),
    emit: vi.fn(), confirm: vi.fn(async () => true), pickAllies: vi.fn(async () => ["a2"]), recall: vi.fn(async () => ({ rolled: true, outcome: "criticalSuccess" })),
    skill: () => "nature", ownsActor: () => true, processed: new Set(), handled: new Set(), ...baseDeps(),
  };
  return { ...w, user, deps };
}

describe("isRecallKnowledgeCard", () => {
  it("is true for a Recall Knowledge skill check card and false for another check, a non-check or nothing", () => {
    expect(isRecallKnowledgeCard(rkCard())).toBe(true);
    expect(isRecallKnowledgeCard(rkCard({}, { options: ["action:demoralize"] }))).toBe(false);
    expect(isRecallKnowledgeCard(rkCard({}, { type: "attack-roll" }))).toBe(false);
    expect(isRecallKnowledgeCard({ flags: {} })).toBe(false);
    expect(EFFECT_UUID).toContain("feat-effects");
  });
});

describe.each([["plain", false], ["live", true]])("onHuntPreyEffect (%s shapes, the acting client)", (_n, live) => {
  const huntPreyDoc = (w, over = {}) => ({ id: "hp-eff", type: "effect", parent: w.me.actor, system: { rules: [{ key: "TokenMark", slug: "hunted-prey", uuid: PREY_TOKEN }] }, ...over });
  it("offers the free check; accepting rolls Recall Knowledge once about the prey (no action spent, no effect written here)", async () => {
    const w = playerWorld({ live });
    await onHuntPreyEffect(huntPreyDoc(w), "u1", w.deps);
    expect(w.deps.confirm).toHaveBeenCalledTimes(1);
    expect(w.deps.recall).toHaveBeenCalledTimes(1);
    expect(w.deps.recall.mock.calls[0][1].id).toBe("orc");
    expect(w.deps.recall.mock.calls[0][2]).toEqual({ statistic: "nature", rollOptions: [FREE_CHECK_OPTION] });
    expect(w.deps.createEffect).not.toHaveBeenCalled();
    expect(w.deps.emit).not.toHaveBeenCalled();
  });
  it("declining rolls nothing and spends nothing", async () => {
    const w = playerWorld({ live });
    w.deps.confirm = vi.fn(async () => false);
    await onHuntPreyEffect(huntPreyDoc(w), "u1", w.deps);
    expect(w.deps.recall).not.toHaveBeenCalled();
    expect(w.deps.createEffect).not.toHaveBeenCalled();
  });
  it("offers once per effect even if the hook fires twice", async () => {
    const w = playerWorld({ live });
    await onHuntPreyEffect(huntPreyDoc(w), "u1", w.deps);
    await onHuntPreyEffect(huntPreyDoc(w), "u1", w.deps);
    expect(w.deps.recall).toHaveBeenCalledTimes(1);
  });
  it("ignores another user's effect, another effect, an agent-controlled Ranger, off turn, a missing or drifted feat", async () => {
    const mk = (opts) => playerWorld({ live, ...opts });
    const a = mk({});
    await onHuntPreyEffect(huntPreyDoc(a), "u2", a.deps);
    const b = mk({});
    await onHuntPreyEffect(huntPreyDoc(b, { system: { rules: [{ key: "TokenMark", slug: "devise-a-stratagem", uuid: PREY_TOKEN }] } }), "u1", b.deps);
    const c = mk({ agent: true });
    await onHuntPreyEffect(huntPreyDoc(c), "u1", c.deps);
    const d = mk({});
    d.combat.combatant = d.a1;
    await onHuntPreyEffect(huntPreyDoc(d), "u1", d.deps);
    const e = mk({ feats: [] });
    await onHuntPreyEffect(huntPreyDoc(e), "u1", e.deps);
    const f = mk({ feats: [featItem(live, { over: { system: { ...structuredClone(REAL.feat.system), description: { value: "<p>x</p>" } } } })] });
    await onHuntPreyEffect(huntPreyDoc(f), "u1", f.deps);
    for (const w of [a, b, c, d, e, f]) {
      expect(w.deps.confirm).not.toHaveBeenCalled();
      expect(w.deps.recall).not.toHaveBeenCalled();
    }
    expect(f.deps.warnDrift).toHaveBeenCalledTimes(1);
  });
});

describe.each([["plain", false], ["live", true]])("onRecallKnowledgeCard (%s shapes, the acting client)", (_n, live) => {
  it("a player client with a critical success on the prey asks which allies to tell and sends the card to the active GM client, writing nothing itself", async () => {
    const w = playerWorld({ live });
    await onRecallKnowledgeCard(rkCard(), w.deps);
    expect(w.deps.pickAllies).toHaveBeenCalledTimes(1);
    expect(w.deps.pickAllies.mock.calls[0][0].map((c) => c.id).sort()).toEqual(["a1", "a2"]);
    expect(w.deps.createEffect).not.toHaveBeenCalled();
    expect(w.me.actor.setFlag).not.toHaveBeenCalled();
    expect(w.deps.emit).toHaveBeenCalledTimes(1);
    expect(w.deps.emit.mock.calls[0][0]).toEqual({ type: RELAY_TYPE, combatId: "k1", combatantId: "me", cardMessageId: "m-rk", picked: ["a2"] });
  });
  it("a GM client applies at once to the Ranger and the picked allies", async () => {
    const w = playerWorld({ live, isGM: true });
    await onRecallKnowledgeCard(rkCard(), w.deps);
    expect(w.deps.createEffect.mock.calls.map((c) => c[2].id)).toEqual(["me", "a2"]);
    expect(w.deps.emit).not.toHaveBeenCalled();
  });
  it("a success counts only with Master Monster Hunter; a failure never", async () => {
    const plain = playerWorld({ live });
    await onRecallKnowledgeCard(rkCard({}, { outcome: "success" }), plain.deps);
    expect(plain.deps.emit).not.toHaveBeenCalled();
    const master = playerWorld({ live, feats: [featItem(live), masterItem(live)] });
    await onRecallKnowledgeCard(rkCard({}, { outcome: "success" }), master.deps);
    expect(master.deps.emit).toHaveBeenCalledTimes(1);
    const failed = playerWorld({ live, feats: [featItem(live), masterItem(live)] });
    await onRecallKnowledgeCard(rkCard({}, { outcome: "failure" }), failed.deps);
    expect(failed.deps.emit).not.toHaveBeenCalled();
  });
  it("counts a later critical success on the same prey, not on another creature or with no target", async () => {
    const other = playerWorld({ live });
    await onRecallKnowledgeCard(rkCard({}, { target: { actor: "Actor.act-e1", token: "Scene.s1.Token.t-e1" } }), other.deps);
    const none = playerWorld({ live });
    await onRecallKnowledgeCard(rkCard({}, { target: undefined }), none.deps);
    expect(other.deps.emit).not.toHaveBeenCalled();
    expect(none.deps.emit).not.toHaveBeenCalled();
  });
  it("the module's own free check (its roll option on the card, target null as pf2e writes it live) is about the Ranger's marked prey: asks the allies and sends the card", async () => {
    const w = playerWorld({ live });
    await onRecallKnowledgeCard(liveRkCard([FREE_CHECK_OPTION]), w.deps);
    expect(w.deps.pickAllies).toHaveBeenCalledTimes(1);
    expect(w.deps.emit).toHaveBeenCalledTimes(1);
    expect(w.deps.emit.mock.calls[0][0]).toEqual({ type: RELAY_TYPE, combatId: "k1", combatantId: "me", cardMessageId: "m-rk", picked: ["a2"] });
  });
  it("a GM client applies that null-target free check at once", async () => {
    const w = playerWorld({ live, isGM: true });
    await onRecallKnowledgeCard(liveRkCard([FREE_CHECK_OPTION]), w.deps);
    expect(w.deps.createEffect.mock.calls.map((c) => c[2].id)).toEqual(["me", "a2"]);
  });
  it("a null-target card without the module's marker (the actor-wide hunt-prey options are not one), a marker with no prey, a poor degree, or another user's card does nothing", async () => {
    const a = playerWorld({ live });
    await onRecallKnowledgeCard(liveRkCard(), a.deps);
    const b = playerWorld({ live, withPrey: false });
    await onRecallKnowledgeCard(liveRkCard([FREE_CHECK_OPTION]), b.deps);
    const c = playerWorld({ live });
    await onRecallKnowledgeCard(liveRkCard([FREE_CHECK_OPTION], { outcome: "failure" }), c.deps);
    const e = playerWorld({ live });
    await onRecallKnowledgeCard(liveRkCard([FREE_CHECK_OPTION], {}, { author: { id: "u2" } }), e.deps);
    for (const w of [a, b, c, e]) { expect(w.deps.emit).not.toHaveBeenCalled(); expect(w.deps.pickAllies).not.toHaveBeenCalled(); }
  });
  it("a real target that is another creature stays ignored even with the marker", async () => {
    const w = playerWorld({ live });
    await onRecallKnowledgeCard(liveRkCard([FREE_CHECK_OPTION], { target: { actor: "Actor.act-e1", token: "Scene.s1.Token.t-e1" } }), w.deps);
    expect(w.deps.emit).not.toHaveBeenCalled();
  });
  it("a target that names no token (an actor-only target) is not the prey, even with the marker", async () => {
    const w = playerWorld({ live });
    await onRecallKnowledgeCard(liveRkCard([FREE_CHECK_OPTION], { target: { actor: "Actor.act-orc", token: null } }), w.deps);
    expect(w.deps.emit).not.toHaveBeenCalled();
  });
  it("inside the day it asks nobody and still sends the card, so the GM posts that the once-a-day rule applies", async () => {
    const w = playerWorld({ live, record: { "act-orc": 500 } });
    await onRecallKnowledgeCard(rkCard(), w.deps);
    expect(w.deps.pickAllies).not.toHaveBeenCalled();
    expect(w.deps.emit.mock.calls[0][0].picked).toEqual([]);
  });
  it("resolves once per card even if the hook fires twice, and skips the prompt with no allies", async () => {
    const w = playerWorld({ live });
    await onRecallKnowledgeCard(rkCard(), w.deps);
    await onRecallKnowledgeCard(rkCard(), w.deps);
    expect(w.deps.emit).toHaveBeenCalledTimes(1);
    const alone = playerWorld({ live });
    for (const id of ["a1", "a2"]) alone.combat.combatants.get(id).isDefeated = true;
    await onRecallKnowledgeCard(rkCard(), alone.deps);
    expect(alone.deps.pickAllies).not.toHaveBeenCalled();
  });
  it("ignores another user's card, an agent-controlled Ranger, a non-Recall-Knowledge card, off turn, no feat and a drifted feat", async () => {
    const mk = (opts) => playerWorld({ live, ...opts });
    const a = mk({});
    await onRecallKnowledgeCard(rkCard({ author: { id: "u2" } }), a.deps);
    const b = mk({ agent: true });
    await onRecallKnowledgeCard(rkCard(), b.deps);
    const c = mk({});
    await onRecallKnowledgeCard(rkCard({}, { options: ["action:demoralize"] }), c.deps);
    const d = mk({});
    d.combat.combatant = d.a1;
    await onRecallKnowledgeCard(rkCard(), d.deps);
    const e = mk({ feats: [] });
    await onRecallKnowledgeCard(rkCard(), e.deps);
    const f = mk({ feats: [featItem(live, { over: { system: { ...structuredClone(REAL.feat.system), description: { value: "<p>x</p>" } } } })] });
    await onRecallKnowledgeCard(rkCard(), f.deps);
    for (const w of [a, b, c, d, e, f]) expect(w.deps.emit).not.toHaveBeenCalled();
    expect(f.deps.warnDrift).toHaveBeenCalledTimes(1);
  });
});

describe.each([["plain", false], ["live", true]])("handleMonsterHunterRelay (%s shapes, the active GM client)", (_n, live) => {
  const msg = (over = {}) => ({ type: RELAY_TYPE, combatId: "k1", combatantId: "me", cardMessageId: "m-rk", picked: ["a2", "e1"], ...over });
  const gm = (opts = {}) => {
    const w = playerWorld({ live, isGM: true, ...opts });
    w.deps.game.users = { get: (id) => ({ id }), activeGM: { isSelf: true } };
    return w;
  };
  it("reads the outcome from the card itself and tells the Ranger plus the picked allies that are allies, once per card", async () => {
    const w = gm();
    expect(await handleMonsterHunterRelay(msg({ outcome: "criticalFailure" }), "u1", w.deps)).toBe(true);
    expect(w.deps.createEffect.mock.calls.map((c) => c[2].id)).toEqual(["me", "a2"]); // the foe e1 is dropped
    expect(await handleMonsterHunterRelay(msg(), "u1", w.deps)).toBe(false);
    expect(w.deps.createEffect).toHaveBeenCalledTimes(2);
  });
  it("re-reads a live null-target card by the same rule: the module's marker applies once, a card without it applies nothing", async () => {
    const w = gm();
    w.deps.game.messages.set("m-rk", liveRkCard([FREE_CHECK_OPTION]));
    expect(await handleMonsterHunterRelay(msg(), "u1", w.deps)).toBe(true);
    expect(w.deps.createEffect.mock.calls.map((c) => c[2].id)).toEqual(["me", "a2"]);
    expect(await handleMonsterHunterRelay(msg(), "u1", w.deps)).toBe(false);
    const n = gm();
    n.deps.game.messages.set("m-rk", liveRkCard());
    expect(await handleMonsterHunterRelay(msg(), "u1", n.deps)).toBe(false);
    expect(n.deps.createEffect).not.toHaveBeenCalled();
  });
  it("a sender-supplied outcome is never trusted: a success card with a claimed critical success applies nothing", async () => {
    const w = gm();
    w.deps.game.messages.set("m-rk", rkCard({}, { outcome: "success" }));
    expect(await handleMonsterHunterRelay(msg({ outcome: "criticalSuccess" }), "u1", w.deps)).toBe(false);
    expect(w.deps.createEffect).not.toHaveBeenCalled();
  });
  it("refuses a sender who does not own the actor, a card by another author or for another actor or creature, a missing card or combat, a wrong type, a bad pick list", async () => {
    const cases = [
      [msg(), { ownsActor: () => false }],
      [msg(), { card: rkCard({ author: { id: "u9" } }) }],
      [msg(), { card: rkCard({ speaker: { actor: "act-a1", token: "t-a1", scene: "s1" } }) }],
      [msg(), { card: rkCard({}, { target: { actor: "Actor.act-e1", token: "Scene.s1.Token.t-e1" } }) }],
      [msg(), { card: rkCard({}, { options: ["action:demoralize"] }) }],
      [msg({ cardMessageId: "nope" }), {}],
      [msg({ combatId: "nope" }), { noCombat: true }],
      [msg({ combatantId: "nope" }), {}],
      [msg({ type: "other" }), {}],
      [msg({ picked: "a1" }), {}],
      [msg({ picked: [1, {}] }), {}],
    ];
    for (const [m, over] of cases) {
      const w = gm();
      if (over.ownsActor) w.deps.ownsActor = over.ownsActor;
      if (over.card) w.deps.game.messages.set("m-rk", over.card);
      if (over.noCombat) w.deps.game.combats = { get: () => null };
      expect(await handleMonsterHunterRelay(m, "u1", w.deps)).toBe(false);
      expect(w.deps.createEffect).not.toHaveBeenCalled();
    }
  });
  it("refuses off turn, an agent-controlled Ranger, a non-active-GM client, a missing or drifted feat, a Ranger with no hunted prey and a second bonus inside the day", async () => {
    const off = gm();
    off.combat.combatant = off.a1;
    const ai = gm({ agent: true });
    const notGm = gm();
    notGm.deps.game.users = { get: (id) => ({ id }), activeGM: { isSelf: false } };
    const noFeat = gm({ feats: [] });
    const drifted = gm({ feats: [featItem(live, { over: { system: { ...structuredClone(REAL.feat.system), description: { value: "<p>x</p>" } } } })] });
    const noPrey = gm({ withPrey: false });
    for (const w of [off, ai, notGm, noFeat, drifted, noPrey]) {
      expect(await handleMonsterHunterRelay(msg(), "u1", w.deps)).toBe(false);
      expect(w.deps.createEffect).not.toHaveBeenCalled();
    }
    const used = gm({ record: { "act-orc": 900 } });
    expect(await handleMonsterHunterRelay(msg(), "u1", used.deps)).toBe(false);
    expect(used.deps.createEffect).not.toHaveBeenCalled();
    expect(used.deps.post.mock.calls[0][0]).toContain("once per day"); // the card still says why
  });
});

describe("registration", () => {
  it("registers the card hook and the Hunt Prey effect hook (the effect hook passes the creating user)", () => {
    const hooks = { on: vi.fn() };
    registerMonsterHunterHooks(hooks);
    expect(hooks.on.mock.calls.map((c) => c[0]).sort()).toEqual(["createChatMessage", "createItem"]);
  });
  it("the socket receiver listens on the module channel; a missing socket logs", () => {
    const socket = { on: vi.fn() };
    registerMonsterHunterSocket(socket);
    expect(socket.on).toHaveBeenCalledWith(SOCKET, expect.any(Function));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    registerMonsterHunterSocket(null);
    expect(log).toHaveBeenCalled();
  });
  it("has its lang strings", () => {
    for (const k of ["Drift", "RollTitle", "RollContent", "Roll", "Decline", "PickTitle", "PickContent", "Tell"]) expect(EN[`PF2EDC.Dungeon.Combat.MonsterHunter.${k}`]).toBeTruthy();
  });
});

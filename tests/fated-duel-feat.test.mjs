import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { fatedDuelOffer, fatedDuelEntries, askFatedDuelAccept, executeFatedDuel, mythicProficiencyValue } from "../scripts/fated-duel-feat.mjs";
import { readDuels, writeDuels, makeDuel, FATED_DUEL_ACCEPT_DEF, WEEKLY_FLAG, WEEK_SECONDS } from "../scripts/fated-duel.mjs";
import { reactionCandidateId } from "../scripts/npc-reactions.mjs";
import { resetMythicRefunds } from "../scripts/mythic-points.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2175 Task 2: declaring, accepting and refusing. The feat is the real pf2e 8.7.2 pack item (feats/archetype/prophesied-monarch/fated-duel.json); every
// case runs with the plain shapes (items an Array, flags a plain store) and the live shapes (actor.items a Collection with itemTypes, flags read through
// getFlag/setFlag, mythic points under system.resources.mythicPoints { value, max } Numbers, world time a Number, the duel record an Array under a combat
// flag, tokens carrying x/y/width/height). The reaction decision runs through the real resolveReactions / decideReaction path.
const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const data = checkPf2eDataDir();
let REAL;
beforeAll(() => {
  if (data.missing) return;
  requirePf2eDataDir();
  REAL = JSON.parse(readFileSync(`${data.packsDir}/feats/archetype/prophesied-monarch/fated-duel.json`, "utf8"));
});

const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });
const featItem = (text) => ({ id: "f1", name: "Fated Duel", type: "feat", slug: "fated-duel", system: { ...structuredClone(REAL.system), slug: "fated-duel", description: { value: text ?? REAL.system.description.value } } });

function mkActor(id, live, { type = "character", feat = featItem(), points = 2, max = 3, flags = {}, level = 18 } = {}) {
  const store = { ...flags };
  const items = feat ? [feat] : [];
  const actor = {
    id, name: id, type, level, system: { resources: { mythicPoints: { value: points, max } }, attributes: { hp: { value: 100, max: 100 } } },
    getFlag: (m, k) => (m === MODULE ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) store[k] = v; }),
    update: vi.fn(async (changes) => { for (const [path, v] of Object.entries(changes)) if (path === "system.resources.mythicPoints.value") actor.system.resources.mythicPoints.value = v; }),
    _store: store,
  };
  if (live) return Object.assign(actor, { items: collection(items), itemTypes: { feat: items } });
  return Object.assign(actor, { items });
}
const mkC = (id, gx, gy, actor, { agent = true, defeated = false } = {}) => ({
  id, name: id, tokenId: `t-${id}`, actorId: actor.id, isDefeated: defeated, actor,
  token: { x: gx * G, y: gy * G, width: 1, height: 1, disposition: 1 },
  getFlag: (m, k) => (m === MODULE && k === "agentControlled" ? agent : undefined),
});
function mkCombat(members) {
  const flags = {};
  return {
    id: "k1", round: 1, started: true, combatants: collection(members), turns: members, scene: { id: "s1", grid: { size: G, distance: 5 } },
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) flags[k] = v; }),
  };
}

const baseDeps = (over = {}) => ({
  now: () => 5000, post: vi.fn(async () => {}), randomId: () => "rid", pwol: () => false, makeModifier: (o) => ({ ...o }),
  demoralize: vi.fn(async () => ({ status: "rolled", outcome: "success", text: "frightened 1" })),
  ...over,
});

/** The duelist `me` at (5,5) and `orc` at gx. */
function world({ live = false, orcGx = 8, orcAgent = true, meOver = {}, orcOver = {} } = {}) {
  const me = mkC("me", 5, 5, mkActor("act-me", live, meOver));
  const orc = mkC("orc", orcGx, 5, mkActor("act-orc", live, { type: "npc", feat: null, ...orcOver }), { agent: orcAgent });
  const combat = mkCombat([me, orc]);
  combat.combatant = me;
  const deps = baseDeps({ opponents: () => [orc], resolveOpponent: (_c, _m, id) => (id === orc.id ? orc : null) });
  return { me, orc, combat, deps };
}

const acceptFor = (orc) => ({ requestDecisionFor: () => async () => ({ candidateId: reactionCandidateId(FATED_DUEL_ACCEPT_DEF.id, orc.id) }) });
const declineFor = () => ({ requestDecisionFor: () => async () => ({ candidateId: "decline" }) });

beforeEach(() => resetMythicRefunds());

describe.skipIf(data.missing).each([["plain", false], ["live", true]])("the offer (%s shapes)", (_n, live) => {
  it("offers one entry per opponent within 30 feet, at the item's own cost", () => {
    const { me, combat, deps } = world({ live });
    const entries = fatedDuelEntries(combat, me, 3, deps);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ itemId: "f1", slug: "fated-duel", name: "Fated Duel", cost: 1, targetId: "orc" });
    expect(entries[0].traits).toContain("mythic");
    expect(entries[0].summary).toContain("orc");
  });
  it("offers an opponent at exactly 30 feet and not at 35", () => {
    const at = (gx) => { const w = world({ live, orcGx: gx }); return fatedDuelEntries(w.combat, w.me, 3, w.deps); };
    expect(at(11)).toHaveLength(1); // PF2e distance: 6 squares = 30 ft
    expect(at(12)).toHaveLength(0); // 7 squares = 35 ft
  });
  it.each([
    ["no Mythic Point", { meOver: { points: 0 } }, 3],
    ["a weekly use spent", { meOver: { flags: { [WEEKLY_FLAG]: 5000 - WEEK_SECONDS + 1 } } }, 3],
    ["an NPC duelist", { meOver: { type: "npc" } }, 3],
    ["no feat", { meOver: { feat: null } }, 3],
    ["a drifted description", { meOver: { feat: "drift" } }, 3],
    ["no action left", {}, 0],
  ])("offers nothing with %s", (_label, over, actions) => {
    const o = { ...over };
    if (o.meOver?.feat === "drift") o.meOver = { ...o.meOver, feat: featItem(REAL.system.description.value.replace("1 minute", "2 minutes")) };
    const { me, combat, deps } = world({ live, ...o });
    expect(fatedDuelEntries(combat, me, actions, deps)).toEqual([]);
  });
  it("offers the use again once a full week has passed", () => {
    const { me, combat, deps } = world({ live, meOver: { flags: { [WEEKLY_FLAG]: 5000 - WEEK_SECONDS } } });
    expect(fatedDuelEntries(combat, me, 3, deps)).toHaveLength(1);
  });
  it("offers nothing to a creature already in a duel, nor against one", async () => {
    const w = world({ live });
    await writeDuels(w.combat, [makeDuel({ a: { id: "me", actorId: "act-me" }, b: { id: "zz", actorId: "zz-a" }, now: 0, id: "d0" })]);
    expect(fatedDuelEntries(w.combat, w.me, 3, w.deps)).toEqual([]);
    const v = world({ live });
    await writeDuels(v.combat, [makeDuel({ a: { id: "orc", actorId: "act-orc" }, b: { id: "zz", actorId: "zz-a" }, now: 0, id: "d0" })]);
    expect(fatedDuelEntries(v.combat, v.me, 3, v.deps)).toEqual([]);
  });
  it("skips a defeated opponent and one without a token", () => {
    const w = world({ live });
    w.orc.isDefeated = true;
    expect(fatedDuelEntries(w.combat, w.me, 3, w.deps)).toEqual([]);
    const v = world({ live });
    v.orc.token = null;
    expect(fatedDuelEntries(v.combat, v.me, 3, v.deps)).toEqual([]);
  });
  it("never throws on a broken dependency", () => {
    const w = world({ live });
    expect(fatedDuelEntries(w.combat, w.me, 3, { ...w.deps, opponents: () => { throw new Error("x"); } })).toEqual([]);
  });
  it("reports why it is not offered", () => {
    const w = world({ live, meOver: { points: 0 } });
    expect(fatedDuelOffer(w.combat, w.me, w.deps)).toMatchObject({ ok: false, reason: "no-point" });
  });
});

describe.skipIf(data.missing)("the duel record helpers", () => {
  it("reads an Array flag, and nothing malformed", async () => {
    const c = mkCombat([]);
    expect(readDuels(c)).toEqual([]);
    await writeDuels(c, [makeDuel({ a: { id: "a", actorId: "x" }, b: { id: "b", actorId: "y" }, now: 1, id: "d" })]);
    expect(Array.isArray(c.getFlag(MODULE, "fatedDuels"))).toBe(true);
    expect(readDuels(c)).toHaveLength(1);
    c.setFlag(MODULE, "fatedDuels", { not: "an array" });
    expect(readDuels(c)).toEqual([]);
    c.setFlag(MODULE, "fatedDuels", [null, 3, { id: "d2", aId: "a", bId: "b" }]);
    expect(readDuels(c).map((d) => d.id)).toEqual(["d2"]);
  });
});

describe.skipIf(data.missing)("askFatedDuelAccept", () => {
  it("an AI opponent answering Accept accepts, with the decision's own source", async () => {
    const { me, orc, combat } = world();
    expect(await askFatedDuelAccept(combat, me, orc, { deps: acceptFor(orc) })).toEqual({ accepted: true, source: "model" });
  });
  it("an AI opponent declining refuses; a failing service refuses through the fallback", async () => {
    const { me, orc, combat } = world();
    expect(await askFatedDuelAccept(combat, me, orc, { deps: declineFor() })).toEqual({ accepted: false, source: "declined" });
    const r = await askFatedDuelAccept(combat, me, orc, { deps: { requestDecisionFor: () => async () => { throw new Error("down"); } } });
    expect(r.accepted).toBe(false);
    expect(r.source).toBe("fallback");
  });
  it("a player opponent: Accept accepts; Decline, a timeout and no connected owner all refuse", async () => {
    const mk = () => { const w = world({ orcAgent: false }); return w; };
    const a = mk();
    const id = reactionCandidateId(FATED_DUEL_ACCEPT_DEF.id, "orc");
    expect(await askFatedDuelAccept(a.combat, a.me, a.orc, { deps: { ownersFor: () => [{ id: "u1" }], requestPlayerDecisionFor: async () => ({ choiceId: id, source: "player" }) } })).toEqual({ accepted: true, source: "player" });
    const b = mk();
    expect((await askFatedDuelAccept(b.combat, b.me, b.orc, { deps: { ownersFor: () => [{ id: "u1" }], requestPlayerDecisionFor: async () => ({ source: "timeout" }) } })).accepted).toBe(false);
    const c = mk();
    expect((await askFatedDuelAccept(c.combat, c.me, c.orc, { deps: { ownersFor: () => [{ id: "u1" }], requestPlayerDecisionFor: async () => ({ choiceId: "decline", source: "declined" }) } })).accepted).toBe(false);
    const d = mk();
    const prompt = vi.fn();
    expect(await askFatedDuelAccept(d.combat, d.me, d.orc, { deps: { ownersFor: () => [], requestPlayerDecisionFor: prompt } })).toEqual({ accepted: false, source: "none" });
    expect(prompt).not.toHaveBeenCalled();
  });
  it("a defeated opponent or one with no token is never asked", async () => {
    const asked = vi.fn();
    const w = world();
    w.orc.isDefeated = true;
    expect(await askFatedDuelAccept(w.combat, w.me, w.orc, { deps: { requestDecisionFor: asked } })).toEqual({ accepted: false, source: "none" });
    expect(asked).not.toHaveBeenCalled();
  });
});

describe.skipIf(data.missing).each([["plain", false], ["live", true]])("executeFatedDuel (%s shapes)", (_n, live) => {
  const candidate = (over = {}) => ({ type: "feat", kind: "fatedDuel", itemId: "f1", slug: "fated-duel", name: "Fated Duel", cost: 1, targetId: "orc", ...over });

  it("spends one point and writes the weekly record BEFORE asking, then an accepted duel writes one record", async () => {
    const w = world({ live });
    let atAsk = null;
    w.deps.reactionDeps = {
      requestDecisionFor: () => async () => {
        atAsk = { points: w.me.actor.system.resources.mythicPoints.value, weekly: w.me.actor._store[WEEKLY_FLAG] };
        return { candidateId: reactionCandidateId(FATED_DUEL_ACCEPT_DEF.id, "orc") };
      },
    };
    const result = await executeFatedDuel(w.combat, w.me, candidate(), w.deps);
    expect(atAsk).toEqual({ points: 1, weekly: 5000 });
    expect(result).toMatchObject({ performed: true, attacks: 0, tone: "success" });
    const duels = readDuels(w.combat);
    expect(duels).toEqual([{ id: "me-5000", aId: "me", bId: "orc", aActorId: "act-me", bActorId: "act-orc", startWorldTime: 5000, doomed: 0 }]);
    expect(w.me.actor.system.resources.mythicPoints.value).toBe(1);
    expect(w.deps.demoralize).not.toHaveBeenCalled();
  });

  it.each([
    ["an AI opponent declining", () => ({ requestDecisionFor: () => async () => ({ candidateId: "decline" }) }), true],
    ["a timeout", () => ({ requestDecisionFor: () => async () => null }), true],
    ["a player opponent's Decline", () => ({ ownersFor: () => [{ id: "u" }], requestPlayerDecisionFor: async () => ({ choiceId: "decline", source: "declined" }) }), false],
    ["no connected owner", () => ({ ownersFor: () => [], requestPlayerDecisionFor: vi.fn() }), false],
  ])("refuses on %s: returns exactly one point, Demoralizes at mythic proficiency, leaves the weekly use spent", async (_l, reactionDeps, agent) => {
    const w = world({ live, orcAgent: agent });
    w.deps.reactionDeps = reactionDeps();
    const result = await executeFatedDuel(w.combat, w.me, candidate(), w.deps);
    expect(result.performed).toBe(true);
    expect(readDuels(w.combat)).toEqual([]);
    expect(w.me.actor.system.resources.mythicPoints.value).toBe(2);
    expect(w.me.actor.update).toHaveBeenCalledTimes(2);
    expect(w.me.actor._store[WEEKLY_FLAG]).toBe(5000);
    expect(w.deps.demoralize).toHaveBeenCalledTimes(1);
    const [, duelist, opponent, opts] = w.deps.demoralize.mock.calls[0];
    expect(duelist).toBe(w.me);
    expect(opponent).toBe(w.orc);
    expect(opts.modifiers).toHaveLength(1);
    expect(opts.modifiers[0]).toMatchObject({ slug: "mythic-proficiency", label: "Mythic", type: "proficiency", modifier: 28 });
    expect(result.text).toMatch(/refus/i);
  });

  it("uses 10 as the mythic proficiency under proficiency-without-level, 10 + level otherwise", async () => {
    expect(mythicProficiencyValue({ level: 18 }, false)).toBe(28);
    expect(mythicProficiencyValue({ level: 18 }, true)).toBe(10);
    const w = world({ live });
    w.deps.pwol = () => true;
    w.deps.reactionDeps = declineFor();
    await executeFatedDuel(w.combat, w.me, candidate(), w.deps);
    expect(w.deps.demoralize.mock.calls[0][3].modifiers[0].modifier).toBe(10);
  });

  it("reports the Demoralize outcome in the text, and an immune or unrolled one without failing the refusal", async () => {
    for (const [res, re] of [[{ status: "immune" }, /immune/i], [{ status: "noResult" }, /no .*result|by hand/i]]) {
      resetMythicRefunds();
      const w = world({ live });
      w.deps.reactionDeps = declineFor();
      w.deps.demoralize = vi.fn(async () => res);
      const out = await executeFatedDuel(w.combat, w.me, candidate(), w.deps);
      expect(out.performed).toBe(true);
      expect(out.text + (out.gmNote ?? "")).toMatch(re);
      expect(w.me.actor.system.resources.mythicPoints.value).toBe(2);
    }
  });

  it("with no way to make the mythic modifier, still refunds and tells the GM to roll the Demoralize by hand (no roll)", async () => {
    const w = world({ live });
    w.deps.reactionDeps = declineFor();
    w.deps.makeModifier = undefined;
    const out = await executeFatedDuel(w.combat, w.me, candidate(), w.deps);
    expect(w.deps.demoralize).not.toHaveBeenCalled();
    expect(w.me.actor.system.resources.mythicPoints.value).toBe(2);
    expect(out.gmNote).toMatch(/Demoralize/);
  });

  it("a failing point spend performs nothing and writes no weekly record", async () => {
    const w = world({ live });
    w.me.actor.update = vi.fn(async () => { throw new Error("write failed"); });
    const asked = vi.fn();
    w.deps.reactionDeps = { requestDecisionFor: asked };
    const out = await executeFatedDuel(w.combat, w.me, candidate(), w.deps);
    expect(out).toMatchObject({ performed: false });
    expect(w.me.actor._store[WEEKLY_FLAG]).toBeUndefined();
    expect(asked).not.toHaveBeenCalled();
  });

  it("a failing weekly write gives the point back and performs nothing", async () => {
    const w = world({ live });
    w.me.actor.setFlag = vi.fn(async () => { throw new Error("flag failed"); });
    const asked = vi.fn();
    w.deps.reactionDeps = { requestDecisionFor: asked };
    const out = await executeFatedDuel(w.combat, w.me, candidate(), w.deps);
    expect(out.performed).toBe(false);
    expect(w.me.actor.system.resources.mythicPoints.value).toBe(2);
    expect(asked).not.toHaveBeenCalled();
  });

  it.each([
    ["the opponent moved beyond 30 feet", (w) => { w.orc.token.x = 12 * G; }],
    ["the point is gone", (w) => { w.me.actor.system.resources.mythicPoints.value = 0; }],
    ["the weekly use was spent", (w) => { w.me.actor._store[WEEKLY_FLAG] = 4000; }],
    ["the opponent is gone", (w) => { w.deps.resolveOpponent = () => null; }],
    ["the opponent is defeated", (w) => { w.orc.isDefeated = true; }],
    ["the text drifted", (w) => { w.me.actor.items = [featItem(REAL.system.description.value.replace("1 minute", "2 minutes"))]; w.me.actor.itemTypes = { feat: w.me.actor.items }; }],
  ])("re-reads the gates now: %s, so nothing is spent", async (_l, mutate) => {
    const w = world({ live });
    mutate(w);
    const asked = vi.fn();
    w.deps.reactionDeps = { requestDecisionFor: asked };
    const before = w.me.actor.system.resources.mythicPoints.value;
    const out = await executeFatedDuel(w.combat, w.me, candidate(), w.deps);
    expect(out.performed).toBe(false);
    expect(w.me.actor.system.resources.mythicPoints.value).toBe(before);
    expect(w.me.actor.update).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
  });

  it("if either duelist entered another duel while the decision was pending, writes no record and returns the point", async () => {
    const w = world({ live });
    w.deps.reactionDeps = {
      requestDecisionFor: () => async () => {
        await writeDuels(w.combat, [makeDuel({ a: { id: "orc", actorId: "act-orc" }, b: { id: "zz", actorId: "zz-a" }, now: 0, id: "other" })]);
        return { candidateId: reactionCandidateId(FATED_DUEL_ACCEPT_DEF.id, "orc") };
      },
    };
    const out = await executeFatedDuel(w.combat, w.me, candidate(), w.deps);
    expect(out.performed).toBe(true);
    expect(readDuels(w.combat).map((d) => d.id)).toEqual(["other"]);
    expect(w.me.actor.system.resources.mythicPoints.value).toBe(2);
  });
});

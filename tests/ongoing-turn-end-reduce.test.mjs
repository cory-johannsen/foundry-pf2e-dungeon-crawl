import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { runTurnEnd } from "../scripts/ongoing-schedule.mjs";

// #3799: a turn-end save record that carries `turnEndReduceSeconds` (Paralyze's critical failure: "a new Will save at the end of each of its turns to
// reduce the remaining duration by 1 round, or end it entirely on a critical success"). A success shortens the record and the condition-expiry entries by
// that many seconds (the entry that runs out first ends the condition), a critical success ends it, a failure changes nothing. Records WITHOUT the field
// are unchanged (Spray Pollen's "a success ends", False Foe's endTurnSave). Live shapes: the target is an UNLINKED token's synthetic actor (uuid
// Scene.<s>.Token.<t>.Actor.<a>), its effect holds the record at flags["pf2e-dungeon-crawl"].ongoing (an object, read back through the flag), the
// condition is an item in actor.items and itemTypes.condition, and the expiry store is the combat flag npcAbilityExpiry (a plain array).
const MOD = "pf2e-dungeon-crawl";
const NOW = 5000;
const ROUND = 6;
const quiet = () => { vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); };

const record = (over = {}) => ({
  key: "spell-degree|paralyze", sourceAbility: "Paralyze", sourceCombatantId: "hz", sourceActorId: "a-hz",
  save: { stat: "will", dc: 24 }, grants: [{ slug: "paralyzed", value: null }], expiresAt: NOW + 24, nextSaveAt: null, decay: null,
  maxValue: null, extendRounds: 0, immuneUntil: null, traits: ["incapacitation"], outcome: "criticalFailure", grantedItemIds: ["cond1"],
  turnEndSave: true, turnEndReduceSeconds: 6, ...over,
});

function world({ rec = record(), live = true, entries = null, condition = true } = {}) {
  const items = new Map();
  const effect = {
    id: "fx1", type: "effect", name: "Paralyze (effect)", system: { duration: { value: -1, unit: "unlimited", sustained: false, expiry: null } },
    flags: { [MOD]: { agentSelfEffect: true, ongoing: structuredClone(rec) } },
  };
  effect.getFlag = (m, k) => effect.flags[m]?.[k];
  effect.setFlag = vi.fn(async (m, k, v) => { effect.flags[m] = { ...effect.flags[m], [k]: structuredClone(v) }; });
  items.set("fx1", effect);
  const cond = { id: "cond1", type: "condition", slug: "paralyzed", value: null, system: { slug: "paralyzed" } };
  if (condition) items.set("cond1", cond);
  const actor = {
    id: "a1", name: "Goblin", type: "npc", uuid: live ? "Scene.s1.Token.tk1.Actor.a1" : "Actor.a1", isToken: live,
    items: { get: (id) => items.get(id) },
    get itemTypes() { return { effect: [...items.values()].filter((i) => i.type === "effect"), condition: [...items.values()].filter((i) => i.type === "condition") }; },
    getCondition: (slug) => [...items.values()].find((i) => i.type === "condition" && i.slug === slug) ?? null,
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) items.delete(id); return ids; }),
  };
  const target = { id: "t1", name: "Goblin", actor, token: { id: "tk1" }, getFlag: () => undefined };
  const store = { npcAbilityExpiry: entries ?? [
    { targetId: "t1", conditionSlug: "paralyzed", expiry: { untilRoundTurn: { round: 7, turn: 2 } }, expiresAtWorldTime: NOW + 24, source: "Paralyze" },
    { targetId: "t1", conditionSlug: "frightened", expiry: { untilRoundTurn: { round: 5, turn: 2 } }, expiresAtWorldTime: NOW + 12, source: "Other" },
    { targetId: "t2", conditionSlug: "paralyzed", expiry: { untilRoundTurn: { round: 7, turn: 2 } }, expiresAtWorldTime: NOW + 24, source: "Paralyze" },
  ] };
  const combat = { id: "cb", round: 3, turn: 2, combatants: [target], getFlag: (_m, k) => store[k], setFlag: vi.fn(async (_m, k, v) => { store[k] = structuredClone(v); }) };
  return { effect, actor, target, combat, store, items, record: () => effect.flags[MOD].ongoing };
}

function depsFor({ saves = [], agent = true } = {}) {
  const calls = { saves: [], posts: [], whispers: [], immunity: [] };
  const queue = [...saves];
  return {
    calls,
    deps: {
      isAgentControlled: () => agent,
      rollSave: vi.fn(async (c, d) => { calls.saves.push({ target: c.id, ...d }); return queue.shift() ?? "failure"; }),
      post: vi.fn(async (h) => { calls.posts.push(h); }),
      whisper: vi.fn(async (h) => { calls.whispers.push(h); }),
      setImmunity: vi.fn(async (...a) => { calls.immunity.push(a); }),
      worldTime: () => globalThis.game.time.worldTime,
    },
  };
}

let saved;
beforeEach(() => { saved = globalThis.game; globalThis.game = { time: { worldTime: NOW } }; quiet(); });
afterEach(() => { globalThis.game = saved; vi.restoreAllMocks(); });

describe.each([[true], [false]])("a turn-end save that reduces the duration (unlinked synthetic actor: %s)", (live) => {
  it("a success takes 1 round off the record and off the paralyzed expiry entry (clock and round), leaving the other entries alone, and posts one line", async () => {
    const w = world({ live });
    const d = depsFor({ saves: ["success"] });
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(d.calls.saves).toEqual([{ target: "t1", save: "will", dc: 24, traits: ["incapacitation"] }]);
    expect(w.record().expiresAt).toBe(NOW + 18);
    expect(w.store.npcAbilityExpiry).toEqual([
      { targetId: "t1", conditionSlug: "paralyzed", expiry: { untilRoundTurn: { round: 6, turn: 2 } }, expiresAtWorldTime: NOW + 18, source: "Paralyze" },
      { targetId: "t1", conditionSlug: "frightened", expiry: { untilRoundTurn: { round: 5, turn: 2 } }, expiresAtWorldTime: NOW + 12, source: "Other" },
      { targetId: "t2", conditionSlug: "paralyzed", expiry: { untilRoundTurn: { round: 7, turn: 2 } }, expiresAtWorldTime: NOW + 24, source: "Paralyze" },
    ]);
    expect(w.items.has("fx1") && w.items.has("cond1")).toBe(true);
    expect(d.calls.posts).toEqual(["<p>Goblin succeeds the Will DC 24 save: Paralyze shortens to 3 rounds.</p>"]);
    expect(w.combat.setFlag).toHaveBeenCalledTimes(1); // one write of the whole array
  });
  it("two successes in a row count down 4 -> 3 -> 2 rounds", async () => {
    const w = world({ live });
    const d = depsFor({ saves: ["success", "success"] });
    await runTurnEnd(w.combat, "t1", d.deps);
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(w.record().expiresAt).toBe(NOW + 12);
    expect(d.calls.posts[1]).toMatch(/Paralyze shortens to 2 rounds/);
  });
  it("a critical success ends the effect, the condition and the expiry entries of this source on this target only", async () => {
    const w = world({ live });
    const d = depsFor({ saves: ["criticalSuccess"] });
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(w.items.size).toBe(0);
    expect(w.store.npcAbilityExpiry.map((e) => `${e.targetId}|${e.source}`)).toEqual(["t1|Other", "t2|Paralyze"]);
    expect(d.calls.posts.join()).toMatch(/critically succeeds the Will DC 24 save: Paralyze ends/);
    expect(d.calls.immunity).toEqual([]);
  });
  it("a failure and a critical failure change nothing", async () => {
    const w = world({ live });
    const before = structuredClone(w.store);
    const d = depsFor({ saves: ["failure", "criticalFailure"] });
    await runTurnEnd(w.combat, "t1", d.deps);
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(w.record().expiresAt).toBe(NOW + 24);
    expect(w.effect.setFlag).not.toHaveBeenCalled();
    expect(w.store).toEqual(before);
    expect(w.combat.setFlag).not.toHaveBeenCalled();
    expect(w.items.size).toBe(2);
    expect(d.calls.posts.join()).toMatch(/fails the new Will DC 24 save: Paralyze stays/);
    expect(d.calls.posts.join()).toMatch(/critically fails the new Will DC 24 save: Paralyze stays/);
  });
  it("a success with one round left ends it", async () => {
    const w = world({ live, rec: record({ expiresAt: NOW + 6 }) });
    const d = depsFor({ saves: ["success"] });
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(w.items.size).toBe(0);
    expect(w.store.npcAbilityExpiry.map((e) => `${e.targetId}|${e.source}`)).toEqual(["t1|Other", "t2|Paralyze"]);
    expect(d.calls.posts.join()).toMatch(/succeeds the Will DC 24 save: Paralyze ends/);
  });
  it("another creature's turn end rolls nothing", async () => {
    const w = world({ live });
    const d = depsFor({ saves: ["success"] });
    await runTurnEnd(w.combat, "t2", d.deps);
    expect(d.calls.saves).toEqual([]);
    expect(w.record().expiresAt).toBe(NOW + 24);
  });
  it("a player character is whispered (a success shortens by 1 round, a critical success ends it); nothing rolled and the record stays", async () => {
    const w = world({ live });
    const d = depsFor({ agent: false });
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(d.calls.saves).toEqual([]);
    expect(d.calls.whispers).toHaveLength(1);
    expect(d.calls.whispers[0]).toMatch(/Goblin may attempt a new Will DC 24 save against Paralyze/);
    expect(d.calls.whispers[0]).toMatch(/a success shortens it by 1 round, a critical success ends it/);
    expect(w.record().expiresAt).toBe(NOW + 24);
    expect(w.items.size).toBe(2);
  });
  it("a record whose time has run out, or whose condition is already gone, is cleaned up without a save", async () => {
    for (const w of [world({ live, rec: record({ expiresAt: NOW }) }), world({ live, condition: false })]) {
      const d = depsFor({ saves: ["success"] });
      await runTurnEnd(w.combat, "t1", d.deps);
      expect(d.calls.saves).toEqual([]);
      expect(w.items.has("fx1")).toBe(false);
    }
  });
});

describe("records without turnEndReduceSeconds behave as before", () => {
  it("Spray Pollen's turn-end save: a success ends it with its immunity, a failure keeps it", async () => {
    const rec = record({ key: "ongoing|spray-pollen|yellow-musk-creeper-13f7", sourceAbility: "Spray Pollen", turnEndReduceSeconds: undefined, expiresAt: null, sourceItemId: "it1", successImmuneSeconds: 86400 });
    delete rec.turnEndReduceSeconds;
    const w = world({ rec, entries: [] });
    const d = depsFor({ saves: ["failure", "success"] });
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(w.items.has("fx1")).toBe(true);
    expect(d.calls.posts.join()).toMatch(/fails the new Will DC 24 save: Spray Pollen stays/);
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(w.items.has("fx1")).toBe(false);
    expect(d.calls.posts.join()).toMatch(/succeeds the new Will DC 24 save: Spray Pollen ends/);
    expect(d.calls.immunity).toEqual([[w.combat, "it1", "t1", NOW + 86400]]);
  });
  it("False Foe's endTurnSave: a failure keeps it, a critical success ends it (and drops its expiry entries)", async () => {
    const rec = record({ sourceAbility: "False Foe", turnEndSave: undefined, endTurnSave: true, turnEndReduceSeconds: undefined });
    delete rec.turnEndSave; delete rec.turnEndReduceSeconds;
    const w = world({ rec, entries: [{ targetId: "t1", conditionSlug: "paralyzed", expiresAtWorldTime: NOW + 24, source: "False Foe" }] });
    const d = depsFor({ saves: ["failure", "criticalSuccess"] });
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(w.items.has("fx1")).toBe(true);
    expect(w.record().expiresAt).toBe(NOW + 24);
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(w.items.has("fx1")).toBe(false);
    expect(w.store.npcAbilityExpiry).toEqual([]);
  });
  it("a player character's Spray Pollen whisper keeps its old wording", async () => {
    const rec = record({ sourceAbility: "Spray Pollen" });
    delete rec.turnEndReduceSeconds;
    const w = world({ rec, entries: [] });
    const d = depsFor({ agent: false });
    await runTurnEnd(w.combat, "t1", d.deps);
    expect(d.calls.whispers).toEqual(["<p>Goblin may attempt a new Will DC 24 save against Spray Pollen (at the end of each of its turns).</p>"]);
  });
});

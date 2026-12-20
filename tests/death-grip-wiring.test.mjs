// #2763 WIRING (a rule that exists but is never reached passes unit tests and fails live): Death Grip (the Unrisen family) and Devour Life
// (the Baykok) through the REAL entry points: getPendingAgentTurn offers them, applyAgentDecision executes them (executeNpcSelfCandidate -> the
// grab-save executor -> the new curse executors, with the real rollSaveWithReactions / applyConditionWithReactions), recordAgentAction logs the
// card. Real pf2e 8.7.2 items from the committed slice; each case runs plain and live-shaped (Collection items, Set traits).
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { setGrabSaveTable, validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { ability, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { MODULE_ID, makeActor, realItem, liveImmunity } from "./helpers/curse-fixture.mjs";
import { deathGripCursesOn } from "../scripts/death-curse.mjs";
import { wastingCursesOn, WASTING_TEMP_FLAG } from "../scripts/wasting-curse.mjs";

let api;
beforeAll(async () => { api = await import("../scripts/dungeon-combat.mjs"); });
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
beforeEach(() => {
  installStrikeGlobals();
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ version: 1, entries: [] }) }));
  setGrabSaveTable(TABLE);
  globalThis.game.time.worldTime = 10_000;
});
afterEach(() => { setGrabSaveTable(null); vi.restoreAllMocks(); });

const offers = async (w, name) => (await api.getPendingAgentTurn(w.combat)).npcSelfVocabulary.filter((e) => e.name === name);
const decide = (w, targetId) => api.applyAgentDecision(w.combat, "npc", `npcSelf:${w.item.id}:${targetId}`, "r");
const lastLog = (w) => w.combat.getFlag(MODULE_ID, "agentLog").at(-1);

/** Swaps a fixture combatant's actor for the live-shaped makeActor one, keeping the fields the turn pipeline reads. */
function adopt(c, mine) {
  const old = c.actor;
  for (const k of ["armorClass", "size", "saves", "movement", "skills", "toggleRollOption"]) if (old[k] !== undefined && mine[k] === undefined) mine[k] = old[k];
  mine.system = { ...old.system, traits: { ...(old.system?.traits ?? {}), value: mine.system.traits.value }, attributes: { hp: mine.system.attributes.hp } };
  c.actor = mine;
  return c;
}
const valuedIncrease = (actor) => { actor.increaseCondition = vi.fn(async (slug, o) => { actor.conditionMap[slug] = (actor.conditionMap[slug] ?? 0) + (o?.value ?? 1); return { slug }; }); };

function target(spec, live) {
  const c = opponent(spec.id, spec.gx, spec.gy, { hp: 40, saveOutcome: spec.save ?? "failure" });
  const traits = spec.traits ?? ["human", "humanoid"];
  const mine = makeActor({ id: spec.id, name: spec.id, type: "character", traits, live, conditions: spec.conds ?? {}, hp: { value: 40, max: 40, temp: 0 }, immunities: (spec.immunities ?? []).map((t) => (live ? liveImmunity(t) : { type: t, exceptions: [] })), hasPlayerOwner: true });
  valuedIncrease(mine);
  // the system's save roll leaves its outcome on the latest chat message (rollSaveWithReactions reads it there)
  const roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: spec.save ?? "failure" } } }, rolls: [{ total: 12, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }] }); return { total: 12, degreeOfSuccess: 1 }; });
  c.actor.saves = { fortitude: { roll }, reflex: { roll }, will: { roll } };
  return adopt(c, mine);
}

function deathGripWorld({ live = false, who = "Unrisen", held = [], others = [] }) {
  const src = realItem(who, "Death Grip");
  const item = ability({ name: src.name, description: src.system.description.value, cost: src.system.actions.value, traits: src.system.traits.value });
  const heldC = held.map((h) => target(h, live));
  const otherC = others.map((h) => target(h, live));
  const picks = [...heldC, ...otherC].map((c) => ({ type: "npcSelf", slug: "death-grip", targetId: c.id, rationale: "grip" }));
  const w = setup({ item, strikes: [], opponents: [...heldC, ...otherC], picks, npcGx: 1, npcGy: 1 });
  const mine = makeActor({ id: "npc", name: who, traits: ["undead", "unholy"], live, hp: { value: 100, max: 100, temp: 0 }, items: [item] });
  adopt(w.npc, mine);
  const grabs = { npc: { targets: held.map((h) => ({ targetId: h.id, round: 1 })) } };
  for (const o of others.filter((x) => x.holder)) grabs[o.holder] = { targets: [{ targetId: o.id, round: 1 }] };
  const base = w.combat.getFlag;
  w.combat.getFlag = (m, k) => (k === "grabs" ? grabs : base(m, k));
  Object.assign(w, { item, held: heldC, others: otherC });
  return w;
}

describe.each([[false], [true]])("Death Grip through the real turn (live shape %s)", (live) => {
  const H = (id, extra = {}) => ({ id, gx: 2, gy: 1, conds: { grabbed: 1 }, ...extra });
  it.each([["Unrisen", 30], ["The Mistake", 32], ["Unrisen Slithermaw", 40]])("%s: offered only against a living creature it holds Grabbed or Restrained", async (who, dc) => {
    const w = deathGripWorld({ live, who, held: [H("g"), H("r", { gy: 2, conds: { restrained: 1 } })], others: [{ id: "free", gx: 1, gy: 2, conds: { grabbed: 1 } }, { id: "theirs", gx: 0, gy: 1, conds: { grabbed: 1 }, holder: "someoneElse" }] });
    const entries = await offers(w, "Death Grip");
    expect(entries.map((e) => e.targetId).sort()).toEqual(["g", "r"]);
    expect(entries[0]).toMatchObject({ family: "grabSave", cost: 1 });
    expect(entries[0].summary).toMatch(new RegExp(`DC ${dc}`));
  });
  it("not offered for an undead held creature, a curse-immune one, once the text changes, or when nothing is held", async () => {
    expect(await offers(deathGripWorld({ live, held: [H("u", { traits: ["undead"] })] }), "Death Grip")).toEqual([]);
    expect(await offers(deathGripWorld({ live, held: [H("i", { immunities: ["curse"] })] }), "Death Grip")).toEqual([]);
    expect(await offers(deathGripWorld({ live, held: [] }), "Death Grip")).toEqual([]);
    const w = deathGripWorld({ live, held: [H("g")] });
    w.item.system.description.value = w.item.system.description.value.replace("only half", "only a third");
    expect(await offers(w, "Death Grip")).toEqual([]);
  });
  it("a failed save makes the creature Doomed 1 and puts the curse on it, spends one action, logs the card", async () => {
    const w = deathGripWorld({ live, held: [H("g")] });
    expect(await offers(w, "Death Grip")).toHaveLength(1);
    await decide(w, "g");
    const [g] = w.held;
    expect(g.actor.increaseCondition).toHaveBeenCalledWith("doomed", { value: 1 });
    expect(g.actor.conditionMap.doomed).toBe(1);
    expect(deathGripCursesOn(g.actor)).toHaveLength(1);
    expect(deathGripCursesOn(g.actor)[0].flags[MODULE_ID].deathGrip).toMatchObject({ sourceActorId: "npc", halves: ["healing", "vitality"], dc: 30 });
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
    expect(w.combat.getFlag(MODULE_ID, "agentTurnState").actionsRemaining).toBe(2);
    expect(lastLog(w).result.tone).toBe("success");
    expect(JSON.stringify(lastLog(w))).toMatch(/Doomed 1/);
  });
  it("a successful save leaves the creature alone but spends the action", async () => {
    const w = deathGripWorld({ live, held: [H("g", { save: "success" })] });
    await decide(w, "g");
    expect(w.held[0].actor.conditionMap.doomed).toBeUndefined();
    expect(deathGripCursesOn(w.held[0].actor)).toHaveLength(0);
    expect(w.combat.getFlag(MODULE_ID, "agentTurnState").actionsRemaining).toBe(2);
  });
  it("a creature already Doomed 2 stays Doomed 2 and is cursed", async () => {
    const w = deathGripWorld({ live, held: [H("g", { conds: { grabbed: 1, doomed: 2 } })] });
    await decide(w, "g");
    expect(w.held[0].actor.conditionMap.doomed).toBe(2);
    expect(deathGripCursesOn(w.held[0].actor)).toHaveLength(1);
  });
  it("a creature that cannot take Doomed (the condition does not appear) is not cursed", async () => {
    const w = deathGripWorld({ live, held: [H("g")] });
    w.held[0].actor.increaseCondition = vi.fn(async () => null);
    await decide(w, "g");
    expect(deathGripCursesOn(w.held[0].actor)).toHaveLength(0);
  });
  it("a stale offer cannot curse a creature that turned immune after it was offered", async () => {
    const w = deathGripWorld({ live, held: [H("g")] });
    expect(await offers(w, "Death Grip")).toHaveLength(1);
    w.held[0].actor.attributes.immunities = [{ type: "curse", exceptions: [] }];
    await decide(w, "g");
    expect(deathGripCursesOn(w.held[0].actor)).toHaveLength(0);
    expect(w.held[0].actor.conditionMap.doomed).toBeUndefined();
  });
});

function devourWorld({ live = false, victims = [], wasting = true, hpTemp = 0 }) {
  const src = realItem("Baykok", "Devour Life");
  const item = ability({ name: src.name, description: src.system.description.value, cost: src.system.actions.value, traits: src.system.traits.value });
  const vs = victims.map((v) => target(v, live));
  const picks = vs.map((c) => ({ type: "npcSelf", slug: "devour-life", targetId: c.id, rationale: "devour" }));
  const w = setup({ item, strikes: [], opponents: vs, picks, npcGx: 1, npcGy: 1 });
  const items = [item, ...(wasting ? [realItem("Baykok", "Wasting Curse")] : [])];
  adopt(w.npc, makeActor({ id: "npc", name: "Baykok", traits: ["undead", "unholy"], live, hp: { value: 100, max: 100, temp: hpTemp }, items }));
  Object.assign(w, { item, victims: vs });
  return w;
}

describe.each([[false], [true]])("Devour Life through the real turn (live shape %s)", (live) => {
  const V = (id, extra = {}) => ({ id, gx: 2, gy: 1, conds: { unconscious: 1 }, ...extra });
  it("is offered only against an adjacent living humanoid that is Paralyzed, Restrained or Unconscious", async () => {
    const w = devourWorld({ live, victims: [V("u"), V("p", { gy: 2, conds: { paralyzed: 1 } }), V("r", { gy: 0, conds: { restrained: 1 } }), V("awake", { gx: 1, gy: 2, conds: {} }), V("far", { gx: 5, gy: 1 }), V("beast", { gx: 0, gy: 1, traits: ["animal"] }), V("grab", { gx: 0, gy: 2, conds: { grabbed: 1 } })] });
    const entries = await offers(w, "Devour Life");
    expect(entries.map((e) => e.targetId).sort()).toEqual(["p", "r", "u"]);
    expect(entries[0].summary).toMatch(/Drained 1/);
  });
  it("not offered once its text, or the Wasting Curse's text, changes (or the curse is missing)", async () => {
    const w = devourWorld({ live, victims: [V("u")] });
    w.item.system.description.value = w.item.system.description.value.replace("dc:26", "dc:27");
    expect(await offers(w, "Devour Life")).toEqual([]);
    expect(await offers(devourWorld({ live, victims: [V("u")], wasting: false }), "Devour Life")).toEqual([]);
    const c = devourWorld({ live, victims: [V("u")] });
    c.npc.actor.store.find((i) => i.name === "Wasting Curse").system.description.value += " x";
    expect(await offers(c, "Devour Life")).toEqual([]);
  });
  it("a failed save: Drained 1, the wasting curse, 20 temporary HP for the baykok that end after 1 hour of world time", async () => {
    const w = devourWorld({ live, victims: [V("u")] });
    expect(await offers(w, "Devour Life")).toHaveLength(1);
    await decide(w, "u");
    const [u] = w.victims;
    expect(u.actor.increaseCondition).toHaveBeenCalledWith("drained", { value: 1 });
    expect(u.actor.conditionMap.drained).toBe(1);
    expect(wastingCursesOn(u.actor)).toHaveLength(1);
    expect(w.npc.actor.system.attributes.hp.temp).toBe(20);
    const temp = w.npc.actor.store.find((e) => e.flags?.[MODULE_ID]?.[WASTING_TEMP_FLAG]);
    expect(temp.system.duration).toMatchObject({ value: 1, unit: "hours" });
    expect(w.combat.getFlag(MODULE_ID, "agentTurnState").actionsRemaining).toBe(2);
    expect(JSON.stringify(lastLog(w))).toMatch(/20 temporary/);
  });
  it("a second Devour Life on the same cursed creature gives no second 20 temporary HP", async () => {
    const w = devourWorld({ live, victims: [V("u")] });
    await decide(w, "u");
    w.npc.actor.system.attributes.hp.temp = 0; // spent
    w.npc.actor.store.length = 0;
    w.combat.getFlag(MODULE_ID, "agentTurnState").actionsRemaining = 3;
    await decide(w, "u");
    expect(w.npc.actor.system.attributes.hp.temp).toBe(0);
    expect(wastingCursesOn(w.victims[0].actor)).toHaveLength(1);
  });
  it("a successful save changes nothing but spends the action", async () => {
    const w = devourWorld({ live, victims: [V("u", { save: "criticalSuccess" })] });
    await decide(w, "u");
    expect(w.victims[0].actor.conditionMap.drained).toBeUndefined();
    expect(w.npc.actor.system.attributes.hp.temp).toBe(0);
    expect(w.combat.getFlag(MODULE_ID, "agentTurnState").actionsRemaining).toBe(2);
  });
  it("prefers a target that is not already under the curse", async () => {
    const w = devourWorld({ live, victims: [V("a"), V("b", { gy: 2 })] });
    await decide(w, "a");
    const entries = await offers(w, "Devour Life");
    expect(entries.map((e) => e.targetId)).toEqual(["b", "a"]);
  });
});

// #2271 Task 2 WIRING: the Theater Phantasm's Spotlight through the REAL entry points: the single-ally table (npc-ally-single-table.mjs) read by
// parseSelfAbility, offered by getPendingAgentTurn -> computeNpcSelfEntries (free action, once per round, an ally within 50 ft, not itself) and run by
// applyAgentDecision -> executeNpcSelfCandidate -> applyNpcAllyEffect (the pack Effect: Spotlight created on the ally; a new designation first ends this
// phantasm's earlier one). The item and the effect are the real pf2e 8.7.2 documents (tests/fixtures/spotlight-real-items.json), each branch with the
// compendium shape and the live shape (a prepared item's frequency.value a Number, scene.tokens an EmbeddedCollection, effects as items with sourceId).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { validateAllySingleTable, setAllySingleTable, allySingleEntryFor, descriptorFromSingleEntry } from "../scripts/npc-ally-single-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { previousSpotlightEffects, spotlightKeyOf, spotlightLossText, SPOTLIGHT_FLAG } from "../scripts/spotlight-designation.mjs";
import { setGatedTable } from "../scripts/npc-gated-self.mjs";
import { REAL, FakeTokens, installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./helpers/blindheim-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = load("data/npc-ally-single-effects.json");
const EFFECT = REAL.effect;
const EFFECT_UUID = `Compendium.pf2e.bestiary-effects.Item.${EFFECT._id}`;
const { entries: ALL_ENTRIES } = validateAllySingleTable(RAW);
const entryKey = "ally-single|spotlight-theater-phantasm";

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => ({ ok: true, json: async () => (String(url).includes("npc-ally-single-effects") ? RAW : { version: 1, entries: [] }) }));
  api = await import("../scripts/dungeon-combat.mjs");
});
afterEach(() => { setAllySingleTable(null); setGatedTable(null); vi.restoreAllMocks(); });

const phantasmItem = (id = "spot1", { live = false, tweak = null } = {}) => {
  const item = structuredClone(REAL.spotlight.find((s) => s.actor === "Theater Phantasm").item);
  if (live) item.system.frequency.value = 1; // a prepared item carries the use counter (the pack's own value is 1 too; 0 is tested below)
  const full = {
    ...item, id, uuid: `Actor.phantasm.Item.${id}`, slug: live ? "spotlight" : null,
    update: vi.fn(async function (changes) { if ("system.frequency.value" in changes) this.system.frequency.value = changes["system.frequency.value"]; }),
    toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
  };
  return tweak ? tweak(full) : full;
};

/** The pack Effect as `fromUuid` returns it (and `toObject` copies it, as the module's agentSelfEffectSource reads it). */
const effectDoc = () => ({ slug: "effect-spotlight", name: EFFECT.name, system: structuredClone(EFFECT.system), toObject() { return { _id: EFFECT._id, name: EFFECT.name, type: "effect", system: structuredClone(EFFECT.system), flags: {} }; } });

/** A creature of the scene whose effects are real effect items (a created one carries what was given plus an id and a delete). */
function creature({ id, gx, gy = 1, disposition = -1, type = "npc", effects = [], actorId = id }) {
  const c = makeCombatant({ id, gx, gy, disposition, type });
  c.name = id;
  c.initiative = 5;
  const a = c.actor;
  a.id = actorId;
  a.name = id;
  a.uuid = `Actor.${actorId}`;
  a.system.attributes.hp = { value: 30, max: 30, temp: 0 };
  a.system.details = { level: { value: 5 }, languages: { value: ["common"] } };
  a.attributes = { hp: { value: 30, temp: 0 }, resistances: [], immunities: [] };
  a.flags = {};
  a.conditions = [];
  a.getCondition = vi.fn(() => null);
  a.itemTypes.effect = effects.map((e) => fakeEffect(a, e));
  a.items = a.itemTypes.effect;
  let n = 0;
  a.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => {
    const doc = fakeEffect(a, { id: `${id}-fx${n++}`, ...structuredClone(s) });
    a.itemTypes.effect.push(doc);
    return doc;
  }));
  a.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { a.itemTypes.effect = a.itemTypes.effect.filter((e) => !ids.includes(e.id)); a.items = a.itemTypes.effect; });
  const token = c.token;
  Object.assign(token, { id, name: id, hidden: false, actor: a, elevation: 0, flags: {} });
  c.tokenId = id;
  return c;
}
function fakeEffect(actor, e) {
  const doc = { type: "effect", system: { rules: [] }, flags: {}, ...e };
  doc.delete = vi.fn(async () => { actor.itemTypes.effect = actor.itemTypes.effect.filter((x) => x !== doc); actor.items = actor.itemTypes.effect; });
  return doc;
}
/** A spotlight effect as this module (or another phantasm) created it, on `actor`. */
const spotlightOn = (source, over = {}) => ({ id: `old-${source}`, name: EFFECT.name, slug: "effect-spotlight", flags: { [MODULE_ID]: { agentSelfEffect: true, spotlightSource: source } }, system: structuredClone(EFFECT.system), ...over });

function setup({ live = false, allies = [{ id: "a", gx: 3 }], extra = [], picks = [], actions = 3, item = null, phantasmId = "phantasm" } = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.time.worldTime = 1000;
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 1; return this; } async toMessage() {} };
  const docs = { [EFFECT_UUID]: effectDoc() };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  const spot = item ?? phantasmItem("spot1", { live });
  const phantasm = creature({ id: "phantasm", gx: 1, gy: 1, disposition: -1, actorId: phantasmId });
  phantasm.actor.itemTypes.action = [spot];
  phantasm.actor.items = [spot];
  phantasm.actor.name = "Theater Phantasm";
  phantasm.initiative = 15;
  const others = [...allies, ...extra].map((a) => creature(a));
  const combat = makeCombat(phantasm, others, { picks, actionsRemaining: actions, width: 20 });
  combat.turns = [phantasm, ...others];
  const all = [phantasm, ...others];
  combat.scene.tokens = live ? new FakeTokens(all.map((c) => [c.token.id, c.token])) : all.map((c) => c.token);
  globalThis.game.scenes = { viewed: combat.scene, get: () => combat.scene };
  globalThis.game.combats = { contents: [combat], has: () => true };
  globalThis.game.combat = combat;
  return { combat, phantasm, item: spot, byId: Object.fromEntries(others.map((c) => [c.id, c])), all };
}

const pick = (targetId) => ({ type: "npcSelf", slug: "spotlight", targetId, rationale: "spotlight" });
const pending = async (s, targetId) => { if (targetId) turnState(s.combat).maneuverPicks = [pick(targetId)]; return api.getPendingAgentTurn(s.combat); };
const offered = (p) => p.npcSelfVocabulary.filter((e) => e.name === "Spotlight");
const decide = (s, targetId) => api.applyAgentDecision(s.combat, "phantasm", `npcSelf:${s.item.id}:${targetId}`, "r");
const cardText = (s) => s.combat.getFlag(MODULE_ID, "agentLog").at(-1).result.text;
const effectsOn = (c) => c.actor.itemTypes.effect;
const SHAPES = [["plain", false], ["live", true]];

describe("the entry in the shipped table", () => {
  it("is the Theater Phantasm's: pinned by name and the real item's hash, a free action, 50 ft, any creature, the pack effect, once per round, replacing its previous", () => {
    const entry = ALL_ENTRIES.find((e) => e.key === entryKey);
    expect(entry).toMatchObject({ name: "Spotlight", descriptionHash: "1f55a51ae5ee7d", cost: 0, rangeFeet: 50, targetFilter: "creature", effectUuid: EFFECT_UUID, replacesPrevious: true, oncePerRound: true });
    const real = phantasmItem();
    expect(allySingleEntryFor(real, ALL_ENTRIES)?.key).toBe(entryKey);
    expect(real.system.actionType.value).toBe("free");
    expect(real.system.actions.value).toBeNull();
    expect(real.system.frequency).toMatchObject({ max: 1, per: "round" });
  });
  it("the pack effect is +2 status to Performance and resistance 10 to mental damage for 1 minute", () => {
    expect(EFFECT.system.rules).toEqual([{ key: "FlatModifier", selector: "performance", type: "status", value: 2 }, { key: "Resistance", type: "mental", value: 10 }]);
    expect(EFFECT.system.duration).toMatchObject({ unit: "minutes", value: 1, expiry: "turn-start" });
  });
  it("the descriptor carries replacesPrevious, takes the module's one-round recharge instead of the never-restored per-round counter, and is a free action", () => {
    const entry = ALL_ENTRIES.find((e) => e.key === entryKey);
    const d = descriptorFromSingleEntry(entry, phantasmItem());
    expect(d).toMatchObject({ family: "allyEffectSingle", cost: 0, frequency: null, rechargeFormula: "1", allySingleEntryKey: entryKey });
    expect(d.params).toMatchObject({ rangeFeet: 50, targetFilter: "creature", effectUuid: EFFECT_UUID, replacesPrevious: true });
    expect(parseSelfAbility(phantasmItem())).toBeNull(); // the table is not loaded: the regex parser never reads it as a buff
    setAllySingleTable(ALL_ENTRIES);
    expect(parseSelfAbility(phantasmItem())).toMatchObject({ family: "allyEffectSingle", cost: 0 });
  });
  it("a per-round Word takes the one-round recharge and drops the never-restored counter too (#2725)", () => {
    const woh = ALL_ENTRIES.find((e) => e.name === "Word of Heroism");
    const d = descriptorFromSingleEntry(woh, { system: { frequency: { max: 1, per: "round", value: 1 } } });
    expect(d).toMatchObject({ frequency: null, rechargeFormula: "1" });
    expect(d.params.replacesPrevious).toBeUndefined();
  });
  it("a changed text, or a Spotlight that is an action (not free), matches nothing; the passive Spotlight of the Handler and the Broker never matches", () => {
    setAllySingleTable(ALL_ENTRIES);
    expect(allySingleEntryFor(phantasmItem("s", { tweak: (i) => { i.system.description.value += "<p>x</p>"; return i; } }))).toBeNull();
    expect(parseSelfAbility(phantasmItem("s", { tweak: (i) => { i.system.actionType.value = "action"; i.system.actions.value = 1; return i; } }))).toBeNull();
    for (const actor of ["Clockwork Handler", "Gold Tank Broker", "Blindheim", "Throttled Blindheim"]) {
      const item = REAL.spotlight.find((s) => s.actor === actor).item;
      expect(allySingleEntryFor(item), actor).toBeNull();
      expect(parseSelfAbility(item)?.family ?? null, actor).not.toBe("allyEffectSingle");
    }
  });
});

describe("previousSpotlightEffects (pure over the scene's actors' effects)", () => {
  const scene = (...creatures) => ({ tokens: creatures.map((c) => c.token) });
  it("finds this designator's flagged effect, linked to the pack effect, on any actor of the scene; not another designator's, not an unflagged one, not another effect", () => {
    const mine = creature({ id: "x", gx: 1, effects: [spotlightOn("tok-a")] });
    const theirs = creature({ id: "y", gx: 2, effects: [spotlightOn("tok-b")] });
    const plain = creature({ id: "z", gx: 3, effects: [spotlightOn("tok-a", { id: "e3", flags: {} })] });
    const other = creature({ id: "w", gx: 4, effects: [spotlightOn("tok-a", { id: "e4", name: "Effect: Something Else", slug: "effect-something-else" })] });
    const found = previousSpotlightEffects(scene(mine, theirs, plain, other), EFFECT_UUID, "tok-a", EFFECT.name);
    expect(found.map((f) => [f.actor.id, f.effect.id])).toEqual([["x", "old-tok-a"]]);
  });
  it("reads a copy by its compendium source too (live: sourceId / _stats.compendiumSource) and finds one effect once on a linked actor shared by two tokens", () => {
    const viaSource = creature({ id: "x", gx: 1, effects: [spotlightOn("tok-a", { name: "Renamed", _stats: { compendiumSource: EFFECT_UUID } })] });
    const twin = { ...viaSource.token, id: "twin" }; // a second token of the same (linked) actor
    const found = previousSpotlightEffects({ tokens: [viaSource.token, twin] }, EFFECT_UUID, "tok-a", EFFECT.name);
    expect(found).toHaveLength(1);
  });
  it("spotlightLossText names the creatures that lost it (not the new target), singular or plural, or says nothing", () => {
    expect(spotlightLossText([{ id: "a", name: "Ana" }], "b")).toBe("Ana loses its spotlight");
    expect(spotlightLossText([{ id: "a", name: "Ana" }, { id: "c", name: "Cy" }], "b")).toBe("Ana, Cy loses their spotlight");
    expect(spotlightLossText([{ id: "a", name: "Ana" }], "a")).toBe("");
    expect(spotlightLossText([], "a")).toBe("");
  });
  it("spotlightKeyOf is the designator's TOKEN id (an unlinked token shares its base actor's id), else its actor id", () => {
    expect(spotlightKeyOf({ token: { id: "tok" }, actor: { id: "act" } })).toBe("tok");
    expect(spotlightKeyOf({ actor: { id: "act" } })).toBe("act");
    expect(SPOTLIGHT_FLAG).toBe("spotlightSource");
  });
});

describe.each(SHAPES)("the real turn builder offers the Phantasm's Spotlight (%s shape)", (_n, live) => {
  it("one free (cost 0) entry per creature within 50 ft; not the phantasm itself, not one at 55 ft; an enemy is listed tagged hostileTarget (#2726)", async () => {
    const s = setup({ live, allies: [{ id: "a", gx: 3 }, { id: "far", gx: 12 }, { id: "foe", gx: 4, disposition: 1 }] });
    const entries = offered(await pending(s));
    expect(entries.map((e) => [e.targetId, e.cost, e.family]).sort()).toEqual([["a", 0, "allyEffectSingle"], ["foe", 0, "allyEffectSingle"]]);
    expect(entries.find((e) => e.targetId === "foe").hostileTarget).toBe(true); // #2726: legal and visible, never picked by the AI
    expect(entries.find((e) => e.targetId === "a").hostileTarget).toBeUndefined();
    expect(entries[0].summary).toMatch(/Effect: Spotlight|buffs a/i);
  });
  it("an ally exactly 50 ft away is in range, one at 55 ft is not", async () => {
    const s = setup({ live, allies: [{ id: "edge", gx: 11 }, { id: "past", gx: 12 }] });
    expect(offered(await pending(s)).map((e) => e.targetId)).toEqual(["edge"]);
  });
  it("is offered with no action left (a free action) and with a spent per-round counter (it is never restored; the recharge is the module's)", async () => {
    expect(offered(await pending(setup({ live, actions: 0 })))).toHaveLength(1);
    const spent = setup({ live, item: phantasmItem("spot1", { live, tweak: (i) => { i.system.frequency.value = 0; return i; } }) });
    expect(offered(await pending(spent))).toHaveLength(1);
  });
  it("is not offered a second time in the round, and is offered again next round", async () => {
    const s = setup({ live, picks: [pick("a")] });
    await pending(s);
    await decide(s, "a");
    s.byId.a.actor.itemTypes.effect = []; // the first designation lapsed or was removed
    turnState(s.combat).maneuverPicks = [];
    expect(offered(await pending(s))).toEqual([]);
    s.combat.round += 1;
    turnState(s.combat).actionsRemaining = 3;
    expect(offered(await pending(s)).map((e) => e.targetId)).toEqual(["a"]);
  });
  it("is not offered for a changed text; the passive Spotlight of the Clockwork Handler and the Gold Tank Broker is never offered", async () => {
    const changed = setup({ live, item: phantasmItem("spot1", { live, tweak: (i) => { i.system.description.value += "<p>x</p>"; return i; } }) });
    expect(offered(await pending(changed))).toEqual([]);
    for (const actor of ["Clockwork Handler", "Gold Tank Broker"]) {
      const item = { ...structuredClone(REAL.spotlight.find((x) => x.actor === actor).item), id: "spot1", uuid: "Actor.x.Item.spot1", toMessage: vi.fn(), update: vi.fn(), getOriginData: () => ({ rollOptions: [] }) };
      expect(offered(await pending(setup({ live, item })))).toEqual([]);
    }
  });
});

describe.each(SHAPES)("the real decision path executes the designation (%s shape)", (_n, live) => {
  it("creates the real Effect: Spotlight on the ally only, flagged with its designator, for a free action; the card names the ally", async () => {
    const s = setup({ live, allies: [{ id: "a", gx: 3 }, { id: "b", gx: 4 }], picks: [pick("a")] });
    await pending(s);
    await decide(s, "a");
    expect(effectsOn(s.byId.b)).toEqual([]);
    const [fx] = effectsOn(s.byId.a);
    expect(fx.name).toBe("Effect: Spotlight");
    expect(fx.system.rules).toEqual(EFFECT.system.rules);
    expect(fx.system.duration).toMatchObject({ unit: "minutes", value: 1, expiry: "turn-start" });
    expect(fx.flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, [SPOTLIGHT_FLAG]: "phantasm" });
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(cardText(s)).toMatch(/gives Effect: Spotlight to a\b/);
    expect(s.item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("the first designation deletes nothing", async () => {
    const s = setup({ live, picks: [pick("a")], extra: [{ id: "bystander", gx: 5, effects: [spotlightOn("someone-else")] }] });
    await pending(s);
    await decide(s, "a");
    expect(effectsOn(s.byId.bystander)).toHaveLength(1);
    expect(cardText(s)).not.toMatch(/loses/);
  });
  it("a new designation first ends this phantasm's earlier one (card names both), and keeps another designator's, an unflagged copy and another effect", async () => {
    const s = setup({
      live, allies: [{ id: "a", gx: 3, effects: [spotlightOn("phantasm")] }, { id: "b", gx: 4 }, { id: "c", gx: 5, effects: [spotlightOn("another-phantasm")] },
        { id: "d", gx: 6, effects: [spotlightOn("phantasm", { id: "plain", flags: {} })] }, { id: "e", gx: 7, effects: [spotlightOn("phantasm", { id: "ee", name: "Effect: Other", slug: "effect-other" })] }],
      picks: [pick("b")],
    });
    const oldEffect = effectsOn(s.byId.a)[0];
    await pending(s);
    await decide(s, "b");
    expect(oldEffect.delete).toHaveBeenCalledTimes(1);
    expect(effectsOn(s.byId.a)).toEqual([]);
    expect(effectsOn(s.byId.b).map((e) => e.name)).toEqual(["Effect: Spotlight"]);
    expect(effectsOn(s.byId.c).map((e) => e.id)).toEqual(["old-another-phantasm"]);
    expect(effectsOn(s.byId.d).map((e) => e.id)).toEqual(["plain"]);
    expect(effectsOn(s.byId.e).map((e) => e.id)).toEqual(["ee"]);
    expect(cardText(s)).toMatch(/gives Effect: Spotlight to b\b/);
    expect(cardText(s)).toMatch(/a loses (its|the) spotlight/i);
  });
  it("the earlier effect is deleted BEFORE the new one is created", async () => {
    const s = setup({ live, allies: [{ id: "a", gx: 3, effects: [spotlightOn("phantasm")] }, { id: "b", gx: 4 }], picks: [pick("b")] });
    const order = [];
    const oldEffect = effectsOn(s.byId.a)[0];
    oldEffect.delete = vi.fn(async () => { order.push("delete"); });
    s.byId.b.actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => { order.push("create"); return sources; });
    await pending(s);
    await decide(s, "b");
    expect(order).toEqual(["delete", "create"]);
  });
  it("two unlinked tokens of one creature (one base actor id): the other phantasm's designation is kept, keyed by token", async () => {
    const s = setup({ live, allies: [{ id: "a", gx: 3 }, { id: "b", gx: 4 }, { id: "c", gx: 5 }], picks: [pick("b")] });
    // the first phantasm's own earlier designation on a, the second token's (same base actor id, other token id) on c
    s.byId.a.actor.itemTypes.effect.push(fakeEffect(s.byId.a.actor, spotlightOn("phantasm")));
    s.byId.c.actor.itemTypes.effect.push(fakeEffect(s.byId.c.actor, spotlightOn("other-token-of-the-same-actor")));
    await pending(s);
    await decide(s, "b");
    expect(effectsOn(s.byId.a)).toEqual([]);
    expect(effectsOn(s.byId.c).map((e) => e.id)).toEqual(["old-other-token-of-the-same-actor"]);
    // and the key really is the token id: a phantasm whose token id differs from its (shared) actor id flags and replaces by the token id
    const t = setup({ live, allies: [{ id: "a", gx: 3 }], picks: [pick("a")], phantasmId: "shared-base-actor" });
    t.phantasm.token.id = "token-1";
    t.phantasm.tokenId = "token-1";
    await pending(t);
    await decide(t, "a");
    expect(effectsOn(t.byId.a)[0].flags[MODULE_ID][SPOTLIGHT_FLAG]).toBe("token-1");
  });
});

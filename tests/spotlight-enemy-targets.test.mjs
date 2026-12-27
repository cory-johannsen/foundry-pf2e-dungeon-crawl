// #2726: Theater Phantasm's Spotlight can be placed on any creature except itself within 50 feet, enemies included (the pack text: "designates a target
// other than itself within 50 feet"). A reviewed single-ally entry carries `audience: "all"` (as area entries do, #1762); the pool then adds the standing
// opponents; the vocabulary tags an opponent target `hostileTarget`; the AI never picks that candidate. Real item and effect
// (tests/fixtures/spotlight-real-items.json); the live shapes of the existing Spotlight wiring test (a prepared item's counter, effects as items).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { validateAllySingleTable, setAllySingleTable, descriptorFromSingleEntry } from "../scripts/npc-ally-single-table.mjs";
import { buildNpcSelfCandidates, buildNpcSelfVocabulary, modelFacingSelfVocabulary } from "../scripts/agent-candidates.mjs";
import { setGatedTable } from "../scripts/npc-gated-self.mjs";
import { REAL, installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./helpers/blindheim-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = load("data/npc-ally-single-effects.json");
const EFFECT = REAL.effect;
const EFFECT_UUID = `Compendium.pf2e.bestiary-effects.Item.${EFFECT._id}`;
const { entries: ALL_ENTRIES } = validateAllySingleTable(RAW);
const KEY = "ally-single|spotlight-theater-phantasm";
const check = (e) => validateAllySingleTable({ ...RAW, entries: [e] }).problems;
const row = () => structuredClone(RAW.entries.find((e) => e.key === KEY));

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => ({ ok: true, json: async () => (String(url).includes("npc-ally-single-effects") ? RAW : { version: 1, entries: [] }) }));
  api = await import("../scripts/dungeon-combat.mjs");
});
afterEach(() => { setAllySingleTable(null); setGatedTable(null); vi.restoreAllMocks(); });

describe("the validator and the row", () => {
  it("the Spotlight row carries audience all and validates; the reviewer note no longer says allies only", () => {
    expect(row().audience).toBe("all");
    expect(check(row())).toEqual([]);
    expect(row().reviewer).not.toMatch(/owner-review point/);
    expect(row().descriptionHash).toBe("1f55a51ae5ee7d"); // the pinned pack text is unchanged
  });
  it("accepts audience all only with targetFilter creature; rejects other values and other target kinds", () => {
    expect(check({ ...row(), audience: "allies" }).join(" ")).toMatch(/audience/);
    expect(check({ ...row(), audience: true }).join(" ")).toMatch(/audience/);
    expect(check({ ...row(), targetFilter: "undead" }).join(" ")).toMatch(/audience/);
    expect(check({ ...row(), targetFilter: "bond-target", rangeFeet: null }).join(" ")).toMatch(/audience/);
  });
  it("every other shipped single entry is allies only (no audience), and the descriptor carries it only when set", () => {
    expect(ALL_ENTRIES.filter((e) => e.audience).map((e) => e.key)).toEqual([KEY]);
    expect(descriptorFromSingleEntry(row()).params.audience).toBe("all");
    const plain = RAW.entries.find((e) => e.key !== KEY);
    expect("audience" in descriptorFromSingleEntry(plain).params).toBe(false);
  });
});

const phantasmItem = (id = "spot1") => {
  const item = structuredClone(REAL.spotlight.find((s) => s.actor === "Theater Phantasm").item);
  item.system.frequency.value = 1;
  return {
    ...item, id, uuid: `Actor.phantasm.Item.${id}`, slug: "spotlight",
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
  };
};
const effectDoc = () => ({ slug: "effect-spotlight", name: EFFECT.name, system: structuredClone(EFFECT.system), toObject() { return { _id: EFFECT._id, name: EFFECT.name, type: "effect", system: structuredClone(EFFECT.system), flags: {} }; } });
// The pf2e Immunity object (pf2e.mjs IWR#describe): emotion -> effect + trait:emotion.
const emotionImmunity = () => ({ type: "emotion", exceptions: [], test: (o) => o.has("item:type:effect") && o.has("item:trait:emotion") });

function fakeEffect(actor, e) {
  const doc = { type: "effect", system: { rules: [] }, flags: {}, ...e };
  doc.delete = vi.fn(async () => { actor.itemTypes.effect = actor.itemTypes.effect.filter((x) => x !== doc); actor.items = actor.itemTypes.effect; });
  return doc;
}
function creature({ id, gx, gy = 1, disposition = -1, type = "npc", effects = [], immune = false }) {
  const c = makeCombatant({ id, gx, gy, disposition, type });
  c.name = id;
  c.initiative = 5;
  const a = c.actor;
  a.id = id;
  a.name = id;
  a.uuid = `Actor.${id}`;
  a.system.attributes.hp = { value: 30, max: 30, temp: 0 };
  a.system.details = { level: { value: 5 }, languages: { value: ["common"] } };
  a.attributes = { hp: { value: 30, temp: 0 }, resistances: [], immunities: immune ? [emotionImmunity()] : [] };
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
  Object.assign(c.token, { id, name: id, hidden: false, actor: a, elevation: 0, flags: {} });
  c.tokenId = id;
  return c;
}

function setup({ others = [], picks = [] } = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.time.worldTime = 1000;
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 1; return this; } async toMessage() {} };
  const docs = { [EFFECT_UUID]: effectDoc() };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  const spot = phantasmItem();
  const phantasm = creature({ id: "phantasm", gx: 1, gy: 1, disposition: -1 });
  phantasm.actor.itemTypes.action = [spot];
  phantasm.actor.items = [spot];
  phantasm.actor.name = "Theater Phantasm";
  phantasm.initiative = 15;
  const list = others.map((o) => creature(o));
  const combat = makeCombat(phantasm, list, { picks, actionsRemaining: 3, width: 20 });
  combat.turns = [phantasm, ...list];
  combat.scene.tokens = [phantasm, ...list].map((c) => c.token);
  globalThis.game.scenes = { viewed: combat.scene, get: () => combat.scene };
  globalThis.game.combats = { contents: [combat], has: () => true };
  globalThis.game.combat = combat;
  return { combat, phantasm, item: spot, byId: Object.fromEntries(list.map((c) => [c.id, c])) };
}
const pick = (targetId) => ({ type: "npcSelf", slug: "spotlight", targetId, rationale: "spotlight" });
const pending = async (s) => api.getPendingAgentTurn(s.combat);
const offered = (p) => p.npcSelfVocabulary.filter((e) => e.name === "Spotlight");
const effectsOn = (c) => c.actor.itemTypes.effect;

describe("the vocabulary", () => {
  it("lists the ally and the enemy within 50 ft; the enemy is tagged hostileTarget, the ally is not; one out of range is not listed", async () => {
    const s = setup({ others: [{ id: "ally", gx: 3, disposition: -1 }, { id: "foe", gx: 4, disposition: 1 }, { id: "farfoe", gx: 12, disposition: 1 }] });
    const entries = offered(await pending(s));
    expect(entries.map((e) => e.targetId).sort()).toEqual(["ally", "foe"]);
    expect(entries.find((e) => e.targetId === "foe").hostileTarget).toBe(true);
    expect(entries.find((e) => e.targetId === "ally").hostileTarget).toBeUndefined();
  });
  it("skips an enemy that is immune to emotion, and a dying or unconscious one", async () => {
    const s = setup({ others: [{ id: "calm", gx: 3, disposition: 1, immune: true }, { id: "foe", gx: 4, disposition: 1 }] });
    s.byId.foe.actor.getCondition = vi.fn((slug) => (slug === "dying" ? { value: 1 } : null));
    expect(offered(await pending(s))).toEqual([]);
  });
  it("an enemy already carrying this phantasm's spotlight is not offered again", async () => {
    const s = setup({ others: [{ id: "foe", gx: 4, disposition: 1 }] });
    s.byId.foe.actor.itemTypes.effect = [fakeEffect(s.byId.foe.actor, { id: "x", name: EFFECT.name, slug: "effect-spotlight", system: { rules: [], context: { origin: { item: s.item.uuid } } }, flags: {} })];
    expect(offered(await pending(s))).toEqual([]);
  });
});

describe("the AI never picks an enemy for the buff", () => {
  const entry = (over = {}) => ({ type: "npcSelf", family: "allyEffectSingle", itemId: "spot1", slug: "spotlight", name: "Spotlight", cost: 0, targetId: "t", traits: [], summary: "s", ...over });
  it("buildNpcSelfCandidates drops a hostileTarget match even when the model names it, and keeps the ally", () => {
    const vocabulary = [entry({ targetId: "foe", hostileTarget: true }), entry({ targetId: "ally" })];
    const out = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [pick("foe"), pick("ally")] });
    expect(out.map((c) => c.targetId)).toEqual(["ally"]);
  });
  it("buildNpcSelfVocabulary keeps the tag on the entry", () => {
    const [e] = buildNpcSelfVocabulary({ npcSelfEntries: [{ family: "allyEffectSingle", itemId: "i", slug: "spotlight", name: "Spotlight", cost: 0, targetId: "foe", affectedIds: ["foe"], summary: "s", hostileTarget: true }], turnState: null });
    expect(e.hostileTarget).toBe(true);
  });
  it("the list sent to the model leaves the enemy out (a creature with only enemies in range spends no action)", async () => {
    const s = setup({ others: [{ id: "foe", gx: 4, disposition: 1 }], picks: [] });
    const p = await pending(s);
    expect(offered(p).map((e) => e.targetId)).toEqual(["foe"]); // legal and visible
    const toModel = modelFacingSelfVocabulary(p.npcSelfVocabulary);
    expect(toModel.filter((e) => e.name === "Spotlight")).toEqual([]);
  });
});

describe("forced on an enemy (the GM path), and replacing the previous spotlight", () => {
  const decide = async (s, targetId) => { await pending(s); return api.executeNpcSelfCandidate(s.combat, s.phantasm, { type: "npcSelf", family: "allyEffectSingle", itemId: s.item.id, slug: "spotlight", targetId, cost: 0 }); };
  it("the executor puts the pack effect on an enemy", async () => {
    const s = setup({ others: [{ id: "foe", gx: 4, disposition: 1 }] });
    const r = await decide(s, "foe");
    expect(r.performed).toBe(true);
    expect(effectsOn(s.byId.foe).map((e) => e.name)).toEqual([EFFECT.name]);
  });
  it("a second use on a new target removes the old one, whichever side", async () => {
    const s = setup({ others: [{ id: "ally", gx: 3, disposition: -1 }, { id: "foe", gx: 4, disposition: 1 }] });
    await decide(s, "ally");
    expect(effectsOn(s.byId.ally)).toHaveLength(1);
    await decide(s, "foe");
    expect(effectsOn(s.byId.ally)).toHaveLength(0);
    expect(effectsOn(s.byId.foe)).toHaveLength(1);
    await decide(s, "ally");
    expect(effectsOn(s.byId.foe)).toHaveLength(0);
    expect(effectsOn(s.byId.ally)).toHaveLength(1);
  });
  it("an entry without audience all still never reaches an enemy (Word of Heroism's pool is allies)", async () => {
    const s = setup({ others: [{ id: "foe", gx: 4, disposition: 1 }] });
    const woh = ALL_ENTRIES.find((e) => e.name === "Word of Heroism");
    const d = descriptorFromSingleEntry(woh);
    const { resolveAllyBuffTargets } = await import("../scripts/combat-leaves-3.mjs");
    expect(resolveAllyBuffTargets(s.combat, s.phantasm, d, s.item, "x").map((c) => c.id)).toEqual([]);
  });
});

describe("the candidates call (the loop's model-facing list)", () => {
  it("is sent the ally entry and never the enemy entry of the same ability", async () => {
    const flags = {};
    const combat = { id: "sp-c", round: 1, turn: 0, flags, getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
    globalThis.game = { settings: { get: (_m, key) => ({ agentServiceUrl: "https://agent.example", agentServiceApiKey: "k" })[key] } };
    const vocabulary = [
      { type: "npcSelf", family: "allyEffectSingle", itemId: "i", slug: "spotlight", name: "Spotlight", cost: 0, targetId: "ally", summary: "s" },
      { type: "npcSelf", family: "allyEffectSingle", itemId: "i", slug: "spotlight", name: "Spotlight", cost: 0, targetId: "foe", summary: "s", hostileTarget: true },
    ];
    const pendingTurn = { combatId: "sp-c", combatantId: "atk", context: { candidates: [], roundNumber: 1 }, candidates: [], npcSelfVocabulary: vocabulary };
    const deps = {
      fetchCandidates: vi.fn().mockResolvedValue({ picks: [] }),
      fetchDecision: vi.fn().mockResolvedValue({ candidateId: "endTurn" }),
      getPending: vi.fn().mockResolvedValue(pendingTurn),
      applyDecision: vi.fn().mockResolvedValueOnce(pendingTurn).mockResolvedValueOnce(null),
      armTimeout: vi.fn(),
    };
    vi.useFakeTimers();
    const p = api.runAgentDecisionLoop(combat, { id: "atk", name: "Phantasm", token: { id: "tok1", hidden: false, name: "Phantasm" } }, deps);
    await vi.runAllTimersAsync();
    await p;
    vi.useRealTimers();
    expect(deps.fetchCandidates).toHaveBeenCalled();
    const sent = deps.fetchCandidates.mock.calls[0][0].vocabulary;
    expect(sent.map((v) => v.targetId)).toEqual(["ally"]);
  });
});

// #3356: Obvious Flattery (Spriggan Stooge) and Mercy Stroke (Wild Hunt Monarch) through the REAL entry points: the allyEvent requirement read from
// the combat's creatureEvents flag, offered by getPendingAgentTurn, run by applyAgentDecision. The items and the pack effect are the real pf2e 8.7.2
// documents (tests/fixtures/ally-event-real-items.json).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { validateAllySingleTable, setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { setNextRollPatchTable } from "../scripts/effect-next-roll-patches.mjs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { turnState, makeCombatant, makeCombat, installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { npcSelfRequirementHolds, resolveAllyBuffTargets } from "../scripts/combat-leaves-3.mjs";
import { descriptorFromSingleEntry } from "../scripts/npc-ally-single-table.mjs";
import { FakeTokens } from "./helpers/blindheim-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/ally-event-real-items.json");
const MODULE_ID = "pf2e-dungeon-crawl";
const RAW_SINGLE = load("data/npc-ally-single-effects.json");
const RAW_PATCH = load("data/effect-next-roll-patches.json");
const ev = (round, turn, targetId, outcome = "success") => ({ round, index: 0, worldTime: 0, kind: "strike", name: "Glaive", outcome, targetIds: [targetId], damagedIds: [targetId], turnKey: { round, turn } });
const logs = (byId) => Object.fromEntries(Object.entries(byId).map(([id, current]) => [id, { current, previous: [], heldHpAtTurnEnd: {} }]));

beforeAll(() => {
  globalThis.fetch = vi.fn(async (url) => ({ ok: true, json: async () => (String(url).includes("npc-ally-single-effects") ? RAW_SINGLE : String(url).includes("effect-next-roll-patches") ? RAW_PATCH : { version: 1, entries: [] }) }));
});
beforeEach(() => installStrikeGlobals());
afterEach(() => { setAllySingleTable(null); setNextRollPatchTable(null); vi.restoreAllMocks(); });

const mercyItem = () => {
  const real = structuredClone(REAL.mercyStroke.item);
  return ability({ name: real.name, description: real.system.description.value, cost: real.system.actions.value, frequency: { ...real.system.frequency, value: real.system.frequency.max } }); // live: a prepared item carries its use counter
};

function mercyWorld({ strikerTraits = ["fey", "wild-hunt"], outcome = "criticalSuccess", at = { round: 1, turn: 1 }, foeX = 2 } = {}) {
  const glaive = strike("glaive", { reach: 10 });
  const hound = makeCombatant({ id: "hound", gx: 4, gy: 2, disposition: -1 });
  hound.actor.system.traits = { ...hound.actor.system.traits, value: strikerTraits };
  const foe = opponent("foe", foeX, 1);
  const foe2 = opponent("foe2", 2, 2);
  const { npc, combat } = setup({ item: mercyItem(), strikes: [glaive], opponents: [foe, foe2], allies: [hound], picks: [{ type: "npcStrike", slug: "mercy-stroke", targetId: "foe" }] });
  combat.round = 2;
  turnState(combat).round = 2; // the agent turn state is for the current round (a stale one is reset, dropping the picks)
  combat.setFlag(MODULE_ID, "creatureEvents", logs({ hound: [ev(at.round, at.turn, "foe", outcome)] }));
  return { combat, npc, glaive };
}

describe("Mercy Stroke", () => {
  it("is offered against the creature another wild hunt creature critically hit, and runs two glaive Strikes at it, MAP rising after both", async () => {
    const { combat, glaive } = mercyWorld();
    const pending = await getPendingAgentTurn(combat);
    const row = pending.npcStrikeVocabulary.find((e) => e.name === "Mercy Stroke");
    expect(row.shape).toBe("multiStrikeVariant");
    expect(row.targetIds).toEqual(["foe"]); // foe2 was not hit, so it is not the required creature
    await applyAgentDecision(combat, "npc", `npcStrike:ab1:foe`, "r");
    const hit = glaive.variants[0].roll.mock.calls.map((c) => c[0].target.document);
    expect(hit).toHaveLength(2);
    expect(glaive.variants[1].roll).not.toHaveBeenCalled();
    expect(turnState(combat).mapIncrement).toBe(2);
  });
  it.each([
    ["a striker without the wild-hunt trait", { strikerTraits: ["fey"] }],
    ["a hit that was not critical", { outcome: "success" }],
    ["a hit before the window (two rounds ago)", { at: { round: 0, turn: 3 } }],
    ["a critically hit creature out of the glaive's reach", { foeX: 9 }],
  ])("is not offered for %s", async (_name, over) => {
    const { combat } = mercyWorld(over);
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcStrikeVocabulary.filter((e) => e.name === "Mercy Stroke")).toEqual([]);
  });
  it("is not offered when no creature's log names a critical hit (an empty or missing log never throws)", async () => {
    const { combat } = mercyWorld();
    await combat.setFlag(MODULE_ID, "creatureEvents", undefined);
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary.filter((e) => e.name === "Mercy Stroke")).toEqual([]);
  });
  it("a changed ability text disables the override (the descriptor falls back to the grammar)", async () => {
    const item = mercyItem();
    item.system.description.value = item.system.description.value.replace("two monarch's glaive", "three monarch's glaive");
    const glaive = strike("glaive", { reach: 10 });
    const hound = makeCombatant({ id: "hound", gx: 4, gy: 2, disposition: -1 });
    hound.actor.system.traits = { value: ["wild-hunt"] };
    const { combat } = setup({ item, strikes: [glaive], opponents: [opponent("foe", 2, 1)], allies: [hound], picks: [] });
    combat.round = 2;
    combat.setFlag(MODULE_ID, "creatureEvents", logs({ hound: [ev(1, 1, "foe", "criticalSuccess")] }));
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary.filter((e) => e.name === "Mercy Stroke" && e.shape === "multiStrikeVariant")).toEqual([]);
  });
});

// ---- Obvious Flattery (an ally-single entry whose one legal target is the striker the allyEvent requirement names) ----
const EFFECT = REAL.effect;
const EFFECT_UUID = `Compendium.pf2e.bestiary-effects.Item.${EFFECT._id}`;

function fakeEffect(actor, e) {
  const doc = { type: "effect", system: { rules: [] }, flags: {}, ...e };
  doc.delete = vi.fn(async () => { actor.itemTypes.effect = actor.itemTypes.effect.filter((x) => x !== doc); actor.items = actor.itemTypes.effect; });
  return doc;
}
function creature({ id, gx, gy = 1, disposition, conditions = [] }) {
  const c = makeCombatant({ id, gx, gy, disposition, type: "npc" });
  c.name = id;
  c.initiative = 5;
  const a = c.actor;
  a.name = id;
  a.system.attributes.hp = { value: 30, max: 30, temp: 0 };
  a.system.details = { level: { value: 5 }, languages: { value: ["common"] } };
  a.attributes = { hp: { value: 30, temp: 0 }, resistances: [], immunities: [] };
  a.flags = {};
  a.conditions = conditions.map((slug) => ({ slug, type: "condition" })); // live: an iterable of condition items
  a.getCondition = (slug) => a.conditions.find((x) => x.slug === slug) ?? null;
  a.itemTypes.effect = [];
  a.items = a.itemTypes.effect;
  let n = 0;
  a.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((src) => {
    const doc = fakeEffect(a, { id: `${id}-fx${n++}`, ...structuredClone(src) });
    a.itemTypes.effect.push(doc);
    return doc;
  }));
  Object.assign(c.token, { id, name: id, hidden: false, actor: a, elevation: 0, flags: {} });
  c.tokenId = id;
  return c;
}
const stoogeItem = () => {
  const real = structuredClone(REAL.obviousFlattery.item);
  return { ...real, id: "of1", uuid: "Actor.stooge.Item.of1", slug: "obvious-flattery", toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
};

function flatteryWorld({ events = { ally: [ev(1, 1, "foe")] }, allyConditions = [], extraAlly = false } = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.time.worldTime = 1000;
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 1; return this; } async toMessage() {} };
  const doc = { slug: "effect-obvious-flattery", name: EFFECT.name, system: structuredClone(EFFECT.system), toObject() { return { _id: EFFECT._id, name: EFFECT.name, type: "effect", system: structuredClone(EFFECT.system), flags: {} }; } };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === EFFECT_UUID ? doc : null));
  const item = stoogeItem();
  const stooge = creature({ id: "stooge", gx: 1, disposition: -1 });
  stooge.actor.itemTypes.action = [item];
  stooge.actor.items = [item];
  stooge.actor.name = "Spriggan Stooge";
  stooge.initiative = 15;
  const ally = creature({ id: "ally", gx: 4, disposition: -1, conditions: allyConditions });
  const foe = creature({ id: "foe", gx: 3, gy: 2, disposition: 1 });
  const others = [ally, foe, ...(extraAlly ? [creature({ id: "ally2", gx: 6, disposition: -1 })] : [])];
  const combat = makeCombat(stooge, others, { picks: [], actionsRemaining: 3, width: 20 });
  combat.turns = [stooge, ...others];
  combat.round = 2;
  turnState(combat).round = 2;
  combat.scene.tokens = new FakeTokens([stooge, ...others].map((c) => [c.token.id, c.token]));
  globalThis.game.scenes = { viewed: combat.scene, get: () => combat.scene };
  globalThis.game.combats = { contents: [combat], has: () => true };
  globalThis.game.combat = combat;
  combat.setFlag(MODULE_ID, "creatureEvents", logs(events));
  return { combat, stooge, ally, foe, item };
}
const offeredFlattery = (p) => p.npcSelfVocabulary.filter((e) => e.name === "Obvious Flattery");

describe("Obvious Flattery", () => {
  it("is offered for the ally that hit an opponent this round, with no range, and creates the effect on it with removeAfterRoll and the pack's 1-round turn-end duration", async () => {
    const w = flatteryWorld();
    const rows = offeredFlattery(await getPendingAgentTurn(w.combat));
    expect(rows.map((r) => r.targetId)).toEqual(["ally"]); // the foe, the stooge itself and everyone else are not the required ally
    turnState(w.combat).maneuverPicks = [{ type: "npcSelf", slug: "obvious-flattery", targetId: "ally", rationale: "r" }];
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "stooge", `npcSelf:${w.item.id}:ally`, "r");
    const made = w.ally.actor.itemTypes.effect;
    expect(made).toHaveLength(1);
    expect(made[0].system.rules).toEqual([{ ...EFFECT.system.rules[0], removeAfterRoll: true }]);
    expect(made[0].system.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-end" });
    expect(made[0].flags[MODULE_ID]?.agentSelfEffect).toBe(true);
    expect(w.foe.actor.itemTypes.effect).toEqual([]);
  });
  it.each([
    ["the hit is outside the window", { events: { ally: [ev(0, 3, "foe")] } }],
    ["the Strike missed", { events: { ally: [ev(1, 1, "foe", "failure")] } }],
    ["the stooge made the Strike itself", { events: { stooge: [ev(1, 1, "foe")] } }],
    ["an opponent made the Strike", { events: { foe: [ev(1, 1, "ally")] } }],
    ["the Strike was against an ally", { events: { ally: [ev(1, 1, "stooge")] } }],
    ["the ally is Deafened (the ability is auditory)", { allyConditions: ["deafened"] }],
    ["no log exists", { events: {} }],
  ])("is not offered when %s", async (_name, over) => {
    const w = flatteryWorld(over);
    expect(offeredFlattery(await getPendingAgentTurn(w.combat))).toEqual([]);
  });
  it("is offered for each ally that hit, and an ally already carrying the effect is skipped", async () => {
    const w = flatteryWorld({ events: { ally: [ev(1, 1, "foe")], ally2: [ev(1, 2, "foe")] }, extraAlly: true });
    expect(offeredFlattery(await getPendingAgentTurn(w.combat)).map((r) => r.targetId).sort()).toEqual(["ally", "ally2"]);
    w.ally.actor.itemTypes.effect.push(fakeEffect(w.ally.actor, { id: "have", name: EFFECT.name, slug: "effect-obvious-flattery", flags: { [MODULE_ID]: { agentSelfEffect: true } }, system: structuredClone(EFFECT.system), _stats: { compendiumSource: EFFECT_UUID } }));
    expect(offeredFlattery(await getPendingAgentTurn(w.combat)).map((r) => r.targetId)).toEqual(["ally2"]);
  });
  it("a changed ability text disables the entry", async () => {
    const w = flatteryWorld();
    w.item.system.description.value += "<p>Changed.</p>";
    expect(offeredFlattery(await getPendingAgentTurn(w.combat))).toEqual([]);
  });
  it("a changed pack effect text applies the effect unpatched (the patch row is disabled; the ability still runs)", async () => {
    const w = flatteryWorld();
    globalThis.fromUuid = vi.fn(async () => ({ slug: "effect-obvious-flattery", name: EFFECT.name, system: { ...structuredClone(EFFECT.system), description: { value: "<p>Changed.</p>" } }, toObject() { return { _id: EFFECT._id, name: EFFECT.name, type: "effect", system: { ...structuredClone(EFFECT.system), description: { value: "<p>Changed.</p>" } }, flags: {} }; } }));
    turnState(w.combat).maneuverPicks = [{ type: "npcSelf", slug: "obvious-flattery", targetId: "ally", rationale: "r" }];
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "stooge", `npcSelf:${w.item.id}:ally`, "r");
    expect(w.ally.actor.itemTypes.effect[0].system.rules[0].removeAfterRoll).toBeUndefined();
  });
});

describe("the allyEvent requirement and the event-striker target rule, directly", () => {
  const P = { type: "allyEvent", kind: "strike", outcome: "hit", subject: "striker" };
  it("npcSelfRequirementHolds reads the combat's logs for the combatant", async () => {
    const yes = flatteryWorld();
    expect(npcSelfRequirementHolds(P, yes.stooge.actor, [], { combat: yes.combat, combatantId: "stooge" })).toBe(true);
    const no = flatteryWorld({ events: {} });
    expect(npcSelfRequirementHolds(P, no.stooge.actor, [], { combat: no.combat, combatantId: "stooge" })).toBe(false);
    expect(npcSelfRequirementHolds(P, yes.stooge.actor, [], { combat: yes.combat, combatantId: "nobody" })).toBe(false);
    expect(npcSelfRequirementHolds(P, yes.stooge.actor, [], {})).toBe(false); // no combat context: false, never throws
  });
  it("an event-striker descriptor with no allyEvent requirement has no legal target", () => {
    const w = flatteryWorld();
    const entry = RAW_SINGLE.entries.find((e) => e.key === "ally-single|obvious-flattery");
    const full = descriptorFromSingleEntry(entry, w.item);
    expect(resolveAllyBuffTargets(w.combat, w.stooge, full, w.item, "effect-obvious-flattery").map((c) => c.id)).toEqual(["ally"]);
    expect(resolveAllyBuffTargets(w.combat, w.stooge, { ...full, requirements: [] }, w.item, "effect-obvious-flattery")).toEqual([]);
  });
});

describe("the incoming-attack stamp at the ally-effect creation seam (#3599)", () => {
  it("a created effect listed in the incoming-attack table carries the stamp with the acting NPC as source; an unlisted one carries none", async () => {
    const w = flatteryWorld();
    const { setIncomingEndsTable } = await import("../scripts/incoming-attack-lifecycle.mjs");
    const { descriptionHash } = await import("../scripts/npc-prose-table.mjs");
    const row = { effectSlug: "effect-obvious-flattery", descriptionHash: descriptionHash(EFFECT.system.description.value), attackKinds: ["strike"], attacker: "any", ends: "afterAnyOutcome", reviewer: "t" };
    setIncomingEndsTable([row]);
    turnState(w.combat).maneuverPicks = [{ type: "npcSelf", slug: "obvious-flattery", targetId: "ally", rationale: "r" }];
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "stooge", `npcSelf:${w.item.id}:ally`, "r");
    expect(w.ally.actor.itemTypes.effect[0].flags[MODULE_ID].endsOnIncomingAttack).toEqual({ attackKinds: ["strike"], attacker: "any", sourceId: "stooge" });
    setIncomingEndsTable(null);
  });
  it("with no row for it the created effect has no stamp", async () => {
    const w = flatteryWorld();
    turnState(w.combat).maneuverPicks = [{ type: "npcSelf", slug: "obvious-flattery", targetId: "ally", rationale: "r" }];
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "stooge", `npcSelf:${w.item.id}:ally`, "r");
    expect(w.ally.actor.itemTypes.effect[0].flags[MODULE_ID].endsOnIncomingAttack).toBeUndefined();
  });
});

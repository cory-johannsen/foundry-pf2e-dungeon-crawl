import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcSelfCandidate, grabSaveCandidates, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { recordedEffectsOn } from "../scripts/npc-counteract-targets.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { realMortalReflection, realMortalEffect, liveFormMortalReflection, MORTAL_EFFECT_UUID } from "./helpers/mortal-pack.mjs";

// #2372 wiring: the REAL pf2e 8.7.2 Imperfect Automaton Mortal Reflection and the system's real Effect: Mortal Reflection through the real
// offer (computeNpcSelfEntries / grabSaveCandidates) and the real executor (executeNpcSelfCandidate -> applyGrabSave). Only Foundry itself is
// faked (actors, fromUuid / fromUuidSync). Written BEFORE the implementation (red first).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const MODULE = "pf2e-dungeon-crawl";
const TABLE = () => validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const SPELLS = {
  "Compendium.x.Item.charm": ["mental", "emotion", "enchantment"],
  "Compendium.x.Item.fear": ["emotion", "mental", "fear"],
  "Compendium.x.Item.fire": ["fire"],
};

let hookHandlers;
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(TABLE());
  hookHandlers = [];
  globalThis.fromUuid = vi.fn(async (u) => (u === MORTAL_EFFECT_UUID ? { toObject: () => structuredClone(realMortalEffect()) } : null));
  // LIVE shape: an item's `traits` is a Set; an unresolvable uuid is null.
  globalThis.fromUuidSync = vi.fn((u) => (SPELLS[u] ? { traits: new Set(SPELLS[u]) } : null));
});
afterEach(() => { setGrabSaveTable(null); });

/** A stateful actor in the LIVE shape: effect items carry `flags`, `system`, a `traits` Set, `toObject()`. */
function actorOf(id, { type = "npc", conds = {}, initial = [] } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, type: "condition", system: { slug } }]));
  let items = [...initial];
  let n = 0;
  const actor = {
    id, uuid: `Actor.${id}`, type, name: id, flags: {},
    system: { attributes: { hp: { value: 60, max: 60, temp: 0 }, immunities: [] }, traits: { value: [] } },
    traits: new Set(),
    attributes: { resistances: [], weaknesses: [], immunities: [] },
    get items() { const list = [...items]; list.contents = list; return list; },
    get itemTypes() { return { action: items.filter((i) => i.type === "action"), effect: items.filter((i) => i.type === "effect"), melee: [], condition: [...store.values()], feat: [] }; },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    createEmbeddedDocuments: vi.fn(async (_kind, sources) => sources.map((s) => {
      const doc = structuredClone(s);
      doc.id = `item${id}${n++}`;
      doc.parent = actor;
      doc.traits = new Set(doc.system?.traits?.value ?? []);
      doc.toObject = () => { const { id: _i, parent: _p, traits: _t, toObject: _o, ...rest } = doc; return structuredClone(rest); };
      items.push(doc);
      return doc;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_kind, ids) => { items = items.filter((i) => !ids.includes(i.id)); }),
    applyDamage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    getRollData: () => ({}),
    seedItem: (source) => actor.createEmbeddedDocuments("Item", [source]),
  };
  return actor;
}

/** A module-created Charm-like effect on a victim: own traits EMPTY (createTimedEffectFromRules), the spell is the origin item. */
const effectSource = (name, { rank, dc = 25, origin = "Compendium.x.Item.charm", own = [], flags } = {}) => ({
  name, type: "effect",
  system: {
    traits: { value: own }, duration: { value: 1, unit: "hours", expiry: "turn-start", sustained: false }, rules: [{ key: "FlatModifier", selector: "will", value: -1 }],
    context: { origin: { actor: "Actor.caster", item: origin, token: null }, target: { actor: "Actor.v1", token: null }, roll: null },
  },
  flags: flags ?? { [MODULE]: { saveOutcome: { kind: "charm", ...(rank === undefined ? {} : { counteractDC: dc, counteractRank: rank }) } } },
});

let nextId = 0;
function realItem(mutate = (h) => h) {
  const r = realMortalReflection();
  const id = `item${nextId++}`;
  const item = { ...structuredClone(r.item), id, uuid: `Actor.npc1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: ["origin:item:mortal-reflection"] }) };
  item.system.description.value = mutate(item.system.description.value);
  return item;
}

function world(item, { victims = [], grabbed = victims.map((v) => v.id), actionsRemaining = 3, initiative } = {}) {
  const actor = actorOf("npc1", { initial: [item] });
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: "Automaton", tokenId: "tokM", actorId: "npc1", isDefeated: false, actor, initiative, token: { id: "tokM", uuid: "Scene.s.Token.tokM", x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining, lastAction: null }, grabs: { c1: { targets: grabbed.map((id) => ({ targetId: id, round: 1 })) } }, abilityRecharge: {} };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, ...victims.map(tok)], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, flags };
}
const pc = (id = "v1", o = {}) => ({ id, square: o.square, actor: actorOf(id, { type: "character", conds: { grabbed: 1 }, ...o }) });
const offeredIds = async (w, item) => (await grabSaveCandidates(w.combat, w.npc, item)).map((l) => l.target.id);
const run = async (w, item, targetId = "v1") => {
  expect(await offeredIds(w, item), "the ability must be offered before executing").toContain(targetId);
  return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId });
};
const speedEffects = (actor) => actor.itemTypes.effect.filter((e) => e.name === "Effect: Mortal Reflection");
const copies = (actor) => actor.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.mortalReflectionCopy);

describe("the real Imperfect Automaton item", () => {
  it("is the pinned text (hash 02feeedad03c79), 1 action, no frequency (guard)", () => {
    const r = realMortalReflection();
    expect(r).toMatchObject({ actor: "Imperfect Automaton", level: 6, hash: "02feeedad03c79" });
    expect(r.item.system.actions.value).toBe(1);
    expect(r.item.system.frequency ?? null).toBeNull();
    expect(realMortalEffect().system.duration).toMatchObject({ value: 1, unit: "minutes", expiry: "turn-start" });
  });
});

describe("offer", () => {
  it("is offered against a held Grabbed or Restrained creature, the one with a copyable effect first", async () => {
    const item = realItem();
    const a = pc("a");
    const b = pc("b", { conds: { restrained: 1 } });
    await b.actor.seedItem(effectSource("Effect: Charm", { rank: 3 }));
    const w = world(item, { victims: [a, b] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "grabSave");
    expect(entries.map((e) => e.targetId)).toEqual(["b", "a"]);
    expect(entries[0]).toMatchObject({ cost: 1, name: "Mortal Reflection" });
    expect(entries[0].summary).toMatch(/Speed/);
  });
  it("the LIVE-processed form of the item is offered the same way (guard: the hash normalises both)", async () => {
    const item = { ...realItem(), system: liveFormMortalReflection().system };
    const w = world(item, { victims: [pc()] });
    expect(await offeredIds(w, item)).toEqual(["v1"]);
  });
  it("is not offered against a Grabbed creature this user does not hold, nor with no actions left", async () => {
    const item = realItem();
    const w = world(item, { victims: [pc("a"), pc("b")], grabbed: ["a"] });
    expect(await offeredIds(w, item)).toEqual(["a"]);
    expect((await computeNpcSelfEntries(w.combat, w.npc, 0)).filter((e) => e.family === "grabSave")).toEqual([]);
  });
  it("is not offered when the held creature is no longer Grabbed or Restrained", async () => {
    const item = realItem();
    const w = world(item, { victims: [pc("a", { conds: {} })] });
    expect(await offeredIds(w, item)).toEqual([]);
  });
  it("a changed text drops the entry (hash mismatch): nothing is offered", async () => {
    const item = realItem((h) => h.replace("1 minute", "2 minutes"));
    const w = world(item, { victims: [pc()] });
    expect(await offeredIds(w, item)).toEqual([]);
  });
});

describe("resolution through the real executor", () => {
  it("no copyable effect: the Speed bonus only, built by agentSelfEffectSource from the real pack effect (1 minute, turn-start, +5 status land-speed)", async () => {
    const item = realItem();
    const v = pc();
    const w = world(item, { victims: [v], initiative: 17 });
    const r = await run(w, item);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    const [speed] = speedEffects(w.actor);
    expect(speed).toBeTruthy();
    expect(speed.system.duration).toMatchObject({ value: 1, unit: "minutes", expiry: "turn-start" });
    expect(speed.system.rules).toEqual([{ key: "FlatModifier", selector: "land-speed", type: "status", value: 5 }]);
    expect(speed.flags[MODULE]).toMatchObject({ agentSelfEffect: true });
    expect(speed.system.context.origin).toMatchObject({ actor: "Actor.npc1", item: item.uuid });
    expect(speed.system.context.target.actor).toBe("Actor.npc1");
    expect(speed.system.start).toMatchObject({ initiative: 17 });
    expect(copies(w.actor)).toHaveLength(0);
    expect(v.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/\+5-foot/);
    expect(r.text).toMatch(/nothing to copy|no effect/i);
  });
  it("copies the effect (own traits EMPTY, mental ORIGIN) as a 1-minute turn-start clone with the flags; the target keeps its own effect; the counteract record survives", async () => {
    const item = realItem();
    const v = pc();
    const [orig] = await v.actor.seedItem(effectSource("Effect: Charm", { rank: 3, dc: 27 }));
    const w = world(item, { victims: [v], initiative: 17 });
    const r = await run(w, item);
    expect(v.actor.itemTypes.effect).toEqual([orig]); // untouched
    expect(orig.system.duration).toMatchObject({ value: 1, unit: "hours" });
    const [copy] = copies(w.actor);
    expect(copy).toBeTruthy();
    expect(copy.name).toBe("Effect: Charm");
    expect(copy.id).not.toBe(orig.id);
    expect(copy.system.duration).toEqual({ value: 1, unit: "minutes", expiry: "turn-start", sustained: false });
    expect(copy.system.context.target).toMatchObject({ actor: "Actor.npc1" });
    expect(copy.system.context.origin.actor).toBe("Actor.caster"); // the original's origin: the counteract record is the original's
    expect(copy.system.start).toMatchObject({ initiative: 17 });
    expect(copy.flags[MODULE].mortalReflectionCopy).toEqual({ sourceEffectId: orig.id, sourceActorUuid: "Actor.v1", name: "Effect: Charm" });
    expect(copy.flags[MODULE].saveOutcome).toMatchObject({ counteractDC: 27, counteractRank: 3 });
    expect(recordedEffectsOn(w.actor).map((x) => ({ dc: x.dc, rank: x.rank }))).toEqual([{ dc: 27, rank: 3 }]);
    expect(r.text).toMatch(/Charm/);
    expect(r.text).toMatch(/rank 3/);
    expect(speedEffects(w.actor)).toHaveLength(1);
  });
  it("traits on the effect itself (a Set) count without any origin lookup; a non-mental effect is not copied", async () => {
    const item = realItem();
    const v = pc();
    await v.actor.seedItem(effectSource("Effect: Own Mental", { rank: 2, origin: null, own: ["mental"] }));
    await v.actor.seedItem(effectSource("Effect: Burning", { rank: 1, origin: "Compendium.x.Item.fire" }));
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(copies(w.actor).map((c) => c.name)).toEqual(["Effect: Own Mental"]);
  });
  it("the highest rank wins; a rank-5 effect is never copied", async () => {
    const item = realItem();
    const v = pc();
    await v.actor.seedItem(effectSource("Effect: Rank 3", { rank: 3 }));
    await v.actor.seedItem(effectSource("Effect: Rank 5", { rank: 5 }));
    await v.actor.seedItem(effectSource("Effect: Rank 4", { rank: 4, origin: "Compendium.x.Item.fear" }));
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(copies(w.actor).map((c) => c.name)).toEqual(["Effect: Rank 4"]);
    const only5 = pc("v2");
    await only5.actor.seedItem(effectSource("Effect: Rank 5", { rank: 5 }));
    const w2 = world(realItem(), { victims: [only5] });
    await run(w2, w2.actor.itemTypes.action[0], "v2");
    expect(copies(w2.actor)).toHaveLength(0);
  });
  it("a tie on rank is the first by name", async () => {
    const item = realItem();
    const v = pc();
    await v.actor.seedItem(effectSource("Effect: Zeal", { rank: 2 }));
    await v.actor.seedItem(effectSource("Effect: Awe", { rank: 2 }));
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(copies(w.actor).map((c) => c.name)).toEqual(["Effect: Awe"]);
  });
  it("a mental effect with no recorded rank is never copied and the card names it for the GM", async () => {
    const item = realItem();
    const v = pc();
    await v.actor.seedItem(effectSource("Effect: Unknown Dread", { origin: "Compendium.x.Item.fear" }));
    const w = world(item, { victims: [v] });
    const r = await run(w, item);
    expect(copies(w.actor)).toHaveLength(0);
    expect(speedEffects(w.actor)).toHaveLength(1);
    expect(`${r.text} ${r.gmNote ?? ""}`).toMatch(/Unknown Dread/);
  });
  it("an effect that is itself a copy is never a candidate", async () => {
    const item = realItem();
    const v = pc();
    await v.actor.seedItem(effectSource("Effect: Charm", { rank: 2, flags: { [MODULE]: { saveOutcome: { kind: "charm", counteractDC: 20, counteractRank: 2 }, mortalReflectionCopy: { sourceEffectId: "x", sourceActorUuid: "Actor.z", name: "Effect: Charm" } } } }));
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(copies(w.actor)).toHaveLength(0);
  });
  it("a second use refreshes: one Speed effect and one copy of that source remain (new documents), the target's effect untouched", async () => {
    const item = realItem();
    const v = pc();
    const [orig] = await v.actor.seedItem(effectSource("Effect: Charm", { rank: 3 }));
    const w = world(item, { victims: [v] });
    await run(w, item);
    const [speed1] = speedEffects(w.actor);
    const [copy1] = copies(w.actor);
    await run(w, item);
    expect(speedEffects(w.actor)).toHaveLength(1);
    expect(copies(w.actor)).toHaveLength(1);
    expect(speedEffects(w.actor)[0].id).not.toBe(speed1.id);
    expect(copies(w.actor)[0].id).not.toBe(copy1.id);
    expect(v.actor.itemTypes.effect).toEqual([orig]);
  });
  it("a failing Speed step is a GM note and the copy stands", async () => {
    globalThis.fromUuid = vi.fn(async () => null);
    const item = realItem();
    const v = pc();
    await v.actor.seedItem(effectSource("Effect: Charm", { rank: 3 }));
    const w = world(item, { victims: [v] });
    const r = await run(w, item);
    expect(speedEffects(w.actor)).toHaveLength(0);
    expect(copies(w.actor)).toHaveLength(1);
    expect(r.gmNote).toMatch(/Speed/);
  });
});

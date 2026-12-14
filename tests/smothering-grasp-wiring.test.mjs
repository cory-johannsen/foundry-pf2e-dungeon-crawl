import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcSelfCandidate, grabSaveCandidates, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { releaseGrab, clearGrabsInvolving } from "../scripts/dungeon-strike-riders.mjs";
import { registerWhileGrabbedHooks } from "../scripts/while-grabbed.mjs";
import { dropToZero, resetBreathState } from "../scripts/breath-hooks.mjs";
import { startSuffocating } from "../scripts/save-outcome-effects.mjs";
import { conditionItemUuid } from "../scripts/condition-uuid.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { realSmotheringGrasp, liveFormSmotheringGrasp, remainingAirPack, SMOTHERING_HASH } from "./helpers/smothering-pack.mjs";

// #2371 wiring: the REAL pf2e 8.7.2 Omox Slime Pool Smothering Grasp through the real offer (computeNpcSelfEntries / grabSaveCandidates),
// the real executor (executeNpcSelfCandidate -> applyGrabSave), the real Remaining Air creation from the system's own effect, the real
// release (releaseGrab) and the real deleteItem handler registration. Only Foundry itself is faked (actors, the save roll). Written BEFORE
// the implementation (red first).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const MODULE = "pf2e-dungeon-crawl";
const TABLE = () => validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;

let outcomes; // victim id -> the save outcome slug the stubbed Fortitude roll reports
let hookHandlers; // the deleteItem handlers registered by registerWhileGrabbedHooks
let announced;
beforeEach(() => {
  installGlobals();
  resetBreathState();
  setGrabSaveTable(TABLE());
  outcomes = {};
  announced = [];
  hookHandlers = [];
  globalThis.game.packs = { get: (id) => (id === "pf2e.other-effects" ? remainingAirPack() : undefined) };
  registerWhileGrabbedHooks({ on: (name, fn) => { if (name === "deleteItem") hookHandlers.push(fn); } }, { isActiveGm: () => true, announce: async (html) => { announced.push(html); } });
});
afterEach(() => { setGrabSaveTable(null); });

const fireDeleteItem = (item) => { for (const fn of hookHandlers) fn(item); };
const tick = () => new Promise((r) => setTimeout(r, 15));

/** A stateful actor in the LIVE shape: conditions are items (getCondition -> item|null), an effect's GrantItem rule grants the condition
 * in memory, `itemTypes.effect` is an Array of effect items carrying `flags`, `system.badge`, and `update` (dotted paths). */
function actorOf(id, { type = "npc", conds = {}, noBreath = false } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, type: "condition", system: { slug } }]));
  let items = [];
  let n = 0;
  const actor = {
    id, uuid: `Actor.${id}`, type, name: id, flags: {},
    abilities: { con: { mod: 3 } },
    system: { attributes: { hp: { value: 60, max: 60, temp: 0 }, immunities: [] }, traits: { value: [] }, abilities: { con: { mod: 3 } } },
    traits: new Set(),
    attributes: { resistances: [], weaknesses: [], immunities: [] },
    get items() { const list = [...items]; list.contents = list; return list; },
    get itemTypes() { return { action: items.filter((i) => i.type === "action"), effect: items.filter((i) => i.type === "effect"), melee: [], condition: [...store.values()], feat: [] }; },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => {
      if (store.has(slug)) return store.get(slug);
      const grant = items.some((i) => i.type === "effect" && (i.system?.rules ?? []).some((r) => r.key === "GrantItem" && r.uuid === conditionItemUuid(slug)));
      return grant ? { slug, value: 1, type: "condition", granted: true } : null;
    },
    increaseCondition: vi.fn(async (slug) => { const c = store.get(slug) ?? { slug, value: 0, type: "condition", system: { slug } }; c.value += 1; store.set(slug, c); return c; }),
    decreaseCondition: vi.fn(async (slug) => {
      const c = store.get(slug);
      if (!c) return;
      store.delete(slug);
      fireDeleteItem({ type: "condition", slug, actor, parent: actor, id: `cond-${slug}` });
    }),
    createEmbeddedDocuments: vi.fn(async (_kind, sources) => sources.map((s) => {
      const doc = structuredClone(s);
      doc.id = `item${id}${n++}`;
      doc.slug = doc.system?.slug ?? null;
      doc.parent = actor;
      doc.update = vi.fn(async (changes) => {
        for (const [path, value] of Object.entries(changes)) {
          const keys = path.split(".");
          let o = doc;
          for (const k of keys.slice(0, -1)) o = o[k] ??= {};
          o[keys.at(-1)] = value;
        }
      });
      items.push(doc);
      return doc;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_kind, ids) => {
      const gone = items.filter((i) => ids.includes(i.id));
      items = items.filter((i) => !ids.includes(i.id));
      for (const g of gone) fireDeleteItem({ type: g.type, slug: g.slug, actor, parent: actor, id: g.id });
    }),
    applyDamage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[id] ?? "failure" } } } }); return { total: 18, dice: [] }; }) } },
    seedItem: (source) => actor.createEmbeddedDocuments("Item", [source]),
  };
  if (noBreath) items.push({ id: "nb", type: "action", name: "No Breath", slug: "no-breath", system: {} });
  return actor;
}

let nextId = 0;
/** The real pack item, in the shape the module reads from a live actor's action item. */
function realItem(mutate = (h) => h) {
  const r = realSmotheringGrasp();
  const id = `item${nextId++}`;
  const item = { ...structuredClone(r.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
  item.system.description.value = mutate(item.system.description.value);
  return item;
}

function world(item, { victims = [], grabbed = victims.map((v) => v.id), actionsRemaining = 3 } = {}) {
  const actor = actorOf("npc1");
  const own = [item];
  Object.defineProperty(actor, "itemTypes", { get: () => ({ action: own, effect: [], melee: [], condition: [], feat: [] }) });
  Object.defineProperty(actor, "items", { get: () => own });
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: "Omox", tokenId: "tokM", actorId: "npc1", isDefeated: false, actor, token: { id: "tokM", x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining, lastAction: null }, grabs: { c1: { targets: grabbed.map((id) => ({ targetId: id, round: 1 })) } }, abilityRecharge: {} };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, ...victims.map(tok)], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, flags, who: (id) => combat.combatants.find((c) => c.id === id) };
}
const pc = (id = "v1", o = {}) => ({ id, square: o.square, actor: actorOf(id, { type: "character", conds: { grabbed: 1 }, ...o }) });
const offeredIds = async (w, item) => (await grabSaveCandidates(w.combat, w.npc, item)).map((l) => l.target.id);
const run = async (w, item, targetId = "v1") => {
  expect(await offeredIds(w, item), "the ability must be offered before executing").toContain(targetId);
  return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId });
};
const kind = (actor, k) => actor.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.saveOutcome?.kind === k);
const blindEffects = (actor) => kind(actor, "smotheringBlind");
const airEffects = (actor) => kind(actor, "remainingAir");

describe("the real Omox Slime Pool item", () => {
  it("is the pinned text (hash 17e8dc22e85cf2), 1 action, no frequency", () => {
    const r = realSmotheringGrasp();
    expect(r).toMatchObject({ actor: "Omox Slime Pool", level: 17, hash: SMOTHERING_HASH });
    expect(r.item.system.actions.value).toBe(1);
  });
});

describe("offer", () => {
  it("is offered against a held Grabbed or Restrained creature; the summary names DC 38 (not basic), Blinded and the air", async () => {
    const item = realItem();
    const w = world(item, { victims: [pc("g"), pc("r", { conds: { restrained: 1 } })] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "grabSave");
    expect(entries.map((e) => e.targetId).sort()).toEqual(["g", "r"]);
    expect(entries[0]).toMatchObject({ cost: 1, name: "Smothering Grasp" });
    expect(entries[0].summary).toMatch(/Fortitude DC 38 \(not basic\).*Blinded.*breath/s);
  });
  it("the LIVE-processed form of the item is offered and resolved the same way (guard)", async () => {
    const item = { ...realItem(), system: liveFormSmotheringGrasp().system };
    const v = pc();
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(blindEffects(v.actor)).toHaveLength(1);
  });
  it("is not offered against a Grabbed creature this user does not hold, nor with no actions left", async () => {
    const item = realItem();
    const w = world(item, { victims: [pc("a"), pc("b")], grabbed: ["a"] });
    expect(await offeredIds(w, item)).toEqual(["a"]);
    expect((await computeNpcSelfEntries(w.combat, w.npc, 0)).filter((e) => e.family === "grabSave")).toEqual([]);
  });
  it("is not offered when the held creature is no longer Grabbed or Restrained (the record alone is not enough)", async () => {
    const item = realItem();
    const w = world(item, { victims: [pc("a", { conds: {} })] });
    expect(await offeredIds(w, item)).toEqual([]);
  });
  it("a changed text (one word) or a changed DC drops the entry: nothing is offered", async () => {
    for (const mutate of [(h) => h.replace("completely covering", "partly covering"), (h) => h.replace("dc:38", "dc:39"), (h) => h.replace("dc:38]", "dc:38|basic]")]) {
      const item = realItem(mutate);
      const w = world(item, { victims: [pc()] });
      expect(await offeredIds(w, item)).toEqual([]);
    }
  });
});

describe("resolution through the real executor", () => {
  it("a failure: the save is rolled at DC 38, the creature is Blinded (an effect granting the real Blinded condition) and holds its breath (5 + Con 3 = 8 rounds)", async () => {
    const item = realItem();
    const v = pc();
    const w = world(item, { victims: [v] });
    const r = await run(w, item);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(v.actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(38);
    const [blind] = blindEffects(v.actor);
    expect(blind).toBeTruthy();
    expect(blind.name).toBe("Effect: Smothering Grasp (Blinded)");
    expect(blind.flags[MODULE]).toMatchObject({ agentSelfEffect: true, saveOutcome: { kind: "smotheringBlind", whileGrabbed: true, sourceActorId: "npc1" } });
    expect(blind.system.rules).toEqual([{ key: "GrantItem", uuid: conditionItemUuid("blinded"), inMemoryOnly: true }]);
    expect(v.actor.getCondition("blinded")).toBeTruthy();
    const [air] = airEffects(v.actor);
    expect(air.name).toBe("Effect: Remaining Air");
    expect(air.system.badge).toMatchObject({ type: "counter", value: 8, max: 8 });
    expect(air.flags[MODULE].saveOutcome).toMatchObject({ kind: "remainingAir", whileGrabbed: true });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(v.actor.applyDamage).not.toHaveBeenCalled(); // not a basic save: no damage
    expect(r.text).toMatch(/Blinded/);
    expect(r.text).toMatch(/8 rounds/);
  });
  it("a critical failure is the same as a failure (Blinded once, 8 rounds, nothing doubled)", async () => {
    outcomes.v1 = "criticalFailure";
    const item = realItem();
    const v = pc();
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(blindEffects(v.actor)).toHaveLength(1);
    expect(airEffects(v.actor)).toHaveLength(1);
    expect(airEffects(v.actor)[0].system.badge.value).toBe(8);
    expect(v.actor.increaseCondition).not.toHaveBeenCalled();
  });
  it.each(["success", "criticalSuccess"])("a %s applies nothing, yet the action is spent", async (o) => {
    outcomes.v1 = o;
    const item = realItem();
    const v = pc();
    const w = world(item, { victims: [v] });
    const r = await run(w, item);
    expect(r.performed).toBe(true);
    expect(v.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(v.actor.getCondition("blinded")).toBeNull();
  });
  it("a creature that does not breathe is Blinded only (no Remaining Air)", async () => {
    const item = realItem();
    const v = pc("v1", { noBreath: true });
    const w = world(item, { victims: [v] });
    const r = await run(w, item);
    expect(blindEffects(v.actor)).toHaveLength(1);
    expect(airEffects(v.actor)).toHaveLength(0);
    expect(r.text).toMatch(/does not breathe/);
  });
  it("a creature already tracking air keeps its counter (no second air effect, counter untouched) and is still Blinded", async () => {
    const item = realItem();
    const v = pc();
    await v.actor.seedItem({ name: "Effect: Remaining Air", type: "effect", system: { badge: { type: "counter", value: 3, max: 8 }, rules: [] }, flags: { [MODULE]: { saveOutcome: { kind: "remainingAir", whileGrabbed: false } } } });
    const w = world(item, { victims: [v] });
    const r = await run(w, item);
    expect(airEffects(v.actor)).toHaveLength(1);
    expect(airEffects(v.actor)[0].system.badge.value).toBe(3);
    expect(blindEffects(v.actor)).toHaveLength(1);
    expect(r.text).toMatch(/already holding its breath/);
  });
  it("a second use on a creature already Blinded by this ability is not offered; a Blinded from another source does not stop it", async () => {
    const item = realItem();
    const v = pc();
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(await offeredIds(w, item)).toEqual([]);
    const other = pc("o", { conds: { grabbed: 1, blinded: 1 } });
    const w2 = world(realItem(), { victims: [other] });
    expect(await offeredIds(w2, w2.actor.itemTypes.action[0])).toEqual(["o"]);
  });
  it("a failing air step is a GM note and the Blinded stands", async () => {
    const item = realItem();
    const v = pc();
    globalThis.game.packs = { get: () => undefined }; // Remaining Air cannot be found
    const w = world(item, { victims: [v] });
    const r = await run(w, item);
    expect(blindEffects(v.actor)).toHaveLength(1);
    expect(airEffects(v.actor)).toHaveLength(0);
    expect(r.gmNote).toMatch(/Remaining Air/);
  });
});

describe("the hold ends: the release sweep through the registered deleteItem handler", () => {
  const smothered = async (opts = {}) => {
    const item = realItem();
    const v = pc("v1", opts);
    const w = world(item, { victims: [v] });
    await run(w, item);
    return { item, v, w };
  };
  it("releasing the creature (releaseGrab: the grabber moving, teleporting, letting go) ends Blinded and the air at once, not at the next turn end", async () => {
    const { v, w } = await smothered();
    expect(await releaseGrab(w.combat, w.npc)).toBe(true);
    await tick();
    expect(blindEffects(v.actor)).toHaveLength(0);
    expect(airEffects(v.actor)).toHaveLength(0);
    expect(v.actor.getCondition("blinded")).toBeNull();
  });
  it("KNOWN LIMIT (plan mismatch, reported on #2371): a grabber's death only forgets the grab record (clearGrabsInvolving, no condition change), so the victim keeps Grabbed and the effects stay until the condition goes", async () => {
    const { v, w } = await smothered();
    await clearGrabsInvolving(w.combat, w.npc.id);
    await tick();
    expect(v.actor.getCondition("grabbed")).toBeTruthy();
    expect(blindEffects(v.actor)).toHaveLength(1);
    expect(airEffects(v.actor)).toHaveLength(1);
  });
  it("an escape that removes the Grabbed condition by hand ends them the same way", async () => {
    const { v } = await smothered();
    await v.actor.decreaseCondition("grabbed", { forceRemove: true });
    await tick();
    expect(blindEffects(v.actor)).toHaveLength(0);
    expect(airEffects(v.actor)).toHaveLength(0);
  });
  it("only whileGrabbed-flagged effects end: another Blinded effect, a Drown (unflagged) air effect and an unflagged suffocation marker stay", async () => {
    const { v } = await smothered();
    await v.actor.seedItem({ name: "Effect: Other Blinded", type: "effect", system: { rules: [{ key: "GrantItem", uuid: conditionItemUuid("blinded"), inMemoryOnly: true }] }, flags: { [MODULE]: { saveOutcome: { kind: "other", whileGrabbed: false } } } });
    await v.actor.seedItem({ name: "Effect: Drown Air", type: "effect", system: { rules: [] }, flags: { [MODULE]: { saveOutcome: { kind: "drownAir", submerged: true } } } });
    await v.actor.seedItem({ name: "Suffocating (Other)", type: "effect", system: { rules: [] }, flags: { [MODULE]: { saveOutcome: { kind: "suffocating", checks: 0 } } } });
    await v.actor.decreaseCondition("grabbed");
    await tick();
    expect(v.actor.itemTypes.effect.map((e) => e.name).sort()).toEqual(["Effect: Drown Air", "Effect: Other Blinded", "Suffocating (Other)"]);
    expect(v.actor.getCondition("blinded")).toBeTruthy(); // the other source's Blinded still grants it
  });
  it("another grabber still holding (Restrained remains) keeps the effects", async () => {
    const { v } = await smothered({ conds: { grabbed: 1, restrained: 1 } });
    await v.actor.decreaseCondition("grabbed");
    await tick();
    expect(blindEffects(v.actor)).toHaveLength(1);
    expect(airEffects(v.actor)).toHaveLength(1);
    await v.actor.decreaseCondition("restrained");
    await tick();
    expect(blindEffects(v.actor)).toHaveLength(0);
    expect(airEffects(v.actor)).toHaveLength(0);
  });
  it("a Grabbed swapped for a Restrained in the same tick is not a release", async () => {
    const { v } = await smothered();
    await v.actor.decreaseCondition("grabbed");
    await v.actor.increaseCondition("restrained");
    await tick();
    expect(blindEffects(v.actor)).toHaveLength(1);
    expect(airEffects(v.actor)).toHaveLength(1);
  });
  it("running out of air still starts suffocation (Unconscious plus a marker); the marker carries the hold, so release ends it, and the Unconscious stays", async () => {
    const { v } = await smothered();
    const subject = { actor: v.actor, name: "v1", token: { uuid: "Scene.s.Token.v1" } };
    const deps = { startSuffocating: (c) => startSuffocating({ combatant: c, item: null, target: c, dc: null }, null), announce: vi.fn(async () => {}) };
    expect(await dropToZero(subject, deps)).toBe(true);
    expect(airEffects(v.actor)).toHaveLength(0);
    expect(v.actor.getCondition("unconscious")).toBeTruthy();
    const [marker] = kind(v.actor, "suffocating");
    expect(marker.flags[MODULE].saveOutcome.whileGrabbed).toBe(true);
    await v.actor.decreaseCondition("grabbed");
    await tick();
    expect(kind(v.actor, "suffocating")).toHaveLength(0);
    expect(blindEffects(v.actor)).toHaveLength(0);
    expect(v.actor.getCondition("unconscious")).toBeTruthy();
    expect(announced.join(" ")).toMatch(/Unconscious/);
  });
  it("a suffocation that began from some other air (not flagged) is not flagged by dropToZero", async () => {
    const v = pc();
    await v.actor.seedItem({ name: "Effect: Remaining Air", type: "effect", system: { badge: { type: "counter", value: 1, max: 8 }, rules: [] }, flags: { [MODULE]: { saveOutcome: { kind: "remainingAir", whileGrabbed: false } } } });
    const deps = { startSuffocating: (c) => startSuffocating({ combatant: c, item: null, target: c, dc: null }, null), announce: vi.fn(async () => {}) };
    await dropToZero({ actor: v.actor, name: "v1", token: { uuid: "Scene.s.Token.v1" } }, deps);
    expect(kind(v.actor, "suffocating")[0].flags[MODULE].saveOutcome.whileGrabbed).toBeFalsy();
    await v.actor.decreaseCondition("grabbed");
    await tick();
    expect(kind(v.actor, "suffocating")).toHaveLength(1);
  });
});

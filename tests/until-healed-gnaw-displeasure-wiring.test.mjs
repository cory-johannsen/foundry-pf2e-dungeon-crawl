import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, grabSaveCandidates, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { registerUntilHealedHooks, UNTIL_HEALED_FLAG } from "../scripts/until-healed.mjs";
import { conditionItemUuid } from "../scripts/condition-uuid.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

// #2730 wiring: the REAL pf2e 8.7.2 Gnaw items (committed fixture) through the real offer (computeNpcSelfEntries / grabSaveCandidates), the
// real executor (executeNpcSelfCandidate -> applyNpcGrabSave -> applyGrabSave), the damage pipeline, the untilHealed effect and the
// registered preUpdateActor / updateActor pair. Only Foundry itself is faked (the actors, the dice).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const FIX = load("tests/fixtures/npc-gnaw-8.7.2.json").items;
const MODULE = "pf2e-dungeon-crawl";

let totals; // damage type -> the DamageRoll total
let hooks; // the registered Hooks.on callbacks
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(TABLE);
  totals = { piercing: 7, cold: 4 };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = Number(this.f) || 1; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; this.type = /\[(\w+)\]/.exec(formula)?.[1]; }
    async evaluate() { this.total = totals[this.type] ?? 1; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); return r; }
    async toMessage() {}
  }];
  hooks = {};
  registerUntilHealedHooks({ on: (name, fn) => { hooks[name] = fn; } }, { isActiveGm: () => true });
});
afterEach(() => { setGrabSaveTable(null); });

/** A stateful actor in the LIVE shape: hp { value, max, temp }, `traits` a Set, `conditions` an iterable, effects in `items` and `itemTypes.effect`, GrantItem emulated. */
function actorOf(id, { type = "npc", hp = 20, max = 50, temp = 0, conds = {}, traits = [], resist = [], immune = [] } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const effects = [];
  const granted = (slug) => Math.max(0, ...effects.flatMap((e) => (e.system?.rules ?? []).filter((r) => r.key === "GrantItem" && r.uuid === conditionItemUuid(slug)).map((r) => r.alterations?.[0]?.value ?? 1)));
  const actor = {
    id, uuid: `Actor.${id}`, type, name: id, flags: {},
    items: { [Symbol.iterator]: () => effects[Symbol.iterator](), get size() { return effects.length; } },
    itemTypes: { action: [], effect: effects, melee: [], condition: [] },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [...traits] } },
    traits: new Set(traits),
    attributes: { resistances: [], weaknesses: [], immunities: [] },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => { const v = Math.max(store.get(slug)?.value ?? 0, granted(slug)); return v ? { slug, value: v } : null; },
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { const c = store.get(slug) ?? { slug, value: 0, system: {} }; c.value += value; store.set(slug, c); return c; }),
    applyDamage: vi.fn(async ({ damage }) => {
      const h = actor.system.attributes.hp;
      const t = damage.type;
      let amount = immune.includes(t) || resist.includes(t) ? 0 : damage.total;
      const fromTemp = Math.min(h.temp, amount); h.temp -= fromTemp; amount -= fromTemp;
      h.value = Math.max(0, Math.min(h.max, h.value - amount));
    }),
    update: vi.fn(async () => {}),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async (_t, srcs) => srcs.map((s) => { const e = { id: `fx${effects.length + 1}`, ...structuredClone(s) }; effects.push(e); return e; })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) { const k = effects.findIndex((e) => e.id === i); if (k >= 0) effects.splice(k, 1); } }),
    saves: {},
  };
  return actor;
}

/** The real pack item (fixture) in the shape the module reads from a live actor's action item. */
let nextId = 0;
function realItem(actorName) {
  const f = FIX.find((x) => x.actor === actorName);
  const id = `item${nextId++}`;
  return { type: f.type, name: f.name, system: structuredClone(f.system), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

function world(item, { victims = [], grabs = victims.map((v) => ({ targetId: v.id, round: 1, limb: "jaws" })) } = {}) {
  const actor = actorOf("berg", { hp: 50 });
  actor.items = { [Symbol.iterator]: () => [item][Symbol.iterator]() };
  actor.itemTypes.action = [item];
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: "Bergworm", tokenId: "tokB", actorId: "berg", isDefeated: false, actor, token: { id: "tokB", x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, grabs: { c1: { targets: grabs } }, abilityRecharge: {} };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, ...victims.map(tok)], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, flags };
}
const pc = (id = "v1", o = {}) => ({ id, actor: actorOf(id, { type: "character", hp: 60, max: 60, conds: { grabbed: 1 }, traits: ["human", "humanoid"], ...o }) });
const offeredIds = async (w, item) => (await grabSaveCandidates(w.combat, w.npc, item)).map((l) => l.target.id);
const run = async (w, item, targetId = "v1") => {
  expect(await offeredIds(w, item), "Gnaw must be offered before executing").toContain(targetId);
  return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId });
};
const hp = (a) => a.system.attributes.hp;
const flagged = (a, slug) => a.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.[UNTIL_HEALED_FLAG]?.conditionSlug === (slug ?? e.flags?.[MODULE]?.[UNTIL_HEALED_FLAG]?.conditionSlug));
async function setHp(actor, patch, extra = {}) {
  const h = hp(actor);
  const changes = { system: { attributes: { hp: patch } } };
  const options = { ...extra };
  hooks.preUpdateActor(actor, changes, options);
  const before = h.value;
  Object.assign(h, patch);
  if (patch.value !== undefined && options.damageTaken === undefined) options.damageTaken = before - patch.value;
  await hooks.updateActor(actor, changes, options);
}

describe("Gnaw: offer -> executor -> two damage rolls -> Clumsy until healed", () => {
  it("Bergworm: offered against its jaws-grabbed creature (summary names the damage and Clumsy), piercing then cold, Clumsy 1 until healed", async () => {
    const item = realItem("Bergworm");
    const v = pc();
    const w = world(item, { victims: [v] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "grabSave");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: "Gnaw", cost: 1, targetId: "v1" });
    expect(entries[0].summary).toMatch(/1d10 piercing and 1d6 cold damage.*Clumsy 1 until it receives healing/);
    const r = await run(w, item);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(v.actor.applyDamage).toHaveBeenCalledTimes(2);
    expect(hp(v.actor).value).toBe(60 - 7 - 4);
    expect(flagged(v.actor)).toHaveLength(1);
    expect(flagged(v.actor)[0].flags[MODULE][UNTIL_HEALED_FLAG]).toEqual({ sourceActorId: "berg", sourceTokenId: "tokB", conditionSlug: "clumsy", value: 1 });
    expect(v.actor.getCondition("clumsy").value).toBe(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("Bergworm Tyrant rolls 1d8 cold", async () => {
    const item = realItem("Bergworm Tyrant");
    const v = pc();
    const w = world(item, { victims: [v] });
    expect((await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "grabSave")[0].summary).toMatch(/1d8 cold/);
    await run(w, item);
    expect(v.actor.getCondition("clumsy").value).toBe(1);
  });
  it("is not offered for a claws grab, an Athletics grab with no limb, a creature grabbed by someone else, or a Restrained-only creature", async () => {
    const item = realItem("Bergworm");
    expect(await offeredIds(world(item, { victims: [pc()], grabs: [{ targetId: "v1", round: 1, limb: "claws" }] }), item)).toEqual([]);
    expect(await offeredIds(world(item, { victims: [pc()], grabs: [{ targetId: "v1", round: 1 }] }), item)).toEqual([]);
    expect(await offeredIds(world(item, { victims: [pc()], grabs: [] }), item)).toEqual([]);
    expect(await offeredIds(world(item, { victims: [pc("v1", { conds: { restrained: 1 } })] }), item)).toEqual([]);
    expect(await offeredIds(world(item, { victims: [pc("a"), pc("b")], grabs: [{ targetId: "b", round: 1, limb: "jaws" }] }), item)).toEqual(["b"]);
  });
  it("cold resisted to 0 or immune: the damage lands, no Clumsy", async () => {
    for (const o of [{ resist: ["cold"] }, { immune: ["cold"] }]) {
      const item = realItem("Bergworm");
      const v = pc("v1", o);
      await run(world(item, { victims: [v] }), item);
      expect(hp(v.actor).value).toBe(60 - 7);
      expect(flagged(v.actor)).toHaveLength(0);
      expect(v.actor.getCondition("clumsy")).toBeNull();
    }
  });
  it("piercing immune but cold dealt: Clumsy applies", async () => {
    const item = realItem("Bergworm");
    const v = pc("v1", { immune: ["piercing"] });
    await run(world(item, { victims: [v] }), item);
    expect(v.actor.getCondition("clumsy").value).toBe(1);
  });
  it("a second Gnaw is still offered, deals damage again and does not raise or duplicate the Clumsy", async () => {
    const item = realItem("Bergworm");
    const v = pc();
    const w = world(item, { victims: [v] });
    await run(w, item);
    w.flags.abilityRecharge = {};
    await run(w, item);
    expect(hp(v.actor).value).toBe(60 - 22);
    expect(flagged(v.actor)).toHaveLength(1);
    expect(v.actor.getCondition("clumsy").value).toBe(1);
  });
  it("another source's Clumsy is untouched, and the plain Clumsy condition from elsewhere stays through a heal", async () => {
    const item = realItem("Bergworm");
    const v = pc("v1", { conds: { grabbed: 1, clumsy: 2 } });
    await run(world(item, { victims: [v] }), item);
    expect(v.actor.getCondition("clumsy").value).toBe(2); // the higher plain Clumsy wins; the effect adds nothing above it
    await setHp(v.actor, { value: hp(v.actor).value + 5 }, { damageTaken: -5 });
    expect(flagged(v.actor)).toHaveLength(0);
    expect(v.actor.getCondition("clumsy").value).toBe(2);
  });
  it("healing 1 HP ends it; a heal of 0, temp HP and a fall do not", async () => {
    const item = realItem("Bergworm");
    const v = pc();
    await run(world(item, { victims: [v] }), item);
    await setHp(v.actor, { value: hp(v.actor).value }, { damageTaken: 0 });
    await setHp(v.actor, { temp: 9 });
    await setHp(v.actor, { value: hp(v.actor).value - 3 });
    expect(flagged(v.actor)).toHaveLength(1);
    expect(v.actor.getCondition("clumsy").value).toBe(1);
    await setHp(v.actor, { value: hp(v.actor).value + 1 }, { damageTaken: -1 });
    expect(flagged(v.actor)).toHaveLength(0);
    expect(v.actor.getCondition("clumsy")).toBeNull();
  });
  it("Gnaw's Clumsy and a Blood Drain Drained coexist as separate effects", async () => {
    const item = realItem("Bergworm");
    const v = pc();
    await v.actor.createEmbeddedDocuments("Item", [{ type: "effect", name: "d", system: { rules: [] }, flags: { [MODULE]: { [UNTIL_HEALED_FLAG]: { sourceActorId: "berg", sourceTokenId: "tokB", conditionSlug: "drained", value: 1 } } } }]);
    await run(world(item, { victims: [v] }), item);
    expect(flagged(v.actor).map((e) => e.flags[MODULE][UNTIL_HEALED_FLAG].conditionSlug).sort()).toEqual(["clumsy", "drained"]);
  });
});

import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, grabSaveCandidates, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { registerUntilHealedHooks, UNTIL_HEALED_FLAG } from "../scripts/until-healed.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";

// #2367 wiring: the REAL pf2e 8.7.2 Blood Drain items through the real offer (computeNpcSelfEntries / grabSaveCandidates), the real
// executor (executeNpcSelfCandidate), the damage pipeline, the temp-HP write, the untilHealed effect and the registered
// preUpdateActor / updateActor pair. Only Foundry itself is faked (the actors, the dice, the save roll).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
const REAL = bloodDrainPackItems();

let outcome; // the save's outcome slug the stubbed Fortitude roll reports
let total; // the DamageRoll's total
let hooks; // the registered Hooks.on callbacks
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(TABLE);
  outcome = "failure";
  total = 10;
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = Number(this.f) || 1; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; }
    async evaluate() { this.total = total; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); return r; }
    async toMessage() {}
  }];
  hooks = {};
  registerUntilHealedHooks({ on: (name, fn) => { hooks[name] = fn; } }, { isActiveGm: () => true });
});
afterEach(() => { setGrabSaveTable(null); });

/**
 * A stateful actor in the LIVE shape: hp { value, max, temp }; `traits` a Set beside `system.traits.value` an Array; conditions a list of
 * items; embedded effects kept in `items` (a Collection stand-in) and `itemTypes.effect`. A flagged Drained effect grants the
 * condition (an emulation of pf2e's in-memory GrantItem: the granted value follows the badge-value alteration).
 */
function actorOf(id, { type = "npc", hp = 20, max = 50, temp = 0, conds = {}, traits = [], cls = null, resist = false } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const effects = [];
  const grantedDrained = () => Math.max(0, ...effects.flatMap((e) => (e.system?.rules ?? []).filter((r) => r.key === "GrantItem").map((r) => r.alterations?.[0]?.value ?? 1)));
  const actor = {
    id, uuid: `Actor.${id}`, type, name: id, flags: {}, class: cls ? { slug: cls } : undefined,
    items: { [Symbol.iterator]: () => effects[Symbol.iterator](), get size() { return effects.length; } },
    itemTypes: { action: [], effect: effects, melee: [], condition: [] },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [...traits] } },
    traits: new Set(traits),
    attributes: { resistances: [], weaknesses: [], immunities: [] },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => {
      if (slug === "drained") { const v = Math.max(store.get("drained")?.value ?? 0, grantedDrained()); return v ? { slug, value: v } : null; }
      return store.get(slug) ?? null;
    },
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { const c = store.get(slug) ?? { slug, value: 0, system: {} }; c.value += value; store.set(slug, c); return c; }),
    applyDamage: vi.fn(async ({ damage }) => {
      const h = actor.system.attributes.hp;
      let amount = resist ? 0 : typeof damage === "object" ? damage.total : damage;
      if (amount > 0) { const fromTemp = Math.min(h.temp, amount); h.temp -= fromTemp; amount -= fromTemp; } // a negative amount is a heal
      h.value = Math.max(0, Math.min(h.max, h.value - amount));
    }),
    update: vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) { if (k === "system.attributes.hp.value") actor.system.attributes.hp.value = v; if (k === "system.attributes.hp.temp") actor.system.attributes.hp.temp = v; } }),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async (_t, srcs) => srcs.map((s) => { const e = { id: `fx${effects.length + 1}`, ...structuredClone(s) }; effects.push(e); return e; })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) { const i = effects.findIndex((e) => e.id === id); if (i >= 0) effects.splice(i, 1); } }),
    saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 18, dice: [] }; }) } },
  };
  return actor;
}

/** The real pack item for `hash`, in the shape the module reads from a live actor's action item. */
let nextId = 0;
function realItem(hash) {
  const r = REAL.find((x) => x.hash === hash);
  const id = `item${nextId++}`;
  return { ...structuredClone(r.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}
const MOSQUITO = "0bc685dbba5c54", MANDRAGORA = "1877bc6ece5cc3", IMMENSE = "0299c683e19fa6", LEECH = "1dd623ddc2fec2", SIPHON = "120886e229f00b", MANANANGGAL = "091fb38bad88fd", WRAITH = "0568a3885374a9";

function world(item, { npcActor = {}, victims = [], grabbed = victims.map((v) => v.id), tokenId = "tokM" } = {}) {
  const actor = actorOf("mosq", npcActor);
  actor.items = { [Symbol.iterator]: () => [item][Symbol.iterator]() };
  actor.itemTypes.action = [item];
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: "Mosquito", tokenId, actorId: "mosq", isDefeated: false, actor, token: { id: tokenId, x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, grabs: { c1: { targets: grabbed.map((id) => ({ targetId: id, round: 1 })) } }, abilityRecharge: {} };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, ...victims.map(tok)], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, flags, who: (id) => combat.combatants.find((c) => c.id === id) };
}
const pc = (id = "v1", o = {}) => ({ id, actor: actorOf(id, { type: "character", hp: 60, max: 60, conds: { grabbed: 1 }, traits: ["human", "humanoid"], cls: "fighter", ...o }) });
const offeredIds = async (w, item) => (await grabSaveCandidates(w.combat, w.npc, item)).map((l) => l.target.id);
const run = async (w, item, targetId = "v1") => {
  expect(await offeredIds(w, item), "the ability must be offered before executing").toContain(targetId);
  return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId });
};
const hp = (a) => a.system.attributes.hp;
const flagged = (a) => a.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.[UNTIL_HEALED_FLAG]);

/** An HP change made the way the system makes it, through the registered hook pair (the stash rides in the shared options). */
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

describe("offer -> executor -> damage -> temp HP -> untilHealed effect", () => {
  it("Giant Mosquito: offered, the save at DC 24, damage, temp HP to the user, Drained 1 until healed on the target", async () => {
    const item = realItem(MOSQUITO);
    const v = pc();
    const w = world(item, { npcActor: { hp: 20, max: 50, temp: 0 }, victims: [v] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "grabSave");
    expect(entries).toHaveLength(1);
    expect(entries[0].summary).toMatch(/3d6 piercing damage \(basic Fortitude DC 24\).*Drained 1 until it is healed.*temporary Hit Points equal to the damage/);
    const r = await run(w, item);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(v.actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(24);
    expect(hp(v.actor).value).toBe(50); // 10 damage
    expect(hp(w.actor).temp).toBe(10);
    expect(flagged(v.actor)).toHaveLength(1);
    expect(flagged(v.actor)[0].flags[MODULE][UNTIL_HEALED_FLAG]).toEqual({ sourceActorId: "mosq", sourceTokenId: "tokM", conditionSlug: "drained", value: 1 });
    expect(v.actor.getCondition("drained").value).toBe(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("a second Blood Drain from the same creature is not offered and a forced execution adds nothing", async () => {
    const item = realItem(MOSQUITO);
    const v = pc();
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(await offeredIds(w, item)).toEqual([]);
    const again = await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId: "v1" });
    expect(again).toEqual({ performed: false });
    expect(flagged(v.actor)).toHaveLength(1);
    expect(v.actor.getCondition("drained").value).toBe(1);
  });
  it("a critical success deals nothing: no Drained, no temp HP", async () => {
    outcome = "criticalSuccess";
    const item = realItem(MOSQUITO);
    const v = pc();
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(hp(v.actor).value).toBe(60);
    expect(flagged(v.actor)).toHaveLength(0);
    expect(hp(w.actor).temp).toBe(0);
  });
  it("a hit that deals 0 (full resistance) gives no Drained and no temp HP", async () => {
    const item = realItem(MOSQUITO);
    const v = pc("v1", { resist: true });
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(flagged(v.actor)).toHaveLength(0);
    expect(hp(w.actor).temp).toBe(0);
  });
  it("a larger existing temp HP stays (the larger-of rule)", async () => {
    const item = realItem(MOSQUITO);
    const w = world(item, { npcActor: { temp: 25 }, victims: [pc()] });
    await run(w, item);
    expect(hp(w.actor).temp).toBe(25);
  });
  it("Immense Mandragora (no save): Drained 2, and it needs Grabbed: a Restrained-only creature is not offered", async () => {
    const item = realItem(IMMENSE);
    const restrained = pc("r1", { conds: { restrained: 1 } });
    const grabbedPc = pc("g1", { traits: ["fey"] });
    const w = world(item, { victims: [restrained, grabbedPc] });
    expect(await offeredIds(w, item)).toEqual(["g1"]);
    await run(w, item, "g1");
    expect(grabbedPc.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(grabbedPc.actor.getCondition("drained").value).toBe(2);
    expect(hp(w.actor).temp).toBe(10); // fey target
  });
  it("Mandragora temp HP: a demon, a fey and a sorcerer PC give them, a humanoid does not", async () => {
    for (const [traits, cls, expected] of [[["demon"], "fighter", 10], [["fey"], "fighter", 10], [["human"], "sorcerer", 10], [["human"], "fighter", 0]]) {
      const item = realItem(MANDRAGORA);
      const w = world(item, { victims: [pc("v1", { traits, cls })] });
      await run(w, item);
      expect(hp(w.actor).temp, `${traits} ${cls}`).toBe(expected);
    }
  });
  it("Wraithvine: only a plant; Manananggal: always", async () => {
    let w = world(realItem(WRAITH), { victims: [pc("v1", { traits: ["plant"] })] });
    await run(w, w.actor.itemTypes.action[0]);
    expect(hp(w.actor).temp).toBe(10);
    w = world(realItem(WRAITH), { victims: [pc("v1", { traits: ["humanoid"] })] });
    await run(w, w.actor.itemTypes.action[0]);
    expect(hp(w.actor).temp).toBe(0);
    w = world(realItem(MANANANGGAL), { victims: [pc()] });
    await run(w, w.actor.itemTypes.action[0]);
    expect(hp(w.actor).temp).toBe(10);
  });
  it("Giant Leech (Monster Core 2): no temp HP, and an undead target is not offered", async () => {
    let w = world(realItem(LEECH), { victims: [pc()] });
    await run(w, w.actor.itemTypes.action[0]);
    expect(hp(w.actor).temp).toBe(0);
    expect(flagged(w.who("v1").actor)).toHaveLength(1);
    w = world(realItem(LEECH), { victims: [pc("z1", { traits: ["undead"] }), pc("l1", { traits: ["humanoid"] })] });
    expect(await offeredIds(w, w.actor.itemTypes.action[0])).toEqual(["l1"]);
  });
  it("Bloodsiphon: regains 8 (heal) and the excess as temp HP", async () => {
    const item = realItem(SIPHON);
    const w = world(item, { npcActor: { hp: 47, max: 50 }, victims: [pc()] });
    const applyHeal = vi.spyOn(w.actor, "applyDamage");
    await run(w, item);
    expect(hp(w.actor).temp).toBe(5);
    expect(hp(w.actor).value).toBe(50);
    expect(applyHeal).toHaveBeenCalled();
  });
});

describe("SEVERAL CAPTIVES (#1917): the user holds two creatures", () => {
  it("is offered against each, and draining one touches only that one", async () => {
    const item = realItem(MOSQUITO);
    const a = pc("a"), b = pc("b");
    const w = world(item, { victims: [a, b] });
    expect((await offeredIds(w, item)).sort()).toEqual(["a", "b"]);
    await run(w, item, "b");
    expect(flagged(b.actor)).toHaveLength(1);
    expect(flagged(a.actor)).toHaveLength(0);
    expect(hp(a.actor).value).toBe(60);
    expect(await offeredIds(w, item)).toEqual(["a"]); // b is already drained by this source; a is still a legal target
    w.flags.abilityRecharge = {};
    await run(w, item, "a");
    expect(flagged(a.actor)).toHaveLength(1);
  });
  it("a creature held by another grabber is never offered", async () => {
    const item = realItem(MOSQUITO);
    const w = world(item, { victims: [pc("a"), pc("b")], grabbed: ["a"] });
    expect(await offeredIds(w, item)).toEqual(["a"]);
  });
});

describe("the removal pair (registered preUpdateActor / updateActor)", () => {
  async function drained() {
    const item = realItem(MOSQUITO);
    const v = pc("v1", { hp: 40, max: 60 });
    const w = world(item, { victims: [v] });
    await run(w, item);
    return { w, v };
  }
  it("healing by 1 HP ends the Drained", async () => {
    const { v } = await drained();
    expect(flagged(v.actor)).toHaveLength(1);
    await setHp(v.actor, { value: hp(v.actor).value + 1 }, { damageTaken: -1 });
    expect(flagged(v.actor)).toHaveLength(0);
    expect(v.actor.getCondition("drained")).toBeNull();
  });
  it("temporary HP alone do not end it", async () => {
    const { v } = await drained();
    await setHp(v.actor, { temp: 8 });
    expect(flagged(v.actor)).toHaveLength(1);
    expect(v.actor.getCondition("drained").value).toBe(1);
  });
  it("taking damage does not end it", async () => {
    const { v } = await drained();
    await setHp(v.actor, { value: hp(v.actor).value - 5 });
    expect(flagged(v.actor)).toHaveLength(1);
  });
  it("another source's Drained (a plain condition, or a different creature's flagged effect) is not this effect: the plain one survives the healing", async () => {
    const item = realItem(MOSQUITO);
    const v = pc("v1", { hp: 40, max: 60, conds: { grabbed: 1, drained: 2 } }); // a pf2e Drained 2 from elsewhere
    const w = world(item, { victims: [v] });
    await run(w, item);
    expect(flagged(v.actor)).toHaveLength(1);
    await setHp(v.actor, { value: hp(v.actor).value + 4 }, { damageTaken: -4 });
    expect(flagged(v.actor)).toHaveLength(0);
    expect(v.actor.getCondition("drained").value).toBe(2); // untouched
  });
  it("a different creature of the same kind drains separately, and one heal ends both", async () => {
    const v = pc("v1", { hp: 40, max: 60 });
    const w1 = world(realItem(MOSQUITO), { victims: [v], tokenId: "tokM" });
    await run(w1, w1.actor.itemTypes.action[0]);
    const w2 = world(realItem(MOSQUITO), { victims: [v], tokenId: "tokN" });
    expect(await offeredIds(w2, w2.actor.itemTypes.action[0])).toEqual(["v1"]); // tokN has not drained v1
    await run(w2, w2.actor.itemTypes.action[0]);
    expect(flagged(v.actor).map((e) => e.flags[MODULE][UNTIL_HEALED_FLAG].sourceTokenId).sort()).toEqual(["tokM", "tokN"]);
    await setHp(v.actor, { value: hp(v.actor).value + 1 }, { damageTaken: -1 });
    expect(flagged(v.actor)).toHaveLength(0);
  });
});

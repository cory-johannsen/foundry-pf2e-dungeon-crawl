import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcSelfCandidate, grabSaveCandidates, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { HASHES, realDrainBlood } from "./helpers/drain-variants-pack.mjs";
import { validateOwnStateTable, setOwnStateTable } from "../scripts/npc-own-state.mjs";
import { packItem } from "./helpers/drain-riders-world.mjs";

// #2369 wiring: the REAL pf2e 8.7.2 Drain Blood items of the Sabosan, Drainberry Bush, Strangleroot and Fulthrethu through the real offer
// (computeNpcSelfEntries / grabSaveCandidates), the real executor (executeNpcSelfCandidate), the real condition, damage, heal and temp-HP
// seams. Only Foundry itself is faked (actors, dice, the save roll). Written BEFORE the implementation (red first).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
const OWN = validateOwnStateTable(load("data/npc-own-state-abilities.json")).entries; // #2746: the bush's berry counter spec
const LOSS_PER_DRAINED = 6; // the HP a pf2e actor loses per Drained value in this fake (level 6 x value)

let outcomes; // victim id -> the save outcome slug the stubbed Fortitude roll reports
let damageTotal; // the DamageRoll's total
let diceTotal; // a plain Roll's total (the 4d4)
let saveRolls; // victim ids in the order their Fortitude was rolled
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(TABLE);
  setOwnStateTable(OWN);
  outcomes = {};
  saveRolls = [];
  damageTotal = 14;
  diceTotal = 9;
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = Number(this.f) || diceTotal; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; }
    async evaluate() { this.total = damageTotal; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); r.formula = this.formula; return r; }
    async toMessage() {}
  }];
});
afterEach(() => { setGrabSaveTable(null); setOwnStateTable(null); });

/** A stateful actor in the LIVE shape: hp { value, max, temp }, `traits` a Set beside `system.traits.value` an Array, conditions a list of items. */
function actorOf(id, { type = "npc", hp = 20, max = 50, temp = 0, conds = {}, traits = [], drainLowersHp = true, drainLate = false, resist = false } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const actor = {
    id, uuid: `Actor.${id}`, type, name: id, flags: {},
    items: [], itemTypes: { action: [], effect: [], melee: [], condition: [] },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [...traits] } },
    traits: new Set(traits),
    attributes: { resistances: [], weaknesses: [], immunities: [] },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
      const c = store.get(slug) ?? { slug, value: 0, system: {} };
      c.value += value;
      store.set(slug, c);
      const lose = () => { actor.system.attributes.hp.value = Math.max(0, actor.system.attributes.hp.value - LOSS_PER_DRAINED * value); };
      if (slug === "drained" && drainLowersHp) { if (drainLate) setTimeout(lose, 0); else lose(); } // drainLate: the drop lands a macrotask after the condition resolves
      return c;
    }),
    applyDamage: vi.fn(async ({ damage }) => {
      const h = actor.system.attributes.hp;
      let amount = resist ? 0 : typeof damage === "object" ? damage.total : damage;
      if (amount > 0) { const fromTemp = Math.min(h.temp, amount); h.temp -= fromTemp; amount -= fromTemp; } // a negative amount is a heal
      h.value = Math.max(0, Math.min(h.max, h.value - amount));
    }),
    update: vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) { if (k === "system.attributes.hp.value") actor.system.attributes.hp.value = v; if (k === "system.attributes.hp.temp") actor.system.attributes.hp.temp = v; } }),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async () => []),
    deleteEmbeddedDocuments: vi.fn(async () => []),
    saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { saveRolls.push(id); globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[id] ?? "failure" } } } }); return { total: 18, dice: [] }; }) } },
  };
  return actor;
}

let nextId = 0;
/** The real pack item for `hash`, in the shape the module reads from a live actor's action item. */
function realItem(hash) {
  const r = realDrainBlood(hash);
  const id = `item${nextId++}`;
  return { ...structuredClone(r.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

function world(item, { npcActor = {}, victims = [], grabbed = victims.map((v) => v.id), actionsRemaining = 3 } = {}) {
  const actor = actorOf("npc1", npcActor);
  actor.items = [item];
  actor.itemTypes.action = [item];
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: "Drainer", tokenId: "tokM", actorId: "npc1", isDefeated: false, actor, token: { id: "tokM", x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining, lastAction: null }, grabs: { c1: { targets: grabbed.map((id) => ({ targetId: id, round: 1 })) } }, abilityRecharge: {} };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, ...victims.map(tok)], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, flags, who: (id) => combat.combatants.find((c) => c.id === id) };
}
const pc = (id = "v1", o = {}) => ({ id, square: o.square, actor: actorOf(id, { type: "character", hp: 60, max: 60, conds: { grabbed: 1 }, traits: ["human", "humanoid"], ...o }) });
const offeredIds = async (w, item) => (await grabSaveCandidates(w.combat, w.npc, item)).map((l) => l.target.id);
const run = async (w, item, targetId = "v1") => {
  expect(await offeredIds(w, item), "the ability must be offered before executing").toContain(targetId);
  return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId });
};
const hp = (a) => a.system.attributes.hp;
const drained = (a) => a.getCondition("drained")?.value ?? 0;

describe("Sabosan (L5): Fortitude DC 22, not basic; failure or critical failure Drained 1; temp HP equal to the HP the Drained cost", () => {
  const item = () => realItem(HASHES.sabosan);
  it("is offered against a held Grabbed or Restrained creature at DC 22 and the summary says so", async () => {
    const it1 = item();
    const w = world(it1, { victims: [pc("g"), pc("r", { conds: { restrained: 1 } })] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "grabSave");
    expect(entries.map((e) => e.targetId).sort()).toEqual(["g", "r"]);
    expect(entries[0]).toMatchObject({ cost: 1, name: "Drain Blood" });
    expect(entries[0].summary).toMatch(/Fortitude DC 22.*Drained 1/);
  });
  it("a failure: DC 22 rolled, Drained 1, temp HP = the HP the Drained took (read from before and after), the card is posted", async () => {
    const it1 = item();
    const v = pc();
    const w = world(it1, { victims: [v] });
    const r = await run(w, it1);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(v.actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(22);
    expect(drained(v.actor)).toBe(1);
    expect(hp(v.actor).value).toBe(60 - LOSS_PER_DRAINED);
    expect(hp(w.actor).temp).toBe(LOSS_PER_DRAINED);
    expect(it1.toMessage).toHaveBeenCalledTimes(1);
  });
  it("a critical failure is the same (Drained 1, not 2)", async () => {
    outcomes.v1 = "criticalFailure";
    const it1 = item();
    const v = pc();
    const w = world(it1, { victims: [v] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(1);
    expect(hp(w.actor).temp).toBe(LOSS_PER_DRAINED);
  });
  it.each(["success", "criticalSuccess"])("a %s changes nothing", async (o) => {
    outcomes.v1 = o;
    const it1 = item();
    const v = pc();
    const w = world(it1, { victims: [v] });
    const r = await run(w, it1);
    expect(r.performed).toBe(true); // the action was spent
    expect(drained(v.actor)).toBe(0);
    expect(hp(v.actor).value).toBe(60);
    expect(hp(w.actor).temp).toBe(0);
  });
  it("a creature already at Drained 2 stays 2 and the Sabosan gains no temp HP", async () => {
    const it1 = item();
    const v = pc("v1", { conds: { grabbed: 1, drained: 2 } });
    const w = world(it1, { victims: [v] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(2);
    expect(hp(w.actor).temp).toBe(0);
  });
  it("temp HP follow the ACTUAL drop: a target that lost nothing gives 0 and a GM note (the fail-closed fallback)", async () => {
    const it1 = item();
    const v = pc("v1", { drainLowersHp: false });
    const w = world(it1, { victims: [v] });
    const r = await run(w, it1);
    expect(drained(v.actor)).toBe(1);
    expect(hp(w.actor).temp).toBe(0);
    expect(r.gmNote).toMatch(/temporary Hit Points/);
  });
  it("an HP drop that lands one macrotask after the condition resolves is still read (the settle step)", async () => {
    const it1 = item();
    const v = pc("v1", { drainLate: true });
    const w = world(it1, { victims: [v] });
    await run(w, it1);
    expect(hp(w.actor).temp).toBe(LOSS_PER_DRAINED);
  });
  it("a larger existing temp HP stays (the larger-of rule)", async () => {
    const it1 = item();
    const w = world(it1, { npcActor: { temp: 25 }, victims: [pc()] });
    await run(w, it1);
    expect(hp(w.actor).temp).toBe(25);
  });
  it("is not offered against a creature held by another grabber, or one that is merely nearby and Grabbed", async () => {
    const it1 = item();
    const w = world(it1, { victims: [pc("a"), pc("b")], grabbed: ["a"] });
    expect(await offeredIds(w, it1)).toEqual(["a"]);
  });
});

describe("Drainberry Bush (L7): every creature it holds Grabbed rolls Fortitude DC 25; damage and Drained by degree", () => {
  const item = () => realItem(HASHES.drainberry);
  /** #2746: the bush also carries its real Blood Berries item and a live-shaped counter flag store. */
  const bushWorld = (it1, o) => {
    const w = world(it1, o);
    const berries = { ...structuredClone(packItem("Drainberry Bush", "Blood Berries")), id: "bb1", uuid: "Actor.c1.Item.bb1" };
    w.actor.items.push(berries);
    const store = {};
    w.actor.getFlag = (m, k) => (m === MODULE ? store[k] : undefined);
    w.actor.setFlag = vi.fn(async (m, k, v) => { if (m === MODULE) store[k] = v; });
    w.store = store;
    return w;
  };
  it("three held creatures each roll once: failure takes the damage and Drained 1, critical failure double and Drained 2, success nothing", async () => {
    outcomes = { a: "failure", b: "criticalFailure", c: "success" };
    const it1 = item();
    const [a, b, c] = [pc("a"), pc("b"), pc("c")];
    const w = bushWorld(it1, { victims: [a, b, c] });
    expect(await offeredIds(w, it1)).toEqual(["a"]); // ONE candidate: the executor expands to every held creature
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "grabSave");
    expect(entries).toHaveLength(1);
    const r = await run(w, it1, "a");
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(saveRolls.sort()).toEqual(["a", "b", "c"]);
    for (const v of [a, b, c]) expect(v.actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(25);
    expect(hp(a.actor).value).toBe(60 - 14 - LOSS_PER_DRAINED);
    expect(drained(a.actor)).toBe(1);
    expect(hp(b.actor).value).toBe(60 - 28 - LOSS_PER_DRAINED * 2);
    expect(drained(b.actor)).toBe(2);
    expect(hp(c.actor).value).toBe(60);
    expect(drained(c.actor)).toBe(0);
    expect(r.text).toMatch(/Blood berries: \+2 \(now \d+ live clusters\)/); // #2746: the clusters grow (no GM note)
    expect(r.gmNote ?? "").not.toMatch(/berries/);
    expect(it1.toMessage).toHaveBeenCalledTimes(1);
  });
  it("a creature that is held by another grabber, or free and Grabbed nearby, is untouched; a held Restrained-only one is not rolled", async () => {
    const it1 = item();
    const [a, b, free, restr] = [pc("a"), pc("b"), pc("free"), pc("restr", { conds: { restrained: 1 } })];
    const w = world(it1, { victims: [a, b, free, restr], grabbed: ["a", "b", "restr"] });
    await run(w, it1, "a");
    expect(saveRolls.sort()).toEqual(["a", "b"]);
    expect(hp(free.actor).value).toBe(60);
    expect(hp(restr.actor).value).toBe(60);
  });
  it("every creature failing grows one cluster each (two), the card names the count", async () => {
    const it1 = item();
    const w = bushWorld(it1, { victims: [pc("a"), pc("b")] });
    const r = await run(w, it1, "a");
    expect(r.text).toMatch(/Blood berries: \+2/);
    expect(w.store.healCounters["blood-berries"]).toEqual(Array(9 + 2).fill(1000 + 86400)); // the first read rolls the bush's initial clusters (the Roll stub: 9), then two grow
  });
  it("no creature is damaged: no berry note", async () => {
    outcomes = { a: "success", b: "criticalSuccess" };
    const it1 = item();
    const w = world(it1, { victims: [pc("a"), pc("b")] });
    const r = await run(w, it1, "a");
    expect(r.gmNote ?? "").not.toMatch(/berries/);
  });
  it("a non-living (undead) creature held Grabbed is not the offered target and the bush needs one living captive", async () => {
    const it1 = item();
    const w = world(it1, { victims: [pc("z", { traits: ["undead"] })] });
    expect(await offeredIds(w, it1)).toEqual([]);
  });
  it("a fully resisted hit (0 damage dealt) still gives Drained on the failed save but counts no berries", async () => {
    const it1 = item();
    const v = pc("a", { resist: true });
    const w = world(it1, { victims: [v] });
    const r = await run(w, it1, "a");
    expect(drained(v.actor)).toBe(1);
    expect(r.gmNote ?? "").not.toMatch(/berries/);
  });
});

describe("Strangleroot (L7, 2 actions): 3d10 bleed and Drained 1, no save; heals only on a first drain; Drained +1 and death at 5", () => {
  const item = () => realItem(HASHES.strangleroot);
  const restrained = (id = "v1", o = {}) => pc(id, { conds: { restrained: 1, ...(o.conds ?? {}) }, ...o });
  it("costs 2 actions: offered at 2 remaining, not at 1; needs a held Restrained creature (Grabbed alone is not enough)", async () => {
    const it1 = item();
    const w = world(it1, { victims: [restrained("r"), pc("g")] });
    expect(await offeredIds(w, it1)).toEqual(["r"]);
    const two = (await computeNpcSelfEntries(w.combat, w.npc, 2)).filter((e) => e.family === "grabSave");
    expect(two).toHaveLength(1);
    expect(two[0].cost).toBe(2);
    expect((await computeNpcSelfEntries(w.combat, w.npc, 1)).filter((e) => e.family === "grabSave")).toEqual([]);
  });
  it("a first drain: no save rolled, bleed damage, Drained 1, and the Strangleroot regains the bleed damage dealt", async () => {
    const it1 = item();
    const v = restrained();
    const w = world(it1, { npcActor: { hp: 10, max: 50 }, victims: [v] });
    const r = await run(w, it1);
    expect(r.performed).toBe(true);
    expect(v.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(hp(v.actor).value).toBe(60 - 14 - LOSS_PER_DRAINED);
    expect(drained(v.actor)).toBe(1);
    expect(hp(w.actor).value).toBe(24); // 10 + 14 dealt
    expect(r.text).toMatch(/blood engorged/); // #2746: the effect and the hourly decrease are modeled (no GM notes)
    expect(r.text).toMatch(/Drained decreases by 1 per hour/);
    expect(r.gmNote ?? "").not.toMatch(/engorged|per hour/);
  });
  it("the heal is capped at the missing HP", async () => {
    const it1 = item();
    const w = world(it1, { npcActor: { hp: 45, max: 50 }, victims: [restrained()] });
    await run(w, it1);
    expect(hp(w.actor).value).toBe(50);
  });
  it("an already-drained creature: Drained rises by 1, no heal, damage still dealt", async () => {
    const it1 = item();
    const v = restrained("v1", { conds: { restrained: 1, drained: 1 } });
    const w = world(it1, { npcActor: { hp: 10, max: 50 }, victims: [v] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(2);
    expect(hp(w.actor).value).toBe(10);
    expect(hp(v.actor).value).toBeLessThan(60 - 14 + 1);
  });
  it("Drained 4 -> 5 kills the creature", async () => {
    const it1 = item();
    const v = restrained("v1", { conds: { restrained: 1, drained: 4 } });
    const w = world(it1, { victims: [v] });
    const r = await run(w, it1);
    expect(r.died).toBe(true);
    expect(v.actor.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 0 });
    expect(v.actor.toggleStatusEffect).toHaveBeenCalledWith("dead", expect.anything());
    expect(drained(v.actor)).toBe(4); // the kill replaces the fifth step
  });
  it("zero bleed damage dealt (immune) gives Drained 1 and no healing", async () => {
    const it1 = item();
    const v = restrained("v1", { resist: true });
    const w = world(it1, { npcActor: { hp: 10, max: 50 }, victims: [v] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(1);
    expect(hp(w.actor).value).toBe(10);
  });
});

describe("Fulthrethu (L5): an adjacent Restrained or Unconscious creature is Drained 1 (a floor); 4d4 temp HP", () => {
  const item = () => realItem(HASHES.fulthrethu);
  const down = (id, conds, o = {}) => pc(id, { conds, ...o });
  it("is offered against an adjacent Restrained or Unconscious creature, held or not; not a far one, not one that is neither, not a merely Grabbed one", async () => {
    const it1 = item();
    const w = world(it1, { victims: [down("r", { restrained: 1 }), down("u", { unconscious: 1 }, { square: 1 }), down("far", { restrained: 1 }, { square: 2 }), down("plain", {}), down("g", { grabbed: 1 })], grabbed: [] });
    expect((await offeredIds(w, it1)).sort()).toEqual(["r", "u"]);
  });
  it("Drained 1 on a clean target, 4d4 temp HP to the user, no save rolled", async () => {
    const it1 = item();
    const v = down("v1", { restrained: 1 });
    const w = world(it1, { victims: [v], grabbed: [] });
    const r = await run(w, it1);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(v.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(drained(v.actor)).toBe(1);
    expect(hp(w.actor).temp).toBe(9);
    expect(r.gmNote ?? "").not.toMatch(/undefined/);
  });
  it("a creature already at Drained 2 stays at 2 (never lowered), the temp HP are still gained", async () => {
    const it1 = item();
    const v = down("v1", { unconscious: 1, drained: 2 });
    const w = world(it1, { victims: [v], grabbed: [] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(2);
    expect(hp(w.actor).temp).toBe(9);
  });
  it("the larger-of rule: a larger existing temp HP stays", async () => {
    const it1 = item();
    const w = world(it1, { npcActor: { temp: 20 }, victims: [down("v1", { restrained: 1 })], grabbed: [] });
    await run(w, it1);
    expect(hp(w.actor).temp).toBe(20);
  });
});

describe("a changed Drain Blood text is not offered at all", () => {
  it("the Sabosan's text with one word changed offers nothing", async () => {
    const it1 = realItem(HASHES.sabosan);
    it1.system.description.value = it1.system.description.value.replace("drains blood", "drinks blood");
    const w = world(it1, { victims: [pc()] });
    expect((await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "grabSave")).toEqual([]);
  });
});

// #3232: Strangleroot's 3d10 bleed with the LIVE persistent roll (pf2e 8.7.2: total 0, dice hidden, the persistent-damage condition and no HP lost now). The
// describe above rolls a plain total 14 that comes off HP; the heal "equal to the bleed damage dealt" must still fire for the live shape.
describe("Strangleroot with the live persistent bleed roll (#3232)", () => {
  const live = () => {
    globalThis.CONFIG.Dice.rolls = [class DamageRoll {
      constructor(formula) { this.formula = formula; }
      async evaluate() { this.total = 0; this.options = { evaluatePersistent: false }; this.dice = [{ results: [{ result: 5, active: true, hidden: true }, { result: 6, active: true, hidden: true }, { result: 7, active: true, hidden: true }] }]; return this; }
      async alter() { return this; }
    }];
  };
  const bleedingVictim = ({ immune = false } = {}) => {
    const v = pc("v1", { conds: { restrained: 1 } });
    const extra = [];
    const base = Object.getOwnPropertyDescriptor(v.actor, "conditions").get;
    Object.defineProperty(v.actor, "conditions", { get: () => [...base.call(v.actor), ...extra] });
    v.actor.attributes.immunities = immune ? [{ type: "bleed", exceptions: [] }] : [];
    v.actor.applyDamage = vi.fn(async () => { if (!immune) extra.push({ slug: "persistent-damage", system: { persistent: { damageType: "bleed", formula: "3d10", dc: 15 } } }); });
    return v;
  };
  it("a first drain heals the Strangleroot by the dice rolled (18) and Drained 1 lands", async () => {
    live();
    const it1 = realItem(HASHES.strangleroot);
    const v = bleedingVictim();
    const w = world(it1, { npcActor: { hp: 10, max: 50 }, victims: [v] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(1);
    expect(hp(w.actor).value).toBe(28);
  });
  it("a bleed-immune creature gets Drained 1 and no healing", async () => {
    live();
    const it1 = realItem(HASHES.strangleroot);
    const v = bleedingVictim({ immune: true });
    const w = world(it1, { npcActor: { hp: 10, max: 50 }, victims: [v] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(1);
    expect(hp(w.actor).value).toBe(10);
  });
});

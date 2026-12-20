import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, grabSaveCandidates, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { registerUntilHealedHooks, UNTIL_HEALED_FLAG } from "../scripts/until-healed.mjs";
import { recordLastAction } from "../scripts/agent-candidates.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";
import { FEED_ENTRY } from "./helpers/feed-on-blood-entry.mjs";

// #2368 wiring: the REAL pf2e 8.7.2 Void Zombie and Giant Bloodseeker items through the real offer (computeNpcSelfEntries /
// grabSaveCandidates reading the turn state's lastAction as recordLastAction writes it), the real executor (executeNpcSelfCandidate),
// the damage pipeline, the heal, the temp-HP write, the Drained effect / plain condition and the registered hook pair. Only Foundry
// itself is faked (actors, dice).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
// Feed on Blood is already modeled by the event-history table (#1688), so it is not a shipped entry: its synthetic copy rides along here
// to run the executor capabilities it exercises (no damage, selfHeal, Drained always) through the real pipeline.
const TABLE = [...validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries, ...validateGrabSaveTable({ version: 1, entries: [FEED_ENTRY] }).entries];
const MODULE = "pf2e-dungeon-crawl";
const REAL = bloodDrainPackItems();
const ADVENTURER = "1ed493e2c1ce14", BUSOBORN = "0a5b5654c12098", FEED = "0a2e57272b2f16", SEEKER = "083bce9dc1bce0";

let total;
let hooks;
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(TABLE);
  total = 10;
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = Number(this.f) || 1; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; }
    // LIVE shape (#2368, pf2e 8.7.2 DamageInstance#total): a bleed instance is persistent, so the roll's total is 0 (its dice are rolled but hidden).
    async evaluate() { const bleed = /\[bleed\]/.test(this.formula); this.total = bleed ? 0 : total; this.dice = bleed ? [{ results: [{ result: 3, hidden: true }, { result: 4, hidden: true }] }] : []; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); r.dice = this.dice; return r; }
    async toMessage() {}
  }];
  hooks = {};
  registerUntilHealedHooks({ on: (name, fn) => { hooks[name] = fn; } }, { isActiveGm: () => true });
});
afterEach(() => { setGrabSaveTable(null); });

/** A live-shaped pf2e Immunity ({ type, exceptions, test }); `test` mirrors IWR#test for the types used here. */
const COVER = { bleed: true, "object-immunities": true, "all-damage": true, physical: true };
const immunity = (type, exceptions = []) => ({
  type, exceptions,
  test: (opts) => !!COVER[type] && (type === "physical" ? opts.has("damage:category:physical") : opts.has("damage")) && !exceptions.some((e) => !!COVER[e?.type ?? e]),
});

/**
 * A stateful actor in the LIVE shape (traits a Set beside system.traits.value an Array; the prepared `attributes.immunities` and
 * `system.attributes.immunities` the same Array of Immunity objects). `immunities` are the live objects; `sourceImmunities` (the
 * compendium shape) replaces BOTH with plain { type, exceptions } rows and drops `attributes.immunities`, to exercise that read.
 */
function actorOf(id, { type = "npc", hp = 20, max = 50, temp = 0, conds = {}, traits = [], resist = false, persistentBleed = false, immunities = [], sourceImmunities = null, unreadableImmunities = false } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const effects = [];
  const grantedDrained = () => Math.max(0, ...effects.flatMap((e) => (e.system?.rules ?? []).filter((r) => r.key === "GrantItem").map((r) => r.alterations?.[0]?.value ?? 1)));
  const actor = {
    id, uuid: `Actor.${id}`, type, name: id, flags: {},
    items: { [Symbol.iterator]: () => effects[Symbol.iterator](), get size() { return effects.length; } },
    itemTypes: { action: [], effect: effects, melee: [], condition: [] },
    system: { attributes: { hp: { value: hp, max, temp }, immunities: sourceImmunities ?? immunities }, traits: { value: [...traits] } },
    traits: new Set(traits),
    attributes: sourceImmunities ? { resistances: [], weaknesses: [] } : { resistances: [], weaknesses: [], immunities },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => {
      if (slug === "drained") { const v = Math.max(store.get("drained")?.value ?? 0, grantedDrained()); return v ? { slug, value: v } : null; }
      return store.get(slug) ?? null;
    },
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { const c = store.get(slug) ?? { slug, value: 0, system: {} }; c.value += value; store.set(slug, c); return c; }),
    applyDamage: vi.fn(async ({ damage }) => {
      // LIVE shape (#2368): pf2e turns a bleed DamageRoll into a persistent-damage condition item; no HP is lost now.
      if (persistentBleed && String(damage?.formula ?? "").includes("[bleed]")) {
        if (!immunities.some((i) => i.type === "bleed")) store.set("persistent-damage", { slug: "persistent-damage", system: { persistent: { damageType: "bleed", formula: "2d4", dc: 15 } } });
        return;
      }
      const h = actor.system.attributes.hp;
      let amount = resist ? 0 : typeof damage === "object" ? damage.total : damage;
      if (amount > 0) { const fromTemp = Math.min(h.temp, amount); h.temp -= fromTemp; amount -= fromTemp; }
      h.value = Math.max(0, Math.min(h.max, h.value - amount));
    }),
    update: vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) { if (k === "system.attributes.hp.value") actor.system.attributes.hp.value = v; if (k === "system.attributes.hp.temp") actor.system.attributes.hp.temp = v; } }),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async (_t, srcs) => srcs.map((s) => { const e = { id: `fx${effects.length + 1}`, ...structuredClone(s) }; effects.push(e); return e; })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) { const k = effects.findIndex((e) => e.id === i); if (k >= 0) effects.splice(k, 1); } }),
    saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { throw new Error("no save expected"); }) } },
  };
  if (unreadableImmunities) { delete actor.attributes.immunities; actor.system.attributes.immunities = undefined; }
  return actor;
}

let nextId = 0;
function realItem(hash) {
  const r = REAL.find((x) => x.hash === hash);
  const id = `item${nextId++}`;
  return { ...structuredClone(r.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

/** The previous action as the pipeline records it (recordLastAction itself), a Strike by `slug` that got `outcome` against `targetId`. */
const strikeAction = (slug, targetId, outcome = "success") => recordLastAction({ combatantId: "c1" }, { type: "npcStrike", strikeRecords: [{ slug, targetId, outcome, damageTypes: ["piercing"] }] }).lastAction;
const otherAction = (type = "stride") => recordLastAction({ combatantId: "c1" }, { type, strikeRecords: [] }).lastAction;

function world(item, { npcActor = {}, victims = [], last = null, tokenId = "tokM" } = {}) {
  const actor = actorOf("npc", npcActor);
  actor.items = { [Symbol.iterator]: () => [item][Symbol.iterator]() };
  actor.itemTypes.action = [item];
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: !!c.defeated, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: "Beast", tokenId, actorId: "npc", isDefeated: false, actor, token: { id: tokenId, x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: last }, grabs: {}, abilityRecharge: {} };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, ...victims.map(tok)], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, flags };
}
const pc = (id = "v1", o = {}) => ({ id, actor: actorOf(id, { type: "character", hp: 60, max: 60, traits: ["human", "humanoid"], ...o }) });
const offeredIds = async (w, item) => (await grabSaveCandidates(w.combat, w.npc, item)).map((l) => l.target.id);
const run = async (w, item, targetId = "v1") => {
  expect(await offeredIds(w, item), "the ability must be offered before executing").toContain(targetId);
  return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId });
};
const hp = (a) => a.system.attributes.hp;
const flagged = (a) => a.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.[UNTIL_HEALED_FLAG]);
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

describe("the offer reads the previous action from the turn state", () => {
  it("Void Zombie Blood Drain (Adventurer and Busoborn texts) and Feed on Blood: offered after a hitting feeding-tendril Strike, one entry against the Strike's target", async () => {
    for (const hash of [ADVENTURER, BUSOBORN, FEED]) {
      const item = realItem(hash);
      const w = world(item, { victims: [pc("v1"), pc("v2")], last: strikeAction("feeding-tendril", "v1") });
      const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "grabSave");
      expect(entries, hash).toHaveLength(1);
      expect(entries[0]).toMatchObject({ name: item.name, targetId: "v1", cost: 1 });
      expect(entries[0].summary).toMatch(/feeding-tendril Strike/);
      expect(await offeredIds(w, item), hash).toEqual(["v1"]); // never the other adjacent creature
    }
  });
  it("Giant Bloodseeker: offered after a hitting proboscis Strike against a creature with blood", async () => {
    const item = realItem(SEEKER);
    const w = world(item, { victims: [pc("v1"), pc("v2")], last: strikeAction("proboscis", "v1") });
    expect(await offeredIds(w, item)).toEqual(["v1"]);
  });
  it.each([
    ["a miss", () => strikeAction("feeding-tendril", "v1", "failure")],
    ["a critical miss", () => strikeAction("feeding-tendril", "v1", "criticalFailure")],
    ["a Strike with another limb", () => strikeAction("fist", "v1")],
    ["a Stride", () => otherAction("stride")],
    ["another non-Strike action", () => otherAction("other")],
    ["no previous action", () => null],
    ["a Strike at a different creature", () => strikeAction("feeding-tendril", "v2")],
  ])("Void Zombie Blood Drain / Feed on Blood is not offered after %s", async (_n, last) => {
    for (const hash of [ADVENTURER, FEED]) {
      const item = realItem(hash);
      const w = world(item, { victims: [pc("v1")], last: last() });
      expect(await offeredIds(w, item), hash).toEqual([]);
    }
  });
  it("the proboscis and feeding-tendril limbs are not interchangeable", async () => {
    let item = realItem(SEEKER);
    let w = world(item, { victims: [pc("v1")], last: strikeAction("feeding-tendril", "v1") });
    expect(await offeredIds(w, item)).toEqual([]);
    item = realItem(ADVENTURER);
    w = world(item, { victims: [pc("v1")], last: strikeAction("proboscis", "v1") });
    expect(await offeredIds(w, item)).toEqual([]);
  });
  it("a defeated Strike target is not offered", async () => {
    const item = realItem(ADVENTURER);
    const w = world(item, { victims: [{ ...pc("v1"), defeated: true }], last: strikeAction("feeding-tendril", "v1") });
    expect(await offeredIds(w, item)).toEqual([]);
  });
  it("a Strike target that is out of reach (3 squares away) is not offered", async () => {
    const item = realItem(ADVENTURER);
    const w = world(item, { victims: [{ ...pc("v1"), square: 3 }], last: strikeAction("feeding-tendril", "v1") });
    expect(await offeredIds(w, item)).toEqual([]);
  });
  it("a stale offer: the previous action changed before the executor ran -> nothing is spent", async () => {
    const item = realItem(ADVENTURER);
    const v = pc("v1");
    const w = world(item, { victims: [v], last: strikeAction("feeding-tendril", "v1") });
    expect(await offeredIds(w, item)).toEqual(["v1"]);
    w.flags.agentTurnState = { ...w.flags.agentTurnState, lastAction: otherAction("stride") };
    const r = await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId: "v1" });
    expect(r).toEqual({ performed: false });
    expect(hp(v.actor).value).toBe(60);
    expect(flagged(v.actor)).toHaveLength(0);
  });
  it("a Blood Drain cannot follow itself: after it ran, the record the pipeline writes for it satisfies nothing (the Bloodseeker has no already-drained check, so only the previous-action rule stops it)", async () => {
    for (const [hash, limb] of [[ADVENTURER, "feeding-tendril"], [FEED, "feeding-tendril"], [SEEKER, "proboscis"]]) {
      const item = realItem(hash);
      const v = pc("v1");
      const w = world(item, { victims: [v], last: strikeAction(limb, "v1") });
      await run(w, item);
      // the pipeline's recordLastAction for an npcSelf candidate: type "other", no Strike records
      w.flags.agentTurnState = recordLastAction(w.flags.agentTurnState, { type: "other", strikeRecords: [] });
      expect(w.flags.agentTurnState.lastAction.strike, hash).toBeNull();
      w.flags.abilityRecharge = {};
      for (const e of w.combat.combatants) if (e.actor?.itemTypes?.effect) e.actor.itemTypes.effect.length = 0; // even with no Drained left to block it
      expect(await offeredIds(w, item), hash).toEqual([]);
    }
  });
});

describe("the bleed is persistent (live): the immediate damage is 0, yet the creature still takes it (#2368)", () => {
  it("Void Zombie Blood Drain: the persistent bleed lands (no HP lost now) and Drained 1 is applied until healed", async () => {
    const item = realItem(ADVENTURER);
    const v = pc("v1", { persistentBleed: true });
    const w = world(item, { victims: [v], last: strikeAction("feeding-tendril", "v1") });
    await run(w, item);
    expect(v.actor.getCondition("persistent-damage")?.system.persistent.damageType).toBe("bleed");
    expect(hp(v.actor).value).toBe(60);
    expect(flagged(v.actor)).toHaveLength(1);
    await setHp(v.actor, { value: 61 }); // any healing ends it
    expect(flagged(v.actor)).toHaveLength(0);
  });
  it("a creature immune to bleed takes nothing, so is not Drained", async () => {
    const item = realItem(ADVENTURER);
    const v = pc("v1", { persistentBleed: true, immunities: [immunity("bleed")] });
    const w = world(item, { victims: [v], last: strikeAction("feeding-tendril", "v1") });
    await run(w, item);
    expect(v.actor.getCondition("persistent-damage")).toBeNull();
    expect(flagged(v.actor)).toHaveLength(0);
  });
});

describe("a target with blood (Giant Bloodseeker) = not immune to bleed", () => {
  const seeker = (victim) => { const item = realItem(SEEKER); return { item, w: world(item, { victims: [victim], last: strikeAction("proboscis", "v1") }) }; };
  it.each([
    ["bleed", [immunity("bleed")]],
    ["object-immunities", [immunity("object-immunities")]],
    ["all-damage", [immunity("all-damage")]],
    ["physical", [immunity("physical")]],
    ["bleed among others", [immunity("poison"), immunity("death-effects"), immunity("bleed")]],
  ])("a LIVE-shaped target immune to %s is not offered", async (_n, immunities) => {
    const { item, w } = seeker(pc("v1", { immunities, traits: ["undead"] }));
    expect(await offeredIds(w, item)).toEqual([]);
  });
  it("a target with other immunities (poison, acid) or none is offered; traits do not decide it (a vampire-like undead without a bleed immunity has blood)", async () => {
    for (const victim of [pc("v1", { immunities: [immunity("poison"), immunity("acid")] }), pc("v1"), pc("v1", { traits: ["undead", "vampire"] })]) {
      const { item, w } = seeker(victim);
      expect(await offeredIds(w, item)).toEqual(["v1"]);
    }
  });
  it("a construct with NO bleed immunity listed is offered (the trait is not the test)", async () => {
    const { item, w } = seeker(pc("v1", { traits: ["construct"] }));
    expect(await offeredIds(w, item)).toEqual(["v1"]);
  });
  it("an exception that removes bleed from the immunity keeps the blood", async () => {
    const { item, w } = seeker(pc("v1", { immunities: [immunity("object-immunities", ["bleed"])] }));
    expect(await offeredIds(w, item)).toEqual(["v1"]);
  });
  it("COMPENDIUM shape ({ type, exceptions } rows, no prepared attributes.immunities): immune -> not offered, not immune -> offered", async () => {
    let { item, w } = seeker(pc("v1", { sourceImmunities: [{ type: "bleed", exceptions: [] }, { type: "poison", exceptions: [] }] }));
    expect(await offeredIds(w, item)).toEqual([]);
    ({ item, w } = seeker(pc("v1", { sourceImmunities: [{ type: "poison", exceptions: [] }] })));
    expect(await offeredIds(w, item)).toEqual(["v1"]);
    ({ item, w } = seeker(pc("v1", { sourceImmunities: [{ type: "object-immunities", exceptions: ["bleed"] }] })));
    expect(await offeredIds(w, item)).toEqual(["v1"]);
  });
  it("an unreadable target (no immunities list anywhere) fails closed: not offered", async () => {
    const { item, w } = seeker(pc("v1", { unreadableImmunities: true }));
    expect(await offeredIds(w, item)).toEqual([]);
  });
  it("the Void Zombie texts have no blood test: a bleed-immune target is still OFFERED (it just takes no damage)", async () => {
    const item = realItem(ADVENTURER);
    const w = world(item, { victims: [pc("v1", { immunities: [immunity("bleed")], traits: ["construct"] })], last: strikeAction("feeding-tendril", "v1") });
    expect(await offeredIds(w, item)).toEqual(["v1"]);
  });
});

describe("Void Zombie Blood Drain through the real executor", () => {
  it("2d4 bleed, Drained 1 until healed; healing ends it, temp HP does not; nothing else changes", async () => {
    const item = realItem(ADVENTURER);
    const v = pc("v1", { hp: 40, max: 60, persistentBleed: true });
    const w = world(item, { npcActor: { hp: 20, max: 50, temp: 0 }, victims: [v], last: strikeAction("feeding-tendril", "v1") });
    const r = await run(w, item);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(v.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(hp(v.actor).value).toBe(40); // the bleed is persistent: no HP now (live), the condition is on the target
    expect(hp(w.actor).temp).toBe(0);
    expect(hp(w.actor).value).toBe(20);
    expect(flagged(v.actor)).toHaveLength(1);
    expect(flagged(v.actor)[0].flags[MODULE][UNTIL_HEALED_FLAG]).toEqual({ sourceActorId: "npc", sourceTokenId: "tokM", conditionSlug: "drained", value: 1 });
    expect(v.actor.getCondition("drained").value).toBe(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    await setHp(v.actor, { temp: 5 });
    expect(flagged(v.actor)).toHaveLength(1);
    await setHp(v.actor, { value: hp(v.actor).value + 1 }, { damageTaken: -1 });
    expect(flagged(v.actor)).toHaveLength(0);
    expect(v.actor.getCondition("drained")).toBeNull();
  });
  it("a bleed-immune / resistant target takes 0 and is NOT drained", async () => {
    const item = realItem(ADVENTURER);
    const v = pc("v1", { resist: true, immunities: [immunity("bleed")] });
    const w = world(item, { victims: [v], last: strikeAction("feeding-tendril", "v1") });
    await run(w, item);
    expect(hp(v.actor).value).toBe(60);
    expect(flagged(v.actor)).toHaveLength(0);
    expect(v.actor.getCondition("drained")).toBeNull();
  });
});

describe("Feed on Blood through the real executor", () => {
  it("no damage, the zombie regains 4 HP, the target is Drained 1 until healed", async () => {
    const item = realItem(FEED);
    const v = pc("v1", { hp: 40, max: 60 });
    const w = world(item, { npcActor: { hp: 20, max: 50 }, victims: [v], last: strikeAction("feeding-tendril", "v1") });
    const r = await run(w, item);
    expect(r).toMatchObject({ performed: true, healed: 4 });
    expect(v.actor.applyDamage).not.toHaveBeenCalled();
    expect(hp(v.actor).value).toBe(40);
    expect(hp(w.actor).value).toBe(24);
    expect(flagged(v.actor)).toHaveLength(1);
    expect(v.actor.getCondition("drained").value).toBe(1);
  });
  it("drains even a target that is resistant or immune (no damage is involved)", async () => {
    const item = realItem(FEED);
    const v = pc("v1", { resist: true, immunities: [immunity("bleed")] });
    const w = world(item, { victims: [v], last: strikeAction("feeding-tendril", "v1") });
    await run(w, item);
    expect(flagged(v.actor)).toHaveLength(1);
  });
  it("at full HP the zombie heals 0, still drains, and the card says so", async () => {
    const item = realItem(FEED);
    const v = pc("v1");
    const w = world(item, { npcActor: { hp: 50, max: 50 }, victims: [v], last: strikeAction("feeding-tendril", "v1") });
    const r = await run(w, item);
    expect(hp(w.actor).value).toBe(50);
    expect(flagged(v.actor)).toHaveLength(1);
    expect(r.text).toMatch(/already at full HP/);
  });
  it("a second Feed on Blood from the same zombie is not offered while the Drained lasts", async () => {
    const item = realItem(FEED);
    const v = pc("v1");
    const w = world(item, { victims: [v], last: strikeAction("feeding-tendril", "v1") });
    await run(w, item);
    w.flags.agentTurnState = { ...w.flags.agentTurnState, lastAction: strikeAction("feeding-tendril", "v1") };
    w.flags.abilityRecharge = {};
    expect(await offeredIds(w, item)).toEqual([]);
    expect(flagged(v.actor)).toHaveLength(1);
  });
});

describe("Giant Bloodseeker Blood Drain through the real executor", () => {
  it("2d4 untyped, temp HP equal to the damage dealt, the PLAIN Drained 1 (no effect item, not ended by healing)", async () => {
    const item = realItem(SEEKER);
    const v = pc("v1", { hp: 40, max: 60 });
    const w = world(item, { npcActor: { hp: 20, max: 50, temp: 0 }, victims: [v], last: strikeAction("proboscis", "v1") });
    const r = await run(w, item);
    expect(r.performed).toBe(true);
    expect(hp(v.actor).value).toBe(30);
    expect(hp(w.actor).temp).toBe(10);
    expect(flagged(v.actor)).toHaveLength(0);
    expect(v.actor.increaseCondition).toHaveBeenCalledWith("drained", { value: 1 });
    expect(v.actor.getCondition("drained").value).toBe(1);
    await setHp(v.actor, { value: hp(v.actor).value + 5 }, { damageTaken: -5 });
    expect(v.actor.getCondition("drained").value).toBe(1); // healing does not end the plain condition
  });
  it("an existing higher Drained is never lowered (and is not touched)", async () => {
    const item = realItem(SEEKER);
    const v = pc("v1", { conds: { drained: 3 } });
    const w = world(item, { victims: [v], last: strikeAction("proboscis", "v1") });
    await run(w, item);
    expect(v.actor.increaseCondition).not.toHaveBeenCalled();
    expect(v.actor.getCondition("drained").value).toBe(3);
    expect(hp(w.actor).temp).toBe(10); // the temp HP still follow the damage
  });
  it("a resistant (not bleed-immune) target takes 0: no temp HP, but it still becomes Drained 1", async () => {
    const item = realItem(SEEKER);
    const v = pc("v1", { resist: true });
    const w = world(item, { victims: [v], last: strikeAction("proboscis", "v1") });
    await run(w, item);
    expect(hp(w.actor).temp).toBe(0);
    expect(v.actor.getCondition("drained").value).toBe(1);
  });
  it("a larger existing temp HP stays (the larger-of rule)", async () => {
    const item = realItem(SEEKER);
    const w = world(item, { npcActor: { temp: 25 }, victims: [pc("v1")], last: strikeAction("proboscis", "v1") });
    await run(w, item);
    expect(hp(w.actor).temp).toBe(25);
  });
  it("not offered against a bleed-immune target, so nothing is spent", async () => {
    const item = realItem(SEEKER);
    const v = pc("v1", { immunities: [immunity("bleed")] });
    const w = world(item, { victims: [v], last: strikeAction("proboscis", "v1") });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId: "v1" });
    expect(r).toEqual({ performed: false });
    expect(hp(v.actor).value).toBe(60);
    expect(hp(w.actor).temp).toBe(0);
  });
});

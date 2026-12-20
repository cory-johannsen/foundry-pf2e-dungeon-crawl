import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, rankCommandChoices } from "../scripts/dungeon-combat.mjs";
import { validateAllySingleTable, setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { buildNpcSelfVocabulary } from "../scripts/agent-candidates.mjs";

// #1759 Task 2: the single-ally gates (undead, minion, kobold, adjacent/reach, wounded, hears, the previous action
// was a spell), the four Commands as one entry per (ally, choice), their ranking, the cap of 3, the once-per-round
// frequency and the immunity window, against the real pf2e 8.7.2 items and effects.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-single-slice.json");
const { entries } = validateAllySingleTable(load("data/npc-ally-single-effects.json"));
const MODULE_ID = "pf2e-dungeon-crawl";
const slugOf = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

const effectDocs = {};
for (const e of slice.effects) {
  effectDocs[`Compendium.pf2e.bestiary-effects.Item.${e.id}`] = { slug: slugOf(e.name), name: e.name, system: { rules: e.system.rules, duration: e.system.duration } };
}
beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.game = { time: { worldTime: 1000 } };
  globalThis.fromUuid = async (uuid) => effectDocs[uuid] ?? null;
  setAllySingleTable(entries);
});
afterEach(() => setAllySingleTable(null));

function actorOf({ name = "x", traits = [], languages = ["common"], conditions = [], effects = [], items = [], melee = [], flags = {}, hp = [10, 10], immunities = [] } = {}) {
  return {
    type: "npc", name, items, itemTypes: { action: items, effect: effects, melee }, conditions, flags,
    traits: new Set(traits),
    attributes: { immunities }, // #3122: the live shape (an Array of Immunity objects / rows); always present on a live actor
    system: { traits: { value: traits }, details: { level: { value: 1 }, languages: { value: languages, details: "" } }, attributes: { hp: { value: hp[0], max: hp[1] } } },
  };
}
const at = (gx, gy, disposition = -1) => ({ x: gx * 100, y: gy * 100, width: 1, height: 1, disposition });
const mate = (id, gx, gy, opts = {}) => ({ id, name: id, actor: actorOf({ name: id, ...opts }), isDefeated: false, token: at(gx, gy, opts.disposition ?? -1) });
const foe = (id, gx, gy) => mate(id, gx, gy, { disposition: 1 });

function setup(item, { self = {}, others = [], log = null } = {}) {
  const actor = actorOf({ name: "cmd", items: [item], ...self });
  const combatant = { id: "cmd", name: "cmd", actor, token: at(0, 0), isDefeated: false };
  const flags = log ? { creatureEvents: { cmd: log } } : {};
  const combat = { round: 1, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } }, combatants: [combatant, ...others], getFlag: (_m, k) => flags[k] };
  return { combat, combatant };
}
const real = (hash, id = "ab1", frequency) => {
  const f = slice.entries.find((x) => x.descriptionHash === hash);
  const item = structuredClone(f.item);
  if (frequency !== undefined) item.system.frequency = frequency;
  return { ...item, id, uuid: `Actor.cmd.Item.${id}`, slug: slugOf(f.name) };
};
const offered = (ctx, actions = 3) => computeNpcSelfEntries(ctx.combat, ctx.combatant, actions);
const ids = (es) => es.map((e) => e.targetId);

const WOH = "098353c29d9496";
const MEDIC = "18484f01ec6a75";
const STING = "091cf07e6eef41";
const DAMNED = "065b4cdf441f74";
const DISPLAY = "0e12d5bc429e4b";
const LEADER = "032c1cf9494bc2";
const BOSUN = "1028466d6d3999";
const CAST = { current: [{ round: 1, index: 0, kind: "cast", name: "Fireball", targetIds: [], damagedIds: [] }], previous: [], heldHpAtTurnEnd: {} };
const STRIDE = { current: [{ round: 1, index: 0, kind: "move", name: "Stride", targetIds: [], damagedIds: [] }], previous: [], heldHpAtTurnEnd: {} };

describe("a table entry through the vocabulary builder", () => {
  it("Word of Heroism offers one entry per legal ally (hears and understands), not the dragon, a deaf ally, a foreign speaker, an opponent or a far one; ranked by distance then id, capped at 3", async () => {
    const item = real(WOH, "w1");
    const ctx = setup(item, { others: [
      mate("e", 6, 0), mate("b", 3, 0), mate("d", 4, 0), mate("a", 3, 1), mate("c", 5, 0),
      mate("deaf", 2, 0, { conditions: [{ slug: "deafened" }] }), mate("alien", 2, 1, { languages: ["aklo"] }), mate("far", 30, 0), foe("foe", 1, 0),
    ] });
    const es = await offered(ctx);
    expect(es.map((e) => e.name)).toEqual(["Word of Heroism", "Word of Heroism", "Word of Heroism"]);
    expect(ids(es)).toEqual(["a", "b", "d"]);
    expect(es[0]).toMatchObject({ family: "allyEffectSingle", cost: 1, affectedIds: ["a"] });
    expect(es[0].summary).toContain("a");
  });
  it("is not offered when no ally qualifies, or when the cost does not fit", async () => {
    const item = real(WOH, "w1");
    expect(await offered(setup(item, { others: [mate("far", 30, 0)] }))).toEqual([]);
    expect(await offered(setup(item, { others: [mate("a", 3, 0)] }), 0)).toEqual([]);
  });
  it("a per-round frequency is gated by the module's one-round recharge, not the counter pf2e never restores (#2725): offered at value 0 and value-less", async () => {
    const spent = real(WOH, "w1", { max: 1, per: "round", value: 0 });
    expect(await offered(setup(spent, { others: [mate("a", 3, 0)] }))).toHaveLength(1);
    const fresh = real(WOH, "w2");
    expect(fresh.system.frequency).toEqual({ max: 1, per: "round" });
    expect(await offered(setup(fresh, { others: [mate("a", 3, 0)] }))).toHaveLength(1);
  });
  it("an ally inside the ability's immunity window is not offered; one past it is", async () => {
    const item = real(MEDIC, "m1");
    const window = (until) => ({ [MODULE_ID]: { abilityImmunity: { medic: until } } });
    const ctx = setup(item, { others: [mate("held", 1, 0, { hp: [5, 50], flags: window(1500) }), mate("past", 0, 1, { hp: [5, 50], flags: window(900) })] });
    expect(ids(await offered(ctx))).toEqual(["past"]);
  });
});

describe("the gates (built when candidates are built)", () => {
  it("Damned Restoration: an undead ally within the creature's reach only; a living ally, an undead one out of reach and a dying one are not", async () => {
    const item = real(DAMNED, "d1");
    const ctx = setup(item, { others: [mate("zombie", 1, 0, { traits: ["undead"] }), mate("human", 0, 1, { traits: ["human"] }), mate("farzombie", 4, 0, { traits: ["undead"] }), mate("dying", 1, 1, { traits: ["undead"], conditions: [{ slug: "dying" }] })] });
    expect(ids(await offered(ctx))).toEqual(["zombie"]);
    const long = setup(item, { self: { melee: [{ system: { traits: { value: ["reach-15"] } } }] }, others: [mate("farzombie", 3, 0, { traits: ["undead"] })] });
    expect(ids(await offered(long))).toEqual(["farzombie"]);
  });
  it("Sting of the Lash: a minion within reach only", async () => {
    const item = real(STING, "s1");
    const ctx = setup(item, { others: [mate("imp", 1, 0, { traits: ["minion"] }), mate("brute", 0, 1, { traits: ["humanoid"] })] });
    expect(ids(await offered(ctx))).toEqual(["imp"]);
  });
  it("Medic!: an adjacent wounded creature only (a full-HP or non-adjacent one is not offered)", async () => {
    const item = real(MEDIC, "m1");
    const ctx = setup(item, { others: [mate("hurt", 1, 0, { hp: [5, 50] }), mate("well", 0, 1), mate("hurtfar", 3, 0, { hp: [5, 50] })] });
    expect(ids(await offered(ctx))).toEqual(["hurt"]);
  });
  it("Inspiring Display: another kobold within 30 feet, and only when the previous action was Cast a Spell", async () => {
    const item = real(DISPLAY, "i1");
    const others = () => [mate("k1", 3, 0, { traits: ["kobold"] }), mate("orc", 2, 0, { traits: ["orc"] }), mate("k2", 9, 0, { traits: ["kobold"] })];
    expect(ids(await offered(setup(item, { others: others(), log: CAST })))).toEqual(["k1"]);
    expect(await offered(setup(item, { others: others(), log: STRIDE }))).toEqual([]);
    expect(await offered(setup(item, { others: others() }))).toEqual([]);
    expect(await offered(setup(item, { others: others(), log: { current: [], previous: CAST.current, heldHpAtTurnEnd: {} } }))).toEqual([]);
  });
  // #3122: Inspiring Display (auditory, emotion, linguistic, mental) is unaffected by a kobold immune to emotion or mental.
  describe.each([["plain rows", false], ["live Immunity objects", true]])("Inspiring Display honours trait immunity (%s)", (_n, live) => {
    const imm = (type, exceptions = []) => (live ? { type, exceptions, test: (o) => (type === "emotion" ? o.has("item:type:effect") && o.has("item:trait:emotion") : o.has("damage:type:mental") || (o.has("item:type:effect") && o.has("item:trait:mental"))) && !exceptions.some((x) => o.has(`item:trait:${x}`)) } : { type, exceptions });
    const world = (kobolds) => setup(real(DISPLAY, "i1"), { others: kobolds, log: CAST });
    it("drops a kobold immune to mental or to emotion, keeps a non-immune one and one with an unrelated immunity", async () => {
      const ctx = world([mate("m", 2, 0, { traits: ["kobold"], immunities: [imm("mental")] }), mate("e", 3, 0, { traits: ["kobold"], immunities: [imm("emotion")] }),
        mate("ok", 4, 0, { traits: ["kobold"] }), mate("fire", 5, 0, { traits: ["kobold"], immunities: [{ type: "fire", exceptions: [] }] })]);
      expect(ids(await offered(ctx))).toEqual(["ok", "fire"]);
    });
    it("an exception covering the trait does not block", async () => {
      expect(ids(await offered(world([mate("k", 2, 0, { traits: ["kobold"], immunities: [imm("mental", ["mental"])] })])))).toEqual(["k"]);
    });
    it("an unreadable immunity list drops the kobold (fail closed)", async () => {
      const k = mate("k", 2, 0, { traits: ["kobold"] });
      delete k.actor.attributes;
      expect(await offered(world([k]))).toEqual([]);
    });
    it("a full-HP kobold is still offered (temp HP is not healing)", async () => {
      expect(ids(await offered(world([mate("k", 2, 0, { traits: ["kobold"], hp: [10, 10] })])))).toEqual(["k"]);
    });
  });
  it("other single-ally rows are unchanged by a mental immunity (their behaviour is #3130's)", async () => {
    const hurt = mate("hurt", 1, 0, { hp: [5, 50], immunities: [{ type: "mental", exceptions: [] }] });
    expect(ids(await offered(setup(real(MEDIC, "m1"), { others: [hurt] })))).toEqual(["hurt"]);
  });
  it("a ChoiceSet effect, a 24-hour effect and a TempHP effect all pass the reviewed-effect screen", async () => {
    const cmd = real(LEADER, "l1");
    expect((await offered(setup(cmd, { others: [mate("a", 3, 0)] }))).length).toBeGreaterThan(0);
    const sting = real(STING, "s1");
    expect((await offered(setup(sting, { others: [mate("imp", 1, 0, { traits: ["minion"] })] }))).length).toBe(1);
  });
  it("an ally that already has the effect from this ability is not offered it again", async () => {
    const item = real(DAMNED, "d1");
    const has = { slug: "effect-damned-restoration", name: "Effect: Damned Restoration", flags: {}, system: { context: { origin: { item: item.uuid } } } };
    const ctx = setup(item, { others: [mate("zombie", 1, 0, { traits: ["undead"], effects: [has] }), mate("ghoul", 0, 1, { traits: ["undead"] })] });
    expect(ids(await offered(ctx))).toEqual(["ghoul"]);
  });
});

describe("the four Commands (one entry per ally and choice)", () => {
  it("emit an attack entry and a Speed entry per ally, each with the choice key in `effect` and the ally and choice in the summary", async () => {
    const item = real(LEADER, "l1");
    const ctx = setup(item, { others: [mate("goblin", 3, 0)] });
    const es = await offered(ctx);
    expect(es.map((e) => [e.targetId, e.effect])).toEqual([["goblin", "attack"], ["goblin", "speed"]]);
    expect(es[0].summary).toContain("goblin");
    expect(es[0].summary).toContain("+2 status bonus to attack rolls");
    expect(es[1].summary).toContain("+10-foot status bonus to Speeds");
    expect(es[0]).toMatchObject({ name: "Leader's Command", family: "allyEffectSingle", cost: 1, affectedIds: ["goblin"] });
  });
  it("with four allies, each choice keeps 3 (ranked per choice) and the vocabulary carries the choice key through", async () => {
    const item = real(BOSUN, "b1");
    const ctx = setup(item, { others: [mate("a", 3, 0), mate("b", 4, 0), mate("c", 5, 0), mate("d", 6, 0), foe("foe", 3, 4)] });
    const es = await offered(ctx);
    expect(es).toHaveLength(6);
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: es });
    expect(vocab.filter((v) => v.effect === "attack").map((v) => v.targetId).sort()).toHaveLength(3);
    expect(vocab.every((v) => v.effect === "attack" || v.effect === "speed")).toBe(true);
  });
  it("the attack choice favors allies with a Strike in reach of a hostile creature; the Speed choice favors allies far from their targets", async () => {
    const item = real(LEADER, "l1");
    const melee = [{ system: { traits: { value: [] } } }];
    const others = [
      mate("engaged", 3, 0, { melee }), // adjacent to the foe below
      mate("idle", 3, 5, { melee }),
      mate("lone", 6, 0, { melee }),
      mate("also", 3, 7, { melee }),
      foe("foe", 4, 0),
    ];
    const ctx = setup(item, { others });
    const attack = rankCommandChoices(ctx.combat, ctx.combatant, others.filter((c) => c.id !== "foe"), "attack");
    expect(attack[0].id).toBe("engaged");
    const speed = rankCommandChoices(ctx.combat, ctx.combatant, others.filter((c) => c.id !== "foe"), "speed");
    expect(speed.map((c) => c.id)).toEqual(["also", "idle", "lone", "engaged"]);
    const es = await offered(ctx);
    expect(es.filter((e) => e.effect === "attack").map((e) => e.targetId)).toEqual(["engaged", "lone", "idle"]);
    expect(es.filter((e) => e.effect === "speed").map((e) => e.targetId)).toEqual(["also", "idle", "lone"]);
  });
  it("a counter spent by an earlier round does not hide the Command (#2725: the recharge flag is the once-per-round gate; see ally-single-per-round-counter.test.mjs)", async () => {
    const item = real(BOSUN, "b1", { max: 1, per: "round", value: 0 });
    expect((await offered(setup(item, { others: [mate("a", 3, 0)] }))).length).toBeGreaterThan(0);
  });
  it("Plunderer's and Captain's Command offer the same choices through the Bosun's effect", async () => {
    for (const hash of ["11248ab70c9f10", "17ff48ea0bdbd2"]) {
      const es = await offered(setup(real(hash, "p1"), { others: [mate("a", 3, 0)] }));
      expect(es.map((e) => e.effect), hash).toEqual(["attack", "speed"]);
    }
  });
});

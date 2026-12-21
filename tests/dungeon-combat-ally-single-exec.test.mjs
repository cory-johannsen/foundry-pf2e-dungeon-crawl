import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllySingleTable, setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1759 Task 3: executing a reviewed single-ally ability: the chosen Command effect on the chosen ally only (the
// ChoiceSet preset), temp HP written larger-of and tracked by the effect, a heal capped at max HP, the immunity
// window on the benefited ally only, the gates re-checked at execution, and a partial failure never stopping the rest.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-single-slice.json");
const { entries } = validateAllySingleTable(load("data/npc-ally-single-effects.json"));
const slugOf = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.__rolls = [];
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; globalThis.__rolls.push(formula); }
    async evaluate() { this.total = globalThis.__rollTotal ?? 20; return this; }
    async toMessage() {}
  };
  const docs = {};
  for (const e of slice.effects) {
    docs[`Compendium.pf2e.bestiary-effects.Item.${e.id}`] = {
      slug: slugOf(e.name), name: e.name, system: { rules: e.system.rules, duration: e.system.duration },
      toObject() { return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(e.system.rules), duration: { ...e.system.duration } } }; },
    };
  }
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  setAllySingleTable(entries);
});
afterEach(() => setAllySingleTable(null));

function realItem(hash, id = "ab1", frequency) {
  const f = slice.entries.find((x) => x.descriptionHash === hash);
  const item = structuredClone(f.item);
  if (frequency !== undefined) item.system.frequency = frequency;
  return { ...item, id, slug: null, uuid: `Actor.npc.Item.${id}`, getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}

function member(id, gx, gy, { traits = ["humanoid"], hp = [10, 20], temp = 0, disposition = -1, languages = ["common"] } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.system.traits.value = traits;
  a.system.details = { level: { value: 1 }, languages: { value: languages } };
  a.system.attributes.hp = { value: hp[0], max: hp[1], temp };
  a.attributes.immunities = [];
  a.conditions = [];
  a.flags = {};
  a.update = vi.fn(async (patch) => { if (patch["system.attributes.hp.temp"] !== undefined) a.system.attributes.hp.temp = patch["system.attributes.hp.temp"]; });
  a.applyDamage = vi.fn(async ({ damage }) => { const h = a.system.attributes.hp; h.value = Math.min(h.max, h.value - damage); });
  a.setFlag = vi.fn(async (_m, key, value) => { a.flags[MODULE_ID] = { ...(a.flags[MODULE_ID] ?? {}), [key]: value }; });
  return c;
}

function setup(item, { allies = [], log = null, self = {} } = {}) {
  const npc = member("npc", 1, 1, self);
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
  const combat = makeCombat(npc, allies, { picks: [], actionsRemaining: 3, width: 24 });
  combat.turns = [npc, ...allies];
  if (log) {
    const orig = combat.getFlag?.bind(combat);
    combat.getFlag = (m, k) => (k === "creatureEvents" ? { npc: log } : orig?.(m, k));
  }
  return { npc, combat };
}
const run = (combat, npc, item, targetId, effect) => executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectSingle", itemId: item.id, targetId, ...(effect ? { effect } : {}) });
const windowOf = (c, slug) => c.actor.flags[MODULE_ID]?.abilityImmunity?.[slug];
const created = (c) => c.actor.createEmbeddedDocuments.mock.calls.flatMap(([, docs]) => docs);
const CAST = { current: [{ round: 1, index: 0, kind: "cast", name: "Fireball", targetIds: [], damagedIds: [] }], previous: [], heldHpAtTurnEnd: {} };

describe("the Commands (the chosen effect on the chosen ally only)", () => {
  it("Leader's Command, attack: one effect on the named ally with the ChoiceSet preset to the +2 attack option, not on another ally", async () => {
    const item = realItem("032c1cf9494bc2", "l1");
    const a = member("a", 3, 1);
    const b = member("b", 4, 1);
    const { npc, combat } = setup(item, { allies: [a, b] });
    const r = await run(combat, npc, item, "a", "attack");
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(b.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const [doc] = created(a);
    expect(doc.name).toBe("Effect: Leader's Command");
    expect(doc.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(doc.flags.pf2e.rulesSelections.leadersCommand).toEqual({ selector: "attack", value: 2 });
    expect(doc.flags.system.rulesSelections.leadersCommand).toEqual({ selector: "attack", value: 2 });
    expect(doc.system.rules.find((x) => x.key === "ChoiceSet").selection).toEqual({ selector: "attack", value: 2 });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("Bosun's Command, speed: the +10-foot Speed option", async () => {
    const item = realItem("1028466d6d3999", "b1");
    const a = member("a", 3, 1);
    const { npc, combat } = setup(item, { allies: [a] });
    expect((await run(combat, npc, item, "a", "speed")).performed).toBe(true);
    expect(created(a)[0].flags.pf2e.rulesSelections.bosunsCommand).toEqual({ modifier: 10, selector: "all-speeds" });
  });
  it("an unknown choice or a target the choice was not offered for performs nothing", async () => {
    const item = realItem("1028466d6d3999", "b1");
    const a = member("a", 3, 1);
    const { npc, combat } = setup(item, { allies: [a] });
    expect((await run(combat, npc, item, "a", "heal")).performed).toBe(false);
    expect((await run(combat, npc, item, "a")).performed).toBe(false);
    expect((await run(combat, npc, item, "ghost", "attack")).performed).toBe(false);
    expect(a.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe("temporary HP (written larger-of, tracked by the effect)", () => {
  it("Sting of the Lash writes 5 temp HP and creates its effect and a 24-hour window on the minion", async () => {
    const item = realItem("091cf07e6eef41", "s1");
    const imp = member("imp", 2, 1, { traits: ["minion"] });
    const { npc, combat } = setup(item, { allies: [imp] });
    expect((await run(combat, npc, item, "imp")).performed).toBe(true);
    expect(imp.actor.system.attributes.hp.temp).toBe(5);
    expect(created(imp)[0].name).toBe("Effect: Sting of the Lash");
    expect(windowOf(imp, "sting-of-the-lash")).toBe(1000 + 86400);
  });
  it("never downgrades: an ally with 8 temp HP keeps 8", async () => {
    const item = realItem("091cf07e6eef41", "s1");
    const imp = member("imp", 2, 1, { traits: ["minion"], temp: 8 });
    const { npc, combat } = setup(item, { allies: [imp] });
    await run(combat, npc, item, "imp");
    expect(imp.actor.system.attributes.hp.temp).toBe(8);
    expect(imp.actor.update).not.toHaveBeenCalled();
  });
  it("Inspiring Display: 4 temp HP for the kobold after a spell, and nothing when the previous action is no longer a spell", async () => {
    const item = realItem("0e12d5bc429e4b", "i1");
    const k = member("k", 3, 1, { traits: ["kobold"] });
    const ok = setup(item, { allies: [k], log: CAST });
    expect((await run(ok.combat, ok.npc, item, "k")).performed).toBe(true);
    expect(k.actor.system.attributes.hp.temp).toBe(4);
    const k2 = member("k", 3, 1, { traits: ["kobold"] });
    const item2 = realItem("0e12d5bc429e4b", "i2");
    const none = setup(item2, { allies: [k2] });
    expect((await run(none.combat, none.npc, item2, "k")).performed).toBe(false);
    expect(k2.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item2.toMessage).not.toHaveBeenCalled();
  });
  it("Inspiring Display: a kobold that turned immune to mental or emotion after the offer gets nothing (the gate is re-read at execution); a non-immune one still gets 4", async () => {
    for (const type of ["mental", "emotion"]) {
      const item = realItem("0e12d5bc429e4b", `i-${type}`);
      const k = member("k", 3, 1, { traits: ["kobold"] });
      const { npc, combat } = setup(item, { allies: [k], log: CAST });
      k.actor.attributes.immunities = [{ type, exceptions: [] }];
      expect((await run(combat, npc, item, "k")).performed).toBe(false);
      expect(k.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(k.actor.system.attributes.hp.temp).toBe(0);
      expect(item.toMessage).not.toHaveBeenCalled();
    }
    const item = realItem("0e12d5bc429e4b", "i-ok");
    const k = member("k", 3, 1, { traits: ["kobold"] });
    k.actor.attributes.immunities = [{ type: "fire", exceptions: [] }];
    const { npc, combat } = setup(item, { allies: [k], log: CAST });
    expect((await run(combat, npc, item, "k")).performed).toBe(true);
    expect(k.actor.system.attributes.hp.temp).toBe(4);
  });
  it("a failed effect creation sets no temp HP and no window (nothing benefited)", async () => {
    const item = realItem("091cf07e6eef41", "s1");
    const imp = member("imp", 2, 1, { traits: ["minion"] });
    imp.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { npc, combat } = setup(item, { allies: [imp] });
    expect((await run(combat, npc, item, "imp")).performed).toBe(false);
    expect(imp.actor.system.attributes.hp.temp).toBe(0);
    expect(windowOf(imp, "sting-of-the-lash")).toBeUndefined();
  });
});

describe("heals", () => {
  it("Medic!: rolls 5d8+20, heals the adjacent ally capped at max HP with a negative bare number and skipIWR, and writes the 1-day window", async () => {
    globalThis.__rollTotal = 60;
    const item = realItem("18484f01ec6a75", "m1");
    const hurt = member("hurt", 2, 1, { hp: [10, 40] });
    const { npc, combat } = setup(item, { allies: [hurt] });
    const r = await run(combat, npc, item, "hurt");
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(globalThis.__rolls).toEqual(["5d8+20"]);
    expect(hurt.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -60, token: hurt.token, skipIWR: true, rollOptions: expect.any(Set) }));
    expect(hurt.actor.system.attributes.hp.value).toBe(40);
    expect(r.text).toContain("hurt 30");
    expect(windowOf(hurt, "medic")).toBe(1000 + 86400);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("Medic! on a creature that is no longer wounded, no longer adjacent, or inside its window: nothing is spent", async () => {
    const item = realItem("18484f01ec6a75", "m1");
    const well = member("well", 2, 1, { hp: [40, 40] });
    const a = setup(item, { allies: [well] });
    expect((await run(a.combat, a.npc, item, "well")).performed).toBe(false);
    const far = member("far", 5, 1, { hp: [1, 40] });
    const b = setup(item, { allies: [far] });
    expect((await run(b.combat, b.npc, item, "far")).performed).toBe(false);
    const held = member("held", 2, 1, { hp: [1, 40] });
    held.actor.flags = { [MODULE_ID]: { abilityImmunity: { medic: 2000 } } };
    const c = setup(item, { allies: [held] });
    expect((await run(c.combat, c.npc, item, "held")).performed).toBe(false);
    for (const m of [well, far, held]) expect(m.actor.applyDamage).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it("Medic! never heals a dying creature", async () => {
    const item = realItem("18484f01ec6a75", "m1");
    const dying = member("dying", 2, 1, { hp: [0, 40] });
    dying.actor.conditions = [{ slug: "dying" }];
    const { npc, combat } = setup(item, { allies: [dying] });
    expect((await run(combat, npc, item, "dying")).performed).toBe(false);
    expect(dying.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("Damned Restoration: heals 2d6 and gives the effect to an undead ally; a living one is refused; a failed heal still gives the effect and adds a GM note", async () => {
    globalThis.__rollTotal = 7;
    const item = realItem("065b4cdf441f74", "d1");
    const zombie = member("zombie", 2, 1, { traits: ["undead"], hp: [5, 30] });
    const { npc, combat } = setup(item, { allies: [zombie] });
    const r = await run(combat, npc, item, "zombie");
    expect(r.performed).toBe(true);
    expect(zombie.actor.system.attributes.hp.value).toBe(12);
    expect(created(zombie)[0].name).toBe("Effect: Damned Restoration");
    const living = member("living", 2, 1, { hp: [5, 30] });
    const item2 = realItem("065b4cdf441f74", "d2");
    const b = setup(item2, { allies: [living] });
    expect((await run(b.combat, b.npc, item2, "living")).performed).toBe(false);
    const ghoul = member("ghoul", 2, 1, { traits: ["undead"], hp: [5, 30] });
    ghoul.actor.applyDamage = vi.fn(async () => { throw new Error("nope"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const item3 = realItem("065b4cdf441f74", "d3");
    const c = setup(item3, { allies: [ghoul] });
    const r3 = await run(c.combat, c.npc, item3, "ghoul");
    expect(r3.performed).toBe(true);
    expect(r3.gmNote).toContain("ghoul");
    expect(created(ghoul)).toHaveLength(1);
  });
});

describe("the immunity window blocks a repeat", () => {
  it("Words of Encouragement: the same ally is refused inside its 10 minutes and allowed after", async () => {
    const item = realItem("0eeb68e2c1c760", "w1");
    const a = member("a", 3, 1);
    const { npc, combat } = setup(item, { allies: [a] });
    expect((await run(combat, npc, item, "a")).performed).toBe(true);
    expect(windowOf(a, "words-of-encouragement")).toBe(1600);
    a.actor.createEmbeddedDocuments.mockClear();
    a.actor.itemTypes.effect.length = 0; // the fixture's create now lands the effect (live shape); this test gates on the window only
    expect((await run(combat, npc, item, "a")).performed).toBe(false);
    expect(a.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    globalThis.game.time.worldTime = 1601;
    expect((await run(combat, npc, item, "a")).performed).toBe(true);
  });
  it("Word of Caution carries the item as origin so the effect reads the dragon's own resistance flag, and spends the per-round use", async () => {
    const item = realItem("163d01ad43d9c4", "wc1", { max: 1, per: "round", value: 1 }); // a live item always has its remaining value
    const a = member("a", 3, 1);
    const { npc, combat } = setup(item, { allies: [a] });
    expect((await run(combat, npc, item, "a")).performed).toBe(true);
    expect(created(a)[0].system.context.origin).toMatchObject({ item: "Actor.npc.Item.wc1", actor: "Actor.npc" });
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
  });
});

describe("through the pending turn", () => {
  it("lists each Command choice as its own vocabulary entry carrying the choice key", async () => {
    const item = realItem("032c1cf9494bc2", "l1");
    const a = member("a", 3, 1);
    const { combat } = setup(item, { allies: [a] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcSelfVocabulary.map((v) => [v.slug, v.targetId, v.effect])).toEqual([["leader-s-command", "a", "attack"], ["leader-s-command", "a", "speed"]]);
  });
});

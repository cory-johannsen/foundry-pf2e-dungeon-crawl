import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable } from "../scripts/npc-ally-area-table.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1758 Task 3: the ally-area extras through the executor: Inspired Recitation's 10-minute window on each ally
// that received the effect, and Healing Pulse's single 5d8 heal with its 1-minute self window. Real pf2e 8.7.2
// items and effects (tests/fixtures/npc-ally-area-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const { entries } = validateAllyAreaTable(load("data/npc-ally-area-effects.json"));
const ROUND = { expiry: "turn-start", sustained: false, unit: "rounds", value: 1 };

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.__rolls = [];
  globalThis.Roll = class {
    constructor(formula) {
      this.formula = formula;
      globalThis.__rolls.push(formula);
    }
    async evaluate() {
      this.total = globalThis.__rollTotal ?? 20;
      return this;
    }
    async toMessage() {}
  };
  const docs = {};
  for (const [id, e] of Object.entries(slice.effects)) {
    docs[`Compendium.pf2e.bestiary-effects.Item.${id}`] = {
      slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
      name: e.name,
      system: { rules: e.rules, duration: e.duration },
      toObject() {
        return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(this.system.rules), duration: { ...(e.duration ?? ROUND) } } };
      },
    };
  }
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

function realItem(name, id = "ab1") {
  const f = slice.entries.find((x) => x.name === name);
  return {
    ...structuredClone(f.item), id, slug: null, uuid: `Actor.npc.Item.${id}`,
    getOriginData: () => ({ rollOptions: [] }),
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

function member(id, gx, gy, { traits = ["animal"], hp = [10, 20], immunities = [], conditions = [], disposition = -1 } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.system.traits.value = traits;
  a.system.details = { level: { value: 1 } };
  a.system.attributes.hp = { value: hp[0], max: hp[1] };
  a.attributes.immunities = immunities;
  a.conditions = conditions;
  a.flags = {};
  // applyDamage with a negative bare number heals, capped at max HP (the system's own behaviour).
  a.applyDamage = vi.fn(async ({ damage }) => {
    const h = a.system.attributes.hp;
    h.value = Math.min(h.max, h.value - damage);
  });
  a.setFlag = vi.fn(async (_m, key, value) => {
    a.flags[MODULE_ID] = { ...(a.flags[MODULE_ID] ?? {}), [key]: value };
  });
  return c;
}

function setup(item, { self = {}, allies = [] } = {}) {
  const npc = member("npc", 1, 1, self);
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
  const combat = makeCombat(npc, allies, { picks: [], actionsRemaining: 3, width: 24 });
  combat.turns = [npc, ...allies];
  return { npc, combat };
}
const run = (combat, npc, item) => executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectArea", itemId: item.id });
const windowOf = (c, slug) => c.actor.flags[MODULE_ID]?.abilityImmunity?.[slug];

describe("Inspired Recitation: the 10-minute window (#1758)", () => {
  it("creates the effect on each ally in range and writes now + 600 s only on those", async () => {
    const item = realItem("Inspired Recitation");
    const a = member("a", 3, 1);
    const b = member("b", 4, 1);
    const far = member("far", 40, 1);
    const { npc, combat } = setup(item, { allies: [a, b, far] });
    const r = await run(combat, npc, item);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(a.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(windowOf(a, "inspired-recitation")).toBe(1600);
    expect(windowOf(b, "inspired-recitation")).toBe(1600);
    expect(windowOf(far, "inspired-recitation")).toBeUndefined();
    expect(windowOf(npc, "inspired-recitation")).toBeUndefined();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("writes no window for an ally whose creation failed, adds a GM note, and still serves the others", async () => {
    const item = realItem("Inspired Recitation");
    const a = member("a", 3, 1);
    const b = member("b", 4, 1);
    a.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { npc, combat } = setup(item, { allies: [a, b] });
    const r = await run(combat, npc, item);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toContain("a");
    expect(windowOf(a, "inspired-recitation")).toBeUndefined();
    expect(windowOf(b, "inspired-recitation")).toBe(1600);
  });
  it("re-offer: an ally inside its window is not given the effect again, and after the window it is", async () => {
    const item = realItem("Inspired Recitation");
    const a = member("a", 3, 1);
    const b = member("b", 4, 1);
    const { npc, combat } = setup(item, { allies: [a, b] });
    await run(combat, npc, item);
    // the effects did not really land on the fakes (createEmbeddedDocuments is a mock), so only the window gates
    a.actor.createEmbeddedDocuments.mockClear();
    a.actor.itemTypes.effect.length = 0; // the fixture's create now lands the effect (live shape); this test gates on the window only
    b.actor.createEmbeddedDocuments.mockClear();
    const again = await run(combat, npc, item);
    expect(again.performed).toBe(false);
    expect(a.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    globalThis.game.time.worldTime = 1601;
    const later = await run(combat, npc, item);
    expect(later.performed).toBe(true);
    expect(a.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(windowOf(a, "inspired-recitation")).toBe(2201);
  });
});

describe("Healing Pulse (#1758)", () => {
  const pulse = () => realItem("Healing Pulse", "hp1");
  it("rolls 5d8 once, heals the turtle and each living ally within 10 ft capped at max HP (an electricity-immune one included) with a negative bare number and skipIWR, then starts the 1-minute lockout", async () => {
    const item = pulse();
    const bear = member("bear", 2, 1, { hp: [5, 30] });
    const nearFull = member("nearfull", 1, 2, { hp: [18, 20] });
    const eel = member("eel", 2, 2, { hp: [1, 40], immunities: [{ type: "electricity" }] });
    const { npc, combat } = setup(item, { self: { hp: [10, 100] }, allies: [bear, nearFull, eel] });
    const r = await run(combat, npc, item);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(globalThis.__rolls).toEqual(["5d8"]);
    expect(npc.actor.system.attributes.hp.value).toBe(30);
    expect(bear.actor.system.attributes.hp.value).toBe(25);
    expect(nearFull.actor.system.attributes.hp.value).toBe(20);
    expect(eel.actor.system.attributes.hp.value).toBe(21);
    expect(eel.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -20, token: eel.token, skipIWR: true, rollOptions: expect.any(Set) }));
    expect(windowOf(npc, "healing-pulse")).toBe(1060);
    expect(windowOf(bear, "healing-pulse")).toBeUndefined();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("excludes a dying ally, an undead ally, a construct and one beyond 10 ft", async () => {
    const item = pulse();
    const dying = member("dying", 2, 1, { conditions: [{ slug: "dying" }] });
    const undead = member("undead", 2, 2, { traits: ["undead"] });
    const golem = member("golem", 1, 2, { traits: ["construct"] });
    const far = member("far", 6, 1);
    const ok = member("ok", 0, 1);
    const { npc, combat } = setup(item, { allies: [dying, undead, golem, far, ok] });
    await run(combat, npc, item);
    for (const c of [dying, undead, golem, far]) expect(c.actor.applyDamage).not.toHaveBeenCalled();
    expect(ok.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(npc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("a failed heal for one ally never stops the others and adds a GM note", async () => {
    const item = pulse();
    const a = member("a", 2, 1);
    const b = member("b", 2, 2);
    a.actor.applyDamage = vi.fn(async () => { throw new Error("nope"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { npc, combat } = setup(item, { allies: [a, b] });
    const r = await run(combat, npc, item);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toContain("a");
    expect(b.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(windowOf(npc, "healing-pulse")).toBe(1060);
  });
  it("inside its own lockout the pulse is not performed, and another turtle inside one is not healed; after it, allowed", async () => {
    const item = pulse();
    const other = member("turtle2", 2, 1);
    other.actor.flags = { [MODULE_ID]: { abilityImmunity: { "healing-pulse": 1100 } } };
    const bear = member("bear", 2, 2);
    const { npc, combat } = setup(item, { allies: [other, bear] });
    await run(combat, npc, item);
    expect(other.actor.applyDamage).not.toHaveBeenCalled();
    expect(bear.actor.applyDamage).toHaveBeenCalledTimes(1);
    bear.actor.applyDamage.mockClear();
    bear.actor.system.attributes.hp.value = 5; // #3168: the first pulse healed the bear to full; hurt again so only the lockout can stop the pulse
    const locked = await run(combat, npc, item);
    expect(locked.performed).toBe(false);
    expect(bear.actor.applyDamage).not.toHaveBeenCalled();
    globalThis.game.time.worldTime = 1061;
    expect((await run(combat, npc, item)).performed).toBe(true);
  });
  it("is offered (heal-only descriptors have no effect uuid) and the vocabulary lists the turtle and its allies", async () => {
    const item = pulse();
    const bear = member("bear", 2, 1);
    const { combat } = setup(item, { allies: [bear] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcSelfVocabulary).toEqual([expect.objectContaining({ family: "allyEffectArea", slug: "healing-pulse", affectedIds: ["npc", "bear"] })]);
  });
});

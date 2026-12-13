import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { setOwnStateTable } from "../scripts/npc-own-state.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { world, MODULE_ID } from "./helpers/own-state-world.mjs";

// #1935: the heal lockout and the berry counter, through the real offer and execute paths (no combat deletion involved).
const TEXT = "<p>Heals the creature.</p>";
const BERRY_TEXT = "<p>Blood Berries: 1d6+3 clusters.</p>";
const mkItem = (id, name, text, extra = {}) => ({
  id, uuid: `Actor.a1.Item.${id}`, type: "action", name, slug: null,
  system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null, selfEffect: null, description: { value: text }, ...extra },
  toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
});
const entry = (name, text, effect) => ({
  key: `own-state|${name.toLowerCase().replaceAll(" ", "-")}`, name, descriptionHash: descriptionHash(text), cost: 1,
  requirements: [{ type: "handFree" }], effect, parryTracked: false, reviewer: "test reviewer note",
  fixture: { name, cost: 1, descriptionHash: descriptionHash(text) },
});
const ABSORB = entry("Absorb Test", TEXT, { kind: "heal", formula: "4d6", lockoutSeconds: 86400 });
const BERRIES = entry("Consume Test", TEXT, { kind: "heal", formula: "2d8+10", spendsCounter: { key: "blood-berries", rollFormula: "1d6+3", sourceItem: { name: "Blood Berries", descriptionHash: descriptionHash(BERRY_TEXT) } } });

let totals;
beforeEach(() => {
  installGlobals();
  setOwnStateTable([ABSORB, BERRIES]);
  totals = [];
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = totals.length ? totals.shift() : 7; return this; }
    async toMessage() {}
  };
});
afterEach(() => { setOwnStateTable(null); vi.restoreAllMocks(); });

function setup(items, opts = {}) {
  const w = world({ items, ...opts });
  const store = {};
  w.actor.getFlag = (m, k) => (m === MODULE_ID ? store[k] : undefined);
  w.actor.setFlag = vi.fn(async (m, k, v) => { foundrySetFlag(store, k, v); });
  w.store = store;
  return w;
}
const offered = async (w, item) => (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.itemId === item.id);
const use = async (w, item) => executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "ownState", itemId: item.id, targetId: null });

describe("heal lockout (#1935)", () => {
  it("writes now+86400 after a performed heal; not offered at +86399, offered at +86400, with no combat object", async () => {
    const item = mkItem("i1", "Absorb Test", TEXT);
    const w = setup([item], { hp: 10, max: 30 });
    w.combat.combatants = w.combat.combatants.map((c) => c); // the combat is only a stub; the lockout never reads it
    game.time.worldTime = 1000;
    expect(await offered(w, item)).toHaveLength(1);
    expect((await use(w, item)).performed).toBe(true);
    expect(w.store.healLockouts).toEqual({ "absorb-test": 1000 + 86400 });
    game.time.worldTime = 1000 + 86399;
    expect(await offered(w, item)).toHaveLength(0);
    game.time.worldTime = 1000 + 86400;
    expect(await offered(w, item)).toHaveLength(1);
  });
  it("a locked-out use refuses at execution with nothing spent", async () => {
    const item = mkItem("i1", "Absorb Test", TEXT);
    const w = setup([item], { hp: 10, max: 30 });
    game.time.worldTime = 1000;
    await use(w, item);
    w.actor.applyDamage.mockClear();
    const again = await use(w, item);
    expect(again.performed).toBe(false);
    expect(w.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("a use at full HP still starts the lockout (the heal was performed)", async () => {
    const item = mkItem("i1", "Absorb Test", TEXT);
    const w = setup([item], { hp: 30, max: 30 });
    game.time.worldTime = 1000;
    const r = await use(w, item);
    expect(r).toMatchObject({ performed: true, healed: 0 });
    expect(w.store.healLockouts).toEqual({ "absorb-test": 87400 });
  });
  it("a failed lockout write is logged and the heal is still reported", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const item = mkItem("i1", "Absorb Test", TEXT);
    const w = setup([item], { hp: 10, max: 30 });
    w.actor.setFlag = vi.fn(async () => { throw new Error("denied"); });
    const r = await use(w, item);
    expect(r.performed).toBe(true);
    expect(err).toHaveBeenCalled();
  });
  it("the heal is clamped at max HP and the healed amount reported", async () => {
    const item = mkItem("i1", "Absorb Test", TEXT);
    const w = setup([item], { hp: 28, max: 30 });
    totals = [14];
    expect(await use(w, item)).toMatchObject({ performed: true, healed: 2 });
  });
});

describe("berry counter (#1935)", () => {
  const berries = () => mkItem("b1", "Blood Berries", BERRY_TEXT, { actionType: { value: "passive" }, actions: { value: null } });
  it("rolls once on first consideration, decrements per use, blocks at zero", async () => {
    const item = mkItem("i2", "Consume Test", TEXT);
    const w = setup([item, berries()], { hp: 10, max: 60 });
    totals = [2]; // the counter roll
    expect(await offered(w, item)).toHaveLength(1);
    // #2151: the counter is a list of cluster expiries (a cluster lasts a day)
    const left = () => w.store.healCounters["blood-berries"].length;
    expect(w.store.healCounters).toEqual({ "blood-berries": [86400 + game.time.worldTime, 86400 + game.time.worldTime] });
    expect(await offered(w, item)).toHaveLength(1); // not re-rolled
    expect(left()).toBe(2);
    totals = [20];
    expect((await use(w, item)).performed).toBe(true);
    expect(left()).toBe(1);
    totals = [20];
    expect((await use(w, item)).performed).toBe(true);
    expect(left()).toBe(0);
    expect(await offered(w, item)).toHaveLength(0);
    expect((await use(w, item)).performed).toBe(false);
  });
  it("two bushes keep separate counters", async () => {
    const i1 = mkItem("i2", "Consume Test", TEXT);
    const a = setup([i1, berries()], { hp: 10, max: 60 });
    const i2 = mkItem("i3", "Consume Test", TEXT);
    const b = setup([i2, berries()], { hp: 10, max: 60 });
    totals = [3];
    await offered(a, i1);
    totals = [5];
    await offered(b, i2);
    expect(a.store.healCounters["blood-berries"]).toHaveLength(3);
    expect(b.store.healCounters["blood-berries"]).toHaveLength(5);
  });
  it("a changed Blood Berries text, or a missing item, means counter 0 and no heal", async () => {
    const item = mkItem("i2", "Consume Test", TEXT);
    const changed = setup([item, mkItem("b1", "Blood Berries", "<p>different</p>")], { hp: 10, max: 60 });
    expect(await offered(changed, item)).toHaveLength(0);
    const missing = setup([mkItem("i4", "Consume Test", TEXT)], { hp: 10, max: 60 });
    expect(await offered(missing, missing.actor.items[0])).toHaveLength(0);
  });
  it("an unreadable counter reads as zero", async () => {
    const item = mkItem("i2", "Consume Test", TEXT);
    const w = setup([item, berries()], { hp: 10, max: 60 });
    w.actor.getFlag = () => { throw new Error("read"); };
    expect(await offered(w, item)).toHaveLength(0);
  });
  it("a use at full HP still spends a berry (the heal was performed)", async () => {
    const item = mkItem("i2", "Consume Test", TEXT);
    const w = setup([item, berries()], { hp: 60, max: 60 });
    totals = [4];
    await offered(w, item);
    totals = [20];
    expect(await use(w, item)).toMatchObject({ performed: true, healed: 0 });
    expect(w.store.healCounters["blood-berries"]).toHaveLength(3);
  });
});

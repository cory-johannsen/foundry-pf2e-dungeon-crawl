// #2151: berry clusters through the real offer (computeNpcSelfEntries -> ownStateHealBlocked) and execute (executeNpcSelfCandidate ->
// spendCounter) paths. The flag store is Foundry-faithful (an Array replaces wholesale); `game.time.worldTime` is the clock.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { setOwnStateTable } from "../scripts/npc-own-state.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { world, MODULE_ID } from "./helpers/own-state-world.mjs";

const DAY = 86400;
const TEXT = "<p>Heals the creature.</p>";
const BERRY_TEXT = "<p>Blood Berries: 1d6+3 clusters.</p>";
const mkItem = (id, name, text, extra = {}) => ({
  id, uuid: `Actor.a1.Item.${id}`, type: "action", name, slug: null,
  system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null, selfEffect: null, description: { value: text }, ...extra },
  toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
});
const BERRIES = {
  key: "own-state|consume-test", name: "Consume Test", descriptionHash: descriptionHash(TEXT), cost: 1, requirements: [{ type: "handFree" }],
  effect: { kind: "heal", formula: "2d8+10", spendsCounter: { key: "blood-berries", rollFormula: "1d6+3", lifetimeSeconds: DAY, sourceItem: { name: "Blood Berries", descriptionHash: descriptionHash(BERRY_TEXT) } } },
  parryTracked: false, reviewer: "test reviewer note", fixture: { name: "Consume Test", cost: 1, descriptionHash: descriptionHash(TEXT) },
};

let totals;
beforeEach(() => {
  installGlobals();
  setOwnStateTable([BERRIES]);
  totals = [];
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = totals.length ? totals.shift() : 7; return this; }
    async toMessage() {}
  };
  game.time.worldTime = 1000;
});
afterEach(() => { setOwnStateTable(null); vi.restoreAllMocks(); });

const berries = () => mkItem("b1", "Blood Berries", BERRY_TEXT, { actionType: { value: "passive" }, actions: { value: null } });
function bush(initial = undefined) {
  const item = mkItem("i2", "Consume Test", TEXT);
  const w = world({ items: [item, berries()], hp: 10, max: 60 });
  const store = initial === undefined ? {} : { healCounters: { "blood-berries": initial } };
  w.actor.getFlag = (m, k) => (m === MODULE_ID ? store[k] : undefined);
  w.actor.setFlag = vi.fn(async (m, k, v) => { foundrySetFlag(store, k, v); });
  w.store = store; w.item = item;
  return w;
}
const offered = async (w) => (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.itemId === w.item.id);
const use = (w) => executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "ownState", itemId: w.item.id, targetId: null });
const list = (w) => w.store.healCounters?.["blood-berries"];

describe("Consume Berries with clusters (#2151)", () => {
  it("the first offer rolls the clusters and stores their expiries", async () => {
    const w = bush();
    totals = [5];
    expect(await offered(w)).toHaveLength(1);
    expect(list(w)).toEqual(Array(5).fill(1000 + DAY));
  });
  it("uses the soonest-expiring live cluster and heals once", async () => {
    const w = bush([9000, 100, 5000]);
    game.time.worldTime = 200;
    totals = [20];
    expect(await offered(w)).toHaveLength(1);
    expect((await use(w)).performed).toBe(true);
    expect(list(w)).toEqual([9000]); // 100 had expired, 5000 (the soonest live) was eaten
  });
  it("once only expired clusters remain it is not offered and no heal is applied", async () => {
    const w = bush([100, 150]);
    game.time.worldTime = 200;
    expect(await offered(w)).toHaveLength(0);
    w.actor.applyDamage.mockClear();
    expect((await use(w)).performed).toBe(false);
    expect(w.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("the clusters age out with the world clock: offered a second before the day ends, not after", async () => {
    const w = bush();
    totals = [2];
    await offered(w);
    game.time.worldTime = 1000 + DAY - 1;
    expect(await offered(w)).toHaveLength(1);
    game.time.worldTime = 1000 + DAY;
    expect(await offered(w)).toHaveLength(0);
  });
  it("a bush holding the old integer keeps its count, and the clusters then expire a day after the first read", async () => {
    const w = bush(2);
    totals = [20];
    expect(await offered(w)).toHaveLength(1);
    expect(list(w)).toEqual([1000 + DAY, 1000 + DAY]);
    game.time.worldTime = 1500;
    totals = [20];
    expect((await use(w)).performed).toBe(true);
    expect(list(w)).toEqual([1000 + DAY]); // the expiry was not renewed by the later reads
  });
  it("an executed use on a never-migrated integer takes the entry's own lifetime", async () => {
    const short = { ...BERRIES, effect: { ...BERRIES.effect, spendsCounter: { ...BERRIES.effect.spendsCounter, lifetimeSeconds: 600 } } };
    setOwnStateTable([short]);
    const w = bush(2);
    totals = [20];
    expect((await use(w)).performed).toBe(true);
    expect(list(w)).toEqual([1600]);
  });
  it("with an integer 0 it is not offered", async () => {
    const w = bush(0);
    expect(await offered(w)).toHaveLength(0);
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { skipScratchRewards } from "../scripts/scratch-rewards.mjs";

// #3275: the scratch-scene "Rewards skipped" note counts what the real payout would pay when per-force loot lists exist (one shared planner, lootPlanFor).
// LIVE SHAPES: the Combat flags `loot` (the encounter-wide list) and `forces` (`forces.<id>.loot`, a normalized `{ items: [{ source, quantity }], coins, includeNpcGear }`),
// a combatant's force from its token flag `forceId` (force-hostility.mjs `forceIdOf`), a defeated list an Array of combatants, NPC gear `actor.toObject().items`.
// UNVERIFIED LIVE (plan Task 2 Step 1, the ops-verifier's read-only query): the stored `forces` flag shape of a zz combat and `forceIdOf` on a zz hostile.
const M = "pf2e-dungeon-crawl";
const weapon = { name: "Blade", type: "weapon", uuid: "Item.w" };
const rope = { name: "Rope", type: "equipment", uuid: "Item.r" };
const list = ({ items = [], coins = {}, gear = false } = {}) => ({ items: items.map((source) => ({ source, quantity: 1 })), coins, includeNpcGear: gear });
const T = (extra = {}) => ({ hostility: "players", hostileTo: [], retaliation: "force", ...extra });

let n = 0;
function foe(forceId, { defeated = true, gear = [{ type: "weapon" }, { type: "armor" }], level = 2 } = {}) {
  const id = `c${++n}`;
  const flags = forceId ? { [M]: { forceId } } : {};
  return {
    id, isDefeated: defeated, token: { id: `t${id}`, disposition: -1, flags, getFlag: (m, k) => flags[m]?.[k] },
    actor: { id: `a${id}`, type: "npc", system: { details: { level: { value: level } }, attributes: { hp: { value: defeated ? 0 : 10 } } }, toObject: () => ({ items: gear }) },
    getFlag: () => undefined,
  };
}
const combatOf = ({ flags = {}, combatants, encounterScene = true, dungeonSlot = null }) => ({
  combatants,
  scene: { id: "s1", name: "zz scratch", flags: { [M]: { noRewards: true } }, getFlag: (m, k) => (m === M ? (k === "noRewards" ? true : k === "encounterScene" ? (encounterScene ? { encounterId: "e" } : undefined) : undefined) : undefined) },
  getFlag: (m, k) => (m === M ? (k === "dungeonSlot" ? dungeonSlot : flags[k]) : undefined),
});
let posted;
const api = { partyLevel: async () => 3, postChatCard: vi.fn(async (c) => { posted = c.content; }) };
const run = async (combat) => {
  const defeated = combat.combatants.filter((c) => c.isDefeated);
  expect(await skipScratchRewards(combat, defeated, api)).toBe(true);
  return posted;
};
beforeEach(() => {
  posted = null;
  api.postChatCard.mockClear();
  globalThis.game = { i18n: { format: (k, d) => `${k}|${d.xp}|${d.items}|${d.coins ?? ""}` } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the preview honours per-force loot lists", () => {
  it("no lists and no gear: today's result, the XP and 0 items, under the original key", async () => {
    const cs = [foe(null, { gear: [] })];
    expect(await run(combatOf({ combatants: cs }))).toMatch(/^PF2EDC\.Dungeon\.RewardsSkipped\|\d+\|0\|$/);
  });
  it("a defeated force's list items plus its gear (its own checkbox on) are counted; the encounter-wide list's gear excludes the owned members", async () => {
    const owner = [foe("f1"), foe("f1")]; // 2 gear each
    const listless = foe(null); // 2 gear
    const forces = { f1: T({ loot: list({ items: [rope], gear: true }) }) };
    const text = await run(combatOf({ flags: { forces, loot: list({ items: [weapon], gear: true }) }, combatants: [...owner, listless] }));
    // f1: 1 list item + 4 gear; encounter-wide: 1 list item + the listless foe's 2 gear
    expect(text).toMatch(/\|8\|/);
  });
  it("a force whose own checkbox is off pays its list but not its members' gear", async () => {
    const forces = { f1: T({ loot: list({ items: [rope], gear: false }) }) };
    expect(await run(combatOf({ flags: { forces }, combatants: [foe("f1")] }))).toMatch(/\|1\|/);
  });
  it("a force with a survivor and an allied force add 0 (they do not pay in play)", async () => {
    const forces = { f1: T({ loot: list({ items: [rope] }) }), f2: T({ allied: true, flipped: {}, loot: list({ items: [rope] }) }) };
    const cs = [foe("f1"), foe("f1", { defeated: false }), foe("f2")];
    expect(await run(combatOf({ flags: { forces }, combatants: cs }))).toMatch(/\|0\|/);
  });
  it("coins are reported, never counted as items, summed across payouts, under the coins key", async () => {
    const forces = { f1: T({ loot: list({ coins: { gp: 2, sp: 4 } }) }) };
    const text = await run(combatOf({ flags: { forces, loot: list({ coins: { gp: 3 } }) }, combatants: [foe("f1"), foe(null, { gear: [] })] }));
    expect(text).toBe("PF2EDC.Dungeon.RewardsSkippedCoins|" + text.split("|")[1] + "|0|5 gp, 4 sp");
  });
  it("a dungeon-room combat on a non-encounter scene pays no lists: 0 items even with lists set", async () => {
    const forces = { f1: T({ loot: list({ items: [rope] }) }) };
    const text = await run(combatOf({ flags: { forces }, combatants: [foe("f1")], encounterScene: false, dungeonSlot: "slot-1" }));
    expect(text).toMatch(/^PF2EDC\.Dungeon\.RewardsSkipped\|\d+\|0\|$/);
  });
  it("XP is unaffected by lists: every defeated hostile against the party level", async () => {
    const a = await run(combatOf({ combatants: [foe("f1", { level: 3 }), foe(null, { level: 3 })] }));
    const b = await run(combatOf({ flags: { forces: { f1: T({ loot: list({ items: [rope] }) }) } }, combatants: [foe("f1", { level: 3 }), foe(null, { level: 3 })] }));
    expect(a.split("|")[1]).toBe(b.split("|")[1]);
    expect(Number(a.split("|")[1])).toBeGreaterThan(0);
  });
  it("a malformed forces flag does not throw and falls back to the encounter-wide path; a failing planner still pays nothing and logs", async () => {
    expect(await run(combatOf({ flags: { forces: "junk" }, combatants: [foe(null)] }))).toMatch(/\|2\|/);
    const broken = combatOf({ combatants: [foe(null)] });
    Object.defineProperty(broken, "combatants", { get() { throw new Error("boom"); } });
    expect(await skipScratchRewards(broken, [], api)).toBe(true);
    expect(console.error).toHaveBeenCalled();
  });
  it("posts exactly one note per call and not on a real scene", async () => {
    const cs = [foe(null)];
    await run(combatOf({ combatants: cs }));
    expect(api.postChatCard).toHaveBeenCalledTimes(1);
    const real = { ...combatOf({ combatants: cs }), scene: { id: "s2", getFlag: () => undefined, flags: {} } };
    expect(await skipScratchRewards(real, cs, api)).toBe(false);
    expect(api.postChatCard).toHaveBeenCalledTimes(1);
  });
});

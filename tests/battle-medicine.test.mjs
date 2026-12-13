import { readFileSync, existsSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  BATTLE_MEDICINE, BATTLE_MEDICINE_TABLE, IMMUNITY_EFFECT_UUID, IMMUNITY_SLUG, isBattleMedicine, hasHealersToolkit, dcForRank, healingFor, isImmuneToHealer,
  applyImmunity,
} from "../scripts/battle-medicine.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #2588 Task 1: the rules and the immunity. Fixtures start from the real pf2e 8.7.2 pack items (tests/fixtures/battle-medicine-real.json) and each
// branch runs against a plain shape (items an array, no itemTypes) and the live shape (actor.items a Foundry Collection, itemTypes the prepared
// per-type arrays, system.slug derived, equipped.carryType a string, a flags store on the item).
const MODULE = "pf2e-dungeon-crawl";
const REAL = JSON.parse(readFileSync(new URL("./fixtures/battle-medicine-real.json", import.meta.url), "utf8"));
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });

const feat = (text) => ({ id: "f1", name: "Battle Medicine", type: "feat", system: { ...structuredClone(REAL.feat.system), description: { value: text ?? REAL.feat.system.description.value } } });
const toolkit = (slug, carryType, over = {}) => ({
  id: `tk-${slug}-${carryType}`, name: "Healer's Toolkit", type: "equipment",
  system: { ...structuredClone(REAL.toolkit.system), slug, equipped: { carryType, handsHeld: carryType === "held" ? 1 : 0, invested: null }, ...over },
});
const effectItem = (healerId, { slug = IMMUNITY_SLUG, flagged = true } = {}) => ({
  id: `e-${healerId}-${slug}`, name: "Effect", type: "effect", system: { slug },
  flags: flagged ? { [MODULE]: { battleMedicine: { healerActorId: healerId } } } : {},
});
/** The same actor in both shapes. */
function actorOf(live, { items = [] } = {}) {
  const base = { id: "a1", name: "Griffith", createEmbeddedDocuments: vi.fn(async (_t, docs) => docs), deleteEmbeddedDocuments: vi.fn(async () => []) };
  if (!live) return { ...base, items };
  return { ...base, items: collection(items), itemTypes: { equipment: items.filter((i) => i.type === "equipment"), effect: items.filter((i) => i.type === "effect"), feat: items.filter((i) => i.type === "feat") } };
}

describe("the pinned feat", () => {
  it("recomputes the planned description hash from the real pack text", () => {
    expect(descriptionHash(REAL.feat.system.description.value)).toBe("0a50ad572830ee");
    expect(BATTLE_MEDICINE).toMatchObject({ name: "Battle Medicine", slug: "battle-medicine", descriptionHash: "0a50ad572830ee" });
  });
  it("accepts the real text and rejects a one-word change, another name or no item", () => {
    expect(isBattleMedicine(feat())).toBe(true);
    expect(isBattleMedicine(feat(REAL.feat.system.description.value.replace("1 day", "2 days")))).toBe(false);
    expect(isBattleMedicine({ ...feat(), name: "Battle Medic" })).toBe(false);
    expect(isBattleMedicine(null)).toBe(false);
  });
});

describe("dcForRank", () => {
  it("is 15/+0, 20/+10, 30/+30 and 40/+50 for ranks 1 to 4, and null for untrained or unreadable", () => {
    expect(dcForRank(1)).toEqual({ dc: 15, bonus: 0 });
    expect(dcForRank(2)).toEqual({ dc: 20, bonus: 10 });
    expect(dcForRank(3)).toEqual({ dc: 30, bonus: 30 });
    expect(dcForRank(4)).toEqual({ dc: 40, bonus: 50 });
    expect(dcForRank(0)).toBeNull();
    expect(dcForRank(5)).toBeNull();
    expect(dcForRank(undefined)).toBeNull();
  });
});

describe("healingFor", () => {
  it("2d8 on a success and 4d8 on a critical success, plus the rank bonus", () => {
    expect(healingFor("success", 0)).toEqual({ formula: "2d8", kind: "heal" });
    expect(healingFor("criticalSuccess", 0)).toEqual({ formula: "4d8", kind: "heal" });
    expect(healingFor("success", 10)).toEqual({ formula: "2d8+10", kind: "heal" });
    expect(healingFor("criticalSuccess", 30)).toEqual({ formula: "4d8+30", kind: "heal" });
    expect(healingFor("success", 50)).toEqual({ formula: "2d8+50", kind: "heal" });
  });
  it("Magic Hands swaps the dice for 2d10 and 4d10", () => {
    expect(healingFor("success", 10, { magicHands: true })).toEqual({ formula: "2d10+10", kind: "heal" });
    expect(healingFor("criticalSuccess", 0, { magicHands: true })).toEqual({ formula: "4d10", kind: "heal" });
  });
  it("a failure does nothing and a critical failure is 1d8 damage without the bonus", () => {
    expect(healingFor("failure", 10)).toEqual({ formula: null, kind: null });
    expect(healingFor("criticalFailure", 30)).toEqual({ formula: "1d8", kind: "damage" });
    expect(healingFor("criticalFailure", 0, { magicHands: true })).toEqual({ formula: "1d8", kind: "damage" });
    expect(healingFor("nonsense", 0)).toEqual({ formula: null, kind: null });
  });
});

describe("BATTLE_MEDICINE_TABLE against the system's Treat Wounds macro", () => {
  const SYSTEM_MJS = process.env.PF2E_SYSTEM_MJS ?? "/srv/foundry/data/Data/systems/pf2e/pf2e.mjs";
  const read = (macro) => ({
    ladder: Object.fromEntries([...macro.ladder.matchAll(/\[`(\w+)`, (\d+)\]/g)].map((m) => [m[1], Number(m[2])])),
    bonus: Object.fromEntries([...macro.bonus.matchAll(/(\w+): (\d+)/g)].map((m) => [m[1], Number(m[2])])),
    dice: Object.fromEntries([...macro.dice.matchAll(/case `(\w+)`: return (?:o \? `(\d+d\d+)\$\{c\}` : )?`(\d+d\d+)(?:\$\{c\})?`/g)].map((m) => [m[1], { magicHands: m[2] ?? null, plain: m[3] }])),
  });
  const pin = (macro) => {
    const { ladder, bonus, dice } = read(macro);
    for (const [rank, name] of [[1, "trained"], [2, "expert"], [3, "master"], [4, "legendary"]]) {
      expect(BATTLE_MEDICINE_TABLE.ranks[rank]).toEqual({ name, dc: ladder[name], bonus: bonus[name] });
    }
    expect(BATTLE_MEDICINE_TABLE.dice).toEqual({ success: dice.success.plain, criticalSuccess: dice.criticalSuccess.plain, criticalFailure: dice.criticalFailure.plain });
    expect(BATTLE_MEDICINE_TABLE.magicHandsDice).toEqual({ success: dice.success.magicHands, criticalSuccess: dice.criticalSuccess.magicHands });
  };
  it("matches the constants recorded from pf2e.mjs in the fixture", () => pin(REAL._macro));
  it.skipIf(!existsSync(SYSTEM_MJS))("matches the constants in the installed system's pf2e.mjs", () => {
    const src = readFileSync(SYSTEM_MJS, "utf8");
    const cut = (a, b) => { const i = src.indexOf(a); return src.slice(i, src.indexOf(b, i) + b.length); };
    pin({
      ladder: cut("ya = /* @__PURE__ */ new Map([", "]),"), bonus: cut("am = {", "};"),
      dice: cut("switch (i) {\n\t\t\tcase `criticalSuccess`: return o", "default: return null;"),
    });
  });
});

describe.each([["plain", false], ["live", true]])("hasHealersToolkit (%s shapes)", (_n, live) => {
  const has = (items) => hasHealersToolkit(actorOf(live, { items }));
  it("is true for a held or worn toolkit, either slug", () => {
    expect(has([toolkit("healers-toolkit", "held")])).toBe(true);
    expect(has([toolkit("healers-toolkit", "worn")])).toBe(true);
    expect(has([toolkit("healers-toolkit-expanded", "held")])).toBe(true);
    expect(has([toolkit("healers-toolkit-expanded", "worn")])).toBe(true);
  });
  it("is false for a stowed toolkit, another item or none", () => {
    expect(has([toolkit("healers-toolkit", "stowed")])).toBe(false);
    expect(has([toolkit("thieves-toolkit", "held")])).toBe(false);
    expect(has([])).toBe(false);
    expect(hasHealersToolkit(null)).toBe(false);
  });
});

describe.each([["plain", false], ["live", true]])("isImmuneToHealer (%s shapes)", (_n, live) => {
  const immune = (items, healer = "h1") => isImmuneToHealer(actorOf(live, { items }), healer);
  it("is true only for an immunity effect flagged with that healer", () => {
    expect(immune([effectItem("h1")])).toBe(true);
    expect(immune([effectItem("h2")])).toBe(false);
    expect(immune([effectItem("h1"), effectItem("h2")], "h2")).toBe(true);
  });
  it("Treat Wounds immunity never counts, nor does an unflagged or other effect", () => {
    expect(immune([effectItem("h1", { slug: "effect-treat-wounds-immunity" })])).toBe(false);
    expect(immune([effectItem("h1", { flagged: false })])).toBe(false);
    expect(immune([{ ...effectItem("h1"), type: "feat" }])).toBe(false);
    expect(immune([])).toBe(false);
  });
});

describe.each([["plain", false], ["live", true]])("applyImmunity (%s shapes)", (_n, live) => {
  const healer = { id: "h1", name: "Griffith" };
  const deps = () => ({ fromUuid: vi.fn(async (uuid) => (uuid === IMMUNITY_EFFECT_UUID ? { toObject: () => structuredClone({ ...REAL.effect, system: { ...REAL.effect.system, slug: IMMUNITY_SLUG } }) } : null)) });
  it("puts the pack effect on the target once, flagged with the healer", async () => {
    const target = actorOf(live, { items: [] });
    const res = await applyImmunity(target, healer, deps());
    expect(res).toEqual({ applied: true });
    expect(target.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [type, [src]] = target.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe("Item");
    expect(src.system.slug).toBe(IMMUNITY_SLUG);
    expect(src.system.duration).toMatchObject({ unit: "days", value: 1 });
    expect(src.flags[MODULE].battleMedicine).toEqual({ healerActorId: "h1" });
    expect(src.system.slug).not.toMatch(/treat-wounds/);
    expect(src._id).toBeUndefined();
  });
  it("does not add a second one for the same healer, but does for another healer", async () => {
    const target = actorOf(live, { items: [effectItem("h1")] });
    expect(await applyImmunity(target, healer, deps())).toEqual({ applied: false, reason: "already-immune" });
    expect(target.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(await applyImmunity(target, { id: "h2", name: "Threepwood" }, deps())).toEqual({ applied: true });
  });
  it("is not blocked by Treat Wounds immunity and never adds it", async () => {
    const target = actorOf(live, { items: [effectItem("h1", { slug: "effect-treat-wounds-immunity" })] });
    expect(await applyImmunity(target, healer, deps())).toEqual({ applied: true });
    const [, [src]] = target.createEmbeddedDocuments.mock.calls[0];
    expect(src.system.slug).toBe(IMMUNITY_SLUG);
  });
  it("falls back to a hand-built 1-day effect when the pack uuid will not resolve", async () => {
    const target = actorOf(live, { items: [] });
    expect(await applyImmunity(target, healer, { fromUuid: async () => null })).toEqual({ applied: true });
    const [, [src]] = target.createEmbeddedDocuments.mock.calls[0];
    expect(src).toMatchObject({ type: "effect", name: expect.stringContaining("Battle Medicine Immunity"), system: { slug: IMMUNITY_SLUG, duration: { unit: "days", value: 1 }, rules: [] } });
    expect(src.flags[MODULE].battleMedicine).toEqual({ healerActorId: "h1" });
  });
  it("reports a write failure instead of throwing", async () => {
    const target = actorOf(live, { items: [] });
    target.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await applyImmunity(target, healer, deps())).toEqual({ applied: false, reason: "error" });
  });
});

import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import { validateNaturalInvisibilityTable, naturalInvisibilityEntry, grantNaturalInvisibility, revealForFrighten, restoreInvisibility, restoreAtTurnStart, clearAtCombatEnd, registerNaturalInvisibilityHooks, setNaturalInvisibilityTable } from "../scripts/natural-invisibility.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2874 Tasks 2-3: the reviewed Natural Invisibility table (pinned by hash to the real pf2e 8.7.2 text), the grant at combat entry, the
// reveal on Frighten and the restore at the poltergeist's next turn. Actors are stubs with real condition and flag bookkeeping.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/natural-invisibility-items.json");
const FRIGHTEN = load("tests/fixtures/poltergeist-frighten-items.json");
const { entries, problems } = validateNaturalInvisibilityTable(load("data/npc-natural-invisibility.json"));
const M = "pf2e-dungeon-crawl";

// #3328: the condition item the pack ships on Poltergeist, Pathfinder Sentinel and Erissa (live shape: an embedded condition item).
const SHIPPED_INVISIBLE = { _id: "cEtedKLuFRVTGjvK", name: "Invisible", type: "condition", system: { slug: "invisible" }, _stats: { compendiumSource: "Compendium.pf2e.conditionitems.Item.zJxUflt9np0q4yML" } };

// `shipped` embeds the pack's condition item (its removal drops the condition); `unlinked` models a token actor (a plain object either way).
function actor({ invisible = false, withPassive = true, shipped = false, unlinked = false } = {}) {
  const flags = {};
  const a = {
    conditions: new Set(invisible || shipped ? ["invisible"] : []),
    items: [...(withPassive ? [structuredClone(REAL.naturalInvisibility)] : []), ...(shipped ? [structuredClone(SHIPPED_INVISIBLE)] : [])],
    isToken: unlinked,
    hasCondition: (s) => a.conditions.has(s),
    increaseCondition: async (s) => { a.conditions.add(s); },
    decreaseCondition: async (s, o) => { if (o?.forceRemove) { a.conditions.delete(s); a.items = a.items.filter((i) => i.system?.slug !== s); } },
    getFlag: (m, k) => flags[`${m}.${k}`],
    setFlag: async (m, k, v) => { flags[`${m}.${k}`] = structuredClone(v); },
    unsetFlag: async (m, k) => { delete flags[`${m}.${k}`]; },
    flags,
  };
  return a;
}
const combatant = (a, over = {}) => ({ id: "poltergeist", name: "Poltergeist", actor: a, isDefeated: false, ...over });
const frighten = () => structuredClone(FRIGHTEN.Poltergeist);
beforeEach(() => setNaturalInvisibilityTable(entries));

describe("the table", () => {
  it("validates, pins the real passive text and names the six carriers and the four Frighten texts", () => {
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ descriptionHash: "18369608a8a039", frightenHashes: ["00beca5b0e1072", "04ef373f2f8b4e", "10390c5045d674", "17afd51d7381ae"] });
    expect(entries[0].heldBy).toEqual(["Pathfinder Sentinel", "Saggorak Poltergeist", "Erissa", "Poltergeist", "Poltergeist (Holy Hand)", "Watchtower Poltergeist"]);
    expect(REAL.naturalInvisibility.system.rules).toEqual([]);
  });
  it("a changed text, another creature's Natural Invisibility or another item name does not match", () => {
    const edit = (f) => { const a = actor(); f(a.items[0]); return naturalInvisibilityEntry(a); };
    expect(naturalInvisibilityEntry(actor())).toBe(entries[0]);
    expect(edit((i) => { i.system.description.value = i.system.description.value.replace("naturally", "sometimes"); })).toBeNull();
    expect(edit((i) => { i.system.description.value = "<p>A veldenar is naturally Invisible.</p>"; })).toBeNull();
    expect(edit((i) => { i.name = "Natural Camouflage"; })).toBeNull();
    expect(naturalInvisibilityEntry(actor({ withPassive: false }))).toBeNull();
  });
  it("rejects a bad entry", () => {
    const e = structuredClone(entries[0]);
    delete e.frightenHashes;
    expect(validateNaturalInvisibilityTable({ entries: [e] }).problems.join()).toMatch(/frightenHashes/);
  });
});

describe("grantNaturalInvisibility", () => {
  it("adds Invisible and records that the module did", async () => {
    const a = actor();
    expect(await grantNaturalInvisibility(a, { id: "c1" })).toEqual({ added: true });
    expect(a.conditions.has("invisible")).toBe(true);
    expect(a.getFlag(M, "naturalInvisibility")).toEqual({ addedByModule: true, combatId: "c1" });
  });
  it.each([["world actor", false], ["unlinked token actor", true]])("#3328 adopts the shipped Invisible item on a %s, adding nothing", async (_n, unlinked) => {
    const a = actor({ shipped: true, unlinked });
    let added = 0;
    a.increaseCondition = async () => { added += 1; };
    expect(await grantNaturalInvisibility(a, { id: "c1" })).toEqual({ added: false, adopted: true });
    expect(added).toBe(0);
    expect(a.getFlag(M, "naturalInvisibility")).toEqual({ addedByModule: false, adopted: true, combatId: "c1" });
  });
  it("#3328 adopts a plain Invisible (no item shape) on a listed creature too", async () => {
    const a = actor({ invisible: true });
    expect(await grantNaturalInvisibility(a, { id: "c1" })).toEqual({ added: false, adopted: true });
    expect(a.getFlag(M, "naturalInvisibility")).toEqual({ addedByModule: false, adopted: true, combatId: "c1" });
  });
  it("#3328 a creature that is not listed but is Invisible is never flagged, adopted or revealed", async () => {
    const a = actor({ withPassive: false, shipped: true });
    expect(await grantNaturalInvisibility(a, { id: "c1" })).toEqual({ added: false, reason: "notListed" });
    expect(a.getFlag(M, "naturalInvisibility")).toBeUndefined();
    expect(await revealForFrighten({ round: 1 }, combatant(a), frighten(), entries)).toBeNull();
    expect(a.conditions.has("invisible")).toBe(true);
  });
  it("#3328 a changed Natural Invisibility text adopts nothing", async () => {
    const a = actor({ shipped: true });
    a.items[0].system.description.value = a.items[0].system.description.value.replace("naturally", "sometimes");
    expect(await grantNaturalInvisibility(a, { id: "c1" })).toEqual({ added: false, reason: "notListed" });
    expect(a.getFlag(M, "naturalInvisibility")).toBeUndefined();
  });
  it("#3328 a creature with a frightenRevealed record is not adopted again", async () => {
    const a = actor({ shipped: true });
    await a.setFlag(M, "frightenRevealed", { combatantId: "poltergeist", round: 1 });
    expect(await grantNaturalInvisibility(a, { id: "c2" })).toEqual({ added: false, reason: "revealed" });
    expect(a.getFlag(M, "naturalInvisibility")).toBeUndefined();
  });
  it("#3328 a creature already flagged addedByModule and Invisible keeps its flag", async () => {
    const a = actor({ invisible: true });
    await a.setFlag(M, "naturalInvisibility", { addedByModule: true, combatId: "c0" });
    expect(await grantNaturalInvisibility(a, { id: "c1" })).toEqual({ added: false, reason: "alreadyInvisible" });
    expect(a.getFlag(M, "naturalInvisibility")).toEqual({ addedByModule: true, combatId: "c0" });
  });
  it("a creature without the reviewed passive gets nothing", async () => {
    const a = actor({ withPassive: false });
    expect(await grantNaturalInvisibility(a, { id: "c1" })).toEqual({ added: false, reason: "notListed" });
    expect(a.conditions.size).toBe(0);
  });
  it("never throws", async () => {
    const a = actor();
    a.increaseCondition = async () => { throw new Error("no"); };
    expect(await grantNaturalInvisibility(a, { id: "c1" })).toEqual({ added: false, reason: "error" });
  });
});

describe("revealForFrighten", () => {
  const joined = async () => { const a = actor(); await grantNaturalInvisibility(a, { id: "c1" }); return a; };
  it("removes the module's Invisible, records the reveal and says the poltergeist appears", async () => {
    const a = await joined();
    const line = await revealForFrighten({ round: 2 }, combatant(a), frighten(), entries);
    expect(line).toMatch(/Poltergeist appears/);
    expect(a.conditions.has("invisible")).toBe(false);
    expect(a.getFlag(M, "frightenRevealed")).toEqual({ combatantId: "poltergeist", round: 2 });
  });
  it("another ability, or a Frighten text not in the table, reveals nothing", async () => {
    const a = await joined();
    const other = frighten();
    other.system.description.value = other.system.description.value.replace("30 feet", "40 feet");
    expect(await revealForFrighten({ round: 1 }, combatant(a), other, entries)).toBeNull();
    expect(await revealForFrighten({ round: 1 }, combatant(a), { name: "Slam", system: { description: { value: "<p>x</p>" } } }, entries)).toBeNull();
    expect(a.conditions.has("invisible")).toBe(true);
  });
  it.each([["world actor", false], ["unlinked token actor", true]])("#3328 Frighten reveals an adopted shipped Invisible on a %s and the next turn restores it", async (_n, unlinked) => {
    const a = actor({ shipped: true, unlinked });
    await grantNaturalInvisibility(a, { id: "c1" });
    const line = await revealForFrighten({ round: 2 }, combatant(a), frighten(), entries);
    expect(line).toMatch(/Poltergeist appears/);
    expect(a.conditions.has("invisible")).toBe(false);
    expect(a.items.some((i) => i.system?.slug === "invisible")).toBe(false);
    expect(a.getFlag(M, "frightenRevealed")).toEqual({ combatantId: "poltergeist", round: 2 });
    expect(await restoreAtTurnStart({ round: 3, combatant: combatant(a) })).toMatch(/fades from sight/);
    expect(a.conditions.has("invisible")).toBe(true);
    expect(a.getFlag(M, "frightenRevealed")).toBeUndefined();
  });
  it("#3328 a defeated adopted creature: the record clears and nothing is added", async () => {
    const a = actor({ shipped: true });
    await grantNaturalInvisibility(a, { id: "c1" });
    await revealForFrighten({ round: 1 }, combatant(a), frighten(), entries);
    expect(await restoreInvisibility(combatant(a, { isDefeated: true }))).toBeNull();
    expect(a.conditions.has("invisible")).toBe(false);
    expect(a.getFlag(M, "frightenRevealed")).toBeUndefined();
  });
  it("never removes an Invisible the module did not add", async () => {
    const a = actor({ invisible: true });
    expect(await revealForFrighten({ round: 1 }, combatant(a), frighten(), entries)).toBeNull();
    expect(a.conditions.has("invisible")).toBe(true);
    expect(a.getFlag(M, "frightenRevealed")).toBeUndefined();
  });
  it("loads the shipped table itself when none is passed", async () => {
    setNaturalInvisibilityTable(null);
    globalThis.fetch = async () => ({ ok: true, json: async () => load("data/npc-natural-invisibility.json") });
    try {
      const a = await joinedWithTable();
      expect(await revealForFrighten({ round: 1 }, combatant(a), frighten())).toMatch(/appears/);
    } finally { delete globalThis.fetch; }
    async function joinedWithTable() { const x = actor(); x.flags["pf2e-dungeon-crawl.naturalInvisibility"] = { addedByModule: true }; x.conditions.add("invisible"); return x; }
  });
});

describe("the restore", () => {
  const revealed = async (round = 1) => { const a = actor(); await grantNaturalInvisibility(a, { id: "c1" }); await revealForFrighten({ round }, combatant(a), frighten(), entries); return a; };
  it("the start of the poltergeist's next turn makes it Invisible again and clears the record", async () => {
    const a = await revealed(1);
    const line = await restoreAtTurnStart({ round: 2, combatant: combatant(a) });
    expect(line).toMatch(/fades from sight/);
    expect(a.conditions.has("invisible")).toBe(true);
    expect(a.getFlag(M, "frightenRevealed")).toBeUndefined();
  });
  it("the same round does not restore, and another combatant's turn does nothing", async () => {
    const a = await revealed(3);
    expect(await restoreAtTurnStart({ round: 3, combatant: combatant(a) })).toBeNull();
    expect(a.conditions.has("invisible")).toBe(false);
    expect(await restoreAtTurnStart({ round: 4, combatant: combatant(actor()) })).toBeNull();
  });
  it("a defeated poltergeist gets nothing, and the record is cleared", async () => {
    const a = await revealed(1);
    expect(await restoreInvisibility(combatant(a, { isDefeated: true }))).toBeNull();
    expect(a.conditions.has("invisible")).toBe(false);
    expect(a.getFlag(M, "frightenRevealed")).toBeUndefined();
  });
  it("adds nothing when something else made it Invisible meanwhile", async () => {
    const a = await revealed(1);
    a.conditions.add("invisible");
    expect(await restoreInvisibility(combatant(a))).toBeNull();
    expect(a.getFlag(M, "frightenRevealed")).toBeUndefined();
  });
  it("combat end restores every revealed poltergeist", async () => {
    const a = await revealed(1);
    const b = actor();
    expect(await clearAtCombatEnd({ combatants: [combatant(a), combatant(b, { id: "x" })] })).toBe(1);
    expect(a.conditions.has("invisible")).toBe(true);
  });
});

describe("the hooks", () => {
  const fake = () => { const on = {}; return { on, hooks: { on: (n, f) => { on[n] = f; } } }; };
  it("createCombatant grants, updateCombat restores on a turn change only, deleteCombat clears, all on the active GM only", async () => {
    const gm = fake();
    registerNaturalInvisibilityHooks(gm.hooks, { isGm: () => true });
    const a = actor();
    await gm.on.createCombatant({ actor: a, parent: { id: "c1" } });
    expect(a.conditions.has("invisible")).toBe(true);
    await revealForFrighten({ round: 1 }, combatant(a), frighten(), entries);
    const combat = { round: 2, combatant: combatant(a), combatants: [combatant(a)] };
    await gm.on.updateCombat(combat, { hp: 1 });
    expect(a.conditions.has("invisible")).toBe(false);
    await gm.on.updateCombat(combat, { turn: 1 });
    expect(a.conditions.has("invisible")).toBe(true);
    await revealForFrighten({ round: 2 }, combatant(a), frighten(), entries);
    await gm.on.deleteCombat(combat);
    expect(a.conditions.has("invisible")).toBe(true);
    const notGm = fake();
    registerNaturalInvisibilityHooks(notGm.hooks, { isGm: () => false });
    const b = actor();
    await notGm.on.createCombatant({ actor: b, parent: { id: "c1" } });
    expect(b.conditions.size).toBe(0);
  });
  it("module.mjs registers them through safeRegister and dungeon-combat.mjs calls revealForFrighten after an override ability", () => {
    expect(readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8")).toMatch(/safeRegister\("registerNaturalInvisibilityHooks", \(\) => registerNaturalInvisibilityHooks\(Hooks\)\)/);
    expect(readCombatSource()).toMatch(/descriptor\.family === "override"\) \{ const appears = await revealForFrighten\(combat, combatant, item\)/);
  });
});

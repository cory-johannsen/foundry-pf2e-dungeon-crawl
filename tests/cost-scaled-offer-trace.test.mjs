import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { costScaledAreaSaveEntries, resetCostScaledTrace } from "../scripts/mandible-frenzy.mjs";
import { validateCostScaledTable, setCostScaledTable } from "../scripts/npc-cost-scaled-area-save.mjs";
import { buildNpcSelfVocabulary } from "../scripts/agent-candidates.mjs";

// #3840 (live 577): a scratch Dancing Night Parade on its own turn was offered Seiya! Soiya! but not Wasshoi! Wasshoi!. These traces name the exit
// (one console.info per item and exit); the behaviour is unchanged.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const WASSHOI = load("tests/fixtures/dancing-night-parade-wasshoi.json");
const TABLE = validateCostScaledTable(load("data/npc-cost-scaled-area-saves.json")).entries;
let info;
beforeEach(() => { setCostScaledTable(TABLE); resetCostScaledTrace(); info = vi.spyOn(console, "info").mockImplementation(() => {}); });
afterEach(() => { setCostScaledTable(null); info.mockRestore(); });
const lines = () => info.mock.calls.map((c) => String(c[0]));

const item = (over = {}) => ({ ...structuredClone(WASSHOI.item), id: "it1", ...over });
const combatantOf = (actorName) => ({ id: "cb1", name: actorName, token: { x: 0, y: 0, width: 4, height: 4 }, actor: { name: actorName, type: "npc", getFlag: () => undefined, system: { traits: { value: ["troop"] } } } });
const combat = (extra = []) => ({ round: 2, scene: { grid: { size: 100, distance: 5 } }, combatants: extra });
const deps = { opponents: () => [], lineOfSight: () => true };

describe("the cost-scaled offer says why it offered nothing", () => {
  it("an actor whose name is not in heldBy (an unlinked token's actor carries the TOKEN's name): null, one line with the held names and both hashes", async () => {
    const it1 = item();
    const r = await costScaledAreaSaveEntries(combat(), combatantOf("zz Parade"), it1, 3, deps);
    await costScaledAreaSaveEntries(combat(), combatantOf("zz Parade"), it1, 3, deps);
    expect(r).toBeNull();
    const hit = lines().filter((l) => l.includes("#3840: no offer"));
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatch(/Wasshoi! Wasshoi! on zz Parade is not matched: the row is held by \["Dancing Night Parade"\].*hash 029c072771eb6c; the live text hashes to 029c072771eb6c/);
  });
  it("a changed text names the live hash", async () => {
    const it1 = item();
    it1.system.description.value = it1.system.description.value.replace("10 feet", "15 feet");
    await costScaledAreaSaveEntries(combat(), combatantOf("Dancing Night Parade"), it1, 3, deps);
    expect(lines().join("\n")).toMatch(/the live text hashes to (?!029c072771eb6c)[0-9a-f]{14}/);
  });
  it("a spent use, no affordable cost, and no enemy in the emanation are each named, once", async () => {
    const spent = item({ id: "sp" });
    spent.system.frequency = { max: 1, per: "round", value: 0 };
    expect(await costScaledAreaSaveEntries(combat(), combatantOf("Dancing Night Parade"), spent, 3, deps)).toEqual([]);
    const ok = item({ id: "ok" });
    ok.system.frequency = { max: 1, per: "round", value: 1 };
    expect(await costScaledAreaSaveEntries(combat(), combatantOf("Dancing Night Parade"), ok, 0, deps)).toEqual([]);
    const c = combatantOf("Dancing Night Parade");
    expect(await costScaledAreaSaveEntries(combat([c]), c, ok, 3, deps)).toEqual([]);
    const out = lines().join("\n");
    expect(out).toMatch(/the use is spent \(frequency \{"max":1,"per":"round","value":0\}\)/);
    expect(out).toMatch(/no cost row is affordable or it was used this round \(actions remaining 0, round 2/);
    expect(out).toMatch(/no enemy in the 5-foot emanation with a clear line \(opponents none\)/);
  });
  it("an item that is not in the table leaves no line", async () => {
    await costScaledAreaSaveEntries(combat(), combatantOf("Dancing Night Parade"), { id: "x", name: "Something Else", system: { description: { value: "<p>x</p>" } } }, 3, deps);
    expect(lines()).toEqual([]);
  });
});

describe("the offer and the received list are traced too", () => {
  it("an offer says how many rows and enemies; the vocabulary lists what it received, once per distinct list", async () => {
    const c = combatantOf("Dancing Night Parade");
    const foe = { id: "foe", name: "Goblin", isDefeated: false, actor: { id: "fa" }, token: { id: "tf", x: 0, y: 200, width: 1, height: 1 } };
    const it1 = item({ id: "of" });
    it1.system.frequency = { max: 1, per: "round", value: 1 };
    const withFoe = { opponents: () => [foe], lineOfSight: () => true };
    const out = await costScaledAreaSaveEntries(combat([c, foe]), c, it1, 3, withFoe);
    expect(out).toHaveLength(3);
    expect(lines().join("\n")).toMatch(/#3840: offered: Wasshoi! Wasshoi! of Dancing Night Parade: 3 cost row\(s\) with 3 action\(s\) remaining, 1 enemy\(ies\) in the emanation \(foe\)/);
    const entries = [{ family: "costScaledAreaSave", itemId: "a", slug: "w", name: "Wasshoi! Wasshoi!", cost: 1, traits: [], summary: "s", tier: 2 }];
    buildNpcSelfVocabulary({ npcSelfEntries: entries });
    buildNpcSelfVocabulary({ npcSelfEntries: entries });
    expect(lines().filter((l) => l.includes("the self vocabulary received 1 entries: Wasshoi! Wasshoi!|costScaledAreaSave|1"))).toHaveLength(1);
  });
});

describe("the self vocabulary cap names what it cut", () => {
  const entry = (n, i) => ({ family: "costScaledAreaSave", itemId: `i${i}`, slug: `s${i}`, name: n, cost: 1, traits: [], summary: n, tier: 2 });
  it("ten entries with a cap of 8: one line naming the two dropped, once for the same cut", () => {
    const entries = Array.from({ length: 10 }, (_v, i) => entry(`Ability ${i}`, i));
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: entries });
    buildNpcSelfVocabulary({ npcSelfEntries: entries });
    expect(vocab).toHaveLength(8);
    const hit = lines().filter((l) => l.includes("self vocabulary cap"));
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatch(/dropped: Ability 8 \(1a\), Ability 9 \(1a\)/);
  });
  it("under the cap leaves no cap line", () => {
    buildNpcSelfVocabulary({ npcSelfEntries: [entry("A", 1), entry("B", 2)] });
    expect(lines().filter((l) => l.includes("cap"))).toEqual([]);
  });
});

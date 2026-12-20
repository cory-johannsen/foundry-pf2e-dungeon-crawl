import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSaveAbility, npcAbilityExcludesTarget } from "../scripts/npc-ability-parse.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";

// #1613 batch 1: the owner-approved rows (comment on #1613, "Owner approval of the batch 1 entries"). The items are
// the real pf2e 8.7.2 NPC actions (tests/fixtures/npc-save-overrides-batch1-slice.json, every carrier of each text).
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/npc-save-overrides-batch1-slice.json", import.meta.url), "utf8")).entries;
const SHIPPED = JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8"));
const { entries: ALL_ROWS, problems } = validateSaveOverridesTable(SHIPPED);
// #2390 adds rows to the same table; this file pins batch 1's own seven.
const TABLE = ALL_ROWS.filter((e) => e.approvedBy.endsWith("#issuecomment-7661033276"));
const byHash = (h) => SLICE.find((e) => e.descriptionHash === h);
const itemOf = (h) => structuredClone(byHash(h).item);
const parse = (h, items = []) => parseSaveAbility(itemOf(h), { siblings: items });
const conds = (d) => d.conditions.map((c) => [c.slug, c.value, c.durationSeconds]);

const MANE = "1f242daad880bb", DERG = "0c65360b1386db", DIRGE = "0e271b346bdfe1", HELLCAT = "077757aab3db45", GREATER = "1b74e4972369cd";
const MEL_A = "016918cb30401c", MEL_B = "05b0850188fe25", MEL_C = "1a7e6566b7e94c", LAUGH = "0eb60f756183f9", SLEEP = "175bec3d0b2d1a";
const BMUSK = "09e8526b6c0f92", MUSK = "1edf67a94e331d", SHRIKE = "08d3867ada3ba1", VROCK = "14c00c9731c628", BUZZ = "01963a4ce20344", PULSE = "14105d754eefee";
const SHIPPING = [HELLCAT, GREATER, SLEEP, BMUSK, MUSK, SHRIKE, DIRGE]; // #2449: Funereal Dirge joined
// #2447: Blinding Mane left this list too (targetNextTurnStart).
// #2450: the Korred's Otherworldly Laugh and the Vrock's Stunning Screech left this list (reviewed burst rows).
// #2448: Melody On The Wind, Melodic Squall, Torturous Buzz and Light Pulse left this list (rolled durations).
// #2885: Derghodaemon's Stare (DERG, no stated range) now ships as its own row (tests/derghodaemon-stare.test.mjs); nothing is deferred.

beforeEach(() => setSaveOverridesTable(ALL_ROWS));
afterEach(() => setSaveOverridesTable([]));

describe("the shipped batch 1 table (#1613)", () => {
  it("validates and holds exactly the seven rows whose needs the pipeline supports", () => {
    expect(problems).toEqual([]);
    expect(TABLE.map((e) => e.descriptionHash).sort()).toEqual([...SHIPPING].sort());
    for (const e of TABLE) expect(e.approvedBy).toBe("https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/issues/1613#issuecomment-7661033276");
  });
  it("each entry's hash is the hash of the real item text, and its fixture says so", () => {
    for (const e of TABLE) {
      const slice = byHash(e.descriptionHash);
      expect(slice, e.name).toBeTruthy();
      expect(descriptionHash(slice.item.system.description.value)).toBe(e.descriptionHash);
      expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
      expect(e.name).toBe(slice.name);
    }
  });
});

describe("Menacing Growl (hellcat and greater hellcat)", () => {
  it.each([[HELLCAT, 25], [GREATER, 37]])("%s: degrees as written, DC from the item", (h, dc) => {
    const d = parse(h);
    expect(d).toMatchObject({ mode: "auto", family: "override", save: "will", dc });
    expect(d.degrees.criticalSuccess).toMatchObject({ none: true, immuneSeconds: 86400, conditions: [] });
    expect(conds(d.degrees.success)).toEqual([["frightened", 1, null]]);
    expect(conds(d.degrees.failure)).toEqual([["frightened", 2, null]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["frightened", 4, null]]);
    expect(d.rechargeFormula).toBe("1d4");
    expect(d.shape).toEqual({ areaType: "burst", distanceFeet: 15, rangeFeet: 30 });
  });
  it("spares fiends", () => {
    const d = parse(HELLCAT);
    expect(npcAbilityExcludesTarget(d, { traits: new Set(["fiend"]) })).toBe(true);
    expect(npcAbilityExcludesTarget(d, { traits: new Set(["human"]) })).toBe(false);
  });
});

describe("Sleep Gas (verdurous ooze)", () => {
  it("degrees as written: Stupefied 1 for a round, Unconscious for up to a minute or an hour, immunity on a critical success", () => {
    const d = parse(SLEEP);
    expect(d).toMatchObject({ mode: "auto", family: "override", save: "will", dc: 24 });
    expect(d.degrees.criticalSuccess).toMatchObject({ none: true, immuneSeconds: 86400 });
    expect(conds(d.degrees.success)).toEqual([["stupefied", 1, 6]]);
    expect(conds(d.degrees.failure)).toEqual([["unconscious", null, 60]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["unconscious", null, 3600]]);
    expect(d.shape).toEqual({ areaType: "emanation", distanceFeet: 20 });
  });
  it("affects living creatures only", () => {
    const d = parse(SLEEP);
    expect(npcAbilityExcludesTarget(d, { traits: new Set(["undead"]) })).toBe(true);
    expect(npcAbilityExcludesTarget(d, { traits: new Set(["human"]) })).toBe(false);
  });
});

describe("Spray Musk and Spray Blinding Musk", () => {
  const stealth = { type: "untyped", value: -2, selectors: ["stealth"], durationSeconds: 86400 };
  it("Spray Musk (skunk): Sickened 1 / 2, and on a critical failure Sickened 2 with -2 to Stealth for 24 hours", () => {
    const d = parse(MUSK);
    expect(d).toMatchObject({ mode: "auto", family: "override", save: "fortitude", dc: 16 });
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(conds(d.degrees.success)).toEqual([["sickened", 1, null]]);
    expect(conds(d.degrees.failure)).toEqual([["sickened", 2, null]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["sickened", 2, null]]);
    expect(d.degrees.criticalFailure.penalties).toEqual([stealth]);
    expect(d.degrees.criticalFailure.gmNote).toMatch(/scrubbing|neutralized/);
    expect(d.shape).toEqual({ areaType: "line", distanceFeet: 10 });
  });
  it("Spray Blinding Musk (giant skunk): Sickened 1 / 3, and Blinded for a round, Sickened 3 and the Stealth penalty on a critical failure", () => {
    const d = parse(BMUSK);
    expect(d).toMatchObject({ mode: "auto", family: "override", save: "fortitude", dc: 17 });
    expect(conds(d.degrees.success)).toEqual([["sickened", 1, null]]);
    expect(conds(d.degrees.failure)).toEqual([["sickened", 3, null]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["blinded", null, 6], ["sickened", 3, null]]);
    expect(d.degrees.criticalFailure.penalties).toEqual([stealth]);
    expect(d.shape).toEqual({ areaType: "cone", distanceFeet: 15 });
  });
  it("the lesser degrees carry no penalty and nothing is invented for a degree the text does not name", () => {
    for (const h of [MUSK, BMUSK]) {
      const d = parse(h);
      for (const k of ["criticalSuccess", "success", "failure"]) expect(d.degrees[k].penalties).toEqual([]);
      expect(d.degrees.criticalSuccess).toMatchObject({ none: true, conditions: [], immuneSeconds: null });
    }
  });
});

describe("Stunning Screech (terror shrike)", () => {
  it("Stunned 1 on a failure, 2 on a critical failure, immune for a minute whatever the result, the terror bird spared", () => {
    const d = parse(SHRIKE);
    expect(d).toMatchObject({ mode: "auto", family: "override", save: "will", dc: 19, immuneSeconds: 60 });
    expect(d.degrees.success.none).toBe(true);
    expect(conds(d.degrees.failure)).toEqual([["stunned", 1, null]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["stunned", 2, null]]);
    expect(d.shape).toEqual({ areaType: "emanation", distanceFeet: 30 });
    expect(npcAbilityExcludesTarget(d, { name: "Terror Bird", traits: new Set(["animal"]) })).toBe(true);
    expect(npcAbilityExcludesTarget(d, { name: "Goblin Warrior", traits: new Set(["goblin"]) })).toBe(false);
  });
});

describe("a drifted text disables its entry", () => {
  it.each(SHIPPING)("%s falls back to the grammar", (h) => {
    const item = itemOf(h);
    item.system.description.value += "<p>The creature also loses its next action.</p>";
    expect(parseSaveAbility(item)?.family ?? null).not.toBe("override");
  });
  it("with the table not loaded the abilities are exactly as before", () => {
    setSaveOverridesTable([]);
    for (const h of SHIPPING) expect(parseSaveAbility(itemOf(h))?.family ?? null).not.toBe("override");
  });
});

describe("the deferred rows stay out (a need the pipeline lacks is not guessed)", () => {
  it("Derghodaemon's Stare is no longer deferred: it reads as an override (#2885)", () => {
    expect(parseSaveAbility(itemOf(DERG))?.family).toBe("override");
  });
  it("Mesmerizing Melody (05b085...) is already automatic from the grammar, so it needs no entry", () => {
    expect(parseSaveAbility(itemOf(MEL_B))).toMatchObject({ mode: "auto", family: "blocks" });
    expect(TABLE.map((e) => e.descriptionHash)).not.toContain(MEL_B);
  });
});

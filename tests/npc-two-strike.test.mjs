// #2272 Task 2: the reviewed NPC two-strike table (Irabel's Flurry of Blows) and its pure rules, against the REAL pf2e 8.7.2 items.
import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach } from "vitest";
import Ajv from "ajv";
import { validateTwoStrikeTable, twoStrikeEntryFor, setTwoStrikeTable, bothHitSameTarget, stanceRiderLive } from "../scripts/npc-two-strike.mjs";
import { isUnarmedMeleeStrike } from "../scripts/flurry-of-blows-logic.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { IRABEL, ASP_EFFECT, ASP_EFFECT_UUID, MONK_FLURRY, MODULE_ID } from "./helpers/irabel-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = load("data/npc-two-strike-abilities.json");
const SCHEMA = load("data/schema/npc-two-strike-abilities.schema.json");
const KEY = "two-strike|flurry-of-blows-irabel";
const PIN = "00434f8096beaf";
const real = (name) => structuredClone(IRABEL.items.find((i) => i.name === name));

afterEach(() => setTwoStrikeTable(null));

describe("the reviewed table", () => {
  it("validates against its JSON schema and the runtime validator, and carries the plan's Flurry entry", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    const { entries, problems } = validateTwoStrikeTable(RAW);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(8); // Irabel's Flurry, then #2379's six Stunning Flurry hashes and Aging Strikes (tests/npc-two-strike-save.test.mjs)
    expect(entries.find((e) => e.key === KEY)).toMatchObject({
      key: KEY, name: "Flurry of Blows", descriptionHash: PIN, cost: 1, strikes: 2, strikeFilter: "unarmed-melee", combineDamage: true,
      stanceRider: { effectUuid: ASP_EFFECT_UUID, effectName: ASP_EFFECT.name, condition: "sickened", value: 1 }, heldBy: ["Irabel of Eiseth"],
      fixture: { name: "Flurry of Blows", cost: 1, descriptionHash: PIN },
    });
  });
  it("pins to the real items: Irabel's Flurry matches; the Monk class feature of the same name, a changed text, another name do not", () => {
    const flurry = real("Flurry of Blows");
    expect(descriptionHash(flurry.system.description.value)).toBe(PIN);
    const table = validateTwoStrikeTable(RAW).entries;
    expect(twoStrikeEntryFor(flurry, table)?.key).toBe(KEY);
    expect(twoStrikeEntryFor(MONK_FLURRY, table)).toBeNull();
    expect(twoStrikeEntryFor({ ...flurry, system: { ...flurry.system, description: { value: `${flurry.system.description.value}<p>Extra.</p>` } } }, table)).toBeNull();
    expect(twoStrikeEntryFor({ ...flurry, name: "Flurry of Blows (Greater)" }, table)).toBeNull();
    expect(twoStrikeEntryFor(null, table)).toBeNull();
    expect(twoStrikeEntryFor(flurry, [])).toBeNull();
  });
  it("matches against the loaded table by default, and nothing while it is not loaded", () => {
    const flurry = real("Flurry of Blows");
    expect(twoStrikeEntryFor(flurry)).toBeNull();
    setTwoStrikeTable(validateTwoStrikeTable(RAW).entries);
    expect(twoStrikeEntryFor(flurry)?.key).toBe(KEY);
  });
  it("the item's own facts match the entry: cost 1 action, once per round, no traits", () => {
    const flurry = real("Flurry of Blows");
    expect(flurry.system.actions.value).toBe(1);
    expect(flurry.system.frequency).toEqual({ max: 1, per: "round" });
    expect(flurry.system.traits.value).toEqual([]);
  });
  it("rejects a malformed entry and still loads the rest", () => {
    const good = validateTwoStrikeTable(RAW).entries[0];
    const bad = (patch) => validateTwoStrikeTable({ version: 1, entries: [{ ...good, ...patch }] });
    for (const patch of [{ strikes: 3 }, { strikes: 1 }, { cost: 0 }, { cost: 4 }, { strikeFilter: "any" }, { combineDamage: false }, { descriptionHash: "xyz" }, { key: "flurry" }, { heldBy: [] }, { reviewer: "" }, { stanceRider: { ...good.stanceRider, condition: "frightened" } }, { stanceRider: { ...good.stanceRider, value: 2 } }, { stanceRider: { ...good.stanceRider, effectUuid: "Compendium.pf2e.bestiary-effects.Item.short" } }, { stanceRider: { ...good.stanceRider, extra: 1 } }, { fixture: { name: "Flurry of Blows", cost: 2, descriptionHash: PIN } }, { surprise: true }]) {
      const r = bad(patch);
      expect(r.entries, JSON.stringify(patch)).toEqual([]);
      expect(r.problems.length, JSON.stringify(patch)).toBeGreaterThan(0);
    }
    const two = validateTwoStrikeTable({ version: 1, entries: [good, { ...good, key: "two-strike|other", name: "Other" , fixture: { ...good.fixture, name: "Other" } }, { ...good }] });
    expect(two.entries.map((e) => e.key)).toEqual([KEY, "two-strike|other"]);
    expect(two.problems.join()).toMatch(/duplicate/);
    expect(validateTwoStrikeTable(null).entries).toEqual([]);
  });
  it("a rider-less entry is valid (the rider is optional data)", () => {
    const { stanceRider, ...plain } = validateTwoStrikeTable(RAW).entries[0];
    expect(validateTwoStrikeTable({ version: 1, entries: [plain] }).problems).toEqual([]);
  });
});

describe("bothHitSameTarget", () => {
  it("true only for exactly two Strikes, both a success or a critical success", () => {
    expect(bothHitSameTarget(["success", "success"])).toBe(true);
    expect(bothHitSameTarget(["criticalSuccess", "success"])).toBe(true);
    expect(bothHitSameTarget(["success", "criticalSuccess"])).toBe(true);
    expect(bothHitSameTarget(["criticalSuccess", "criticalSuccess"])).toBe(true);
    expect(bothHitSameTarget(["success", "failure"])).toBe(false);
    expect(bothHitSameTarget(["failure", "success"])).toBe(false);
    expect(bothHitSameTarget(["criticalFailure", "criticalSuccess"])).toBe(false);
    expect(bothHitSameTarget(["success"])).toBe(false);
    expect(bothHitSameTarget(["success", "success", "success"])).toBe(false);
    expect(bothHitSameTarget(["success", null])).toBe(false);
    expect(bothHitSameTarget([])).toBe(false);
    expect(bothHitSameTarget(null)).toBe(false);
  });
});

describe("stanceRiderLive: the stance effect on the actor", () => {
  const rider = () => validateTwoStrikeTable(RAW).entries[0].stanceRider;
  it("matches the effect by its compendium source (live: `_stats.compendiumSource` / `sourceId`) or by the pack effect's name (what the module's own copy keeps)", () => {
    expect(stanceRiderLive([{ name: "Other", _stats: { compendiumSource: ASP_EFFECT_UUID } }], rider())).toBe(true);
    expect(stanceRiderLive([{ name: "Other", sourceId: ASP_EFFECT_UUID }], rider())).toBe(true);
    expect(stanceRiderLive([{ name: ASP_EFFECT.name, _stats: { compendiumSource: null } }], rider())).toBe(true);
    expect(stanceRiderLive({ [Symbol.iterator]: function* () { yield { name: ASP_EFFECT.name }; } }, rider())).toBe(true);
  });
  it("is not the Monk feat's own stance effect, nor any other effect, nor an unreadable list", () => {
    expect(stanceRiderLive([{ name: "Stance: Bite of the Asp", slug: "stance-bite-of-the-asp-stance", _stats: { compendiumSource: "Compendium.pf2e.feat-effects.Item.xxxxxxxxxxxxxxxx" } }], rider())).toBe(false);
    expect(stanceRiderLive([{ name: "Effect: Bless" }], rider())).toBe(false);
    expect(stanceRiderLive([], rider())).toBe(false);
    expect(stanceRiderLive(null, rider())).toBe(false);
    expect(stanceRiderLive([{ name: ASP_EFFECT.name }], null)).toBe(false);
  });
});

describe("isUnarmedMeleeStrike on Irabel's real NPC Fist (the live shape has no `system.category`)", () => {
  const fist = (patch = {}) => {
    const item = real("Fist");
    return { type: "strike", ready: true, item: { ...item, isMelee: true, ...patch } };
  };
  it("the real melee item has no category, and counts as unarmed melee through its `unarmed` trait", () => {
    const f = fist();
    expect(f.item.system.category).toBeUndefined();
    expect(f.item.type).toBe("melee");
    expect(isUnarmedMeleeStrike(f)).toBe(true);
  });
  it("an NPC melee Strike without the unarmed trait, or a ranged one, is not", () => {
    const item = real("Fist");
    expect(isUnarmedMeleeStrike({ item: { ...item, isMelee: true, system: { ...item.system, traits: { value: ["agile"] } } } })).toBe(false);
    expect(isUnarmedMeleeStrike({ item: { ...item, isMelee: false } })).toBe(false);
  });
  it("the player-side shape (a weapon of category unarmed) is unchanged", () => {
    expect(isUnarmedMeleeStrike({ item: { system: { category: "unarmed" }, isMelee: true } })).toBe(true);
    expect(isUnarmedMeleeStrike({ item: { type: "weapon", system: { category: "martial", traits: { value: ["unarmed"] } }, isMelee: true } })).toBe(false);
  });
});

void MODULE_ID;

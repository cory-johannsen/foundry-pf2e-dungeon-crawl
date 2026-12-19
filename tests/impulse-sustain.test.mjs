/** #2490 Task 2: the reviewed impulse Sustain table, its matcher and the record write (impulse-sustain.mjs). The item is the real pf2e 8.7.2 Clear as Air. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateImpulseSustainTable, setImpulseSustainTable, getImpulseSustainTable, impulseSustainEntryFor, recordImpulseUse, ownEffectPresent,
} from "../scripts/impulse-sustain.mjs";
import { packKineticFeat, liveFeat } from "./helpers/kineticist-turn-start-fixture.mjs";

const data = checkPf2eDataDir();
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = read("data/kineticist-sustained-impulses.json");
const { entries: TABLE, problems } = validateImpulseSustainTable(RAW);
const APPROVED = "https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/issues/2490#issuecomment-7872952855";

beforeEach(() => setImpulseSustainTable(TABLE));
afterEach(() => setImpulseSustainTable(null));

describe("the table", () => {
  it("validates, with the one approved Clear as Air row", () => {
    expect(problems).toEqual([]);
    expect(TABLE).toHaveLength(1);
    expect(TABLE[0]).toMatchObject({ name: "Clear as Air", descriptionHash: "08e33095d4f6be", maxRounds: null, effectSlug: "effect-clear-as-air", endsOnHostileAction: true, reuseWindowSeconds: 600, approvedBy: APPROVED });
    expect(TABLE[0].reviewer).toMatch(/Sustain the impulse/);
  });
  it("the shipped file passes the JSON schema, which rejects a bad entry", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(read("data/schema/kineticist-sustained-impulses.schema.json"));
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    const bad = structuredClone(RAW);
    bad.entries[0].maxRounds = 0;
    expect(validate(bad)).toBe(false);
    const extra = structuredClone(RAW);
    extra.entries[0].extender = "x";
    expect(validate(extra)).toBe(false);
  });
  it("the validator drops a malformed row, a duplicate and a drifted fixture, and keeps the rest", () => {
    const raw = structuredClone(RAW);
    raw.entries.push(structuredClone(raw.entries[0])); // duplicate key
    raw.entries.push({ ...structuredClone(raw.entries[0]), key: "x", name: "Other", fixture: { name: "Other", descriptionHash: "0000000000000b" } }); // drifted fixture
    raw.entries.push({ ...structuredClone(raw.entries[0]), key: "y", name: "Y", maxRounds: 0, fixture: { name: "Y", descriptionHash: raw.entries[0].descriptionHash } });
    const r = validateImpulseSustainTable(raw);
    expect(r.entries).toHaveLength(1);
    expect(r.problems).toHaveLength(3);
    expect(validateImpulseSustainTable({}).entries).toEqual([]);
  });
});

describe.skipIf(!data.ok)("the matcher against the real item", () => {
  const item = () => liveFeat(packKineticFeat(data.packsDir, "clear-as-air"));
  it("pins the row to the real 8.7.2 text and matches it", () => {
    expect(descriptionHash(item().system.description.value)).toBe(TABLE[0].descriptionHash);
    expect(impulseSustainEntryFor(item())?.key).toBe("clear-as-air");
  });
  it("a changed text drops the row; an impulse not in the table matches nothing", () => {
    const drifted = item();
    drifted.system.description.value += "<p>Extra.</p>";
    expect(impulseSustainEntryFor(drifted)).toBeNull();
    const other = item();
    other.name = "Elemental Blast";
    expect(impulseSustainEntryFor(other)).toBeNull();
    expect(impulseSustainEntryFor(null)).toBeNull();
    setImpulseSustainTable(null);
    expect(getImpulseSustainTable()).toEqual([]);
    expect(impulseSustainEntryFor(item())).toBeNull();
  });
});

describe("recordImpulseUse", () => {
  const combatant = { id: "cb-k" };
  const combat = { id: "c1", round: 1, turn: 0, combatants: [combatant, { id: "cb-foe" }] };
  const item = { id: "ca1", slug: "clear-as-air", name: "Clear as Air" };
  function actor() {
    const store = {};
    return {
      store,
      getFlag: (s, k) => (k === "sustaining" ? store : undefined),
      update: vi.fn(async (patch) => { for (const [path, v] of Object.entries(patch)) store[path.split("sustaining.")[1]] = v; }),
    };
  }
  it("writes the self record: the effect id, no targets, until the end of the kineticist's next turn", async () => {
    const a = actor();
    expect(await recordImpulseUse(a, combat, combatant, item, TABLE[0], { id: "fx9" })).toBe(true);
    expect(a.store["clear-as-air"]).toMatchObject({
      self: true, abilityName: "Clear as Air", actionName: "Sustain", abilitySlug: "clear-as-air", combatId: "c1", sourceCombatantId: "cb-k",
      targets: [], roundsSustained: 0, maxRounds: null, effectId: "fx9", until: { round: 2, turn: 1 },
    });
  });
  it("writes nothing without an entry or without a created effect", async () => {
    const a = actor();
    expect(await recordImpulseUse(a, combat, combatant, item, null, { id: "fx9" })).toBe(false);
    expect(await recordImpulseUse(a, combat, combatant, item, TABLE[0], undefined)).toBe(false);
    expect(a.update).not.toHaveBeenCalled();
  });
  it("never throws when the write fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actor();
    a.update = vi.fn(async () => { throw new Error("denied"); });
    expect(await recordImpulseUse(a, combat, combatant, item, TABLE[0], { id: "fx9" })).toBe(false);
  });
});

describe("ownEffectPresent", () => {
  it("reads a live collection and a plain array; a missing id is absent", () => {
    const entry = { effectId: "fx1" };
    expect(ownEffectPresent({ items: { get: (id) => (id === "fx1" ? {} : null) } }, entry)).toBe(true);
    expect(ownEffectPresent({ items: [{ id: "fx1" }] }, entry)).toBe(true);
    expect(ownEffectPresent({ items: [{ id: "other" }] }, entry)).toBe(false);
    expect(ownEffectPresent({ items: [] }, {})).toBe(false);
    expect(ownEffectPresent(null, entry)).toBe(false);
  });
});

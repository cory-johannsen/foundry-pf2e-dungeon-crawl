import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateHazardReactionTable, hazardReactionsFor, hazardTriggerKinds, HAZARD_TRIGGER_KINDS } from "../scripts/hazard-reactions.mjs";
import { validateRoutineTable, routineFor } from "../scripts/hazard-turn.mjs";
import { loadAfflictionTable, matchesSourceItem } from "../scripts/afflictions.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { FakeCollection } from "./helpers/hazard-pack.mjs";

// #3446 Task 1: the Poisoned Dart Gallery's three reviewed rows (Continuous Barrage, the routine, Flesset Poison) and the `actionFinished` trigger kind.
// Compendium shape: the pack JSON (items an array). Live shape: type "hazard", items a Foundry Collection (iterates values), routine an HTML string.
const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const REACTIONS = load("data/hazard-reactions.json");
const { entries: TABLE } = validateHazardReactionTable(REACTIONS);
const ROUTINES = validateRoutineTable(load("data/hazard-routines.json")).entries;
const AFFLICTIONS = load("data/npc-afflictions.json");
const audit = load("tests/fixtures/hazard-routine-audit.json").hazards;

const { packsDir } = requirePf2eDataDir();
const pack = JSON.parse(readFileSync(`${packsDir}/hazards/poisoned-dart-gallery.json`, "utf8"));
const packItem = (name) => pack.items.find((i) => i.name === name);
const packShaped = () => ({ name: pack.name, type: "hazard", system: pack.system, items: pack.items });
const liveShaped = () => {
  const items = new FakeCollection();
  for (const i of pack.items) items.set(i._id, { id: i._id, ...structuredClone(i) });
  return { id: "act-gallery", name: pack.name, type: "hazard", system: { ...structuredClone(pack.system), actions: [] }, items };
};

describe("#3446 the actionFinished trigger kind", () => {
  it("is in the vocabulary and the schema, and an unknown kind is still rejected", () => {
    expect(HAZARD_TRIGGER_KINDS).toContain("actionFinished");
    const schema = load("data/schema/hazard-reactions.schema.json");
    expect(schema.definitions.entry.properties.trigger.properties.kind.enum).toContain("actionFinished");
    const row = REACTIONS.entries.find((e) => e.key === "continuous-barrage");
    const bogus = validateHazardReactionTable({ ...REACTIONS, entries: [{ ...row, trigger: { kind: "actionFinishd" } }] });
    expect(bogus.entries).toEqual([]);
    expect(bogus.problems.join()).toMatch(/trigger\.kind/);
  });
});

describe("#3446 the Continuous Barrage row", () => {
  const row = () => TABLE.find((e) => e.key === "continuous-barrage");
  it("is on, a strike on actionFinished, validates against the schema, and is pinned to the pack text's hash", () => {
    expect(row()).toMatchObject({ hazard: "Poisoned Dart Gallery", reaction: "Continuous Barrage", trigger: { kind: "actionFinished" }, resolve: { kind: "strike" }, status: "on", reason: null });
    expect(new Ajv({ allErrors: true }).compile(load("data/schema/hazard-reactions.schema.json"))(REACTIONS)).toBe(true);
    expect(row().descriptionHash).toBe(descriptionHash(packItem("Continuous Barrage").system.description.value));
    expect(row().reviewer).toMatch(/Dart Volley/);
    expect(row().reviewer).toMatch(/GM/);
  });
  it("the pack item is a FREE action, so it matches the pack shape and the live shape (not the reaction budget)", () => {
    expect(packItem("Continuous Barrage").system.actionType.value).toBe("free");
    expect(hazardReactionsFor(packShaped(), TABLE).map((e) => e.key)).toEqual(["continuous-barrage"]);
    expect(hazardReactionsFor(liveShaped(), TABLE).map((e) => e.key)).toEqual(["continuous-barrage"]);
    expect(hazardTriggerKinds(liveShaped(), TABLE)).toEqual(["actionFinished"]);
  });
  it("Dart Volley has no row (it stays with the GM)", () => {
    expect(TABLE.some((e) => e.reaction === "Dart Volley")).toBe(false);
  });
  it("a changed text matches nothing and reports the drift once", () => {
    const live = liveShaped();
    for (const i of live.items) if (i.name === "Continuous Barrage") i.system.description.value += " changed";
    const seen = [];
    expect(hazardReactionsFor(live, TABLE, { onDrift: (d) => seen.push(d) })).toEqual([]);
    expect(seen).toHaveLength(1);
  });
  it("a free item only matches an actionFinished entry: a free item under another kind's entry matches nothing, and an actionFinished entry does not match a reaction item", () => {
    const asTripWire = TABLE.map((e) => (e.key === "continuous-barrage" ? { ...e, trigger: { kind: "tripWire" } } : e));
    expect(hazardReactionsFor(liveShaped(), asTripWire)).toEqual([]);
    const live = liveShaped();
    for (const i of live.items) if (i.name === "Continuous Barrage") i.system.actionType = { value: "reaction" };
    expect(hazardReactionsFor(live, TABLE)).toEqual([]);
  });
});

describe("#3446 the routine row", () => {
  it("is one trigger step over the hazard's room, pinned to the routine text, found for pack and live shapes, and a one-character change matches nothing", () => {
    const hash = descriptionHash(pack.system.details.routine);
    const r = ROUTINES.find((e) => e.name === "Poisoned Dart Gallery");
    expect(r).toMatchObject({ descriptionHash: hash, fixture: { name: "Poisoned Dart Gallery", descriptionHash: hash } });
    expect(r.steps).toEqual([{ action: "trigger", targets: "hazardArea" }]);
    expect(r.reviewer).toMatch(/Dart Volley/);
    expect(routineFor(packShaped(), ROUTINES)?.name).toBe("Poisoned Dart Gallery");
    expect(routineFor(liveShaped(), ROUTINES)?.name).toBe("Poisoned Dart Gallery");
    const changed = liveShaped();
    changed.system.details.routine = changed.system.details.routine.replace("creature", "creatur");
    expect(routineFor(changed, ROUTINES)).toBeNull();
  });
  it("the audit row is entered with a reason naming what the row models", () => {
    const a = audit.find((h) => h.name === "Poisoned Dart Gallery");
    expect(a.decision).toBe("entered");
    expect(a.reason).toMatch(/Continuous Barrage/);
    expect(a.reason).toMatch(/hazardArea/);
    expect(a.descriptionHash).toBe(descriptionHash(pack.system.details.routine));
  });
});

describe("#3446 the Flesset Poison affliction row", () => {
  const flesset = packItem("Flesset Poison");
  const table = loadAfflictionTable(AFFLICTIONS, { hashOf: descriptionHash });
  it("loads (hash matches the pack text) with Fortitude DC 22, six rounds, and the three stages of the pack text", () => {
    expect(table.disabled).toEqual([]);
    const def = table.entries.get("flesset-poison");
    expect(def.name).toBe("Flesset Poison");
    expect(def.slug).toBe(flesset.system.slug);
    expect(def.traits).toEqual(flesset.system.traits.value);
    expect(def.save).toEqual({ type: "fortitude", dc: 22 });
    expect(def.maxDuration).toBe(6 * 6);
    expect(def.stages.map((s) => [s.conditions, s.damage, s.duration])).toEqual([
      [[{ slug: "clumsy", value: 1 }], [{ formula: "1d6", type: "poison" }], 6],
      [[{ slug: "clumsy", value: 2 }], [{ formula: "2d6", type: "poison" }], 6],
      [[{ slug: "clumsy", value: 3 }], [{ formula: "3d6", type: "poison" }], 6],
    ]);
    expect(def.reviewed.sourceText).toBe(flesset.system.description.value);
    expect(def.reviewed.textHash).toBe(descriptionHash(flesset.system.description.value));
    expect(def.level).toBe(pack.system.details.level.value);
  });
  it("matches the live hazard's own item text, and a changed text fails the check", () => {
    const def = table.entries.get("flesset-poison");
    const live = liveShaped().items.find((i) => i.name === "Flesset Poison");
    expect(matchesSourceItem(def, live.system.description.value, { hashOf: descriptionHash })).toBe(true);
    expect(matchesSourceItem(def, `${live.system.description.value} x`, { hashOf: descriptionHash })).toBe(false);
  });
  it("validates against the affliction schema", () => {
    expect(new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-afflictions.schema.json"))(AFFLICTIONS)).toBe(true);
  });
});

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateMoveSaveTable, moveSaveDescriptor, setMoveSaveTable } from "../scripts/npc-move-save.mjs";

// #2809: Wailing Dive's "At the end of their movement, the kongamato can make a beak Strike." is an OPTIONAL end Strike
// (pf2e 8.7.2, Kongamato 0d209b26a2d71c, Tamikan 127c2c9f4e39be). The reviewed move-save row carries it as `endStrike: { limb }`
// and the descriptor builds `plan.strike = { limbs, timing: "end", optional: true }` from it.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-move-save-slice.json").entries;
const raw = load("data/npc-move-save-abilities.json");
const schema = load("data/schema/npc-move-save-abilities.schema.json");
const { entries } = validateMoveSaveTable(raw);
setMoveSaveTable(entries);

const DIVE = ["0d209b26a2d71c", "127c2c9f4e39be"];
const carrier = (hash) => slice.find((f) => f.descriptionHash === hash);
// compendium shape: the pack item as the slice holds it
const compendiumItem = (f, desc = f.item.system.description.value) => ({ name: f.name, type: "action", system: { ...f.item.system, description: { value: desc } } });
// live shape: an embedded action item on an actor (system.actionType / actions numbers, frequency null, slug set, an _id)
const liveItem = (f) => ({ id: "item1", _id: "item1", name: f.name, slug: "wailing-dive", type: "action", system: { slug: "wailing-dive", actionType: { value: "action" }, actions: { value: 2 }, frequency: null, description: { value: f.item.system.description.value } } });
const descOf = (item) => moveSaveDescriptor({ actor: { name: "x", items: [item] } }, item);
const rowByHash = (hash) => raw.entries.find((e) => e.descriptionHash === hash);
const check = (mutate, hash = DIVE[0]) => { const t = structuredClone(raw); mutate(t.entries.find((e) => e.descriptionHash === hash)); return validateMoveSaveTable(t); };

describe("the two Wailing Dive rows", () => {
  it("both carry endStrike { limb: 'beak' } and still validate (runtime validator and JSON schema)", () => {
    for (const h of DIVE) expect(rowByHash(h).endStrike).toEqual({ limb: "beak" });
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    const out = validateMoveSaveTable(raw);
    expect(out.problems).toEqual([]);
    expect(out.entries).toHaveLength(18);
  });
  it("the row's GM note no longer says the module does not plan the Strike", () => {
    for (const h of DIVE) expect(JSON.stringify(rowByHash(h).gmNotes ?? [])).not.toMatch(/does not plan it/);
  });
  it("only a string slug is accepted for the limb; other shapes drop the row", () => {
    for (const bad of [{ limb: "Beak" }, { limb: "" }, { limb: 5 }, { limb: "beak or claw" }, {}, "beak", null, { limb: "beak", extra: 1 }]) {
      const out = check((e) => { e.endStrike = bad; });
      expect(out.entries, JSON.stringify(bad)).toHaveLength(17);
      expect(out.problems.join(" "), JSON.stringify(bad)).toMatch(/endStrike/);
    }
    expect(check((e) => { e.endStrike = { limb: "claw" }; }).entries).toHaveLength(18);
  });
});

describe("moveSaveDescriptor builds the optional end Strike", () => {
  it.each(DIVE)("%s: the compendium-shaped and the live-shaped item both carry plan.strike optional, limb beak, timing end", (hash) => {
    const f = carrier(hash);
    for (const item of [compendiumItem(f), liveItem(f)]) {
      const d = descOf(item);
      expect(d.plan.kind).toBe("move");
      expect(d.plan.strike).toEqual({ limbs: ["beak"], timing: "end", optional: true });
      expect(d.plan.moveSave.entry.descriptionHash).toBe(hash);
      expect(d.cost).toBe(2);
    }
  });
  it("every other move-save row still carries strike null", () => {
    for (const f of slice.filter((x) => !DIVE.includes(x.descriptionHash))) {
      const d = descOf(compendiumItem(f));
      if (d.plan.kind === "trample") continue;
      expect(d.plan.strike, f.name).toBeNull();
    }
  });
  it("a changed text drops the row, so there is no Strike either", () => {
    const f = carrier(DIVE[0]);
    expect(descOf(compendiumItem(f, f.item.system.description.value.replace("beak Strike", "claw Strike")))).toBeNull();
    expect(descriptionHash(f.item.system.description.value)).toBe(DIVE[0]);
  });
});

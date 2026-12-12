import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateOwnStateTable, ownStateEntryFor } from "../scripts/npc-own-state.mjs";
import { LEFT_OUT as GATED_LEFT_OUT } from "../scripts/npc-gated-self.mjs";

// #1935: Dunk in Wax, Absorb the Bloom and Consume Berries, hash-pinned to the real pf2e 8.7.2 items. The hashes are
// computed from the real items below (never typed here); the item texts come from the pinned pack checkout.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-own-state-abilities.json");
const schema = load("data/schema/npc-own-state-abilities.schema.json");
const { entries, problems } = validateOwnStateTable(raw);
const byName = (n) => entries.find((e) => e.name === n);
const slice = load("tests/fixtures/npc-self-ability-slice.json").entries; // same text as the 8.7.2 pack for these three rows
const sliceItem = (n) => slice.find((e) => e.name === n).item;

describe("the three scene-gated heal entries (#1935)", () => {
  it("validate against the JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
  });
  it("Dunk in Wax: 2 actions, adjacent to the wax-cauldron marker, heals 2d6, no lockout or counter", () => {
    const e = byName("Dunk in Wax");
    expect(e).toMatchObject({ key: "own-state|dunk-in-wax", cost: 2, parryTracked: false });
    expect(e.requirements).toEqual([{ type: "inMarker", slug: "wax-cauldron", adjacent: true }]);
    expect(e.effect).toEqual({ kind: "heal", formula: "2d6" });
    expect(e.frequency).toBeUndefined();
  });
  it("Absorb the Bloom: 1 action, inside the cradle-of-lamashtu marker, heals 4d6, 24-hour lockout", () => {
    const e = byName("Absorb the Bloom");
    expect(e).toMatchObject({ key: "own-state|absorb-the-bloom", cost: 1 });
    expect(e.requirements).toEqual([{ type: "inMarker", slug: "cradle-of-lamashtu" }]);
    expect(e.effect).toEqual({ kind: "heal", formula: "4d6", lockoutSeconds: 86400 });
  });
  it("Consume Berries: 1 action, no marker, heals 2d8+10, spends a blood-berries cluster rolled from Blood Berries (1d6+3)", () => {
    const e = byName("Consume Berries");
    expect(e).toMatchObject({ key: "own-state|consume-berries", cost: 1 });
    expect(e.requirements.some((r) => r.type === "inMarker")).toBe(false);
    expect(e.effect).toMatchObject({ kind: "heal", formula: "2d8+10", spendsCounter: { key: "blood-berries", rollFormula: "1d6+3", sourceItem: { name: "Blood Berries" } } });
    expect(e.effect.lockoutSeconds).toBeUndefined();
  });
  it("each real item text matches exactly its own entry; the numbers equal the item's own text", () => {
    for (const [name, formula] of [["Dunk in Wax", "2d6"], ["Absorb the Bloom", "4d6"], ["Consume Berries", "2d8+10"]]) {
      const item = sliceItem(name);
      expect(ownStateEntryFor(item, entries), name).toBe(byName(name));
      expect(byName(name).descriptionHash).toBe(descriptionHash(item.system.description.value));
      expect(item.system.description.value, name).toContain(formula.replace(/^(\d+d\d+)\+10$/, "($1+10)"));
      expect(item.system.actions.value, name).toBe(byName(name).cost);
    }
    expect(sliceItem("Absorb the Bloom").system.description.value).toMatch(/can't Absorb the Bloom for 24 hours/);
  });
  it("a one-word change matches none", () => {
    const item = sliceItem("Absorb the Bloom");
    const changed = { ...item, system: { ...item.system, description: { value: item.system.description.value.replace("4d6", "5d6") } } };
    expect(ownStateEntryFor(changed, entries)).toBeNull();
  });
  it("the reviewer notes say what is left out", () => {
    expect(byName("Consume Berries").reviewer).toMatch(/Drain Blood/);
    expect(byName("Consume Berries").reviewer).toMatch(/one-day|one day|1 day/);
    expect(byName("Consume Berries").reviewer).toMatch(/players?/i);
  });
  it("the gated table no longer lists them as left out (the own-state table serves them)", () => {
    const names = GATED_LEFT_OUT.map((x) => x.name);
    for (const n of ["Dunk in Wax", "Consume Berries", "Absorb the Bloom"]) expect(names).not.toContain(n);
  });
});

// The fixtures are older pf2e text for most rows; every entry's name and hash (and the Blood Berries pin) must be
// found on a real item in the pinned pf2e packs (this needs the data checkout; skipped without one).
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
describe.skipIf(!existsSync(PACKS))("every scene-gated heal pin matches a real pf2e item (pf2e data)", () => {
  const wanted = new Map([
    ["Dunk in Wax", byName("Dunk in Wax")?.descriptionHash],
    ["Absorb the Bloom", byName("Absorb the Bloom")?.descriptionHash],
    ["Consume Berries", byName("Consume Berries")?.descriptionHash],
    ["Blood Berries", byName("Consume Berries")?.effect.spendsCounter.sourceItem.descriptionHash],
  ]);
  const seen = new Map();
  for (const pack of readdirSync(PACKS)) {
    let files;
    try { files = readdirSync(`${PACKS}/${pack}`, { recursive: true }).filter((f) => f.endsWith(".json")); } catch { continue; }
    for (const f of files) {
      const text = readFileSync(`${PACKS}/${pack}/${f}`, "utf8");
      if (![...wanted.keys()].some((n) => text.includes(`"name": ${JSON.stringify(n)}`))) continue;
      let j; try { j = JSON.parse(text); } catch { continue; }
      for (const it of j.items ?? []) {
        if (!wanted.has(it.name)) continue;
        const set = seen.get(it.name) ?? new Set();
        set.add(descriptionHash(it.system?.description?.value));
        seen.set(it.name, set);
      }
    }
  }
  it("finds each pinned name and hash on an item of the same name", () => {
    expect([...wanted].filter(([n, h]) => !h || !seen.get(n)?.has(h)).map(([n, h]) => `${n} ${h}`)).toEqual([]);
  });
});

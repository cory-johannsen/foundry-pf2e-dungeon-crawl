// #2790: the reviewed Strike-target rider table (Anophilex Drain Blood, Ileosa's Shell Blood Feast).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  validateStrikeRiderTable, riderFor, riderNote, conditionFactsOf,
} from "../scripts/strike-target-riders.mjs";
import { hasPersistentDamage } from "../scripts/drain-blood-rider.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const data = checkPf2eDataDir();
const raw = JSON.parse(readFileSync(new URL("../data/strike-target-riders.json", import.meta.url), "utf8"));
const { entries, problems } = validateStrikeRiderTable(raw);
const PACKS = {
  Anophilex: "bastion-of-blasphemies-bestiary/adventure-toolbox/anophilex.json",
  "Ileosa's Shell": "shadows-at-sundown-bestiary/ileosas-shell.json",
};
const pack = (name) => (data.missing ? null : JSON.parse(readFileSync(`${data.packsDir}/${PACKS[name]}`, "utf8")));
const cond = (damageType) => ({ slug: "persistent-damage", system: { slug: "persistent-damage", persistent: { damageType } } });

describe("#2790 table", () => {
  it("ships both rows and no problems", () => {
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.name)).toEqual(["Drain Blood", "Blood Feast"]);
    expect(entries.map((e) => e.descriptionHash)).toEqual(["051f09d7bd1bcf", "08a2025620bff9"]);
    expect(entries.map((e) => e.strike.limb)).toEqual(["jaws", "fangs"]);
  });

  it("rejects an unknown predicate key or value, a missing note, a bad hash length and a duplicate key; the rest still load", () => {
    const good = raw.entries[0];
    const bad = [
      { ...good, key: "strike-rider|a", target: { persistentDamage: "bleed", size: "large" } },
      { ...good, key: "strike-rider|b", target: { persistentDamage: "fire-ish" } },
      { ...good, key: "strike-rider|c", note: "" },
      { ...good, key: "strike-rider|d", descriptionHash: "abc" },
      { ...good },
    ];
    const r = validateStrikeRiderTable({ entries: [good, ...bad] });
    expect(r.entries).toHaveLength(1);
    expect(new Set(r.problems.map((m) => m.split(":")[0])).size).toBe(5);
    expect(validateStrikeRiderTable({ nope: 1 }).entries).toEqual([]);
  });

  it.each(["Anophilex", "Ileosa's Shell"])("riderFor: the real %s pack text matches its row; an unlisted actor, a changed text or another actor's items get none", (name) => {
    if (data.missing) return;
    requirePf2eDataDir();
    const doc = pack(name);
    const items = doc.items;
    const actor = { name, items };
    expect(riderFor(actor, entries).map((r) => r.name)).toEqual([entries.find((e) => e.heldBy.includes(name)).name]);
    // a Collection-like (non-Array iterable) of the same items
    expect(riderFor({ name, items: new Set(items) }, entries)).toHaveLength(1);
    expect(riderFor({ name: "Goblin", items }, entries)).toEqual([]);
    const edited = items.map((i) => (i.type === "action" && /strike/i.test(i.system.description.value) ? { ...i, system: { ...i.system, description: { value: i.system.description.value.replace("persistent bleed", "persistent fire") } } } : i));
    expect(riderFor({ name, items: edited }, entries)).toEqual([]);
    expect(riderFor({ name: "Anophilex (2)", _source: { name }, items }, entries)).toHaveLength(1); // a renamed world copy
    expect(riderFor({ name, items: null }, entries)).toEqual([]);
    expect(riderFor(null, entries)).toEqual([]);
  });

  it("the shipped hashes are the hashes of the real pack texts", () => {
    if (data.missing) return;
    requirePf2eDataDir();
    for (const name of Object.keys(PACKS)) {
      const row = entries.find((e) => e.heldBy.includes(name));
      const item = pack(name).items.find((i) => i.name === row.name);
      expect(descriptionHash(item.system.description.value)).toBe(row.descriptionHash);
    }
  });

  it("riderNote states the numbers from the text", () => {
    expect(riderNote(entries[0])).toMatch(/DC 30/);
    expect(riderNote(entries[0])).toMatch(/Enfeebled 2/);
    expect(riderNote(entries[1])).toMatch(/DC 33/);
  });
});

describe("#2790 conditionFactsOf (live shape)", () => {
  it("reads persistent-damage conditions from an iterable of ConditionPF2e-shaped items", () => {
    expect(conditionFactsOf({ conditions: [cond("bleed"), cond("fire"), { slug: "frightened", system: {} }] })).toEqual({ persistent: ["bleed", "fire"] });
    expect(conditionFactsOf({ conditions: new Set([cond("bleed")]) })).toEqual({ persistent: ["bleed"] });
    // a Collection-like with a non-array iterator and `.slug` only on the system data
    expect(conditionFactsOf({ conditions: { *[Symbol.iterator]() { yield { system: { slug: "persistent-damage", persistent: { damageType: "bleed" } } }; } } })).toEqual({ persistent: ["bleed"] });
  });
  it("is empty (null) for no conditions, a null actor or an unreadable list", () => {
    expect(conditionFactsOf({ conditions: [] })).toBeNull();
    expect(conditionFactsOf(null)).toBeNull();
    expect(conditionFactsOf({ conditions: 5 })).toBeNull();
    expect(conditionFactsOf({ conditions: [{ slug: "persistent-damage", system: {} }] })).toBeNull();
  });
  it("agrees with the executor's own hasPersistentDamage on the same conditions", () => {
    for (const types of [["bleed"], ["fire"], ["bleed", "fire"], []]) {
      const actor = { conditions: types.map(cond) };
      expect(conditionFactsOf(actor)?.persistent?.includes("bleed") ?? false).toBe(hasPersistentDamage(actor, "bleed"));
    }
  });
});

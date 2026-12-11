import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateCorpseTable, corpseEntryFor, descriptorFromCorpseEntry, getCorpseTable, setCorpseTable, LEFT_OUT_CORPSE_ABILITIES,
} from "../scripts/npc-corpse-table.mjs";

// #1685: the reviewed corpse-exception table, pinned per item by descriptionHash.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-corpse-exceptions-slice.json");
const raw = load("data/npc-corpse-abilities.json");
const { entries, problems } = validateCorpseTable(raw);
const sliceItem = (actor) => slice.entries.find((e) => e.actors.includes(actor));
const asItem = (f, desc = f.item.system.description.value) => ({ type: "action", name: f.name, system: { ...f.item.system, description: { value: desc } } });

describe("the shipped table", () => {
  it("validates with no problems and holds the seven accepted entries", () => {
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.key).sort()).toEqual([
      "augrael-consume-flesh", "consume-living-metal", "consume-organ", "extract-bones", "ghoul-stalker-bb-consume-flesh", "leshy-ghoul-consume-flesh", "zeal-damned-consume-flesh",
    ]);
  });
  it("conforms to its JSON schema", () => {
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/npc-corpse-abilities.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
  it("every entry's hash equals a real item's and no accepted item has two entries", () => {
    for (const e of entries) {
      const real = slice.entries.filter((f) => f.role === "accepted" && f.descriptionHash === e.descriptionHash);
      expect(real, e.key).toHaveLength(1);
      expect(descriptionHash(real[0].item.system.description.value)).toBe(e.descriptionHash);
    }
  });
});

describe("validateCorpseTable", () => {
  const good = entries[0];
  it("rejects an unknown effect kind, a missing hash and a negative amount, keeping the rest", () => {
    const res = validateCorpseTable({ version: 1, entries: [
      { ...good, key: "a", effect: { kind: "teleport" } },
      { ...good, key: "b", descriptionHash: undefined },
      { ...good, key: "c", effect: { kind: "tempHp", amount: -3 } },
      { ...good, key: "d" },
    ] });
    expect(res.entries.map((e) => e.key)).toEqual(["d"]);
    expect(res.problems).toHaveLength(3);
  });
  it("rejects duplicates and non-objects", () => {
    expect(validateCorpseTable({ entries: [good, good] }).entries).toHaveLength(1);
    expect(validateCorpseTable(null).problems.length).toBeGreaterThan(0);
  });
});

describe("matching real items", () => {
  const accepted = [["Umasi", "consume-organ"], ["Valmar", "consume-organ"], ["Ore Louse", "consume-living-metal"], ["Augrael", "augrael-consume-flesh"],
    ["Leshy Ghoul", "leshy-ghoul-consume-flesh"], ["Dread Leshy Ghoul", "leshy-ghoul-consume-flesh"], ["Ghoul Stalker (BB)", "ghoul-stalker-bb-consume-flesh"],
    ["Zeal-damned Ghoul", "zeal-damned-consume-flesh"], ["Klacktel", "extract-bones"]];
  it.each(accepted)("%s matches exactly its entry, a one-word change does not", (actor, key) => {
    const f = sliceItem(actor);
    expect(corpseEntryFor(asItem(f), entries)?.key).toBe(key);
    expect(corpseEntryFor(asItem(f, f.item.system.description.value.replace("corpse", "corpse remains").replace("body", "bodies").replace(/Hit Points/, "Hit Points now")), entries)).toBeNull();
  });
  it("a renamed item with the same text does not match", () => {
    const f = sliceItem("Augrael");
    expect(corpseEntryFor({ ...asItem(f), name: "Devour" }, entries)).toBeNull();
  });
  it("the five left-out items and Soul Feeding have no entry", () => {
    for (const f of slice.entries.filter((x) => x.role === "leftOut" || x.role === "soulFeeding")) expect(corpseEntryFor(asItem(f), entries), f.actors.join()).toBeNull();
  });
  it("lists the five left-out abilities with reasons, matching real slice items", () => {
    expect(LEFT_OUT_CORPSE_ABILITIES.map((x) => x.name).sort()).toEqual(["Absorb Memories", "Consume Flesh", "Consume Flesh", "Consume Flesh", "Consume Flesh"]);
    for (const x of LEFT_OUT_CORPSE_ABILITIES) {
      expect(x.reason.length).toBeGreaterThan(10);
      expect(slice.entries.some((f) => f.role === "leftOut" && f.descriptionHash === x.descriptionHash && f.name === x.name), x.actor).toBe(true);
    }
  });
  it("amounts equal the item's own enrichers", () => {
    const heal = (actor) => /@Damage\[(\w+)\[healing\]\]/.exec(sliceItem(actor).item.system.description.value)[1];
    const byKey = (k) => entries.find((e) => e.key === k);
    expect(byKey("augrael-consume-flesh").effect.formula).toBe(heal("Augrael"));
    expect(byKey("leshy-ghoul-consume-flesh").effect.formula).toBe(heal("Leshy Ghoul"));
    expect(byKey("ghoul-stalker-bb-consume-flesh").effect.formula).toBe(heal("Ghoul Stalker (BB)"));
    expect(byKey("zeal-damned-consume-flesh").effect.formula).toBe(heal("Zeal-damned Ghoul"));
    expect(byKey("consume-living-metal").effect.formula).toBe(heal("Ore Louse"));
    expect(byKey("consume-organ").effect.amount).toBe(Number(/\[\[\/r (\d+) /.exec(sliceItem("Umasi").item.system.description.value)[1]));
    expect(byKey("extract-bones").effect.tempHp).toBe(Number(/gaining (\d+) temporary HP/.exec(sliceItem("Klacktel").item.system.description.value)[1]));
  });
});

describe("descriptorFromCorpseEntry", () => {
  const get = (key) => entries.find((e) => e.key === key);
  it("a heal entry is a selfHeal with its corpse filter", () => {
    const d = descriptorFromCorpseEntry(get("zeal-damned-consume-flesh"));
    expect(d).toMatchObject({ family: "selfHeal", cost: 1, params: { formula: "6d6" }, requirements: [{ type: "corpseNear", adjacent: true, maxAgeSeconds: 3600 }] });
    expect(d.corpse).toMatchObject({ maxAgeSeconds: 3600, oncePerCorpse: true, requireTraits: ["evil", "chaotic"] });
  });
  it("Leshy Ghoul has no once-per-corpse limit", () => {
    expect(descriptorFromCorpseEntry(get("leshy-ghoul-consume-flesh")).corpse.oncePerCorpse).toBe(false);
  });
  it("Consume Organ carries temp HP and the compendium effect", () => {
    const d = descriptorFromCorpseEntry(get("consume-organ"));
    expect(d.family).toBe("corpseTempHp");
    expect(d.params).toMatchObject({ amount: 15, effectUuid: "Compendium.pf2e.bestiary-effects.Item.Effect: Consume Organ" });
    expect(d.corpse).toMatchObject({ maxAgeSeconds: 60, minSize: "sm", oncePerCorpse: true });
  });
  it("Extract Bones is same-space, destroys the corpse and has no age limit", () => {
    const d = descriptorFromCorpseEntry(get("extract-bones"));
    expect(d.family).toBe("corpseExtractBones");
    expect(d.params).toMatchObject({ tempHp: 50, tempHpSeconds: 3600, restrictTo: ["stride"], destroysCorpse: true });
    expect(d.corpse).toMatchObject({ sameSpace: true, minSize: "sm", maxAgeSeconds: Infinity });
    expect(d.requirements[0]).toMatchObject({ type: "corpseNear", adjacent: false });
  });
});

describe("the module table", () => {
  it("is empty until set, and setCorpseTable replaces it", () => {
    setCorpseTable(null);
    expect(getCorpseTable()).toEqual([]);
    setCorpseTable(entries);
    expect(getCorpseTable()).toBe(entries);
    setCorpseTable(null);
  });
});

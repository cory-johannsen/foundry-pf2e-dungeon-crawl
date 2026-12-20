import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { validateAllyAreaTable, allyAreaEntryFor, descriptorFromEntry, setAllyAreaTable } from "../scripts/npc-ally-area-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";

// #1758: parseSelfAbility consults the reviewed ally-area table (by name and description hash, and the action
// count) before the regex grammar; every other item keeps its regex result unchanged.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const old = load("tests/fixtures/npc-self-ability-slice.json");
const { entries } = validateAllyAreaTable(load("data/npc-ally-area-effects.json"));

const withText = (f, desc) => ({ ...f.item, system: { ...f.item.system, description: { value: desc } } });
const byHash = (hash) => slice.entries.find((f) => f.descriptionHash === hash);
const entryOf = (f) => entries.find((e) => e.descriptionHash === f.descriptionHash);
const without = (fn) => {
  setAllyAreaTable([]);
  try {
    return fn();
  } finally {
    setAllyAreaTable(null);
  }
};

afterEach(() => setAllyAreaTable(null));

describe("the table descriptor wins for a matching item", () => {
  it("each real item reads as its entry's descriptor (an allyEffectArea shape, the item's own frequency)", () => {
    setAllyAreaTable(entries);
    for (const f of slice.entries) {
      const d = parseSelfAbility(f.item);
      expect(d, f.actors.join()).toEqual(descriptorFromEntry(entryOf(f), f.item));
      expect(d.family).toBe("allyEffectArea");
      expect(d.params.shape).toBe("emanation");
    }
  });
  it("Battle Cry (Monster Core): the regex parser alone reads it without hearing, the table adds the hear filter", () => {
    const f = byHash("0da4462a93a0c2");
    const regex = without(() => parseSelfAbility(f.item));
    expect(regex.params.filters).toEqual([{ type: "ancestryOrTrait", value: "orc" }]);
    setAllyAreaTable(entries);
    const d = parseSelfAbility(f.item);
    expect(d.params.filters).toEqual([{ type: "ancestryOrTrait", value: "orc" }, { type: "hears", understand: false }]);
    expect({ ...d, allyAreaEntryKey: undefined, params: { ...d.params, filters: regex.params.filters, effectUuid: regex.params.effectUuid } }).toEqual(regex);
  });
  it("texts the regex grammar could not read at all are now offered (Dire Warning, Healing Pulse, Lantern of Hope)", () => {
    for (const hash of ["0a76193ab204bf", "0a702217ccf699", "1ddea48dbbc6c3", "1dffa6db3e79ca", "0ca988c15d37f9", "185fcfd754447a", "02c7c40ae542f2", "1d740d7a39c45a"]) {
      const f = byHash(hash);
      expect(without(() => parseSelfAbility(f.item)), f.name).toBeNull();
      setAllyAreaTable(entries);
      expect(parseSelfAbility(f.item), f.name).toMatchObject({ family: "allyEffectArea" });
      setAllyAreaTable(null);
    }
  });
  it("Healing Pulse reads as a heal-only descriptor with its lockout window and no linked effect", () => {
    setAllyAreaTable(entries);
    const d = parseSelfAbility(byHash("0a702217ccf699").item);
    expect(d.cost).toBe(3);
    expect(d.params).toEqual({
      shape: "emanation", distanceFeet: 10, includeSelf: true, filters: [{ type: "living" }],
      heal: { formula: "5d8", includeSelf: true, ignoreImmunity: true }, immunityWindow: { seconds: 60, appliesTo: "self" },
    });
  });
  it("Inspired Recitation carries the 10-minute window for allies that benefited", () => {
    setAllyAreaTable(entries);
    const d = parseSelfAbility(byHash("185fcfd754447a").item);
    expect(d.params.immunityWindow).toEqual({ seconds: 600, appliesTo: "benefited" });
    expect(d.params.effectUuid).toBe("Compendium.pf2e.bestiary-effects.Item.MT5gxuuxBaN2RdYf");
  });
});

describe("everything else keeps its regex result", () => {
  it("a changed text disables the entry: the regex result (here none or the changed text's own) applies", () => {
    setAllyAreaTable(entries);
    for (const f of slice.entries) {
      const changed = withText(f, f.item.system.description.value.replace(/\+1|\+3|\+4|5d8|10 temporary|100 feet|60 feet|30 feet|10 feet|DC 33|30\[healing\]/, "+9"));
      expect(changed.system.description.value, f.actors.join()).not.toBe(f.item.system.description.value);
      const viaTable = parseSelfAbility(changed);
      const viaRegex = without(() => parseSelfAbility(changed));
      expect(viaTable, f.actors.join()).toEqual(viaRegex);
      expect(viaTable?.params?.filters?.some((x) => x.type === "hears") ?? false, f.actors.join()).toBe(false);
    }
  });
  it("a changed action count disables the entry", () => {
    setAllyAreaTable(entries);
    const f = byHash("0a76193ab204bf");
    expect(parseSelfAbility({ ...f.item, system: { ...f.item.system, actions: { value: 2 } } })).toBeNull();
  });
  it("the left-out texts and the same-name demoralize abilities read exactly as without the table", () => {
    for (const f of [...slice.leftOut, ...slice.unaffected]) {
      const without_ = without(() => parseSelfAbility(f.item));
      setAllyAreaTable(entries);
      expect(parseSelfAbility(f.item), `${f.name} ${f.actors.join()}`).toEqual(without_);
      setAllyAreaTable(null);
    }
  });
  it("every item of the #934 coverage slice reads as without the table, except the ones the table pins", () => {
    let compared = 0;
    let areas = 0;
    for (const e of old.entries) {
      const without_ = without(() => parseSelfAbility(e.item));
      setAllyAreaTable(entries);
      const withTable = parseSelfAbility(e.item);
      const pinned = allyAreaEntryFor(e.item);
      setAllyAreaTable(null);
      if (pinned) {
        // an 8.5.0 text the 8.7.2 table still pins (Dire Warning is unchanged): the table's descriptor applies.
        expect(withTable, `${e.actor}: ${e.name}`).toEqual(descriptorFromEntry(pinned, e.item));
        continue;
      }
      expect(withTable, `${e.actor}: ${e.name}`).toEqual(without_);
      compared += 1;
      if (without_?.family === "allyEffectArea") areas += 1;
    }
    expect(compared).toBeGreaterThan(100);
    expect(areas).toBeGreaterThan(2);
  });
});

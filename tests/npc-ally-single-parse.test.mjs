import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { validateAllySingleTable, setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";

// #1759: the table is consulted before the regex parser, pinned by name and description hash and by action count;
// the #981 regex abilities keep their descriptors.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-single-slice.json");
const { entries } = validateAllySingleTable(load("data/npc-ally-single-effects.json"));
const itemOf = (name, nth = 0) => structuredClone(slice.entries.filter((f) => f.name === name)[nth].item);

beforeEach(() => setAllySingleTable(entries));
afterEach(() => setAllySingleTable(null));

describe("parseSelfAbility with the single-ally table (#1759)", () => {
  it("the table descriptor wins for a listed item and carries its entry key", () => {
    const d = parseSelfAbility(itemOf("Medic!"));
    expect(d).toMatchObject({ family: "allyEffectSingle", cost: 1, allySingleEntryKey: "ally-single|medic" });
    expect(d.params).toMatchObject({ rangeFeet: 5, heal: { formula: "5d8+20" } });
  });
  it("every accepted text parses to its own entry", () => {
    for (const f of slice.entries) {
      const d = parseSelfAbility(structuredClone(f.item));
      expect(d?.allySingleEntryKey, `${f.name} ${f.actors.join()}`).toBe(entries.find((e) => e.descriptionHash === f.descriptionHash).key);
    }
  });
  it("without the table none of them is a descriptor (the regex parser never read them)", () => {
    setAllySingleTable(null);
    for (const f of slice.entries) expect(parseSelfAbility(structuredClone(f.item))?.allySingleEntryKey, f.name).toBeUndefined();
  });
  it("a changed description or a different action count disables the entry", () => {
    const medic = itemOf("Medic!");
    medic.system.description.value = medic.system.description.value.replace("adjacent", "nearby");
    expect(parseSelfAbility(medic)?.allySingleEntryKey).toBeUndefined();
    const sting = itemOf("Sting of the Lash");
    sting.system.actions.value = 2;
    expect(parseSelfAbility(sting)).toBeNull();
  });
  it("a left-out text (Serve Tea, Profane Gift) stays unparsed", () => {
    for (const name of ["Serve Tea", "Profane Gift", "Restore My Masterpiece"]) {
      const f = slice.leftOut.find((x) => x.name === name);
      expect(parseSelfAbility(structuredClone(f.item))?.allySingleEntryKey, name).toBeUndefined();
    }
  });
  it("the #981 regex single-ally descriptor is unchanged for an item that is not in the table", () => {
    const EFFECT = "Compendium.pf2e.bestiary-effects.Item.Yqq4AkZ9lrm4CcID";
    const item = {
      type: "action", name: "Test Ability",
      system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null, selfEffect: null, description: { value: `<p>The creature gives a willing humanoid within 10 feet a +1 status bonus to AC for 1 minute.</p><p>@UUID[${EFFECT}]{Effect: Synthetic Example}</p>` } },
    };
    const d = parseSelfAbility(item);
    expect(d).toMatchObject({ family: "allyEffectSingle", params: { rangeFeet: 10, targetFilter: "humanoid", effectUuid: EFFECT } });
    expect(d.allySingleEntryKey).toBeUndefined();
  });
});

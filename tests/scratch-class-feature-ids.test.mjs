// #4473: LIVE shape of a class document's feature uuids. The installed pf2e's compiled packs end each `system.items` uuid with the item's ID
// (`Compendium.pf2e.classfeatures.Item.09il38czzea0q0mt`; live check on 0.134.815 failed on that id), while the on-disk JSON ends with the NAME. Both must resolve.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { classFeatureSpecs, createScratchClassCore } from "../scripts/scratch-class-builder.mjs";

const live = {
  system: { items: {
    a: { uuid: "Compendium.pf2e.classfeatures.Item.09il38czzea0q0mt", name: "Spellstrike", level: 1 },
    b: { uuid: "Compendium.pf2e.classfeatures.Item.Hy8rid0Study0001", name: "Hybrid Study", level: 1 },
    c: { uuid: "Compendium.pf2e.classfeatures.Item.GreaterWpnSpec01", name: "Greater Weapon Specialization (Level 15)", level: 15 },
    d: { uuid: "Compendium.pf2e.classfeatures.Item.Weapon Expertise", name: "Weapon Expertise", level: 5 }, // a name tail still works
  } },
};

describe("classFeatureSpecs", () => {
  it("an id tail yields the entry's id and a slug from its display name (a trailing (Level N) dropped); a name tail yields the slug only", () => {
    expect(classFeatureSpecs(live, 20)).toEqual([
      { pack: "classfeatures", slug: "hybrid-study", id: "Hy8rid0Study0001" },
      { pack: "classfeatures", slug: "spellstrike", id: "09il38czzea0q0mt" },
      { pack: "classfeatures", slug: "weapon-expertise" },
      { pack: "classfeatures", slug: "greater-weapon-specialization", id: "GreaterWpnSpec01" },
    ]);
  });
  it("the level filter still applies", () => {
    expect(classFeatureSpecs(live, 1).map((s) => s.slug)).toEqual(["hybrid-study", "spellstrike"]);
  });
});

describe("the default pack lookup resolves by id", () => {
  const entries = [{ _id: "09il38czzea0q0mt", name: "Spellstrike" }, { _id: "other0000000000x", name: "Spellstrike" }]; // two same-named items: only the id can pick one
  let getDocument;
  beforeEach(() => {
    getDocument = vi.fn(async (id) => ({ uuid: `Compendium.pf2e.classfeatures.Item.${id}`, toObject: () => ({ _id: id, name: "Spellstrike", type: "feat" }) }));
    globalThis.game = { packs: { get: () => ({ getIndex: async () => entries, getDocument }) } };
  });
  it("an id spec picks that item even when the name is ambiguous", async () => {
    const core = createScratchClassCore({});
    const found = await core.resolveItems([{ pack: "classfeatures", slug: "spellstrike", id: "09il38czzea0q0mt" }]);
    expect(getDocument).toHaveBeenCalledWith("09il38czzea0q0mt");
    expect(found.get("classfeatures:spellstrike").uuid).toBe("Compendium.pf2e.classfeatures.Item.09il38czzea0q0mt");
  });
  it("an id the pack does not hold is refused, nothing created", async () => {
    const core = createScratchClassCore({});
    await expect(core.resolveItems([{ pack: "classfeatures", slug: "spellstrike", id: "nope000000000000" }])).rejects.toThrow(/was not found/);
  });
  it("a slug spec still resolves by name (and an ambiguous name refuses)", async () => {
    const core = createScratchClassCore({});
    await expect(core.resolveItems([{ pack: "classfeatures", slug: "spellstrike" }])).rejects.toThrow(/ambiguous/);
  });
});

describe("a custom findPackItem gets the id as a third argument only for an id spec", () => {
  it("passes (pack, slug, id) for an id spec and (pack, slug) for a name spec", async () => {
    const findPackItem = vi.fn(async (pack, slug) => ({ uuid: `u.${slug}`, source: { name: slug } }));
    const core = createScratchClassCore({ findPackItem });
    await core.resolveItems([{ pack: "classfeatures", slug: "a", id: "I1" }, { pack: "classfeatures", slug: "b" }]);
    expect(findPackItem.mock.calls).toEqual([["classfeatures", "a", "I1"], ["classfeatures", "b"]]);
  });
});

describe("both class builders read the live shape through the one function", () => {
  it("magusFeatureSpecs and gunslingerFeatureSpecs ARE classFeatureSpecs (the gunslinger's first live run takes the id path too)", async () => {
    const { magusFeatureSpecs } = await import("../scripts/scratch-magus.mjs");
    const { gunslingerFeatureSpecs } = await import("../scripts/scratch-gunslinger.mjs");
    expect(magusFeatureSpecs).toBe(classFeatureSpecs);
    expect(gunslingerFeatureSpecs).toBe(classFeatureSpecs);
    expect(gunslingerFeatureSpecs(live, 1).map((s) => s.id)).toEqual(["Hy8rid0Study0001", "09il38czzea0q0mt"]);
  });
});

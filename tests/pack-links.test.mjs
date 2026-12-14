// tests/pack-links.test.mjs
// #2819: the shared compendium-link patterns (extracted from npc-dying-abilities, #1680). Id form needs its label;
// name form may omit it; a counted link carries `{Name N}` in both forms.
import { describe, it, expect } from "vitest";
import { itemLink, countedLink } from "../scripts/pack-links.mjs";

const re = (src, flags = "") => new RegExp(`^${src}$`, flags);
const NAME = "@UUID[Compendium.pf2e.conditionitems.Item.Clumsy]{Clumsy}";
const NAME_BARE = "@UUID[Compendium.pf2e.conditionitems.Item.Clumsy]";
const ID = "@UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]{Clumsy}";
const ID_NO_LABEL = "@UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]";

describe("itemLink", () => {
  const r = re(itemLink("conditionitems", "Clumsy"));
  it("matches the name form, with or without its label", () => {
    expect(r.test(NAME)).toBe(true);
    expect(r.test(NAME_BARE)).toBe(true);
  });
  it("matches the id form with its label", () => {
    expect(r.test(ID)).toBe(true);
  });
  it("rejects an id form without a label (nothing pins it to the item)", () => {
    expect(r.test(ID_NO_LABEL)).toBe(false);
  });
  it("rejects a different condition in either form", () => {
    expect(r.test(ID.replace("{Clumsy}", "{Enfeebled}"))).toBe(false);
    expect(r.test(NAME.replace(/Clumsy/g, "Enfeebled"))).toBe(false);
  });
  it("rejects another pack", () => {
    expect(r.test(NAME.replace("conditionitems", "spells-srd"))).toBe(false);
  });
});

describe("countedLink", () => {
  const counted = (n, capture) => re(countedLink("conditionitems", "Clumsy", n, capture));
  it("matches `{Clumsy 1}` in the name form and the id form", () => {
    expect(counted("\\d+").test("@UUID[Compendium.pf2e.conditionitems.Item.Clumsy]{Clumsy 1}")).toBe(true);
    expect(counted("\\d+").test("@UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]{Clumsy 1}")).toBe(true);
  });
  it("captures the value", () => {
    expect(counted("\\d+").exec("@UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]{Clumsy 2}")[1]).toBe("2");
  });
  it("rejects a bare link, a wrong value, or a wrong condition", () => {
    expect(counted("1").test("@UUID[Compendium.pf2e.conditionitems.Item.Clumsy]")).toBe(false);
    expect(counted("1").test("@UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]{Clumsy 2}")).toBe(false);
    expect(counted("\\d+").test("@UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]{Enfeebled 1}")).toBe(false);
  });
  it("capture=true also captures the label's condition name, then the value", () => {
    const m = re(countedLink("conditionitems", "[A-Za-z-]+", "\\d+", true)).exec("@UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]{Off-Guard 2}");
    expect([m[1], m[2]]).toEqual(["Off-Guard", "2"]);
    const n = re(countedLink("conditionitems", "[A-Za-z-]+", "\\d+", true)).exec("@UUID[Compendium.pf2e.conditionitems.Item.Clumsy]{Clumsy 1}");
    expect([n[1], n[2]]).toEqual(["Clumsy", "1"]);
  });
});

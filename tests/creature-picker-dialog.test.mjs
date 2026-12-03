import { describe, it, expect, vi, afterEach } from "vitest";
import {
  PICKER_MAX_RESULTS,
  buildSearchArgs,
  searchCreatures,
  resultRowsHtml,
} from "../scripts/creature-picker-dialog.mjs";
import { addPin, removePin, pinKey } from "../scripts/encounter-pins.mjs";

afterEach(() => {
  delete globalThis.ui;
  delete globalThis.game;
});

describe("buildSearchArgs", () => {
  it("maps the form values to findCreatures parameters", () => {
    expect(buildSearchArgs({ name: "troll", minLevel: "2", maxLevel: "9", traits: ["giant"], rarity: "rare" })).toEqual({
      namePattern: "troll",
      minLevel: 2,
      maxLevel: 9,
      traits: ["giant"],
      rarity: "rare",
    });
  });
  it("omits empty fields (null level, no name, no rarity)", () => {
    expect(buildSearchArgs({ name: "  ", minLevel: "", maxLevel: "x", traits: [], rarity: "" })).toEqual({
      namePattern: null,
      minLevel: null,
      maxLevel: null,
      traits: [],
      rarity: null,
    });
  });
  it("escapes regex metacharacters in the name (namePattern is a RegExp source)", () => {
    expect(buildSearchArgs({ name: "a.b(c" }).namePattern).toBe("a\\.b\\(c");
  });
});

describe("searchCreatures", () => {
  const entry = (i) => ({ pack: "p", id: `c${i}`, name: `C${i}`, level: i % 20, rarity: "common" });
  it("passes the right arguments and returns results sorted by level then name", async () => {
    const findCreatures = vi.fn(async () => [entry(5), entry(2), entry(3)]);
    const out = await searchCreatures({ findCreatures }, { name: "c", minLevel: 1 });
    expect(findCreatures).toHaveBeenCalledWith(expect.objectContaining({ namePattern: "c", minLevel: 1 }));
    expect(out.results.map((r) => r.level)).toEqual([2, 3, 5]);
    expect(out.truncated).toBe(false);
  });
  it("caps results at 50 and flags truncation", async () => {
    const findCreatures = vi.fn(async () => Array.from({ length: 120 }, (_, i) => entry(i)));
    const out = await searchCreatures({ findCreatures }, {});
    expect(PICKER_MAX_RESULTS).toBe(50);
    expect(out.results).toHaveLength(50);
    expect(out.truncated).toBe(true);
  });
  it("returns an empty list for no matches", async () => {
    const out = await searchCreatures({ findCreatures: async () => [] }, {});
    expect(out).toEqual({ results: [], truncated: false, failed: false });
  });
  it("a thrown findCreatures notifies an error and reports failure", async () => {
    globalThis.ui = { notifications: { error: vi.fn() } };
    globalThis.game = { i18n: { localize: (k) => k } };
    const out = await searchCreatures({ findCreatures: async () => { throw new Error("x"); } }, {});
    expect(out.failed).toBe(true);
    expect(out.results).toEqual([]);
    expect(globalThis.ui.notifications.error).toHaveBeenCalledWith("PF2EDC.Encounter.PinSearchFailed");
  });
});

describe("resultRowsHtml", () => {
  it("renders name, level, rarity and escapes names", () => {
    const html = resultRowsHtml([{ pack: "p", id: "a", name: "<i>Bad</i>", level: 4, rarity: "rare" }], { levelAbbrev: "Lv" });
    expect(html).not.toContain("<i>");
    expect(html).toContain("&lt;i>Bad");
    expect(html).toContain("Lv 4");
    expect(html).toContain("rare");
    expect(html).toContain('data-index="0"');
  });
  it("shows a no-results note", () => {
    expect(resultRowsHtml([], { noResults: "Nothing" })).toContain("Nothing");
  });
  it("shows the refine note when truncated", () => {
    expect(resultRowsHtml([{ pack: "p", id: "a", name: "A", level: 1, rarity: "common" }], { truncated: true, refine: "Refine!" })).toContain("Refine!");
  });
});

describe("picker result -> pin list (add / increment / remove)", () => {
  const entry = { pack: "p", id: "a", name: "A", level: 1 };
  it("adds, increments, removes", () => {
    let pins = addPin([], entry);
    pins = addPin(pins, entry);
    expect(pins[0].count).toBe(2);
    expect(removePin(pins, pinKey(entry))).toEqual([]);
  });
});

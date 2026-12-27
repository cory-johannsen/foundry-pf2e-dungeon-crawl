// #3941: readable sample names. Every name below is made up (modules/fake-pack/...): the repo is public and real pack names never go in a test.
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { sampleDisplayName, displayNames, decodedPath } from "../scripts/sound-names.mjs";
import { ALLOWED_PREFIXES } from "../scripts/sound-slots.mjs";
import { filterLibrary } from "../scripts/ui/sound-library.mjs";

const P = (rest) => `modules/fake-pack/${rest}`;

describe("sampleDisplayName: the rules, in order", () => {
  it.each([
    ["underscores become spaces and words are Title Case", "doors/fake_door_creak.ogg", "Fake Door Creak"],
    ["hyphens too, and runs of them", "doors/fake--door-creak.mp3", "Fake Door Creak"],
    ["a trailing index becomes #n with leading zeros dropped", "doors/fake_door_creak_012.ogg", "Fake Door Creak #12"],
    ["an index of zeros is #0", "doors/fake_door_000.ogg", "Fake Door #0"],
    ["a double trailing index is joined by a hyphen", "doors/fake-sample-001-04.ogg", "Fake Sample #1-4"],
    ["a one-digit index", "doors/fake_door_creak_3.wav", "Fake Door Creak #3"],
    ["#1 and #12 stay distinguishable", "doors/fake_creak_1.ogg", "Fake Creak #1"],
    ["a five-digit run is not an index (kept as a word)", "doors/fake_creak_12345.ogg", "Fake Creak 12345"],
    ["a malformed percent escape keeps the raw text", "doors/fake%ZZ_creak.ogg", "fake%ZZ Creak"],
    ["a well-formed escape is decoded (a space)", "doors/Fake%20Door%20Creak%2002.ogg", "Fake Door Creak #2"],
    ["a letter-and-digit code token keeps its digits, first letter capitalised", "water/fake_h2o_splash_01.ogg", "Fake H2o Splash #1"],
    ["a decimal token is kept intact", "mix/fake_5.1_mix.ogg", "Fake 5.1 Mix"],
    ["a short ALL-CAPS word stays as written", "mix/fake_BOOM_hit.ogg", "Fake BOOM Hit"],
    ["a long ALL-CAPS word becomes Title Case", "mix/fake_LOUDER_hit.ogg", "Fake Louder Hit"],
    ["mixed case is kept", "mix/fakeDoor_Creak.ogg", "fakeDoor Creak"],
    ["the extension is dropped whatever its case", "mix/fake_hit.OGG", "Fake Hit"],
    ["every audio extension", "mix/fake_hit.flac", "Fake Hit"],
    ["a name with fewer than 3 letters takes its folder", "fake-impacts/Qz018.ogg", "Fake Impacts · Qz #18"],
    ["an all-digit name takes its folder", "fake-impacts/012.ogg", "Fake Impacts · #12"],
    ["the folder prefix drops the folder's own index", "fake-impacts-02/ab_07.ogg", "Fake Impacts · Ab #7"],
    ["a name with no folder and few letters falls back to itself", "ab.ogg", "Ab"],
    // #3941 live read (verifier, shapes only): a variant number that is NOT trailing, with one more word after it, is still the variant index
    ["a mid-name padded variant number followed by a word is the index, shown at the end", "mix/Fake_0000_Door_Slam_Hard_000_Shut.ogg", "Fake 0000 Door Slam Hard Shut #0"],
    ["only the LAST digit-only token is the index; a trailing one still wins", "mix/fake_02_door_slam_07.ogg", "Fake 02 Door Slam #7"],
    ["a mid-name digit token before the last word", "mix/fake_door_03_shut_hard.ogg", "Fake Door Shut Hard #3"],
    // round 3 (verifier, shapes only): a leading number (any length) and a non-trailing 4-digit number are part of the name, written as they are
    ["a leading four-digit token is kept in place", "mix/0000_Fake_Door_Slam.ogg", "0000 Fake Door Slam"],
    ["a leading four-digit token with a trailing index keeps both", "mix/1984_fake_door_slam_07.ogg", "1984 Fake Door Slam #7"],
    ["a leading one-digit token is kept in place", "mix/2_fake_door_slam.ogg", "2 Fake Door Slam"],
    ["a non-trailing 4-digit token that is not first stays; the 1-3 digit one is the index", "mix/fake_0000_door_slam_hard_000_shut.ogg", "Fake 0000 Door Slam Hard Shut #0"],
    ["a non-trailing 4-digit token alone stays in place", "mix/fake_0420_door_slam.ogg", "Fake 0420 Door Slam"],
  ])("%s", (_n, rest, want) => {
    expect(sampleDisplayName(rest.startsWith("modules/") || !rest.includes("/") ? rest : P(rest))).toBe(want);
  });
  it("a name longer than 60 characters is cut at the last word boundary before the limit, never inside a word, with an ellipsis (the full text is the tooltip)", () => {
    const path = P("fake_creaking_wooden_door_slamming_shut_hardly_inside_enormous_stone_hall_01.ogg");
    const shown = sampleDisplayName(path);
    expect(shown).toBe("Fake Creaking Wooden Door Slamming Shut Hardly Inside…");
    expect(shown.length).toBeLessThanOrEqual(60);
    expect(displayNames([{ path }])[0].title).toBe(path);
  });
  it("the cut keeps whole words whatever the word lengths", () => {
    for (const w of [3, 5, 7, 9, 11]) {
      const path = P(`${Array.from({ length: 24 }, () => "a".repeat(w)).join("_")}.ogg`);
      const shown = sampleDisplayName(path);
      expect(shown.length).toBeLessThanOrEqual(60);
      expect(shown.endsWith("…")).toBe(true);
      for (const word of shown.slice(0, -1).split(" ")) expect(word).toHaveLength(w);
    }
  });
  it("the limit is measured on the FINAL string (words plus the #N suffix): exactly 60 is kept whole, 61 gets the ellipsis", () => {
    const five = "abcdefghi_".repeat(5); // five 9-letter words: 50 characters shown with their spaces
    const sixty = sampleDisplayName(P(`${five}abcdefg_07.ogg`)); // 50 + 7 + " #7" = 60
    expect(sixty).toBe("Abcdefghi Abcdefghi Abcdefghi Abcdefghi Abcdefghi Abcdefg #7");
    expect(sixty).toHaveLength(60);
    const sixtyOne = sampleDisplayName(P(`${five}abcdefgh_07.ogg`)); // 50 + 8 + " #7" = 61
    expect(sixtyOne.endsWith("…")).toBe(true);
    expect(sixtyOne.length).toBeLessThanOrEqual(60);
  });
  it("a name of exactly 60 characters is never given an ellipsis, one of 61 is", () => {
    const build = (len) => {
      // words of 'abcdefghi' (9 letters) joined by single spaces, then an index: choose the word count and trailing word length to hit len exactly
      let text = "Abcdefghi Abcdefghi Abcdefghi Abcdefghi Abcdefghi Abcdefghi"; // 59 chars
      return { text, len: text.length };
    };
    const base = build(0);
    expect(base.len).toBe(59);
    const mkPath = (name) => P(`${name}.ogg`);
    expect(sampleDisplayName(mkPath("abcdefghi_".repeat(5) + "abcdefghi"))).toBe(base.text); // 59: whole
    expect(sampleDisplayName(mkPath("abcdefghi_".repeat(5) + "abcdefghij"))).toBe("Abcdefghi Abcdefghi Abcdefghi Abcdefghi Abcdefghi Abcdefghij"); // 60: whole
    const sixtyOne = sampleDisplayName(mkPath("abcdefghi_".repeat(5) + "abcdefghijk"));
    expect(sixtyOne).toBe("Abcdefghi Abcdefghi Abcdefghi Abcdefghi Abcdefghi…"); // 61: ellipsis, cut at the word boundary
  });
  it("a single word longer than the limit is cut hard (the fallback)", () => {
    const shown = sampleDisplayName(P(`${"a".repeat(100)}.ogg`));
    expect(shown).toHaveLength(60);
    expect(shown.endsWith("…")).toBe(true);
  });
  it("never throws and never returns empty for a non-empty path", () => {
    for (const p of ["", "/", "///", "%", "%E0%A4%A", ".ogg", "a/.ogg", null, undefined, 12, "x/y/"]) {
      expect(() => sampleDisplayName(p)).not.toThrow();
    }
    for (const p of ["%", "%E0%A4%A", ".ogg", "a/.ogg"]) expect(sampleDisplayName(p)).not.toBe("");
    expect(sampleDisplayName("")).toBe("");
  });
});

describe("displayNames: the tooltip and the duplicate folder hint", () => {
  it("each row gets the decoded path as its title", () => {
    const [row] = displayNames([{ path: P("a%20b/fake_hit.ogg"), name: "fake_hit.ogg" }]);
    expect(row).toMatchObject({ display: "Fake Hit", title: "modules/fake-pack/a b/fake_hit.ogg", name: "fake_hit.ogg" });
    expect(row.hint).toBeUndefined();
    expect(decodedPath(P("a%20b/x.ogg"))).toBe("modules/fake-pack/a b/x.ogg");
  });
  it("two rows that read the same in different folders both get the folder as a hint", () => {
    const rows = displayNames([{ path: P("one/fake_hit_01.ogg") }, { path: P("two/fake-hit-01.ogg") }, { path: P("two/other.ogg") }]);
    expect(rows.map((r) => r.hint)).toEqual(["one", "two", undefined]);
  });
  it("the same file twice in one folder gets no hint", () => {
    const rows = displayNames([{ path: P("one/fake_hit.ogg") }, { path: P("one/fake_hit.ogg") }]);
    expect(rows.map((r) => r.hint)).toEqual([undefined, undefined]);
  });
  it("two samples that differ only by index stay distinguishable and need no hint", () => {
    const rows = displayNames([{ path: P("one/fake_hit_1.ogg") }, { path: P("one/fake_hit_12.ogg") }]);
    expect(rows.map((r) => r.display)).toEqual(["Fake Hit #1", "Fake Hit #12"]);
    expect(rows.every((r) => r.hint === undefined)).toBe(true);
  });
  it("an empty or missing list is an empty list", () => {
    expect(displayNames([])).toEqual([]);
    expect(displayNames(undefined)).toEqual([]);
  });
});

describe("the library lists readable names and searches name, raw name, folder and path", () => {
  const library = {
    packs: [{ pack: "fake-pack", capped: false, folders: [
      { folder: "modules/fake-pack/doors", files: [{ path: P("doors/fake_door_creak_012.ogg"), name: "fake_door_creak_012.ogg" }, { path: P("doors/slam_01.ogg"), name: "slam_01.ogg" }] },
    ] }],
    failed: [],
  };
  const names = (query) => (filterLibrary(library, { query }).packs[0]?.folders[0]?.rows ?? []).map((r) => r.display);
  it("a row carries its readable name and the path tooltip", () => {
    const rows = filterLibrary(library, { openFolders: new Set(["modules/fake-pack/doors"]) }).packs[0].folders[0].rows;
    expect(rows.map((r) => [r.display, r.title])).toEqual([["Fake Door Creak #12", P("doors/fake_door_creak_012.ogg")], ["Slam #1", P("doors/slam_01.ogg")]]);
    expect(rows[0].name).toBe("fake_door_creak_012.ogg"); // the raw name stays
  });
  it("finds a file by its readable name", () => expect(names("door creak #12")).toEqual(["Fake Door Creak #12"]));
  it("finds a file by its raw name", () => expect(names("creak_012")).toEqual(["Fake Door Creak #12"]));
  it("finds a file by its path", () => expect(names("fake-pack/doors/slam")).toEqual(["Slam #1"]));
  it("finds every file of a folder by the folder", () => expect(names("fake-pack/doors")).toHaveLength(2));
  it("finds nothing for an unrelated query", () => expect(names("nothing-like-this")).toEqual([]));
});

describe("the repository stays free of real sample names (public repo)", () => {
  // Only the files this feature adds are checked: older tests predate the rule. The prefixes come from the module's own allow-list at run time.
  const real = ALLOWED_PREFIXES.filter((p) => p.startsWith("modules/") && !p.includes("pf2e-dungeon-crawl"));
  const files = ["tests/sound-names.test.mjs", "scripts/sound-names.mjs", "docs/superpowers/specs/2026-12-26-sound-sample-display-names-design.md", "docs/superpowers/plans/2026-12-26-sound-sample-display-names.md"];
  it("derives its prefixes (not vacuous)", () => expect(real.length).toBeGreaterThanOrEqual(2));
  it.each(files)("%s names no real pack folder", (file) => {
    const text = readFileSync(`${process.cwd()}/${file}`, "utf8");
    for (const prefix of real) expect(text.includes(prefix), `${file} contains ${prefix}`).toBe(false);
  });
});

describe("the templates render the readable name with the path as a tooltip, and the buttons keep the raw path", () => {
  const read = (f) => readFileSync(`${process.cwd()}/${f}`, "utf8");
  const preview = read("templates/sound-preview.hbs");
  const row = read("templates/partials/sound-sample-row.hbs");
  it("the pool, layer and candidate rows each print the name span with the title and the muted hint", () => {
    expect((preview.match(/<span class="pf2edc-sound-name" title="\{\{this\.title\}\}">\{\{this\.display\}\}<\/span>\{\{#if this\.hint\}\}<small class="pf2edc-sound-name__hint">\{\{this\.hint\}\}<\/small>\{\{\/if\}\}/g) ?? [])).toHaveLength(3);
    expect(preview).not.toContain("<span>{{this.name}}</span>");
  });
  it("the library row prints the same", () => {
    expect(row).toContain('title="{{this.title}}">{{this.display}}</span>');
    expect(row).toContain("pf2edc-sound-name__hint");
  });
  it("Play, Remove and assign buttons still carry the raw path", () => {
    expect(preview).toContain('data-action="removeFromLayer" data-slot="{{this.slot}}" data-layer="{{this.layer}}" data-sound-path="{{this.path}}"');
    expect(row).toContain('data-action="play" data-sound-path="{{this.path}}"');
    expect(row).toContain('data-action="assignUse" data-sound-path="{{this.path}}"');
  });
});

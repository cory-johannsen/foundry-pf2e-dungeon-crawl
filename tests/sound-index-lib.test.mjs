// #2474: sound index library (tags, markdown render/parse, merge). Pure; all
// names are made up (licence: no real pack file or folder name is committed).
import { describe, it, expect } from "vitest";
import { normalizeTags, tagWarnings, renderIndex, parseIndex, mergeTags, splitMissing } from "../tools/lib/sound-index.mjs";

const KEYS = ["doorOpen", "heal", "condition.prone"];
const packs = {
  "fake-pack": {
    "Folder A": ["alpha one.ogg", "beta two.ogg"],
    "Folder B/Sub": ["gamma three.ogg"],
  },
};
const tags = { "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen", "hit"], "Folder B/Sub/gamma three.ogg": ["heal"] } };

describe("fixtures are made-up (licence guard)", () => {
  it("every fixture pack id and path is the fake pack", () => {
    for (const id of Object.keys(packs)) expect(id).toBe("fake-pack");
    for (const id of Object.keys(tags)) expect(id).toBe("fake-pack");
    for (const id of Object.keys(tags)) for (const rel of Object.keys(tags[id])) expect(`modules/${id}/${rel}`.startsWith("modules/fake-pack/")).toBe(true);
  });
});

describe("normalizeTags", () => {
  it("trims, drops empties and non-strings, dedupes, sorts", () => {
    expect(normalizeTags([" hit ", "heal", "hit", "", "  ", 5, null, "Heal"])).toEqual(["Heal", "heal", "hit"]);
  });
  it("a non-array is no tags", () => {
    expect(normalizeTags(undefined)).toEqual([]);
    expect(normalizeTags("hit")).toEqual([]);
  });
});

describe("tagWarnings", () => {
  it("warns did-you-mean for a near miss of a slot key", () => {
    const w = tagWarnings(["doorOpne"], KEYS);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain("did you mean doorOpen");
  });
  it("does not warn for slot keys, free tags, or far-off unknown tags", () => {
    expect(tagWarnings(["doorOpen", "hit", "miss", "impact", "ambient", "totally different thing"], KEYS)).toEqual([]);
  });
});

describe("mergeTags with a baseline (what the tool last wrote)", () => {
  const base = { "fake-pack": { "Folder A/alpha one.ogg": ["hit"] } };
  it("a file whose markdown tags equal the baseline keeps the json's (json was edited)", () => {
    const json = { "fake-pack": { "Folder A/alpha one.ogg": ["heal"] } };
    const md = { "fake-pack": { "Folder A/alpha one.ogg": ["hit"], "Folder A/beta two.ogg": [] } };
    expect(mergeTags(json, md, base)).toEqual(json);
  });
  it("a file whose markdown tags differ from the baseline takes the markdown's, including a clear", () => {
    const json = { "fake-pack": { "Folder A/alpha one.ogg": ["hit"] } };
    expect(mergeTags(json, { "fake-pack": { "Folder A/alpha one.ogg": ["miss"] } }, base)).toEqual({ "fake-pack": { "Folder A/alpha one.ogg": ["miss"] } });
    expect(mergeTags(json, { "fake-pack": { "Folder A/alpha one.ogg": [] } }, base)).toEqual({});
  });
});

describe("renderIndex / parseIndex", () => {
  it("groups by module then folder with tags and override marks", () => {
    const md = renderIndex({ packs, tags, overrides: { heal: ["modules/fake-pack/Folder B/Sub/gamma three.ogg"] }, missing: {} });
    expect(md).toContain("## fake-pack");
    expect(md).toContain("### Folder A");
    expect(md).toContain("### Folder B/Sub");
    expect(md).toContain("- alpha one.ogg — tags: doorOpen, hit");
    expect(md).toContain("- beta two.ogg — tags: \n");
    expect(md).toContain("- gamma three.ogg — tags: heal · override: heal");
  });
  it("round-trips tags and tolerates the override mark", () => {
    const md = renderIndex({ packs, tags, overrides: { heal: ["modules/fake-pack/Folder B/Sub/gamma three.ogg"] }, missing: {} });
    const { tags: back, problems } = parseIndex(md);
    expect(problems).toEqual([]);
    expect(mergeTags({}, back)).toEqual(tags); // untagged files are listed with no tags
  });
  it("an edited bullet's tags replace the JSON's for that file only", () => {
    const md = renderIndex({ packs, tags, overrides: {}, missing: {} }).replace("- alpha one.ogg — tags: doorOpen, hit", "- alpha one.ogg — tags: heal").replace("- beta two.ogg — tags: ", "- beta two.ogg — tags: ambient");
    const merged = mergeTags(tags, parseIndex(md).tags);
    expect(merged["fake-pack"]["Folder A/alpha one.ogg"]).toEqual(["heal"]);
    expect(merged["fake-pack"]["Folder A/beta two.ogg"]).toEqual(["ambient"]);
    expect(merged["fake-pack"]["Folder B/Sub/gamma three.ogg"]).toEqual(["heal"]);
  });
  it("deleting a bullet's tags clears them in the merge", () => {
    const md = renderIndex({ packs, tags, overrides: {}, missing: {} }).replace("- alpha one.ogg — tags: doorOpen, hit", "- alpha one.ogg — tags: ");
    const merged = mergeTags(tags, parseIndex(md).tags);
    expect(merged["fake-pack"]["Folder A/alpha one.ogg"]).toBeUndefined();
    expect(merged["fake-pack"]["Folder B/Sub/gamma three.ogg"]).toEqual(["heal"]);
  });
  it("a bullet that does not parse is reported with its 1-based line and kept under Unparsed lines on the next render", () => {
    const md = renderIndex({ packs, tags, overrides: {}, missing: {} }).replace("- beta two.ogg — tags: ", "- beta two.ogg — tag: oops");
    const lines = md.split("\n");
    const lineNo = lines.findIndex((l) => l.includes("tag: oops")) + 1;
    const { problems } = parseIndex(md);
    expect(problems).toEqual([{ line: lineNo, text: "- beta two.ogg — tag: oops", hint: expect.stringContaining("tags:") }]);
    const again = renderIndex({ packs, tags, overrides: {}, missing: {}, unparsed: problems.map((p) => p.text) });
    expect(again).toContain("## Unparsed lines");
    expect(again).toContain("- beta two.ogg — tag: oops");
    // and it survives another round (reported again, never dropped)
    expect(parseIndex(again).problems.map((p) => p.text)).toEqual(["- beta two.ogg — tag: oops"]);
  });
  it("a bullet before any heading is a problem", () => {
    expect(parseIndex("- stray.ogg — tags: x\n").problems).toHaveLength(1);
  });
  it("a missing file is under ## Missing with its tags and returns to its folder when present", () => {
    const { present, missing } = splitMissing(tags, new Set(["fake-pack/Folder A/alpha one.ogg"]));
    expect(present).toEqual({ "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen", "hit"] } });
    expect(missing).toEqual({ "fake-pack": { "Folder B/Sub/gamma three.ogg": ["heal"] } });
    const md = renderIndex({ packs: { "fake-pack": { "Folder A": ["alpha one.ogg"] } }, tags: present, overrides: {}, missing });
    expect(md).toContain("## Missing");
    expect(md).toContain("- Folder B/Sub/gamma three.ogg — tags: heal");
    expect(mergeTags({}, parseIndex(md).tags)).toEqual(tags);
    // reappears
    const back = splitMissing(tags, new Set(["fake-pack/Folder A/alpha one.ogg", "fake-pack/Folder B/Sub/gamma three.ogg"]));
    expect(back.missing).toEqual({});
    expect(back.present).toEqual(tags);
  });
  it("root-level files render under folder '.' and round-trip", () => {
    const p = { "fake-pack": { ".": ["root one.ogg"] } };
    const t = { "fake-pack": { "root one.ogg": ["ambient"] } };
    const md = renderIndex({ packs: p, tags: t, overrides: {}, missing: {} });
    expect(md).toContain("### .");
    expect(mergeTags({}, parseIndex(md).tags)).toEqual(t);
  });
});

describe("the proposed mark (#4403)", () => {
  const proposals = { "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen", "heal"] } };
  it("renders after the tags and parseIndex never returns it as a tag", () => {
    const md = renderIndex({ slotKeys: KEYS, packs, tags, proposals });
    expect(md).toContain("- alpha one.ogg — tags: doorOpen, hit · proposed: doorOpen, heal");
    expect(parseIndex(md).tags["fake-pack"]["Folder A/alpha one.ogg"]).toEqual(["doorOpen", "hit"]);
    expect(parseIndex(md).problems).toEqual([]);
  });
  it("a typed `tags: doorOpen · proposed: heal` parses to doorOpen only", () => {
    const md = ["## fake-pack", "", "### Folder A", "", "- alpha one.ogg — tags: doorOpen · proposed: heal", ""].join("\n");
    expect(parseIndex(md).tags["fake-pack"]["Folder A/alpha one.ogg"]).toEqual(["doorOpen"]);
  });
  it("a proposed mark with empty tags parses to no tags", () => {
    const md = ["## fake-pack", "", "### Folder A", "", "- alpha one.ogg — tags:  · proposed: heal", ""].join("\n");
    expect(parseIndex(md).tags["fake-pack"]["Folder A/alpha one.ogg"]).toEqual([]);
  });
  it("the single-space form `tags: · proposed: heal` also parses to no tags and no problem", () => {
    const md = ["## fake-pack", "", "### Folder A", "", "- alpha one.ogg — tags: · proposed: heal", ""].join("\n");
    expect(parseIndex(md).problems).toEqual([]);
    expect(parseIndex(md).tags["fake-pack"]["Folder A/alpha one.ogg"]).toEqual([]);
  });
  it("no proposals renders no mark", () => {
    expect(renderIndex({ slotKeys: KEYS, packs, tags })).not.toMatch(/^- .* — tags:.*proposed:/m);
  });
});

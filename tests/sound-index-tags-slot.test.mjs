// #2784: every sound-index entry renders an explicit empty `— tags: ` slot; a wrongly edited line is reported
// with its line number and a hint. All names are made up (licence: no real pack file or folder name is committed).
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderIndex, parseIndex, mergeTags } from "../tools/lib/sound-index.mjs";
import { runSoundIndex, nodeDeps } from "../tools/sound-index.mjs";

const packs = { "fake-pack": { "Folder A": ["alpha one.ogg", "beta two.ogg"] } };
const render = (extra = {}) => renderIndex({ packs, tags: {}, overrides: {}, missing: {}, ...extra });
const bullets = (md) => md.split("## fake-pack").slice(1).join("## fake-pack").split("\n").filter((l) => l.startsWith("- "));
const wrap = (...lines) => ["## fake-pack", "", "### Folder A", "", ...lines, ""].join("\n");

describe("the empty tags slot is rendered on every entry", () => {
  it("plain entry", () => {
    expect(bullets(render())).toEqual(["- alpha one.ogg — tags: ", "- beta two.ogg — tags: "]);
  });
  it("tagged entry keeps its tags, the untagged one has the slot", () => {
    const md = render({ tags: { "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen", "hit"] } } });
    expect(bullets(md)).toEqual(["- alpha one.ogg — tags: doorOpen, hit", "- beta two.ogg — tags: "]);
  });
  it("override and derived marks follow the slot", () => {
    const md = render({ overrides: { heal: ["modules/fake-pack/Folder A/alpha one.ogg"] }, derive: (p) => (p.endsWith("beta two.ogg") ? { shortlist: ["heal"], default: [], pattern: [], replaced: [] } : null) });
    expect(bullets(md)).toEqual(["- alpha one.ogg — tags:  · override: heal", "- beta two.ogg — tags:  · shortlist: heal"]);
  });
  it("Missing entries have the slot too", () => {
    const md = render({ missing: { "fake-pack": { "Gone/old.ogg": [], "Gone/kept.ogg": ["heal"] } } });
    const tail = md.split("## Missing")[1];
    expect(bullets(tail)).toEqual(["- Gone/kept.ogg — tags: heal", "- Gone/old.ogg — tags: "]);
  });
  it("render -> parse -> render is a fixed point (slot, tags, marks)", () => {
    const opts = { tags: { "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen"] } }, overrides: { heal: ["modules/fake-pack/Folder A/beta two.ogg"] }, missing: { "fake-pack": { "Gone/old.ogg": [] } }, derive: () => ({ shortlist: ["heal"], default: [], pattern: [], replaced: [] }) };
    const md = render(opts);
    const { tags, problems } = parseIndex(md);
    expect(problems).toEqual([]);
    expect(render({ ...opts, tags: mergeTags({}, tags) })).toBe(md);
  });
  it("the header explains the slot with a worked example and the long dash", () => {
    const head = render().split("## fake-pack")[0];
    expect(head).toContain("- example-file-01.ogg — tags: strikeMissSlashing");
    expect(head).toMatch(/where to type/i);
    expect(head).toMatch(/long dash/i);
    expect(head).toMatch(/never read back/i);
  });
});

describe("parsing the slot", () => {
  it("an empty slot (with or without the trailing space, with marks) is no tags and no problem", () => {
    for (const line of ["- a.ogg — tags: ", "- a.ogg — tags:", "- a.ogg — tags:  · shortlist: heal", "- a.ogg — tags: · shortlist: heal"]) {
      const r = parseIndex(wrap(line));
      expect(r.problems).toEqual([]);
      expect(r.tags).toEqual({ "fake-pack": { "Folder A/a.ogg": [] } });
    }
  });
  it("tags typed into the slot are read back and survive a merge and re-render", () => {
    const md = render({ derive: () => ({ shortlist: ["heal"], default: [], pattern: [], replaced: [] }) }).replace("- alpha one.ogg — tags: ", "- alpha one.ogg — tags: strikeX");
    const r = parseIndex(md);
    expect(r.problems).toEqual([]);
    const merged = mergeTags({}, r.tags, {});
    expect(merged).toEqual({ "fake-pack": { "Folder A/alpha one.ogg": ["strikeX"] } });
    expect(bullets(render({ tags: merged, derive: () => ({ shortlist: ["heal"], default: [], pattern: [], replaced: [] }) }))[0]).toBe("- alpha one.ogg — tags: strikeX · shortlist: heal");
  });
  it("an empty slot over json-held tags does not clear them (baseline equal) but an edit still wins", () => {
    const json = { "fake-pack": { "Folder A/alpha one.ogg": ["heal"] } };
    const base = { "fake-pack": {} };
    const empty = parseIndex(render()).tags;
    expect(mergeTags(json, empty, base)).toEqual(json);
    const typed = parseIndex(render().replace("- alpha one.ogg — tags: ", "- alpha one.ogg — tags: hit")).tags;
    expect(mergeTags(json, typed, base)).toEqual({ "fake-pack": { "Folder A/alpha one.ogg": ["hit"] } });
  });
  it("the OLD format (no slot) with several tags and marks parses unchanged", () => {
    const old = wrap("- a.ogg — tags: x, y, z · override: heal · default: heal · shortlist: doorOpen, doorLock · pattern: creatureDeath (replaced)", "- b.ogg", "- c.ogg · shortlist: heal", "- d.ogg — tags: only");
    const r = parseIndex(old);
    expect(r.problems).toEqual([]);
    expect(r.tags["fake-pack"]).toEqual({ "Folder A/a.ogg": ["x", "y", "z"], "Folder A/b.ogg": [], "Folder A/c.ogg": [], "Folder A/d.ogg": ["only"] });
  });
  it("`tags: strikeMissSlashing` stays valid", () => {
    expect(parseIndex(wrap("- a.ogg — tags: strikeMissSlashing")).problems).toEqual([]);
  });
});

describe("a wrongly edited line is reported with its line number and a hint", () => {
  const cases = [
    ["a derived mark pasted into the tag list", "- a.ogg — tags: x, shortlist: strikeX", /contains `:`/],
    ["a default mark as the only tag", "- a.ogg — tags: default: x", /contains `:`/],
    ["a hyphen instead of the em dash", "- a.ogg - tags: x", /use the long dash/],
    ["an en dash instead of the em dash", "- a.ogg – tags: x", /use the long dash/],
    ["no dash before tags", "- a.ogg tags: x", /dash is missing/],
    ["no colon after tags", "- a.ogg — tags x", /needs a colon/],
    ["the singular marker", "- a.ogg — tag: x", /plural/],
  ];
  for (const [label, line, hint] of cases) {
    it(label, () => {
      const md = wrap("- ok.ogg — tags: ", line);
      const r = parseIndex(md);
      expect(r.problems).toHaveLength(1);
      expect(r.problems[0].line).toBe(md.split("\n").indexOf(line) + 1);
      expect(r.problems[0].text).toBe(line);
      expect(r.problems[0].hint).toMatch(hint);
      expect(r.problems[0].hint).not.toContain("\n");
      expect(JSON.stringify(r.tags)).not.toContain("tags"); // never taken as a file name
    });
  }
  it("a hyphen typo is not merged into the tags as a new file", () => {
    const r = parseIndex(wrap("- a.ogg - tags: x"));
    expect(r.tags).toEqual({});
  });
  it("legitimate names are not flagged", () => {
    const r = parseIndex(wrap("- fake-pack-door - big.ogg — tags: ", "- fake-pack-door - big.ogg", "- stags.ogg — tags: x", "- my-tags-file.ogg", "- tagsfile.ogg — tags: a"));
    expect(r.problems).toEqual([]);
    expect(Object.keys(r.tags["fake-pack"])).toEqual(["Folder A/fake-pack-door - big.ogg", "Folder A/stags.ogg", "Folder A/my-tags-file.ogg", "Folder A/tagsfile.ogg"]);
  });
});

describe("the Unparsed section", () => {
  it("renders a hint line that is not a bullet, with the line's own position, and strings still work", () => {
    const md = render({ unparsed: [{ text: "- a.ogg - tags: x", line: 3, hint: "use the long dash" }, "- plain string"] });
    const lines = md.split("\n");
    const at = lines.indexOf("- a.ogg - tags: x");
    expect(lines[at + 1]).toBe(`  ↳ line ${at + 1}: use the long dash`);
    expect(lines[at + 2]).toBe("- plain string");
    expect(lines.filter((l) => l.includes("↳"))).toHaveLength(1);
  });
  it("the hint is regenerated, never accumulated, over repeated parse and render", () => {
    let md = wrap("- a.ogg - tags: x");
    let last;
    for (let i = 0; i < 3; i++) {
      const r = parseIndex(md);
      expect(r.problems).toHaveLength(1);
      expect(r.problems[0].hint).toBeTruthy();
      md = render({ unparsed: r.problems });
      expect(md.split("\n").filter((l) => l.includes("↳"))).toHaveLength(1);
      if (i > 0) expect(md).toBe(last);
      last = md;
    }
  });
});

describe("end to end through the real tool", () => {
  let root, dataDir, outDir;
  const touch = (rel) => {
    const p = join(dataDir, "modules", rel);
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, "not audio, never read");
  };
  const run = () => runSoundIndex({ dataDir, outDir, modules: ["fake-pack"], slotKeys: ["doorOpen"], ...nodeDeps() });
  const md = () => readFileSync(join(outDir, "sound-index.md"), "utf8");
  const json = () => JSON.parse(readFileSync(join(outDir, "sound-tags.json"), "utf8"));
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "sound-index-slot-"));
    dataDir = join(root, "Data");
    outDir = join(root, "local", "sound-index");
    touch("fake-pack/Folder A/alpha one.ogg");
    touch("fake-pack/Folder A/beta two.ogg");
    touch("fake-pack/Folder A/gamma three.ogg");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("run 1 renders the slot, run 2 reads tags and reports mistakes, run 3 is a fixed point", async () => {
    await run();
    expect(bullets(md())).toEqual(["- alpha one.ogg — tags: ", "- beta two.ogg — tags: ", "- gamma three.ogg — tags: "]);
    const edited = md().replace("- alpha one.ogg — tags: ", "- alpha one.ogg — tags: strikeX").replace("- beta two.ogg — tags: ", "- beta two.ogg - tags: x").replace("- gamma three.ogg — tags: ", "- gamma three.ogg — tags: a, shortlist: y");
    writeFileSync(join(outDir, "sound-index.md"), edited);
    const lineOf = (s) => edited.split("\n").findIndex((l) => l.startsWith(s)) + 1;
    const r2 = await run();
    expect(json().packs["fake-pack"]).toEqual({ "Folder A/alpha one.ogg": ["strikeX"] });
    expect(r2.problems.map((p) => [p.line, p.text])).toEqual([
      [lineOf("- beta two.ogg"), "- beta two.ogg - tags: x"],
      [lineOf("- gamma three.ogg"), "- gamma three.ogg — tags: a, shortlist: y"],
    ]);
    for (const p of r2.problems) expect(p.hint).toBeTruthy();
    expect(r2.output.join("\n")).toContain(`line ${lineOf("- beta two.ogg")}`);
    expect(r2.output.join("\n")).toContain(r2.problems[0].hint);
    const after2 = md();
    expect(after2.split("\n## Unparsed lines")[1]).toContain("- beta two.ogg - tags: x");
    expect(after2.split("\n## Unparsed lines")[1]).toContain("↳");
    expect(after2).toContain("- alpha one.ogg — tags: strikeX");
    expect(bullets(after2.split("\n## Unparsed lines")[0])).toContain("- beta two.ogg — tags: ");
    await run();
    const after3 = md();
    expect(after3).toBe(after2);
    const r4 = await run();
    expect(md()).toBe(after3);
    expect(after3.split("\n").filter((l) => l.includes("↳"))).toHaveLength(2);
    expect(r4.problems).toHaveLength(2);
  });

  it("an empty slot does not clear tags held in the json", async () => {
    await run();
    writeFileSync(join(outDir, "sound-tags.json"), JSON.stringify({ version: 1, packs: { "fake-pack": { "Folder A/beta two.ogg": ["heal"] } } }));
    await run();
    expect(json().packs["fake-pack"]["Folder A/beta two.ogg"]).toEqual(["heal"]);
    expect(md()).toContain("- beta two.ogg — tags: heal");
  });
});

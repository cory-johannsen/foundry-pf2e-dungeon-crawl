// #2474: sound index CLI core, run against a temp data folder of made-up modules
// (licence: no real pack file or folder name is committed).
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSoundIndex, nodeDeps, defaultModules } from "../tools/sound-index.mjs";

let root, dataDir, outDir;
const KEYS = ["doorOpen", "heal"];
const touch = (rel) => {
  const p = join(dataDir, "modules", rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, "not audio, never read");
};
const run = (extra = {}) => runSoundIndex({ dataDir, outDir, modules: ["fake-pack"], slotKeys: KEYS, ...nodeDeps(), ...extra });
const md = () => readFileSync(join(outDir, "sound-index.md"), "utf8");
const json = () => JSON.parse(readFileSync(join(outDir, "sound-tags.json"), "utf8"));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sound-index-"));
  dataDir = join(root, "Data");
  outDir = join(root, "local", "sound-index");
  touch("fake-pack/Folder A/alpha one.ogg");
  touch("fake-pack/Folder A/beta two.mp3");
  touch("fake-pack/Folder A/readme.txt");
  touch("fake-pack/Folder B/gamma three.ogg");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("runSoundIndex", () => {
  it("first run writes the grouped markdown (audio only) and an empty-tag json", async () => {
    const r = await run();
    expect(json()).toEqual({ version: 1, packs: {} });
    expect(md()).toContain("## fake-pack");
    expect(md()).toContain("### Folder A");
    expect(md()).toContain("- alpha one.ogg");
    expect(md()).toContain("- gamma three.ogg");
    expect(md()).not.toContain("readme.txt");
    expect(r.counts.files).toBe(3);
  });

  it("a tag added in the markdown lands in the json and survives further runs", async () => {
    await run();
    writeFileSync(join(outDir, "sound-index.md"), md().replace("- alpha one.ogg — tags: ", "- alpha one.ogg — tags: doorOpen"));
    await run();
    expect(json().packs["fake-pack"]["Folder A/alpha one.ogg"]).toEqual(["doorOpen"]);
    await run();
    expect(json().packs["fake-pack"]["Folder A/alpha one.ogg"]).toEqual(["doorOpen"]);
    expect(md()).toContain("- alpha one.ogg — tags: doorOpen");
  });

  it("a tag added in the json appears in the markdown", async () => {
    await run();
    writeFileSync(join(outDir, "sound-tags.json"), JSON.stringify({ version: 1, packs: { "fake-pack": { "Folder B/gamma three.ogg": ["heal", "hit"] } } }));
    await run();
    expect(md()).toContain("- gamma three.ogg — tags: heal, hit");
  });

  it("a removed file moves to Missing with its tags and returns when it reappears", async () => {
    await run();
    writeFileSync(join(outDir, "sound-tags.json"), JSON.stringify({ version: 1, packs: { "fake-pack": { "Folder B/gamma three.ogg": ["heal"] } } }));
    rmSync(join(dataDir, "modules/fake-pack/Folder B/gamma three.ogg"));
    await run();
    expect(md()).toContain("## Missing");
    expect(md()).toContain("- Folder B/gamma three.ogg — tags: heal");
    expect(json().packs["fake-pack"]["Folder B/gamma three.ogg"]).toEqual(["heal"]);
    touch("fake-pack/Folder B/gamma three.ogg");
    await run();
    expect(md()).not.toContain("## Missing");
    expect(md()).toContain("- gamma three.ogg — tags: heal");
  });

  it("a misspelled slot-key tag warns; an unparsable bullet is reported with its line and kept", async () => {
    await run();
    const edited = md().replace("- alpha one.ogg — tags: ", "- alpha one.ogg — tags: doorOpne").replace("- beta two.mp3 — tags: ", "- beta two.mp3 — tag: x");
    writeFileSync(join(outDir, "sound-index.md"), edited);
    const line = edited.split("\n").findIndex((l) => l.includes("tag: x")) + 1;
    const r = await run();
    expect(r.warnings.join("\n")).toContain("did you mean doorOpen");
    expect(r.problems).toEqual([{ line, text: "- beta two.mp3 — tag: x", hint: expect.stringContaining("tags:") }]);
    expect(md()).toContain("## Unparsed lines");
    expect(md()).toContain("- beta two.mp3 — tag: x");
    const again = await run();
    expect(again.problems.map((p) => p.text)).toEqual(["- beta two.mp3 — tag: x"]);
  });

  it("a missing module folder is skipped with a note", async () => {
    const r = await run({ modules: ["fake-pack", "fake-absent"] });
    expect(r.warnings.join("\n")).toContain("fake-absent");
    expect(r.counts.files).toBe(3);
  });

  it("a missing data dir fails", async () => {
    await expect(run({ dataDir: join(root, "nope") })).rejects.toThrow(/data folder/i);
  });

  it("a malformed sound-tags.json aborts without writing over it", async () => {
    await run();
    writeFileSync(join(outDir, "sound-tags.json"), "{ not json");
    await expect(run()).rejects.toThrow(/sound-tags\.json/);
    expect(readFileSync(join(outDir, "sound-tags.json"), "utf8")).toBe("{ not json");
  });

  it("sound-overrides.json marks the used file", async () => {
    await run();
    writeFileSync(join(outDir, "sound-overrides.json"), JSON.stringify({ heal: ["modules/fake-pack/Folder A/alpha one.ogg"] }));
    await run();
    expect(md()).toContain("- alpha one.ogg — tags:  · override: heal");
  });

  it("writes only under outDir and never touches the data folder", async () => {
    const written = [];
    await run({ writeFile: async (p, c) => (written.push(p), nodeDeps().writeFile(p, c)) });
    expect(written.length).toBe(3);
    for (const p of written) expect(p.startsWith(outDir + "/")).toBe(true);
    expect(readdirSync(join(dataDir, "modules/fake-pack/Folder A")).sort()).toEqual(["alpha one.ogg", "beta two.mp3", "readme.txt"]);
    expect(existsSync(join(root, "local", "sound-index"))).toBe(true);
  });
});

describe("defaultModules", () => {
  it("is the allowed pack modules minus the module's own folder, plus extras", () => {
    const ids = defaultModules(["fake-extra"]);
    expect(ids).toContain("fake-extra");
    expect(ids).not.toContain("pf2e-dungeon-crawl");
    expect(ids.length).toBeGreaterThan(1);
  });
});

// #4403 Task 2: the derived `proposed:` mark (made-up pack; proposals come from local/sound-index/sound-tag-proposals.json).
describe("the proposed mark (#4403)", () => {
  const writeProposals = (packs) => writeFileSync(join(outDir, "sound-tag-proposals.json"), JSON.stringify({ version: 1, packs }));
  beforeEach(() => mkdirSync(outDir, { recursive: true }));
  it("a file with proposals shows them after its tags, in the shape of the other marks", async () => {
    writeProposals({ "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen", "heal"] } });
    await run();
    expect(md()).toContain("- alpha one.ogg — tags:  · proposed: doorOpen, heal");
    expect(md()).not.toMatch(/beta two\.mp3.*proposed/);
  });
  it("owner tags come first, the mark after them, and the tags json never gains the proposal", async () => {
    writeProposals({ "fake-pack": { "Folder A/alpha one.ogg": ["heal"] } });
    await run();
    writeFileSync(join(outDir, "sound-index.md"), md().replace("- alpha one.ogg — tags: ", "- alpha one.ogg — tags: doorOpen"));
    await run();
    expect(md()).toContain("- alpha one.ogg — tags: doorOpen · proposed: heal");
    expect(json().packs["fake-pack"]["Folder A/alpha one.ogg"]).toEqual(["doorOpen"]);
  });
  it("the mark is never read back: a hand edit pasting it into the tags is a hinted problem, and a typed mark is stripped", async () => {
    writeProposals({ "fake-pack": { "Folder A/alpha one.ogg": ["heal"] } });
    await run();
    writeFileSync(join(outDir, "sound-index.md"), md().replace("· proposed: heal", "· proposed: doorOpen"));
    const r = await run();
    expect(json().packs).toEqual({});
    expect(r.problems).toEqual([]);
    writeFileSync(join(outDir, "sound-index.md"), md().replace("- alpha one.ogg — tags: ", "- alpha one.ogg — tags: proposed: heal,"));
    const r2 = await run();
    expect(r2.problems.length).toBe(1);
    expect(r2.problems[0].hint).toMatch(/derived/);
  });
  it("two runs with the same proposals give the same markdown; deleting the file removes the marks; the run never writes it", async () => {
    writeProposals({ "fake-pack": { "Folder A/alpha one.ogg": ["heal"] } });
    await run();
    const first = md();
    await run();
    expect(md()).toBe(first);
    const proposalText = readFileSync(join(outDir, "sound-tag-proposals.json"), "utf8");
    expect(proposalText).toBe(JSON.stringify({ version: 1, packs: { "fake-pack": { "Folder A/alpha one.ogg": ["heal"] } } }));
    rmSync(join(outDir, "sound-tag-proposals.json"));
    await run();
    expect(md()).not.toMatch(/^- .* — tags:.*proposed:/m);
    expect(existsSync(join(outDir, "sound-tag-proposals.json"))).toBe(false);
  });
  it("an invalid proposals file throws the fix-or-delete message and writes nothing new", async () => {
    writeFileSync(join(outDir, "sound-tag-proposals.json"), "{ nope");
    await expect(run()).rejects.toThrow(/sound-tag-proposals\.json is not valid JSON; fix or delete it/);
  });
});

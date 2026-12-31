// #4403 Task 3: the proposer CLI core and --accept, over a temp data folder of a made-up pack (no real pack name anywhere).
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runProposer, runAccept } from "../tools/propose-sound-tags.mjs";
import { runSoundIndex, nodeDeps } from "../tools/sound-index.mjs";

let root, dataDir, outDir;
const KEYS = ["doorOpen", "heal", "strikeMiss"];
const TABLE = { "fake-pack": { doorOpen: ["creaky gates"], heal: ["soft chimes"], strikeMiss: ["nowhere"] } };
const touch = (rel) => {
  const p = join(dataDir, "modules", rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, "not audio, never read");
};
const propose = (extra = {}) => runProposer({ dataDir, outDir, modules: ["fake-pack"], tables: TABLE, slotKeys: KEYS, ...nodeDeps(), ...extra });
const accept = (extra = {}) => runAccept({ outDir, pack: "fake-pack", slotKeys: KEYS, ...nodeDeps(), ...extra });
const proposals = () => JSON.parse(readFileSync(join(outDir, "sound-tag-proposals.json"), "utf8"));
const tagsPath = () => join(outDir, "sound-tags.json");
const tags = () => JSON.parse(readFileSync(tagsPath(), "utf8"));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "propose-"));
  dataDir = join(root, "Data");
  outDir = join(root, "local", "sound-index");
  touch("fake-pack/Creaky Gates/one.ogg");
  touch("fake-pack/Creaky Gates/two.ogg");
  touch("fake-pack/Soft Chimes/three.ogg");
  touch("fake-pack/Other/four.ogg");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("runProposer", () => {
  it("writes the proposals file and reports the counts and the slots with none", async () => {
    const r = await propose();
    expect(proposals()).toEqual({ version: 1, packs: { "fake-pack": { "Creaky Gates/one.ogg": ["doorOpen"], "Creaky Gates/two.ogg": ["doorOpen"], "Soft Chimes/three.ogg": ["heal"] } } });
    expect(r.output).toEqual(["fake-pack: 4 files, 3 proposed, 1 untouched, slots with no proposal: strikeMiss"]);
    expect(r.counts).toEqual({ packs: 1, files: 4, proposed: 3 });
  });
  it("never writes the owner's tags: an existing tags file is byte-identical, an absent one stays absent", async () => {
    await propose();
    expect(existsSync(tagsPath())).toBe(false);
    mkdirSync(outDir, { recursive: true });
    const text = '{\n  "version": 1,\n  "packs": { "fake-pack": { "Other/four.ogg": ["hit"] } }\n}\n';
    writeFileSync(tagsPath(), text);
    await propose();
    expect(readFileSync(tagsPath(), "utf8")).toBe(text);
  });
  it("a pack with no table is reported and skipped, not an error", async () => {
    touch("other-pack/x/a.ogg");
    const r = await propose({ modules: ["fake-pack", "other-pack"] });
    expect(r.output).toContain("no folder table for other-pack; nothing proposed");
    expect(Object.keys(proposals().packs)).toEqual(["fake-pack"]);
  });
  it("a missing module folder is reported and skipped", async () => {
    const r = await propose({ modules: ["gone-pack"], tables: { "gone-pack": { heal: ["x"] } } });
    expect(r.output).toEqual(["module folder not found, skipped: gone-pack"]);
  });
  it("re-running keeps other packs' proposals and replaces this pack's; the output is byte-identical on a repeat", async () => {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "sound-tag-proposals.json"), JSON.stringify({ version: 1, packs: { "kept-pack": { "a.ogg": ["heal"] }, "fake-pack": { "stale.ogg": ["heal"] } } }));
    await propose();
    expect(Object.keys(proposals().packs).sort()).toEqual(["fake-pack", "kept-pack"]);
    expect(proposals().packs["fake-pack"]["stale.ogg"]).toBeUndefined();
    const first = readFileSync(join(outDir, "sound-tag-proposals.json"), "utf8");
    await propose();
    expect(readFileSync(join(outDir, "sound-tag-proposals.json"), "utf8")).toBe(first);
  });
  it("a missing data folder throws the set-FOUNDRY_DATA_DIR message", async () => {
    await expect(propose({ dataDir: join(root, "nope") })).rejects.toThrow(/data folder not found/);
  });
});

describe("runAccept", () => {
  it("copies the proposals into the tags file; a tag the owner already has stays first, new ones are appended", async () => {
    await propose();
    mkdirSync(outDir, { recursive: true });
    writeFileSync(tagsPath(), JSON.stringify({ version: 1, packs: { "fake-pack": { "Creaky Gates/one.ogg": ["hit"], "Other/four.ogg": ["ambient"] } } }));
    const r = await accept();
    expect(tags().packs["fake-pack"]).toEqual({ "Creaky Gates/one.ogg": ["hit", "doorOpen"], "Other/four.ogg": ["ambient"], "Creaky Gates/two.ogg": ["doorOpen"], "Soft Chimes/three.ogg": ["heal"] });
    expect(r.added).toBe(3);
  });
  it("works with no tags file yet and leaves other packs' tags alone", async () => {
    await propose();
    mkdirSync(outDir, { recursive: true });
    writeFileSync(tagsPath(), JSON.stringify({ version: 1, packs: { "else-pack": { "a.ogg": ["heal"] } } }));
    await accept();
    expect(tags().packs["else-pack"]).toEqual({ "a.ogg": ["heal"] });
    expect(Object.keys(tags().packs["fake-pack"])).toHaveLength(3);
  });
  it("--slot copies only that slot", async () => {
    await propose();
    const r = await accept({ slot: "heal" });
    expect(tags().packs["fake-pack"]).toEqual({ "Soft Chimes/three.ogg": ["heal"] });
    expect(r.added).toBe(1);
  });
  it("a --slot with no proposal adds nothing and creates no tags file", async () => {
    await propose();
    const r = await accept({ slot: "strikeMiss" });
    expect(r.added).toBe(0);
    expect(existsSync(tagsPath())).toBe(false);
  });
  it("an unknown --slot throws and writes nothing", async () => {
    await propose();
    await expect(accept({ slot: "notASlot" })).rejects.toThrow(/unknown slot "notASlot"/);
    expect(existsSync(tagsPath())).toBe(false);
  });
  it("accepting twice changes nothing the second time (byte-identical, 0 added)", async () => {
    await propose();
    await accept();
    const first = readFileSync(tagsPath(), "utf8");
    const r = await accept();
    expect(readFileSync(tagsPath(), "utf8")).toBe(first);
    expect(r.added).toBe(0);
  });
  it("never removes or replaces an owner tag, even one that is not a proposal or a slot key", async () => {
    await propose();
    mkdirSync(outDir, { recursive: true });
    writeFileSync(tagsPath(), JSON.stringify({ version: 1, packs: { "fake-pack": { "Creaky Gates/one.ogg": ["zzz", "hit"] } } }));
    await accept();
    expect(tags().packs["fake-pack"]["Creaky Gates/one.ogg"]).toEqual(["zzz", "hit", "doorOpen"]);
  });
  it("a pack with no proposals throws 'run sounds:propose first'", async () => {
    await expect(accept()).rejects.toThrow("no proposals for fake-pack; run sounds:propose first");
    await propose();
    await expect(accept({ pack: "other-pack" })).rejects.toThrow("no proposals for other-pack; run sounds:propose first");
  });
  it("a following sound-index run keeps the accepted tags in the json and shows them in the markdown", async () => {
    await propose();
    const si = () => runSoundIndex({ dataDir, outDir, modules: ["fake-pack"], slotKeys: KEYS, ...nodeDeps() });
    await si();
    await accept();
    await si();
    expect(tags().packs["fake-pack"]["Creaky Gates/one.ogg"]).toEqual(["doorOpen"]);
    expect(readFileSync(join(outDir, "sound-index.md"), "utf8")).toContain("- one.ogg — tags: doorOpen · proposed: doorOpen");
  });
});

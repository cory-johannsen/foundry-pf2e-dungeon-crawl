import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compilePack } from "@foundryvtt/foundryvtt-cli";
import { readPackDocs } from "../tools/lib/pf2e-pack-docs.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1922: one reader for a pack's documents from either layout: the
// ~/pf2e-data checkout's JSON source files, or a live install's LevelDB
// (found through system.json).
let tmp;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), "pf2e-pack-docs-")); });
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const put = (file, data) => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};

describe("readPackDocs: JSON source (the ~/pf2e-data checkout layout)", () => {
  it("returns every document, including nested folders; ignores _folders.json and non-document arrays", async () => {
    const packs = join(tmp, "data", "packs", "pf2e");
    put(join(packs, "feats", "a.json"), { _id: "a", name: "A" });
    put(join(packs, "feats", "class", "b.json"), { _id: "b", name: "B" });
    put(join(packs, "feats", "class", "deep", "c.json"), { _id: "c", name: "C" });
    put(join(packs, "feats", "_folders.json"), [{ _id: "f" }]);
    put(join(packs, "feats", "list.json"), [1, 2]);
    put(join(packs, "feats", "broken.json"), "{nope");
    const docs = await readPackDocs(packs, "feats", { scratchDir: join(tmp, "scratch") });
    expect(docs.map((d) => d._id).sort()).toEqual(["a", "b", "c"]);
  });

  it("throws 'pack <name> not found in <dir>' for a pack the directory lacks", async () => {
    const packs = join(tmp, "data", "packs", "pf2e");
    mkdirSync(packs, { recursive: true });
    await expect(readPackDocs(packs, "nope", { scratchDir: join(tmp, "s") })).rejects.toThrow(`pack nope not found in ${packs}`);
  });
});

describe("readPackDocs: a pack with two names (checkout vs live install)", () => {
  it("reads the first name that exists and names all of them when none does", async () => {
    const packs = join(tmp, "data", "packs", "pf2e");
    put(join(packs, "feats", "a.json"), { _id: "a" });
    const docs = await readPackDocs(packs, ["feats-srd", "feats"], { scratchDir: join(tmp, "s") });
    expect(docs).toEqual([{ _id: "a" }]);
    await expect(readPackDocs(packs, ["actionspf2e", "actions"], { scratchDir: join(tmp, "s") })).rejects.toThrow(`pack actionspf2e or actions not found in ${packs}`);
  });
});

describe("readPackDocs: LevelDB (a live install)", () => {
  it("passes a LOCK-free copy to the extractor and returns what it wrote", async () => {
    const packs = join(tmp, "sys", "packs");
    put(join(packs, "feats", "CURRENT"), "MANIFEST-000001\n");
    put(join(packs, "feats", "LOCK"), "");
    put(join(packs, "feats", "000005.ldb"), "x");
    let seen;
    const extract = async (copyDir, extractDir) => {
      seen = { hasLock: existsSync(join(copyDir, "LOCK")), hasCurrent: existsSync(join(copyDir, "CURRENT")), sameAsSource: copyDir === join(packs, "feats") };
      writeFileSync(join(extractDir, "one.json"), JSON.stringify({ _id: "one" }));
      writeFileSync(join(extractDir, "notes.txt"), "ignored");
    };
    const docs = await readPackDocs(packs, "feats", { scratchDir: join(tmp, "scratch"), extract });
    expect(docs).toEqual([{ _id: "one" }]);
    expect(seen).toEqual({ hasLock: false, hasCurrent: true, sameAsSource: false });
    expect(existsSync(join(packs, "feats", "LOCK"))).toBe(true); // the source is never touched
  });

  it("resolves a pack through <packs>/../system.json when it is declared there", async () => {
    const packs = join(tmp, "sys", "packs");
    put(join(tmp, "sys", "system.json"), { version: "8.7.2", packs: [{ name: "feats-srd", path: "packs/feats-dir" }] });
    put(join(packs, "feats-dir", "CURRENT"), "MANIFEST-000001\n");
    const extract = async (copyDir, extractDir) => writeFileSync(join(extractDir, "d.json"), JSON.stringify({ _id: "d" }));
    const docs = await readPackDocs(packs, "feats-srd", { scratchDir: join(tmp, "scratch"), extract });
    expect(docs).toEqual([{ _id: "d" }]);
  });

  it("reads a real compiled LevelDB pack with the default extractor", async () => {
    const packs = join(tmp, "sys", "packs");
    const src = join(tmp, "src");
    put(join(src, "x.json"), { _id: "xxxxxxxxxxxxxxxx", _key: "!items!xxxxxxxxxxxxxxxx", name: "X", type: "feat" });
    await compilePack(src, join(packs, "feats"), { log: false });
    const docs = await readPackDocs(packs, "feats", { scratchDir: join(tmp, "scratch") });
    expect(docs.map((d) => d.name)).toEqual(["X"]);
  });
});

describe("readPackDocs against the real ~/pf2e-data checkout", () => {
  const data = checkPf2eDataDir();
  it.skipIf(!data.ok)("reads the nested feats pack and the flat feat-effects pack", async () => {
    const feats = await readPackDocs(data.packsDir, "feats", { scratchDir: join(tmp, "s") });
    const fx = await readPackDocs(data.packsDir, "feat-effects", { scratchDir: join(tmp, "s") });
    expect(feats.length).toBeGreaterThan(1000);
    expect(feats.every((d) => d._id && d.name)).toBe(true);
    expect(fx.length).toBeGreaterThan(100);
  });
});

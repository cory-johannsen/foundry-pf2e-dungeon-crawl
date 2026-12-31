// #4403 Task 4: the exporter CLI core over a temp modules folder of a made-up pack with tiny WAVs. Needs no installed pack.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { runExport } from "../tools/export-sound-overrides.mjs";
import { nodeDeps } from "../tools/sound-index.mjs";
import { overrideCoverage } from "../tools/lib/sound-duration-audit.mjs";
import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";
import { wav } from "./helpers/wav.mjs";
import { checkOverrideFile, checkIndex } from "./helpers/override-file-check.mjs";
import { validateSoundMap } from "../scripts/sound-pack-maps.mjs";
import { ALLOWED_PREFIXES } from "../scripts/sound-slots.mjs";

let root, packsDir, overridesDir, tagsPath;
const put = (rel, bytes) => {
  const p = join(packsDir, "fake-pack", rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, bytes);
};
const setTags = (files) => {
  mkdirSync(join(root, "local"), { recursive: true });
  writeFileSync(tagsPath, JSON.stringify({ version: 1, packs: { "fake-pack": files } }));
};
const exp = (extra = {}) => runExport({ id: "fake-pack", packsDir, tagsPath, overridesDir, ...nodeDeps(), ...extra });
const outFile = () => join(overridesDir, "fake-pack.json");
const index = () => readFileSync(join(overridesDir, "index.json"), "utf8");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "export-"));
  packsDir = join(root, "modules");
  overridesDir = join(root, "overrides");
  tagsPath = join(root, "local", "sound-tags.json");
  mkdirSync(overridesDir, { recursive: true });
  writeFileSync(join(overridesDir, "index.json"), '{ "version": 1, "modules": ["zz-other"] }\n');
  writeFileSync(join(overridesDir, "zz-other.json"), "{}");
  put("d/open.wav", wav(1));
  put("s/miss one.wav", wav(1));
  put("s/hit.wav", wav(0.5));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("runExport", () => {
  it("a passing export writes the file and the sorted index entry, prints the coverage line, and the file loads", async () => {
    setTags({ "d/open.wav": ["doorOpen"], "s/miss one.wav": ["strikeMiss"], "s/hit.wav": ["strikeHitSlashing"] });
    const r = await exp();
    expect(r.written).toBe(true);
    const file = JSON.parse(readFileSync(outFile(), "utf8"));
    expect(file.slots).toEqual({ doorOpen: ["d/open.wav"], strikeHitSlashing: ["s/hit.wav"], strikeMiss: ["s/miss one.wav"] });
    expect(checkOverrideFile("fake-pack.json", file)).toEqual([]);
    expect(JSON.parse(index()).modules).toEqual(["fake-pack", "zz-other"]);
    expect(checkIndex(JSON.parse(index()), readdirSync(overridesDir))).toEqual([]);
    const c = overrideCoverage({ id: "fake-pack", raw: file, slotKeys: Object.keys(SLOT_DEFAULTS) });
    expect(r.output).toEqual([`fake-pack: ${c.mapped} of ${c.total} slots mapped, ${c.unmappedOnPurpose} unmapped`]);
    // the loader's own validator keeps every entry (prefix allowed for the call, as the loader's pack list would)
    ALLOWED_PREFIXES.push("modules/fake-pack/");
    try {
      expect(validateSoundMap(file, "fake-pack").problems).toEqual([]);
    } finally {
      ALLOWED_PREFIXES.pop();
    }
  });
  it("a second run with no tag change is byte-identical (file and index)", async () => {
    setTags({ "d/open.wav": ["doorOpen"] });
    await exp();
    const a = [readFileSync(outFile(), "utf8"), index()];
    await exp();
    expect([readFileSync(outFile(), "utf8"), index()]).toEqual(a);
    expect(readFileSync(outFile(), "utf8").endsWith("}\n")).toBe(true);
  });
  it("a refusal writes nothing: the folder and the index are unchanged", async () => {
    setTags({ "d/open.wav": ["doorOpen"], "s/hit.wav": ["strikeMis"] });
    const before = [readdirSync(overridesDir).sort(), index()];
    const r = await exp();
    expect(r.written).toBe(false);
    expect(r.output.join("\n")).toMatch(/unknown tag "strikeMis" on s\/hit\.wav/);
    expect([readdirSync(overridesDir).sort(), index()]).toEqual(before);
  });
  it("a file over 3 s, a non-audio file and a missing file each refuse", async () => {
    put("s/long.wav", wav(4));
    put("s/junk.wav", Buffer.from("not audio"));
    for (const [rel, re] of [["s/long.wav", /4\.00 s/], ["s/junk.wav", /unreadable length/], ["s/absent.wav", /unreadable length/]]) {
      setTags({ [rel]: ["strikeMiss"] });
      const r = await exp();
      expect(r.written, rel).toBe(false);
      expect(r.output.join("\n"), rel).toMatch(re);
      expect(existsSync(outFile())).toBe(false);
    }
  });
  it("one file on a hit and a miss slot refuses", async () => {
    setTags({ "s/hit.wav": ["strikeMiss", "strikeHitSlashing"] });
    const r = await exp();
    expect(r.written).toBe(false);
    expect(r.output.join("\n")).toMatch(/hit slot strikeHitSlashing and miss slot strikeMiss/);
  });
  it("a name with spaces and non-ASCII characters keeps its exact relative path", async () => {
    put("Sub é/my file.wav", wav(1));
    setTags({ "Sub é/my file.wav": ["doorOpen"] });
    await exp();
    expect(JSON.parse(readFileSync(outFile(), "utf8")).slots.doorOpen).toEqual(["Sub é/my file.wav"]);
  });
  it("a pack with no tags refuses to write an empty file", async () => {
    setTags({});
    const r = await exp();
    expect(r.written).toBe(false);
    expect(r.output.join("\n")).toMatch(/no tags for fake-pack/);
  });
  it("a missing tags file or an invalid one throws a clear message", async () => {
    await expect(exp()).rejects.toThrow(/no tags/);
    mkdirSync(join(root, "local"), { recursive: true });
    writeFileSync(tagsPath, "{ nope");
    await expect(exp()).rejects.toThrow(/not valid JSON/);
  });
  it("an installed-pack folder that is missing refuses (every mapped file has an unreadable length)", async () => {
    setTags({ "d/open.wav": ["doorOpen"] });
    const r = await exp({ packsDir: join(root, "nowhere") });
    expect(r.written).toBe(false);
  });
  it("an id that is not a safe module id throws", async () => {
    setTags({ "d/open.wav": ["doorOpen"] });
    await expect(exp({ id: "../evil" })).rejects.toThrow(/not a safe module id/);
  });
});

describe("the CLI", () => {
  it("exits 1 with the problems on a refusal and 0 on a pass, never needing a real pack", () => {
    setTags({ "d/open.wav": ["nope"] });
    const run = () => spawnSync(process.execPath, ["tools/export-sound-overrides.mjs", "--module", "fake-pack", "--packs", packsDir, "--tags", tagsPath, "--overrides-dir", overridesDir], { encoding: "utf8" });
    const bad = run();
    expect(bad.status).toBe(1);
    expect(bad.stdout + bad.stderr).toMatch(/unknown tag "nope"/);
    setTags({ "d/open.wav": ["doorOpen"] });
    const ok = run();
    expect(ok.status).toBe(0);
    expect(ok.stdout).toMatch(/fake-pack: \d+ of \d+ slots mapped/);
    expect(existsSync(outFile())).toBe(true);
  });
});

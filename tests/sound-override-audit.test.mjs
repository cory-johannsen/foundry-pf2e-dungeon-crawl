// #4282 Task 3: tools/audit-sound-durations.mjs --overrides / --coverage over the project's sound override files.
// Fake pack only (modules/fake-pack, a temp packs dir and a temp overrides dir); no real pack file or module id.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { collectOverrideSlots, main } from "../tools/audit-sound-durations.mjs";
import { overrideCoverage } from "../tools/lib/sound-duration-audit.mjs";
import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";

const wav = (seconds) => {
  const dataBytes = Math.round(88200 * seconds);
  const b = Buffer.alloc(44 + dataBytes);
  b.write("RIFF", 0, "latin1"); b.writeUInt32LE(36 + dataBytes, 4); b.write("WAVE", 8, "latin1"); b.write("fmt ", 12, "latin1");
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36, "latin1"); b.writeUInt32LE(dataBytes, 40);
  return b;
};

let packs;
let overrides;
beforeEach(() => {
  packs = mkdtempSync(join(tmpdir(), "audit4282p-"));
  overrides = mkdtempSync(join(tmpdir(), "audit4282o-"));
});
afterEach(() => {
  rmSync(packs, { recursive: true, force: true });
  rmSync(overrides, { recursive: true, force: true });
});
const installPack = (id, files) => {
  mkdirSync(join(packs, id, "s"), { recursive: true });
  for (const [n, sec] of Object.entries(files)) writeFileSync(join(packs, id, "s", n), wav(sec));
};
const writeOverride = (id, body) => writeFileSync(join(overrides, `${id}.json`), JSON.stringify(body));
const writeIndex = (modules) => writeFileSync(join(overrides, "index.json"), JSON.stringify({ version: 1, modules }));
const lines = async (argv) => {
  const out = [];
  const code = await main(argv, (s) => out.push(s));
  return { code, out };
};
const cli = (...args) => spawnSync(process.execPath, ["tools/audit-sound-durations.mjs", ...args], { encoding: "utf8" });

describe("collectOverrideSlots", () => {
  it("expands only the project file's own slots (no bundled defaults), folders through the disk", async () => {
    installPack("fake-pack", { "a.wav": 1, "b.wav": 1 });
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav"], doorOpen: ["s"] } });
    const r = await collectOverrideSlots({ packsDir: packs, file: join(overrides, "fake-pack.json") });
    expect(r.id).toBe("fake-pack");
    expect(r.installed).toBe(true);
    expect(r.slots).toEqual({ strikeMiss: ["modules/fake-pack/s/a.wav"], doorOpen: ["modules/fake-pack/s/a.wav", "modules/fake-pack/s/b.wav"] });
  });
  it("a pack that is not installed under the packs dir is reported not installed with no slots", async () => {
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav"] } });
    const r = await collectOverrideSlots({ packsDir: packs, file: join(overrides, "fake-pack.json") });
    expect(r.id).toBe("fake-pack");
    expect(r.installed).toBe(false);
    expect(r.slots).toEqual({});
  });
  it("a malformed file is reported with its problem and no slots", async () => {
    installPack("fake-pack", { "a.wav": 1 });
    writeOverride("fake-pack", { version: 3, slots: {} });
    const r = await collectOverrideSlots({ packsDir: packs, file: join(overrides, "fake-pack.json") });
    expect(r.slots).toEqual({});
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("a folder entry that cannot be listed is a problem, not a silent skip", async () => {
    installPack("fake-pack", { "a.wav": 1 });
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav", "no-such-folder"] } });
    const r = await collectOverrideSlots({ packsDir: packs, file: join(overrides, "fake-pack.json") });
    expect(r.slots.strikeMiss).toEqual(["modules/fake-pack/s/a.wav"]);
    expect(r.problems.join("\n")).toMatch(/no-such-folder.*could not be listed/);
    expect(r.problems).toHaveLength(1);
  });
  it("leaves the shared allowed prefixes as it found them", async () => {
    const { ALLOWED_PREFIXES } = await import("../scripts/sound-slots.mjs");
    const before = [...ALLOWED_PREFIXES];
    installPack("leak-probe", { "a.wav": 1 });
    writeOverride("leak-probe", { version: 1, slots: { strikeMiss: ["s/a.wav"] } });
    await collectOverrideSlots({ packsDir: packs, file: join(overrides, "leak-probe.json") });
    expect(ALLOWED_PREFIXES).toEqual(before);
  });
});

describe("--overrides", () => {
  it("exits 0 for clean files and names the module", async () => {
    installPack("fake-pack", { "a.wav": 1 });
    writeIndex(["fake-pack"]);
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav"] } });
    const { code, out } = await lines(["--packs", packs, "--overrides", "--overrides-dir", overrides]);
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/fake-pack/);
    expect(out.join("\n")).toMatch(/0 long, 0 unknown, 0 overlapping/);
  });
  it("a mapped 3.5 s file is long: exit 1, naming the module, the slot and the file", async () => {
    installPack("fake-pack", { "a.wav": 1, "long.wav": 3.5 });
    writeIndex(["fake-pack"]);
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav"], strikeHitSlashing: ["s/long.wav"] } });
    const { code, out } = await lines(["--packs", packs, "--overrides", "--overrides-dir", overrides]);
    expect(code).toBe(1);
    const text = out.join("\n");
    expect(text).toMatch(/fake-pack.*long: strikeHitSlashing: modules\/fake-pack\/s\/long\.wav/);
    expect(text).toMatch(/1 long/);
  });
  it("an unknown length (a mapped file that is not on disk) is exit 1", async () => {
    installPack("fake-pack", { "a.wav": 1 });
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav", "s/missing.wav"] } });
    const { code, out } = await lines(["--packs", packs, "--overrides", "--overrides-dir", overrides]);
    expect(code).toBe(1);
    expect(out.join("\n")).toMatch(/unknown length: strikeMiss: modules\/fake-pack\/s\/missing\.wav/);
  });
  it("a sound on a hit slot and a miss slot is exit 1", async () => {
    installPack("fake-pack", { "a.wav": 1 });
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav"], strikeHitSlashing: ["s/a.wav"] } });
    const { code, out } = await lines(["--packs", packs, "--overrides", "--overrides-dir", overrides]);
    expect(code).toBe(1);
    expect(out.join("\n")).toMatch(/hit and miss/);
  });
  it("a module that is not installed is skipped with a line and does not fail the run", async () => {
    installPack("fake-two", { "a.wav": 1 });
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav"] } });
    writeOverride("fake-two", { version: 1, slots: { strikeMiss: ["s/a.wav"] } });
    const { code, out } = await lines(["--packs", packs, "--overrides", "--overrides-dir", overrides]);
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/fake-pack: not installed under .*skipped/);
  });
  it("a malformed file is exit 1 and names its problem", async () => {
    installPack("fake-pack", { "a.wav": 1 });
    writeOverride("fake-pack", { version: 9, slots: {} });
    const { code, out } = await lines(["--packs", packs, "--overrides", "--overrides-dir", overrides]);
    expect(code).toBe(1);
    expect(out.join("\n")).toMatch(/fake-pack:.*version/);
  });
  it("no files at all is exit 0", async () => {
    writeIndex([]);
    const { code } = await lines(["--packs", packs, "--overrides", "--overrides-dir", overrides]);
    expect(code).toBe(0);
  });
  it("index.json is not audited as a pack file", async () => {
    writeIndex(["fake-pack"]);
    const { out } = await lines(["--packs", packs, "--overrides", "--overrides-dir", overrides]);
    expect(out.join("\n")).not.toMatch(/index/);
  });
  it("needs --packs (or SOUND_PACKS_DIR): usage and exit 2", async () => {
    const saved = process.env.SOUND_PACKS_DIR;
    delete process.env.SOUND_PACKS_DIR;
    try {
      const { code, out } = await lines(["--overrides", "--overrides-dir", overrides]);
      expect(code).toBe(2);
      expect(out.join("\n")).toMatch(/usage/);
    } finally {
      if (saved !== undefined) process.env.SOUND_PACKS_DIR = saved;
    }
  });
  it("writes no file", async () => {
    installPack("fake-pack", { "a.wav": 1 });
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav"] } });
    const before = readdirSync(overrides).sort();
    await lines(["--packs", packs, "--overrides", "--overrides-dir", overrides]);
    expect(readdirSync(overrides).sort()).toEqual(before);
    expect(existsSync(join(packs, "fake-pack", "out.json"))).toBe(false);
  });
  it("without --overrides the audit is the old one (no override line, the usage is unchanged)", async () => {
    const { code, out } = await lines([]);
    expect(code).toBe(2);
    expect(out.join("\n")).toMatch(/usage: node tools\/audit-sound-durations\.mjs --packs/);
  });
  it("the real CLI over the real (empty) folder exits 0", () => {
    installPack("fake-pack", { "a.wav": 1 });
    const r = cli("--packs", packs, "--overrides");
    expect(r.status).toBe(0);
  });
});

describe("overrideCoverage (pure)", () => {
  const keys = ["strikeMiss", "doorOpen", "doorLock", "reactionUsed"];
  it("counts mapped, unmapped on purpose and lists what is neither", () => {
    const r = overrideCoverage({ id: "fake-pack", raw: { version: 1, slots: { strikeMiss: ["a.wav"], doorOpen: [] }, unmapped: { doorLock: "no lock sound" } }, slotKeys: keys });
    expect(r).toEqual({ id: "fake-pack", mapped: 1, total: 4, unmappedOnPurpose: 1, missing: ["doorOpen", "reactionUsed"] });
  });
  it("an unmapped reason for a slot that is also mapped counts it once, as mapped", () => {
    const r = overrideCoverage({ id: "x", raw: { slots: { strikeMiss: ["a.wav"] }, unmapped: { strikeMiss: "why" } }, slotKeys: keys });
    expect(r.mapped).toBe(1);
    expect(r.unmappedOnPurpose).toBe(0);
  });
  it("unknown slot keys and non-list values are not counted", () => {
    const r = overrideCoverage({ id: "x", raw: { slots: { nope: ["a.wav"], strikeMiss: "a.wav" }, unmapped: { alsoNope: "x" } }, slotKeys: keys });
    expect(r).toMatchObject({ mapped: 0, unmappedOnPurpose: 0 });
    expect(r.missing).toEqual(keys);
  });
  it("a missing or malformed file is all missing", () => {
    expect(overrideCoverage({ id: "x", raw: null, slotKeys: keys })).toMatchObject({ mapped: 0, missing: keys });
  });
});

describe("--coverage", () => {
  it("prints one line per file and the unmapped-without-reason slot keys, exit 0, with no packs needed", async () => {
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav"], doorOpen: ["s/b.wav"] }, unmapped: { doorLock: "the pack has no lock sound" } });
    const saved = process.env.SOUND_PACKS_DIR;
    delete process.env.SOUND_PACKS_DIR;
    try {
      const { code, out } = await lines(["--coverage", "--overrides-dir", overrides]);
      const total = Object.keys(SLOT_DEFAULTS).length;
      expect(code).toBe(0);
      expect(out[0]).toBe(`fake-pack: 2 of ${total} slots mapped, 1 unmapped on purpose`);
      const rest = out.slice(1).join("\n");
      expect(rest).toMatch(/not mapped and no reason: /);
      expect(rest).toContain("strikeHitSlashing");
      expect(rest).not.toMatch(/not mapped and no reason:.*\bdoorLock\b/);
      expect(rest).not.toMatch(/not mapped and no reason:.*\bdoorOpen\b/);
    } finally {
      if (saved !== undefined) process.env.SOUND_PACKS_DIR = saved;
    }
  });
  it("lists every file, sorted by module id; a file with everything accounted for has no 'not mapped' line", async () => {
    const all = Object.fromEntries(Object.keys(SLOT_DEFAULTS).map((k) => [k, ["s/a.wav"]]));
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/a.wav"] } });
    writeOverride("fake-two", { version: 1, slots: all }); // written last: a directory listing may come back newest-first
    const { out } = await lines(["--coverage", "--overrides-dir", overrides]);
    const heads = out.filter((l) => /^fake-/.test(l));
    expect(heads.map((l) => l.split(":")[0])).toEqual(["fake-pack", "fake-two"]);
    const twoAt = out.findIndex((l) => l.startsWith("fake-two"));
    expect(out[twoAt + 1] ?? "").not.toMatch(/not mapped/);
  });
  it("with no files it says so and exits 0", async () => {
    writeIndex([]);
    const { code, out } = await lines(["--coverage", "--overrides-dir", overrides]);
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/no project sound override files/);
  });
  it("with --overrides too, the coverage prints and the audit still runs and sets the exit code", async () => {
    installPack("fake-pack", { "long.wav": 4 });
    writeOverride("fake-pack", { version: 1, slots: { strikeMiss: ["s/long.wav"] } });
    const { code, out } = await lines(["--coverage", "--overrides", "--packs", packs, "--overrides-dir", overrides]);
    expect(code).toBe(1);
    expect(out.join("\n")).toMatch(/slots mapped/);
    expect(out.join("\n")).toMatch(/1 long/);
  });
  it("is wired as npm run sounds:coverage", async () => {
    const pkg = JSON.parse((await import("node:fs")).readFileSync("package.json", "utf8"));
    expect(pkg.scripts["sounds:coverage"]).toBe("node tools/audit-sound-durations.mjs --coverage");
  });
});

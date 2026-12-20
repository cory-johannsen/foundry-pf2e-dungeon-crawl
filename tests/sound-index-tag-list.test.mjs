// #2788: the sound-index.md header lists every valid slot key, derived from the slot table at generation time.
// All pack and file names are made up (licence: no real pack file or folder name is committed).
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderIndex, parseIndex, mergeTags } from "../tools/lib/sound-index.mjs";
import { runSoundIndex, nodeDeps } from "../tools/sound-index.mjs";
import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";

const REAL = Object.keys(SLOT_DEFAULTS);
const packs = { "fake-pack": { "Folder A": ["alpha one.ogg", "beta two.ogg"] } };
const render = (extra = {}) => renderIndex({ packs, tags: {}, overrides: {}, missing: {}, ...extra });
const head = (md) => md.split("## fake-pack")[0];
// The group lines are `**<meaning>**: key1, key2, ...`.
const groupLines = (md) => head(md).split("\n").filter((l) => /^\*\*[^*]+\*\*: /.test(l));
const listedKeys = (md) => groupLines(md).flatMap((l) => l.replace(/^\*\*[^*]+\*\*: /, "").split(", "));
const FAKE = ["doorOpen", "doorLock", "heal", "condition.dazed", "strikeHitAcid"];

describe("the header lists every slot key", () => {
  it("with the real slot table, the header's keys are exactly the table's keys", () => {
    const keys = listedKeys(render());
    expect(keys.length).toBe(REAL.length);
    expect([...keys].sort()).toEqual([...REAL].sort());
  });
  it("is a function of the slot table: a new key appears, an unchanged table does not have it", () => {
    const a = render({ slotKeys: FAKE });
    const b = render({ slotKeys: [...FAKE, "doorSmash"] });
    expect(listedKeys(a).sort()).toEqual([...FAKE].sort());
    expect(listedKeys(b)).toContain("doorSmash");
    expect(listedKeys(a)).not.toContain("doorSmash");
    expect(listedKeys(render({ slotKeys: FAKE.filter((k) => k !== "heal") }))).not.toContain("heal");
  });
  it("groups by key prefix on one comma-separated line per group", () => {
    const lines = groupLines(render({ slotKeys: FAKE }));
    const doors = lines.find((l) => l.includes("doorOpen"));
    expect(doors).toContain("doorLock");
    expect(doors).not.toContain("heal");
    expect(lines.find((l) => l.includes("condition.dazed"))).not.toContain("doorOpen");
  });
  it("a slot whose prefix has no meaning entry still appears, under a generic group", () => {
    const md = render({ slotKeys: [...FAKE, "zorpGlow", "zorpHum"] });
    expect(listedKeys(md)).toEqual(expect.arrayContaining(["zorpGlow", "zorpHum"]));
    expect(groupLines(md).find((l) => l.includes("zorpGlow"))).toContain("zorpHum");
  });
  it("the list comes after the syntax text and the worked example", () => {
    const h = head(render());
    expect(h.indexOf("- example-file-01.ogg")).toBeGreaterThan(-1);
    expect(h.indexOf("doorOpen")).toBeGreaterThan(h.indexOf("- example-file-01.ogg"));
    expect(h.indexOf("doorOpen")).toBeGreaterThan(h.indexOf("— tags:"));
  });
  it("says free tags are allowed and match no slot", () => {
    expect(head(render())).toMatch(/Any other word is a free tag.*matches no slot/);
  });
});

describe("the cast slots have a group meaning (#2974)", () => {
  it("cast* keys are listed together under a named group, not 'Other slots'", () => {
    const lines = groupLines(render());
    const cast = lines.find((l) => l.includes("castWard"));
    expect(cast).toContain("castGeneric");
    expect(cast).not.toMatch(/^\*\*Other slots\*\*/);
    expect(cast).not.toContain("heal");
  });
});

describe("the list is header text for the parser", () => {
  it("no header line starts with a bullet except the worked example", () => {
    const bad = head(render()).split("\n").filter((l) => l.startsWith("- ") && !l.startsWith("- example-file-01.ogg"));
    expect(bad).toEqual([]);
  });
  it("real table: parse finds no tags and no problems", () => {
    expect(parseIndex(render({ packs: {} }))).toEqual({ tags: {}, problems: [] });
    expect(parseIndex(head(render()))).toEqual({ tags: {}, problems: [] });
  });
  it("owner tags round-trip unchanged and the render is a fixed point", () => {
    const opts = { tags: { "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen", "hit"] } } };
    const md = render(opts);
    const { tags, problems } = parseIndex(md);
    expect(problems).toEqual([]);
    expect(tags).toEqual({ "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen", "hit"], "Folder A/beta two.ogg": [] } });
    expect(render({ ...opts, tags: mergeTags({}, tags) })).toBe(md);
  });
});

describe("through the real tool", () => {
  let root, dataDir, outDir;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "sound-index-"));
    dataDir = join(root, "Data");
    outDir = join(root, "local", "sound-index");
    mkdirSync(join(dataDir, "modules", "fake-pack", "Folder A"), { recursive: true });
    writeFileSync(join(dataDir, "modules", "fake-pack", "Folder A", "alpha one.ogg"), "not audio, never read");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const run = (extra = {}) => runSoundIndex({ dataDir, outDir, modules: ["fake-pack"], ...nodeDeps(), ...extra });
  const md = () => readFileSync(join(outDir, "sound-index.md"), "utf8");

  it("the written header holds the real slot keys; re-running is a fixed point with no problem or tag", async () => {
    await run();
    const first = md();
    expect([...listedKeys(first)].sort()).toEqual([...REAL].sort());
    const r = await run();
    expect(r.problems).toEqual([]);
    expect(r.counts.tagged).toBe(0);
    expect(md()).toBe(first);
  });
  it("the tool's slot table is what the header lists", async () => {
    await run({ slotKeys: FAKE });
    expect(listedKeys(md()).sort()).toEqual([...FAKE].sort());
  });
});

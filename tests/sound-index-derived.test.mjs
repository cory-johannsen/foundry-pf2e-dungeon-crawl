// #2774: the generated sound index shows what is already configured: derived marks (default / shortlist / pattern) from the module's
// own tables plus the owner's saved overrides, kept apart from the owner's tags. Run end to end on a temp data folder; the files are
// made-up names (licence: no real pack file name is committed). Folder prefixes come from the module's own SHORTLIST, never copied.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { runSoundIndex, nodeDeps } from "../tools/sound-index.mjs";
import { SHORTLIST } from "../scripts/sound-slots.mjs";
import { derivedMarks } from "../tools/lib/sound-derived.mjs";
import { parseIndex, renderIndex } from "../tools/lib/sound-index.mjs";

let root, dataDir, outDir;
const split = (gamePath) => { const [, id, ...rest] = gamePath.split("/"); return { id, rest: rest.join("/") }; };
const HEAL = split(SHORTLIST.heal[0]); // a module id + a folder the module itself shortlists for the heal slot
const DOORS = split(SHORTLIST.doorOpen[0]);
const BUNDLE = split(SHORTLIST.creatureDeath[0]);
const touch = (id, rel) => {
  const p = join(dataDir, "modules", id, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, "not audio, never read");
};
const run = (modules) => runSoundIndex({ dataDir, outDir, modules, slotKeys: ["heal", "doorOpen"], ...nodeDeps() });
const md = () => readFileSync(join(outDir, "sound-index.md"), "utf8");
const json = () => JSON.parse(readFileSync(join(outDir, "sound-tags.json"), "utf8"));
const line = (name) => md().split("\n").find((l) => l.startsWith(`- ${name}`));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sound-derived-"));
  dataDir = join(root, "Data");
  outDir = join(root, "local", "sound-index");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("derived marks from the module's own tables (end to end)", () => {
  it("a file under a slot's shortlisted folder shows `shortlist: <slot>`", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    await run([HEAL.id]);
    expect(line("fake clip.ogg")).toContain("· shortlist: heal");
  });
  it("a bundle file shows `pattern: <slot>` only when its name fits the slot's pattern", async () => {
    touch(BUNDLE.id, `${BUNDLE.rest}/Fake_Troll_Death_01.ogg`);
    touch(BUNDLE.id, `${BUNDLE.rest}/Fake_Troll_Idle_01.ogg`);
    await run([BUNDLE.id]);
    expect(line("Fake_Troll_Death_01.ogg")).toContain("· pattern: creatureDeath");
    expect(line("Fake_Troll_Idle_01.ogg")).not.toContain("pattern:");
  });
  it("a whoosh-family name under a hit slot's folder is not marked for that slot (the module's own #2456 rule)", async () => {
    const slashing = split(SHORTLIST.strikeHitSlashing[0]);
    touch(slashing.id, `${slashing.rest}/fake whoosh 1.ogg`);
    touch(slashing.id, `${slashing.rest}/fake clip.ogg`);
    await run([slashing.id]);
    expect(line("fake whoosh 1.ogg")).not.toContain("strikeHitSlashing");
    expect(line("fake clip.ogg")).toContain("strikeHitSlashing");
  });
  it("several slots on one file are all listed, sorted, in one group", async () => {
    touch(DOORS.id, `${DOORS.rest}/fake creak.ogg`);
    await run([DOORS.id]);
    expect(line("fake creak.ogg")).toContain("· shortlist: doorLock, doorOpen, doorUnlock");
  });
  it("the owner's saved overrides are marked, and a slot they replace keeps its derived marks flagged `(replaced)`", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    touch(HEAL.id, `${HEAL.rest}/fake other.ogg`);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "sound-overrides.json"), JSON.stringify({ heal: [`modules/${HEAL.id}/${HEAL.rest}/fake other.ogg`] }));
    await run([HEAL.id]);
    expect(line("fake other.ogg")).toContain("· override: heal");
    expect(line("fake clip.ogg")).toContain("shortlist: heal (replaced)");
    expect(line("fake clip.ogg")).not.toContain("override:");
  });
  it("an export with a `layers` key marks a layered file `override: slot (layer N)`; the slot map beside it still reads as overrides (#3922)", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    touch(HEAL.id, `${HEAL.rest}/fake other.ogg`);
    touch(HEAL.id, `${HEAL.rest}/fake third.ogg`);
    const at = (n) => `modules/${HEAL.id}/${HEAL.rest}/${n}`;
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "sound-overrides.json"), JSON.stringify({
      heal: [at("fake other.ogg")],
      layers: { heal: [{ pool: [at("fake clip.ogg")], offsetMs: 0, volume: 0.5 }, { pool: [at("fake clip.ogg"), at("fake third.ogg")], offsetMs: 100, volume: 0.7 }] },
    }));
    await run([HEAL.id]);
    expect(line("fake other.ogg")).toContain("· override: heal");
    expect(line("fake clip.ogg")).toContain("· override: heal (layer 1), heal (layer 2)");
    expect(line("fake third.ogg")).toContain("· override: heal (layer 2)");
    expect(line("fake other.ogg")).not.toContain("layer");
  });
  it("an old export without `layers`, and a malformed `layers`, read as before (#3922)", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "sound-overrides.json"), JSON.stringify({ heal: [`modules/${HEAL.id}/${HEAL.rest}/fake clip.ogg`], layers: "junk" }));
    await run([HEAL.id]);
    expect(line("fake clip.ogg")).toContain("· override: heal");
    expect(line("fake clip.ogg")).not.toContain("layer");
  });
  it("without a sound-overrides.json no file is marked as an override", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    await run([HEAL.id]);
    const bullets = md().split("\n").filter((l) => l.startsWith("- "));
    expect(bullets.join("\n")).not.toContain("override:");
    expect(bullets.join("\n")).not.toContain("(replaced)");
  });
  it("the header says how to export the overrides and what the marks mean", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    await run([HEAL.id]);
    const head = md().split("\n## ")[0];
    expect(head).toContain("Export overrides");
    expect(head).toContain("sound-overrides.json");
    for (const word of ["default", "shortlist", "pattern", "override"]) expect(head).toContain(word);
  });
});

describe("a shortlisted folder is offered the way the preview picker offers it (#2774: files directly in it, else its sub-folders)", () => {
  it("a folder with direct files and a sub-folder: the direct files are marked, the nested ones are not", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake direct.ogg`);
    touch(HEAL.id, `${HEAL.rest}/sub/fake nested.ogg`);
    await run([HEAL.id]);
    expect(line("fake direct.ogg")).toContain("shortlist: heal");
    expect(line("fake nested.ogg")).not.toContain("shortlist:");
  });
  it("a folder with no direct files: its sub-folders' files are marked", async () => {
    touch(HEAL.id, `${HEAL.rest}/sub/fake nested.ogg`);
    touch(HEAL.id, `${HEAL.rest}/other/deeper/fake deep.ogg`);
    await run([HEAL.id]);
    expect(line("fake nested.ogg")).toContain("shortlist: heal");
    expect(line("fake deep.ogg")).toContain("shortlist: heal"); // the first level holding no files is searched one level further
  });
  it("the search stops at the preview's depth limit: a file nested four levels below is marked, five is not", async () => {
    touch(HEAL.id, `${HEAL.rest}/a/b/c/d/fake four.ogg`);
    touch(HEAL.id, `${HEAL.rest}/e/f/g/h/i/fake five.ogg`);
    await run([HEAL.id]);
    expect(line("fake four.ogg")).toContain("shortlist: heal");
    expect(line("fake five.ogg")).not.toContain("shortlist:");
  });
  it("the preview's per-folder candidate cap applies: files past it are not marked", async () => {
    for (let i = 0; i < 62; i++) touch(HEAL.id, `${HEAL.rest}/fake clip ${String(i).padStart(2, "0")}.ogg`);
    await run([HEAL.id]);
    expect(md().split("\n").filter((l) => l.startsWith("- fake clip") && l.includes("shortlist: heal"))).toHaveLength(60);
  });
  it("the header says the shortlist and pattern marks are what the preview offers, and that play uses only the override pool then the defaults", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    await run([HEAL.id]);
    const head = md().split("\n## ")[0];
    expect(head).toContain("preview");
    expect(head).toMatch(/in game|at play time|played/i);
  });
});

describe("derived marks stay apart from the owner's tags", () => {
  it("are never written into sound-tags.json, and a regenerate does not turn them into owner tags", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    await run([HEAL.id]);
    await run([HEAL.id]);
    expect(json().packs).toEqual({});
    expect(md()).toContain("shortlist: heal");
  });
  it("an owner tag typed next to the marks is kept, and only it lands in the json", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    await run([HEAL.id]);
    const edited = md().replace("- fake clip.ogg — tags: ", "- fake clip.ogg — tags: mine").replace("mine · shortlist", "mine · shortlist");
    writeFileSync(join(outDir, "sound-index.md"), edited);
    await run([HEAL.id]);
    expect(json().packs[HEAL.id][`${HEAL.rest}/fake clip.ogg`]).toEqual(["mine"]);
    expect(line("fake clip.ogg")).toContain("tags: mine · shortlist: heal");
  });
  it("the marks parse back to no owner tags (a file with marks only has none)", () => {
    const text = renderIndex({ packs: { m: { f: ["a.ogg"] } }, derive: () => ({ shortlist: ["heal"] }) });
    expect(parseIndex(text).tags).toEqual({ m: { "f/a.ogg": [] } });
    expect(parseIndex(text).problems).toEqual([]);
  });
  it("a changed table or a renamed file is reflected on the next run (marks follow the live rules, not a stored copy)", async () => {
    touch(BUNDLE.id, `${BUNDLE.rest}/Fake_Troll_Death_01.ogg`);
    await run([BUNDLE.id]);
    expect(line("Fake_Troll_Death_01.ogg")).toContain("pattern: creatureDeath");
    renameSync(join(dataDir, "modules", BUNDLE.id, BUNDLE.rest, "Fake_Troll_Death_01.ogg"), join(dataDir, "modules", BUNDLE.id, BUNDLE.rest, "Fake_Troll_Idle_01.ogg"));
    await run([BUNDLE.id]);
    expect(md()).not.toContain("pattern: creatureDeath");
  });
});

describe("round trip and compatibility (#2774)", () => {
  it("(a) an owner-edited bullet in the OLD format still parses to the same owner tags", () => {
    const old = ["# Sound index", "", "## m", "", "### f", "", "- a.ogg — tags: x, y", "- b.ogg", "- c.ogg — tags: z · override: heal", ""].join("\n");
    expect(parseIndex(old)).toEqual({ tags: { m: { "f/a.ogg": ["x", "y"], "f/b.ogg": [], "f/c.ogg": ["z"] } }, problems: [] });
  });
  it("(a) a bullet with the new source marks parses to only its owner tags, whichever marks it carries", () => {
    const text = ["## m", "### f", "- a.ogg — tags: x · override: heal · default: heal · shortlist: doorOpen, doorLock · pattern: creatureDeath (replaced)", "- b.ogg · shortlist: heal"].join("\n");
    expect(parseIndex(text)).toEqual({ tags: { m: { "f/a.ogg": ["x"], "f/b.ogg": [] } }, problems: [] });
  });
  it("(a) a regenerate over a file that already holds derived marks copies them neither into sound-tags.json nor the baseline", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    await run([HEAL.id]);
    await run([HEAL.id]);
    await run([HEAL.id]);
    for (const file of ["sound-tags.json", ".sound-index.base.json"]) {
      const text = readFileSync(join(outDir, file), "utf8");
      expect(text).not.toContain("heal");
      expect(text).not.toContain("shortlist");
    }
  });
  it("(b) a file derived by `default:` that is also owner-tagged shows both, unmerged", () => {
    const text = renderIndex({ packs: { m: { f: ["a.ogg"] } }, tags: { m: { "f/a.ogg": ["heal"] } }, derive: () => ({ default: ["heal"], replaced: [] }) });
    expect(text).toContain("- a.ogg — tags: heal · default: heal");
    expect(parseIndex(text).tags).toEqual({ m: { "f/a.ogg": ["heal"] } });
  });
  it("(c) Missing and Unparsed lines behave as before: a tagged file that left the disk moves to Missing without derived marks; a bad bullet is kept", async () => {
    touch(HEAL.id, `${HEAL.rest}/fake clip.ogg`);
    await run([HEAL.id]);
    writeFileSync(join(outDir, "sound-index.md"), md().replace("- fake clip.ogg — tags: ", "- fake clip.ogg — tags: mine\n- broken — tag: x"));
    rmSync(join(dataDir, "modules", HEAL.id, HEAL.rest, "fake clip.ogg"));
    touch(HEAL.id, `${HEAL.rest}/fake other.ogg`);
    const result = await run([HEAL.id]);
    const text = md();
    expect(text).toContain("## Missing");
    expect(text.split("## Missing")[1]).toContain(`${HEAL.rest}/fake clip.ogg — tags: mine`);
    expect(text.split("## Missing")[1].split("## Unparsed lines")[0]).not.toContain("shortlist:");
    expect(result.problems).toHaveLength(1);
    expect(text).toContain("## Unparsed lines");
  });
});

describe("derivedMarks (pure)", () => {
  const tables = { defaults: { slotA: ["modules/fake-pack/d/one.ogg"] }, shortlist: { slotA: ["modules/fake-pack/d"], slotB: ["modules/fake-pack/d"] }, matches: () => true, offered: () => true };
  it("a path that is a slot default is marked `default`", () => {
    expect(derivedMarks("modules/fake-pack/d/one.ogg", { tables }).default).toEqual(["slotA"]);
    expect(derivedMarks("modules/fake-pack/d/two.ogg", { tables }).default).toEqual([]);
  });
  it("a folder is a prefix match on whole folder names, not a string prefix", () => {
    expect(derivedMarks("modules/fake-pack/d/x.ogg", { tables }).shortlist).toEqual(["slotA", "slotB"]);
    expect(derivedMarks("modules/fake-pack/dd/x.ogg", { tables }).shortlist).toEqual([]);
  });
  it("an override pool that does not hold the file still flags the slot's derived marks replaced", () => {
    const marks = derivedMarks("modules/fake-pack/d/x.ogg", { tables, overrides: { slotA: ["modules/fake-pack/d/other.ogg"] } });
    expect(marks.replaced).toEqual(["slotA"]);
  });
});

// #3920: the Library tab's list: a live browse of the allowed pack roots, grouped by pack and folder, filtered, with marks.
import { describe, it, expect, vi } from "vitest";
import { buildLibrary, filterLibrary, slotPickerGroups, LIBRARY_DEFAULTS, MAX_ROWS_RENDERED } from "../scripts/ui/sound-library.mjs";
import { derivedMarks } from "../scripts/sound-marks.mjs";
import { setSoundPackMapsForTests } from "../scripts/sound-pack-maps.mjs";

/** A fake browse over a made-up tree: { folder: { files: [url], dirs: [folder] } } */
function fakeTree(tree, { failing = [], log = [] } = {}) {
  let inFlight = 0;
  const state = { peak: 0 };
  const browse = vi.fn(async (folder) => {
    log.push(folder);
    inFlight++;
    state.peak = Math.max(state.peak, inFlight);
    await Promise.resolve();
    await Promise.resolve();
    inFlight--;
    if (failing.includes(folder) || !tree[folder]) throw new Error("no such folder");
    return { files: tree[folder].files ?? [], dirs: tree[folder].dirs ?? [] };
  });
  return { browse, state };
}
const allowed = (p) => /^modules\/[^/]+\/.+\.(ogg|wav)$/i.test(p); // the made-up packs are not in the real allow-list: injected
const f = (dir, ...names) => names.map((n) => `${dir}/${n}`);
const deepTree = () => {
  const t = { "modules/fake-pack": { dirs: ["modules/fake-pack/a"], files: [] } };
  let dir = "modules/fake-pack/a";
  for (let d = 1; d <= 7; d++) {
    const next = `${dir}/l${d}`;
    t[dir] = { dirs: [next], files: f(dir, `x${d}.ogg`) };
    dir = next;
  }
  t[dir] = { files: f(dir, "bottom.ogg") };
  return t;
};

describe("buildLibrary", () => {
  it("lists every allowed audio file by pack and folder, to the depth limit (the index reaches depth 7)", async () => {
    const { browse } = fakeTree(deepTree());
    const lib = await buildLibrary({ allowed, browse, roots: ["modules/fake-pack"], depthLimit: 9, perPackCap: 1000, concurrency: 3 });
    expect(lib.failed).toEqual([]);
    expect(lib.packs.map((p) => p.pack)).toEqual(["fake-pack"]);
    const total = lib.packs[0].folders.reduce((n, fo) => n + fo.files.length, 0);
    expect(total).toBe(8);
    expect(lib.packs[0].folders.some((fo) => fo.folder.endsWith("/l7") && fo.files.length === 1)).toBe(true);
  });
  it("stops at the depth limit", async () => {
    const { browse } = fakeTree(deepTree());
    const lib = await buildLibrary({ allowed, browse, roots: ["modules/fake-pack"], depthLimit: 3, perPackCap: 1000, concurrency: 3 });
    const folders = lib.packs[0].folders.map((fo) => fo.folder);
    expect(folders.some((x) => x.endsWith("/l4"))).toBe(false);
  });
  it("lists only allowed audio files (extension and prefix)", async () => {
    const tree = { "modules/fake-pack": { files: ["modules/fake-pack/a.ogg", "modules/fake-pack/readme.txt", "modules/fake-pack/b.WAV"], dirs: [] } };
    const lib = await buildLibrary({ ...LIBRARY_DEFAULTS, allowed, browse: fakeTree(tree).browse, roots: ["modules/fake-pack"] });
    expect(lib.packs[0].folders[0].files.map((x) => x.name)).toEqual(["a.ogg", "b.WAV"]);
  });
  it("by default only the module's real allow-list counts: a made-up pack lists nothing", async () => {
    const tree = { "modules/fake-pack": { files: f("modules/fake-pack", "a.ogg"), dirs: [] } };
    const lib = await buildLibrary({ ...LIBRARY_DEFAULTS, browse: fakeTree(tree).browse, roots: ["modules/fake-pack"] });
    expect(lib.packs[0].folders).toEqual([]);
  });
  it("a folder reachable twice lists once, and a pack stops after maxBrowses folders (capped)", async () => {
    const dirs = Array.from({ length: 20 }, (_, i) => `modules/fake-pack/d${i}`);
    const tree = { "modules/fake-pack": { dirs: [...dirs, dirs[0]] }, ...Object.fromEntries(dirs.map((d) => [d, { files: f(d, "z.ogg") }])) };
    const { browse } = fakeTree(tree);
    const lib = await buildLibrary({ allowed, browse, roots: ["modules/fake-pack"], depthLimit: 5, perPackCap: 1000, maxBrowses: 6, concurrency: 2 });
    expect(browse.mock.calls.length).toBeLessThanOrEqual(6);
    expect(lib.packs[0].capped).toBe(true);
    const all = await buildLibrary({ allowed, browse: fakeTree(tree).browse, roots: ["modules/fake-pack"], depthLimit: 5, perPackCap: 1000, maxBrowses: 100, concurrency: 2 });
    expect(all.packs[0].folders).toHaveLength(20);
    const counted = fakeTree(tree);
    await buildLibrary({ allowed, browse: counted.browse, roots: ["modules/fake-pack"], depthLimit: 5, perPackCap: 1000, maxBrowses: 100, concurrency: 2 });
    expect(counted.browse).toHaveBeenCalledTimes(21); // the root + 20 folders; the duplicate link is not browsed again
  });
  it("caps each pack and says so", async () => {
    const files = Array.from({ length: 50 }, (_, i) => `modules/fake-pack/s${i}.ogg`);
    const lib = await buildLibrary({ allowed, browse: fakeTree({ "modules/fake-pack": { files, dirs: [] } }).browse, roots: ["modules/fake-pack"], depthLimit: 5, perPackCap: 10, concurrency: 2 });
    expect(lib.packs[0].folders.reduce((n, fo) => n + fo.files.length, 0)).toBe(10);
    expect(lib.packs[0].capped).toBe(true);
  });
  it("a failing pack is named in `failed` and the others still list; a failing sub-folder is skipped", async () => {
    const tree = {
      "modules/fake-pack": { files: f("modules/fake-pack", "a.ogg"), dirs: ["modules/fake-pack/bad", "modules/fake-pack/ok"] },
      "modules/fake-pack/ok": { files: f("modules/fake-pack/ok", "b.ogg") },
      "modules/other-pack": { files: f("modules/other-pack", "c.ogg") },
    };
    const lib = await buildLibrary({ allowed, browse: fakeTree(tree, { failing: ["modules/fake-pack/bad"] }).browse, roots: ["modules/fake-pack", "modules/missing-pack", "modules/other-pack"], depthLimit: 5, perPackCap: 100, concurrency: 2 });
    expect(lib.failed).toEqual(["modules/missing-pack"]);
    expect(lib.packs.map((p) => p.pack)).toEqual(["fake-pack", "other-pack"]);
    expect(lib.packs[0].folders.reduce((n, fo) => n + fo.files.length, 0)).toBe(2);
  });
  it("never has more than `concurrency` browses in flight and reports progress", async () => {
    const dirs = Array.from({ length: 30 }, (_, i) => `modules/fake-pack/d${i}`);
    const tree = { "modules/fake-pack": { dirs }, ...Object.fromEntries(dirs.map((d) => [d, { files: f(d, "z.ogg") }])) };
    const { browse, state } = fakeTree(tree);
    const seen = [];
    const lib = await buildLibrary({ allowed, browse, roots: ["modules/fake-pack"], depthLimit: 5, perPackCap: 1000, concurrency: 4, onProgress: (p) => seen.push(p) });
    expect(state.peak).toBeLessThanOrEqual(4);
    expect(lib.packs[0].folders).toHaveLength(30);
    expect(seen.at(-1)).toEqual(expect.objectContaining({ files: 30 }));
  });
  it("is deterministic: folders and files sorted by name", async () => {
    const tree = { "modules/fake-pack": { files: f("modules/fake-pack", "b.ogg", "a.ogg"), dirs: ["modules/fake-pack/z", "modules/fake-pack/y"] }, "modules/fake-pack/z": { files: f("modules/fake-pack/z", "q.ogg") }, "modules/fake-pack/y": { files: f("modules/fake-pack/y", "q.ogg") } };
    const lib = await buildLibrary({ allowed, browse: fakeTree(tree).browse, roots: ["modules/fake-pack"], depthLimit: 5, perPackCap: 100, concurrency: 3 });
    expect(lib.packs[0].folders.map((x) => x.folder)).toEqual(["modules/fake-pack", "modules/fake-pack/y", "modules/fake-pack/z"]);
    expect(lib.packs[0].folders[0].files.map((x) => x.name)).toEqual(["a.ogg", "b.ogg"]);
  });
});

const lib = () => ({
  failed: [],
  packs: [
    {
      pack: "fake-pack",
      capped: false,
      folders: [
        { folder: "modules/fake-pack/doors", files: [{ path: "modules/fake-pack/doors/creak.ogg", name: "creak.ogg" }, { path: "modules/fake-pack/doors/slam.ogg", name: "slam.ogg" }] },
        { folder: "modules/fake-pack/magic", files: [{ path: "modules/fake-pack/magic/zap.ogg", name: "zap.ogg" }] },
      ],
    },
  ],
});
const tables = {
  defaults: { doorOpen: ["modules/fake-pack/doors/creak.ogg"] },
  shortlist: { doorSlam: ["modules/fake-pack/doors"] },
  matches: (slot, p) => slot !== "doorSlam" || p.endsWith("slam.ogg"),
  offered: () => true,
};
const tags = { "fake-pack": { "magic/zap.ogg": ["spellFire"] } };

describe("filterLibrary", () => {
  const base = { tags, overrides: {}, tables };
  it("a closed folder renders no rows; counts stay", () => {
    const out = filterLibrary(lib(), { ...base, openFolders: new Set() });
    const doors = out.packs[0].folders[0];
    expect(doors.count).toBe(2);
    expect(doors.rows).toBeUndefined();
    expect(doors.open).toBe(false);
  });
  it("an open folder renders rows with tags and marks that agree with derivedMarks", () => {
    const out = filterLibrary(lib(), { ...base, openFolders: new Set(["modules/fake-pack/doors", "modules/fake-pack/magic"]) });
    const row = out.packs[0].folders[0].rows.find((r) => r.name === "creak.ogg");
    expect(row.marks).toEqual(derivedMarks(row.path, { overrides: {}, tables }));
    expect(row.marks.default).toEqual(["doorOpen"]);
    const zap = out.packs[0].folders[1].rows[0];
    expect(zap.tags).toEqual(["spellFire"]);
  });
  it("search matches a file or folder substring (case-insensitive) and expands the matching folders", () => {
    const byFile = filterLibrary(lib(), { ...base, query: "ZAP", openFolders: new Set() });
    expect(byFile.packs[0].folders.map((x) => x.folder)).toEqual(["modules/fake-pack/magic"]);
    expect(byFile.packs[0].folders[0].open).toBe(true);
    expect(byFile.packs[0].folders[0].rows.map((r) => r.name)).toEqual(["zap.ogg"]);
    const byFolder = filterLibrary(lib(), { ...base, query: "doors", openFolders: new Set() });
    expect(byFolder.packs[0].folders[0].rows).toHaveLength(2);
  });
  it("the tag filter keeps tagged files; the unassigned filter keeps files with no mark and no override; filters compose", () => {
    const tagged = filterLibrary(lib(), { ...base, tag: "spellFire", openFolders: new Set(["modules/fake-pack/magic"]) });
    expect(tagged.packs[0].folders.map((x) => x.folder)).toEqual(["modules/fake-pack/magic"]);
    const un = filterLibrary(lib(), { ...base, unassignedOnly: true, openFolders: new Set(["modules/fake-pack/doors", "modules/fake-pack/magic"]) });
    expect(un.packs[0].folders.flatMap((x) => x.rows.map((r) => r.name))).toEqual(["zap.ogg"]);
    const composed = filterLibrary(lib(), { ...base, unassignedOnly: true, query: "slam", openFolders: new Set() });
    expect(composed.packs).toEqual([]);
  });
  it("an override assignment counts as assigned, at once", () => {
    const overrides = { doorOpen: ["modules/fake-pack/magic/zap.ogg"] };
    const un = filterLibrary(lib(), { ...base, overrides, unassignedOnly: true, openFolders: new Set(["modules/fake-pack/magic"]) });
    expect(un.packs).toEqual([]);
    const all = filterLibrary(lib(), { ...base, overrides, openFolders: new Set(["modules/fake-pack/magic"]) });
    const zap = all.packs[0].folders.find((x) => x.folder.endsWith("/magic")).rows[0];
    expect(zap.override).toEqual(["doorOpen"]);
    expect(zap.markList).toEqual([{ kind: "override", labelKey: "PF2EDC.SoundLibrary.Mark.override", slotText: "doorOpen" }]);
  });
  it("keeps the failed list and the capped flag", () => {
    const l = lib();
    l.failed = ["modules/missing-pack"];
    l.packs[0].capped = true;
    const out = filterLibrary(l, { ...base, openFolders: new Set() });
    expect(out.failed).toEqual(["modules/missing-pack"]);
    expect(out.packs[0].capped).toBe(true);
  });
});

describe("the row budget and the slot picker", () => {
  it("draws at most MAX_ROWS_RENDERED rows across open folders and counts the rest", () => {
    const files = Array.from({ length: MAX_ROWS_RENDERED + 40 }, (_, i) => ({ path: `modules/fake-pack/big/s${i}.ogg`, name: `s${i}.ogg` }));
    const big = { failed: [], packs: [{ pack: "fake-pack", folders: [{ folder: "modules/fake-pack/big", files }] }] };
    const out = filterLibrary(big, { tables, openFolders: new Set(["modules/fake-pack/big"]) });
    const folder = out.packs[0].folders[0];
    expect(folder.rows).toHaveLength(MAX_ROWS_RENDERED);
    expect(folder.hidden).toBe(40);
    expect(folder.count).toBe(MAX_ROWS_RENDERED + 40);
    const two = { failed: [], packs: [{ pack: "fake-pack", folders: [{ folder: "modules/fake-pack/big", files }, { folder: "modules/fake-pack/big2", files: files.map((x) => ({ ...x, path: x.path.replace("/big/", "/big2/") })) }] }] };
    const both = filterLibrary(two, { tables, openFolders: new Set(["modules/fake-pack/big", "modules/fake-pack/big2"]) });
    expect(both.packs[0].folders.reduce((n, x) => n + x.rows.length, 0)).toBe(MAX_ROWS_RENDERED);
    const searched = filterLibrary(big, { tables, query: "s1", openFolders: new Set() });
    expect(searched.packs[0].folders[0].rows.length).toBeLessThanOrEqual(MAX_ROWS_RENDERED);
  });
  it("groups the picker like the index header, unknown prefixes under other, conditions together", () => {
    const groups = slotPickerGroups([
      { key: "doorOpen", label: "Door Open" }, { key: "strikeHitSlashing", label: "S" }, { key: "condition.blinded", label: "Blinded" },
      { key: "heal", label: "Heal" }, { key: "weirdThing", label: "W" }, { key: "doorLock", label: "Door Lock" },
    ]);
    expect(groups.map((g) => g.group)).toEqual(["door", "strike", "heal", "condition", "other"]);
    expect(groups[0].options.map((o) => o.key)).toEqual(["doorOpen", "doorLock"]);
  });
});

describe("layered files in the Library (#3922)", () => {
  it("a file in a saved layer is marked `layer`, counts as assigned, and the mark agrees with derivedMarks", () => {
    const layers = { doorOpen: [{ pool: ["modules/fake-pack/magic/zap.ogg"] }] };
    const out = filterLibrary(lib(), { tags, overrides: {}, layers, tables, openFolders: new Set(["modules/fake-pack/magic"]) });
    const zap = out.packs[0].folders.find((x) => x.folder.endsWith("/magic")).rows[0];
    expect(zap.markList).toEqual([{ kind: "layer", labelKey: "PF2EDC.SoundLibrary.Mark.layer", slotText: "doorOpen (layer 1)" }]);
    expect(zap.marks.layers).toEqual(derivedMarks(zap.path, { layers, tables }).layers);
    const un = filterLibrary(lib(), { tags, overrides: {}, layers, tables, unassignedOnly: true, openFolders: new Set(["modules/fake-pack/magic"]) });
    expect(un.packs).toEqual([]);
  });
});

// #4172: a mapped sound shows as a default of its slot in the Library marks (made-up paths).
describe("filterLibrary marks mapped sounds (#4172)", () => {
  const open = { tags, overrides: {}, tables, openFolders: new Set(["modules/fake-pack/doors", "modules/fake-pack/magic"]) };
  const rowOf = (out, name) => out.packs[0].folders.flatMap((x) => x.rows ?? []).find((r) => r.name === name);
  it("the pool the leaf loaded is read when no mapped argument is given", () => {
    setSoundPackMapsForTests({ "fake-pack": { strikeMiss: ["modules/fake-pack/magic/zap.ogg"] } });
    try {
      expect(rowOf(filterLibrary(lib(), open), "zap.ogg").marks.default).toEqual(["strikeMiss"]);
    } finally {
      setSoundPackMapsForTests(null);
    }
    expect(rowOf(filterLibrary(lib(), open), "zap.ogg").marks.default).toEqual([]);
  });
  it("an explicit mapped argument wins", () => {
    expect(rowOf(filterLibrary(lib(), { ...open, mapped: { doorOpen: ["modules/fake-pack/magic/zap.ogg"] } }), "zap.ogg").marks.default).toEqual(["doorOpen"]);
  });
});

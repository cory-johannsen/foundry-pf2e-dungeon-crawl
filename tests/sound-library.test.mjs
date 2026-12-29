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
    expect(composed.packs.flatMap((p) => p.folders)).toEqual([]); // #4185: the pack stays (its tab shows 0), with no folders
  });
  it("an override assignment counts as assigned, at once", () => {
    const overrides = { doorOpen: ["modules/fake-pack/magic/zap.ogg"] };
    const un = filterLibrary(lib(), { ...base, overrides, unassignedOnly: true, openFolders: new Set(["modules/fake-pack/magic"]) });
    expect(un.packs.flatMap((p) => p.folders)).toEqual([]); // #4185: as above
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
    expect(un.packs.flatMap((p) => p.folders)).toEqual([]); // #4185: as above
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

// #4185: one tab per scanned pack; only the active pack draws rows. Fake packs only (public repo).
describe("filterLibrary pack tabs (#4185)", () => {
  const fileOf = (dir, n) => ({ path: `${dir}/${n}`, name: n });
  const twoPacks = () => ({
    failed: [],
    packs: [
      { pack: "fake-pack", capped: false, folders: [
        { folder: "modules/fake-pack/doors", files: [fileOf("modules/fake-pack/doors", "creak.ogg"), fileOf("modules/fake-pack/doors", "slam.ogg")] },
        { folder: "modules/fake-pack/magic", files: [fileOf("modules/fake-pack/magic", "zap.ogg")] },
      ] },
      { pack: "other-pack", capped: false, folders: [{ folder: "modules/other-pack/wind", files: [fileOf("modules/other-pack/wind", "gust.ogg"), fileOf("modules/other-pack/wind", "howl.ogg")] }] },
      { pack: "empty-pack", capped: false, folders: [] },
    ],
  });
  const opts = { tags: { "fake-pack": { "magic/zap.ogg": ["spellFire"] } }, overrides: {}, tables };
  const all = new Set(["modules/fake-pack/doors", "modules/fake-pack/magic", "modules/other-pack/wind"]);
  const totals = (out) => out.tabs.map((t) => [t.pack, t.total]);

  it("tabs are in scan order with their match counts", () => {
    expect(totals(filterLibrary(twoPacks(), opts))).toEqual([["fake-pack", 3], ["other-pack", 2], ["empty-pack", 0]]);
  });
  it("a query filters every pack's count and keeps the zero-match tab", () => {
    const out = filterLibrary(twoPacks(), { ...opts, query: "gust" });
    expect(totals(out)).toEqual([["fake-pack", 0], ["other-pack", 1], ["empty-pack", 0]]);
    expect(out.tabs).toHaveLength(3);
  });
  it("tag and unassigned-only counts apply to every pack", () => {
    expect(totals(filterLibrary(twoPacks(), { ...opts, tag: "spellFire" })).slice(0, 2)).toEqual([["fake-pack", 1], ["other-pack", 0]]);
    expect(totals(filterLibrary(twoPacks(), { ...opts, unassignedOnly: true })).slice(0, 2)).toEqual([["fake-pack", 1], ["other-pack", 2]]); // creak and slam are marked by the tables, zap is not
  });
  it("only the active pack draws", () => {
    const out = filterLibrary(twoPacks(), { ...opts, openFolders: all, activePack: "other-pack" });
    expect(out.packs.map((p) => p.pack)).toEqual(["other-pack"]);
    expect(out.packs[0].folders[0].rows.map((r) => r.name)).toEqual(["gust.ogg", "howl.ogg"]);
    expect(out.tabs.filter((t) => t.active).map((t) => t.pack)).toEqual(["other-pack"]);
    expect(out.activePack).toBe("other-pack");
    expect(out.packs[0].total).toBe(2);
  });
  it("the row cap applies to the active pack only", () => {
    const many = (pack) => ({ pack, capped: false, folders: [{ folder: `modules/${pack}/big`, files: Array.from({ length: MAX_ROWS_RENDERED + 40 }, (_, i) => fileOf(`modules/${pack}/big`, `s${i}.ogg`)) }] });
    const two = { failed: [], packs: [many("fake-pack"), many("other-pack")] };
    const open = new Set(["modules/fake-pack/big", "modules/other-pack/big"]);
    for (const activePack of ["fake-pack", "other-pack"]) {
      const out = filterLibrary(two, { tables, openFolders: open, activePack });
      expect(out.packs.map((p) => p.pack)).toEqual([activePack]);
      expect(out.packs[0].folders[0].rows).toHaveLength(MAX_ROWS_RENDERED);
      expect(out.packs[0].folders[0].hidden).toBe(40);
    }
  });
  it("the capped note belongs to its tab", () => {
    const l = twoPacks();
    l.packs[1].capped = true;
    expect(filterLibrary(l, opts).tabs.map((t) => t.capped)).toEqual([false, true, false]);
  });
  it("the fallback: unset or unknown activePack picks the first pack with matches, else the first pack", () => {
    expect(filterLibrary(twoPacks(), { ...opts, activePack: "gone-pack", query: "gust" }).activePack).toBe("other-pack");
    expect(filterLibrary(twoPacks(), { ...opts, query: "gust" }).activePack).toBe("other-pack");
    expect(filterLibrary(twoPacks(), { ...opts, query: "nothing-matches" }).activePack).toBe("fake-pack");
    expect(filterLibrary(twoPacks(), opts).activePack).toBe("fake-pack");
    const none = filterLibrary({ failed: [], packs: [] }, opts);
    expect([none.tabs, none.packs, none.activePack]).toEqual([[], [], ""]);
  });
  it("a picked pack that matches nothing stays active and draws no folders", () => {
    const out = filterLibrary(twoPacks(), { ...opts, activePack: "fake-pack", query: "gust" });
    expect(out.activePack).toBe("fake-pack");
    expect(out.packs[0].folders).toEqual([]);
    expect(out.packs[0].total).toBe(0);
    const empty = filterLibrary(twoPacks(), { ...opts, activePack: "empty-pack" });
    expect(empty.packs[0]).toMatchObject({ pack: "empty-pack", total: 0, folders: [] });
  });
  it("a failed root has no tab but is still reported", () => {
    const l = { failed: ["modules/missing-pack"], packs: [twoPacks().packs[0]] };
    const out = filterLibrary(l, opts);
    expect(out.tabs.map((t) => t.pack)).toEqual(["fake-pack"]);
    expect(out.failed).toEqual(["modules/missing-pack"]);
  });
  it("open folders survive a tab switch", () => {
    const open = new Set(["modules/fake-pack/doors"]);
    const first = filterLibrary(twoPacks(), { ...opts, openFolders: open, activePack: "fake-pack" });
    const away = filterLibrary(twoPacks(), { ...opts, openFolders: open, activePack: "other-pack" });
    const back = filterLibrary(twoPacks(), { ...opts, openFolders: open, activePack: "fake-pack" });
    expect(first.packs[0].folders[0].open).toBe(true);
    expect(away.packs[0].folders[0].open).toBe(false);
    expect(back.packs[0].folders[0].open).toBe(true);
  });
  it("inactive packs build no rows (the count pass stays cheap) and do not read marks unless unassigned-only is on", () => {
    const l = twoPacks();
    const trap = { get doorOpen() { throw new Error("marks read for an inactive pack"); } };
    const out = filterLibrary(l, { ...opts, activePack: "empty-pack", mapped: trap }); // no active rows, so nothing may read the marks
    expect(out.tabs.map((t) => t.total)).toEqual([3, 2, 0]);
  });
  it("live shape: the real buildLibrary result (a failing root, a root with no sound files) gives tabs for the roots that scanned", async () => {
    const tree = {
      "modules/fake-pack": { files: f("modules/fake-pack", "a.ogg"), dirs: [] },
      "modules/empty-pack": { files: f("modules/empty-pack", "readme.txt"), dirs: [] },
    };
    const built = await buildLibrary({ allowed, browse: fakeTree(tree).browse, roots: ["modules/fake-pack", "modules/missing-pack", "modules/empty-pack"], depthLimit: 5, perPackCap: 100, concurrency: 2 });
    const out = filterLibrary(built, { tables, openFolders: new Set() });
    expect(out.tabs.map((t) => [t.pack, t.total])).toEqual([["fake-pack", 1], ["empty-pack", 0]]);
    expect(out.failed).toEqual(["modules/missing-pack"]);
  });
});

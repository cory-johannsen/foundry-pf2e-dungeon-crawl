import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readPackDocs } from "../tools/lib/pf2e-pack-docs.mjs";

// #2676: every entry of data/creature-art.json must resolve, by docId, in the
// pack it names in the pinned pf2e checkout (a pack move in a new pf2e release
// otherwise only surfaces when `npm run packs:build` runs).
const root = resolve(import.meta.dirname, "..");
const entries = JSON.parse(readFileSync(resolve(root, "data/creature-art.json"), "utf8"));

/** Failure lines `<id> (<name>): <docId> not in <pack>` for entries whose docId is not a document of their pack. */
export async function checkEntriesResolve(entries, packsDir, scratchDir) {
  const cache = new Map();
  const docIds = async (pack) => {
    if (!cache.has(pack)) {
      try {
        cache.set(pack, new Set((await readPackDocs(packsDir, pack, { scratchDir })).map((d) => d._id)));
      } catch {
        cache.set(pack, null);
      }
    }
    return cache.get(pack);
  };
  const failures = [];
  for (const e of entries) {
    const pack = e.pack.replace(/^pf2e\./, "");
    const ids = await docIds(pack);
    if (!ids) failures.push(`${e.id} (${e.name}): pack ${pack} not found`);
    else if (!ids.has(e.docId)) failures.push(`${e.id} (${e.name}): ${e.docId} not in ${pack}`);
  }
  return failures;
}

let tmp;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), "creature-art-data-source-")); });
afterEach(() => rmSync(tmp, { recursive: true, force: true }));
const put = (file, data) => { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, JSON.stringify(data)); };

describe("checkEntriesResolve", () => {
  it("passes an entry whose docId is in its named pack", async () => {
    const packs = join(tmp, "packs");
    put(join(packs, "pack-a", "x.json"), { _id: "AAA", name: "X" });
    expect(await checkEntriesResolve([{ id: "e1", name: "X", pack: "pf2e.pack-a", docId: "AAA" }], packs, tmp)).toEqual([]);
  });

  it("names the entry and pack when the docId is in another pack", async () => {
    const packs = join(tmp, "packs");
    put(join(packs, "pack-a", "x.json"), { _id: "AAA", name: "X" });
    put(join(packs, "pack-b", "y.json"), { _id: "BBB", name: "Y" });
    expect(await checkEntriesResolve([{ id: "e2", name: "Y", pack: "pf2e.pack-a", docId: "BBB" }], packs, tmp)).toEqual(["e2 (Y): BBB not in pack-a"]);
  });

  it("names the entry and pack when the pack is missing entirely", async () => {
    const packs = join(tmp, "packs");
    mkdirSync(packs, { recursive: true });
    expect(await checkEntriesResolve([{ id: "e3", name: "Z", pack: "pf2e.ghost", docId: "CCC" }], packs, tmp)).toEqual(["e3 (Z): pack ghost not found"]);
  });
});

const data = checkPf2eDataDir();
describe.skipIf(!data.ok)("data/creature-art.json against the pinned pf2e data (#2676)", () => {
  it("every entry's docId is a document of the pack it names", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "creature-art-data-source-real-"));
    try {
      expect(await checkEntriesResolve(entries, data.packsDir, scratch)).toEqual([]);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

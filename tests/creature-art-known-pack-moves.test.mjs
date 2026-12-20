// #2676: tools/validate-creature-art.mjs accepts an art-folder/pack mismatch only for the ids listed in
// data/creature-art-known-pack-moves.json (pack moved in pf2e 8.7.2): a ratchet that can only shrink.
import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = new URL("..", import.meta.url).pathname;
const REAL = JSON.parse(readFileSync(join(ROOT, "data/creature-art-known-pack-moves.json"), "utf8"));
const run = (moves) => {
  const dir = mkdtempSync(join(tmpdir(), "art-moves-"));
  const file = join(dir, "moves.json");
  writeFileSync(file, JSON.stringify(moves));
  const r = spawnSync("node", ["tools/validate-creature-art.mjs"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, CREATURE_ART_KNOWN_MOVES_FILE: file } });
  return { code: r.status, err: r.stderr };
};

describe("creature-art known pack moves (#2676)", () => {
  it("the shipped list makes the validator pass", () => {
    expect(run(REAL).code).toBe(0);
  });
  it("names a reason and lists only ids that exist", () => {
    expect(REAL.reason).toBe("pack moved in 8.7.2");
    const ids = new Set(JSON.parse(readFileSync(join(ROOT, "data/creature-art.json"), "utf8")).map((e) => e.id));
    for (const id of [...REAL.folderMismatch, ...Object.keys(REAL.idPrefixPack)]) expect(ids.has(id), id).toBe(true);
  });
  it("a mismatch that is not listed fails and names the entry (no new drift)", () => {
    const dropped = REAL.folderMismatch[0];
    const r = run({ ...REAL, folderMismatch: REAL.folderMismatch.slice(1) });
    expect(r.code).toBe(1);
    expect(r.err).toContain(dropped);
  });
  it("a listed id that no longer mismatches fails (the ratchet only shrinks)", () => {
    const fine = JSON.parse(readFileSync(join(ROOT, "data/creature-art.json"), "utf8")).find((e) => !REAL.folderMismatch.includes(e.id)).id;
    const r = run({ ...REAL, folderMismatch: [...REAL.folderMismatch, fine] });
    expect(r.code).toBe(1);
    expect(r.err).toContain("no longer mismatches");
  });
  it("an unlisted id-prefix case fails", () => {
    const r = run({ ...REAL, idPrefixPack: {} });
    expect(r.code).toBe(1);
    expect(r.err).toContain("Id prefix mismatches");
  });
});

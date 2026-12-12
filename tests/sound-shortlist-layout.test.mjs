// #2200: the shortlist folders exist in the REAL PSFX layout. Directory/name checks only; no audio file is ever opened.
import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { SHORTLIST } from "../scripts/sound-slots.mjs";

const ROOT = "/srv/foundry/data/Data";
const AUDIO = /\.(ogg|mp3|wav|flac|webm|m4a)$/i;

async function hasAudioName(dir, depth = 6) {
  if (depth < 0) return false;
  for (const name of await readdir(dir)) {
    if (AUDIO.test(name)) return true;
    const p = `${dir}/${name}`;
    if (!AUDIO.test(name) && (await stat(p)).isDirectory() && (await hasAudioName(p, depth - 1))) return true;
  }
  return false;
}

describe.skipIf(!existsSync(`${ROOT}/modules/psfx`))("shortlist against the installed PSFX layout (#2200)", () => {
  const folders = [...new Set(Object.values(SHORTLIST).flat())].filter((f) => f.startsWith("modules/psfx/"));
  it("covers the 29 distinct PSFX folders", () => {
    expect(folders.length).toBe(29);
  });
  it.each(folders)("%s is a directory holding an audio file name", async (folder) => {
    const dir = `${ROOT}/${folder}`;
    expect((await stat(dir)).isDirectory()).toBe(true);
    expect(await hasAudioName(dir)).toBe(true);
  });
});

// #2326: the Game Audio Bundle folders (names with spaces); each bundle is skipped, not failed, when not installed.
for (const n of [1, 2, 3, 4]) {
  const prefix = `modules/gAudioBundle-${n}/`;
  describe.skipIf(!existsSync(`${ROOT}/modules/gAudioBundle-${n}`))(`shortlist against the installed Game Audio Bundle ${n} (#2326)`, () => {
    const folders = [...new Set(Object.values(SHORTLIST).flat())].filter((f) => f.startsWith(prefix));
    it.skipIf(folders.length === 0)("is a directory holding an audio file name", async () => {
      for (const folder of folders) {
        const dir = `${ROOT}/${folder}`;
        expect((await stat(dir)).isDirectory(), folder).toBe(true);
        expect(await hasAudioName(dir), folder).toBe(true);
      }
    });
  });
}

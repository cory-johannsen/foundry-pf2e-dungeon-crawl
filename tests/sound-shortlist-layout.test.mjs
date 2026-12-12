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
  const folders = [...new Set(Object.values(SHORTLIST).flat())];
  it("covers the 30 distinct folders", () => {
    expect(folders.length).toBe(30);
  });
  it.each(folders)("%s is a directory holding an audio file name", async (folder) => {
    const dir = `${ROOT}/${folder}`;
    expect((await stat(dir)).isDirectory()).toBe(true);
    expect(await hasAudioName(dir)).toBe(true);
  });
});
